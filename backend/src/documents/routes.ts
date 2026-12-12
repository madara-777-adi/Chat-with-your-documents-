import { createHash, randomUUID } from "node:crypto";
import { Router, type RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import multer from "multer";
import type { Pool } from "pg";
import { basename, extname } from "node:path";
import { z } from "zod";
import type { AiProvider } from "../ai/provider.js";
import { requireAuth } from "../auth/middleware.js";
import { processDocumentUpload } from "./processor.js";
import {
  getUploadDirectory,
  removeStoredFile,
  writeStoredFile,
} from "./storage.js";

export const maxUploadBytes = 20 * 1024 * 1024;
const pdfSignature = "%PDF-";

type DocumentStatus = "processing" | "ready" | "failed";

type DocumentSummary = {
  id: string;
  name: string;
  version: number;
  status: DocumentStatus;
  created_at: Date;
  errorMessage: string | null;
};

class UploadRequestError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
  ) {
    super(message);
  }
}

function safeFilename(filename: string): string {
  const normalized = basename(filename.replaceAll("\\", "/")).trim();
  if (!normalized || normalized.length > 255) {
    throw new UploadRequestError("A valid file name is required.", 400);
  }
  return normalized;
}

function validateUpload(file: Express.Multer.File): {
  filename: string;
  extension: "pdf" | "txt" | "md";
  contentHash: string;
} {
  if (file.buffer.length === 0) {
    throw new UploadRequestError("The uploaded file is empty.", 400);
  }
  const filename = safeFilename(file.originalname);
  const extension = extname(filename).slice(1).toLowerCase();
  if (extension !== "pdf" && extension !== "txt" && extension !== "md") {
    throw new UploadRequestError("Only PDF, TXT, and MD files are supported.", 400);
  }

  const header = file.buffer.subarray(0, 1024).toString("latin1");
  if (extension === "pdf" && !header.includes(pdfSignature)) {
    throw new UploadRequestError("The PDF file signature is invalid.", 400);
  }
  if (extension !== "pdf") {
    if (header.includes(pdfSignature)) {
      throw new UploadRequestError(
        "The file extension does not match its PDF content.",
        400,
      );
    }
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(file.buffer);
    } catch {
      throw new UploadRequestError(
        "Text and Markdown files must contain valid UTF-8 text.",
        400,
      );
    }
    if (
      !text.trim() ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)
    ) {
      throw new UploadRequestError(
        text.trim()
          ? "The uploaded text file contains binary data."
          : "The uploaded file contains no text.",
        400,
      );
    }
  }

  return {
    filename,
    extension,
    contentHash: createHash("sha256").update(file.buffer).digest("hex"),
  };
}

function createMultipartMiddleware(): RequestHandler {
  const parseForm = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxUploadBytes, files: 1, fields: 0 },
  }).single("file");

  return (request, response, next) => {
    parseForm(request, response, (error: unknown) => {
      if (!error) {
        next();
        return;
      }
      if (error instanceof multer.MulterError) {
        const status = error.code === "LIMIT_FILE_SIZE" ? 413 : 400;
        response.status(status).json({
          error:
            error.code === "LIMIT_FILE_SIZE"
              ? "Files must be 20 MB or smaller."
              : "A single file field named 'file' is required.",
        });
        return;
      }
      next(error);
    });
  };
}

async function createProcessingDocument(
  pool: Pool,
  uploadDirectory: string,
  userId: string,
  file: Express.Multer.File,
  metadata: ReturnType<typeof validateUpload>,
) {
  const id = randomUUID();
  const storageKey = `${id}.${metadata.extension}`;
  await writeStoredFile(uploadDirectory, storageKey, file.buffer);
  const client = await pool.connect();
  let transactionStarted = false;

  try {
    await client.query("BEGIN");
    transactionStarted = true;
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
      [`${userId}:${metadata.filename}`],
    );

    const duplicate = await client.query(
      `SELECT id
       FROM documents
       WHERE user_id = $1 AND name = $2 AND content_hash = $3
       LIMIT 1`,
      [userId, metadata.filename, metadata.contentHash],
    );
    if (duplicate.rowCount) {
      throw new UploadRequestError(
        "This document has already been uploaded with the same name and content.",
        409,
      );
    }

    const processing = await client.query(
      `SELECT id
       FROM documents
       WHERE user_id = $1 AND name = $2 AND status = 'processing'
       LIMIT 1`,
      [userId, metadata.filename],
    );
    if (processing.rowCount) {
      throw new UploadRequestError(
        "A replacement for this document is already processing.",
        409,
      );
    }

    const versionResult = await client.query<{ version: number }>(
      `SELECT COALESCE(MAX(version), 0) + 1 AS version
       FROM documents
       WHERE user_id = $1 AND name = $2`,
      [userId, metadata.filename],
    );
    const version = versionResult.rows[0].version;
    const inserted = await client.query<DocumentSummary>(
      `INSERT INTO documents
         (id, user_id, name, version, status, content_hash, storage_key)
       VALUES ($1, $2, $3, $4, 'processing', $5, $6)
       RETURNING id, name, version, status, created_at,
         error_message AS "errorMessage"`,
      [
        id,
        userId,
        metadata.filename,
        version,
        metadata.contentHash,
        storageKey,
      ],
    );
    await client.query("COMMIT");
    transactionStarted = false;
    return inserted.rows[0];
  } catch (error) {
    if (transactionStarted) {
      await client.query("ROLLBACK");
    }
    await removeStoredFile(uploadDirectory, storageKey);
    throw error;
  } finally {
    client.release();
  }
}

