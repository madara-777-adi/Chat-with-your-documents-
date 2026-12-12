import type { Pool } from "pg";
import type { AiProvider } from "../ai/provider.js";
import { vectorLiteral } from "../ai/provider.js";
import { chunkPageText, parseDocument } from "./parser.js";
import { removeStoredFile } from "./storage.js";

type UploadDocument = {
  id: string;
  user_id: string;
  name: string;
  version: number;
  status: string;
};

type PreparedChunk = {
  page: number;
  content: string;
  embedding: string;
};

async function prepareChunks(
  pages: Awaited<ReturnType<typeof parseDocument>>,
  provider: AiProvider,
): Promise<PreparedChunk[]> {
  const textChunks = pages.flatMap(({ page, content }) =>
    chunkPageText(content).map((chunk) => ({ page, content: chunk })),
  );
  if (textChunks.length === 0) {
    throw new Error("The document contains no text to index.");
  }

  const vectors: number[][] = [];
  for (let offset = 0; offset < textChunks.length; offset += 100) {
    const batch = textChunks.slice(offset, offset + 100);
    const batchVectors = provider.embedMany
      ? await provider.embedMany(batch.map(({ content }) => content))
      : await Promise.all(
          batch.map(({ content }) => provider.embed(content)),
        );
    if (batchVectors.length !== batch.length) {
      throw new Error("The embedding provider returned an incomplete batch.");
    }
    vectors.push(...batchVectors);
  }

  return textChunks.map((chunk, index) => ({
    ...chunk,
    embedding: vectorLiteral(vectors[index]),
  }));
}

async function replaceDocumentVersion(
  pool: Pool,
  userId: string,
  documentId: string,
  chunks: PreparedChunk[],
): Promise<string[]> {
  const client = await pool.connect();
  let transactionStarted = false;

  try {
    await client.query("BEGIN");
    transactionStarted = true;
    const currentResult = await client.query<UploadDocument>(
      `SELECT id, user_id, name, version, status
       FROM documents
       WHERE id = $1 AND user_id = $2
       FOR UPDATE`,
      [documentId, userId],
    );
    const current = currentResult.rows[0];
    if (!current || current.status !== "processing") {
      throw new Error("Upload was canceled before processing completed.");
    }

    const pages = chunks.map(({ page }) => page);
    const contents = chunks.map(({ content }) => content);
    const embeddings = chunks.map(({ embedding }) => embedding);
    await client.query(
      `INSERT INTO chunks (user_id, document_id, page, content, embedding)
       SELECT $1, $2, item.page, item.content, item.embedding::vector
       FROM unnest($3::integer[], $4::text[], $5::text[])
         AS item(page, content, embedding)`,
      [userId, documentId, pages, contents, embeddings],
    );

    await client.query(
      `DELETE FROM chunks old_chunks
       USING documents old_documents
       WHERE old_documents.id = old_chunks.document_id
         AND old_documents.user_id = $1
         AND old_chunks.user_id = $1
         AND old_documents.name = $2
         AND old_documents.version < $3`,
      [userId, current.name, current.version],
    );
    const deletedDocuments = await client.query<{ storage_key: string | null }>(
      `DELETE FROM documents
       WHERE user_id = $1
         AND name = $2
         AND id <> $3
         AND version < $4
       RETURNING storage_key`,
      [userId, current.name, documentId, current.version],
    );
    const updated = await client.query(
      `UPDATE documents
       SET status = 'ready', error_message = NULL
       WHERE id = $1 AND user_id = $2 AND status = 'processing'`,
      [documentId, userId],
    );
    if (updated.rowCount !== 1) {
      throw new Error("Upload state changed before processing completed.");
    }
    await client.query("COMMIT");
    transactionStarted = false;
    return deletedDocuments.rows
      .map(({ storage_key }) => storage_key)
      .filter((key): key is string => key !== null);
  } catch (error) {
    if (transactionStarted) {
      await client.query("ROLLBACK");
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function processDocumentUpload(
  pool: Pool,
  provider: AiProvider,
  uploadDirectory: string,
  userId: string,
  documentId: string,
  filename: string,
  contents: Buffer,
): Promise<void> {
  try {
    const pages = await parseDocument(filename, contents);
    const chunks = await prepareChunks(pages, provider);
    const replacedFileKeys = await replaceDocumentVersion(
      pool,
      userId,
      documentId,
      chunks,
    );

    for (const storageKey of replacedFileKeys) {
      try {
        await removeStoredFile(uploadDirectory, storageKey);
      } catch (error) {
        console.error("Could not remove a replaced document file:", error);
      }
    }
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Document processing failed.";
    try {
      const result = await pool.query(
        `UPDATE documents
         SET status = 'failed', error_message = $3
         WHERE id = $1 AND user_id = $2 AND status = 'processing'`,
        [documentId, userId, message.slice(0, 500)],
      );
      if (result.rowCount !== null && result.rowCount > 0) {
        console.error(`Document processing failed (${documentId}):`, error);
      }
    } catch (updateError) {
      console.error(
        `Could not persist processing failure for document ${documentId}:`,
        updateError,
      );
    }
  }
}