export function createDocumentsRouter(
  pool: Pool,
  provider: AiProvider,
  uploadDirectory = getUploadDirectory(),
): Router {
  const router = Router();
  const uploadLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: (request) => request.user.id,
    handler: (_request, response) => {
      response.status(429).json({ error: "Too many uploads. Try again later." });
    },
  });

  router.use(requireAuth);

  router.get("/", async (request, response) => {
    const result = await pool.query<DocumentSummary>(
      `SELECT id, name, version, status, created_at,
         error_message AS "errorMessage"
       FROM documents
       WHERE user_id = $1
       ORDER BY created_at DESC`,
      [request.user.id],
    );
    response.status(200).json({ documents: result.rows });
  });

  router.get("/:id", async (request, response) => {
    const parsedId = z.string().uuid().safeParse(request.params.id);
    if (!parsedId.success) {
      response.status(404).json({ error: "Document not found." });
      return;
    }
    const result = await pool.query<DocumentSummary>(
      `SELECT id, name, version, status, created_at,
         error_message AS "errorMessage"
       FROM documents
       WHERE id = $1 AND user_id = $2`,
      [parsedId.data, request.user.id],
    );
    const document = result.rows[0];
    if (!document) {
      response.status(404).json({ error: "Document not found." });
      return;
    }
    response.status(200).json({ document });
  });

  router.post(
    "/",
    uploadLimiter,
    createMultipartMiddleware(),
    async (request, response, next) => {
      const file = request.file;
      if (!file) {
        response.status(400).json({ error: "A file field named 'file' is required." });
        return;
      }

      try {
        const metadata = validateUpload(file);
        const document = await createProcessingDocument(
          pool,
          uploadDirectory,
          request.user.id,
          file,
          metadata,
        );
        response.status(202).json({ document });
        setImmediate(() => {
          void processDocumentUpload(
            pool,
            provider,
            uploadDirectory,
            request.user.id,
            document.id,
            metadata.filename,
            file.buffer,
          );
        });
      } catch (error) {
        if (error instanceof UploadRequestError) {
          response.status(error.statusCode).json({ error: error.message });
          return;
        }
        next(error);
      }
    },
  );

  router.delete("/:id", async (request, response, next) => {
    const parsedId = z.string().uuid().safeParse(request.params.id);
    if (!parsedId.success) {
      response.status(404).json({ error: "Document not found." });
      return;
    }

    const client = await pool.connect();
    let transactionStarted = false;
    let storageKeys: string[] = [];
    try {
      await client.query("BEGIN");
      transactionStarted = true;
      const documentResult = await client.query<{ name: string }>(
        `SELECT name
         FROM documents
         WHERE id = $1 AND user_id = $2
         FOR UPDATE`,
        [parsedId.data, request.user.id],
      );
      const document = documentResult.rows[0];
      if (!document) {
        await client.query("ROLLBACK");
        transactionStarted = false;
        response.status(404).json({ error: "Document not found." });
        return;
      }

      const filesResult = await client.query<{ storage_key: string | null }>(
        `SELECT storage_key
         FROM documents
         WHERE user_id = $1 AND name = $2
         FOR UPDATE`,
        [request.user.id, document.name],
      );
      storageKeys = filesResult.rows
        .map(({ storage_key }) => storage_key)
        .filter((key): key is string => key !== null);
      await client.query(
        `DELETE FROM chunks
         WHERE user_id = $1
           AND document_id IN (
             SELECT id FROM documents WHERE user_id = $1 AND name = $2
           )`,
        [request.user.id, document.name],
      );
      await client.query(
        "DELETE FROM documents WHERE user_id = $1 AND name = $2",
        [request.user.id, document.name],
      );
      await client.query("COMMIT");
      transactionStarted = false;
    } catch (error) {
      if (transactionStarted) {
        await client.query("ROLLBACK");
      }
      next(error);
      return;
    } finally {
      client.release();
    }

    const removals = await Promise.allSettled(
      storageKeys.map((storageKey) =>
        removeStoredFile(uploadDirectory, storageKey),
      ),
    );
    const failedRemovals = removals.filter(
      (result) => result.status === "rejected",
    );
    if (failedRemovals.length > 0) {
      next(
        new Error(
          "Document records were deleted, but one or more stored files could not be removed.",
          { cause: failedRemovals.map((result) => result.reason) },
        ),
      );
      return;
    }
    response.status(204).end();
  });

  return router;
}
