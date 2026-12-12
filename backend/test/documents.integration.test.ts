import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import jwt from "jsonwebtoken";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { AiProvider } from "../src/ai/provider.js";
import { createApp } from "../src/app.js";
import { maxUploadBytes } from "../src/documents/routes.js";
import { chunkPageText } from "../src/documents/parser.js";
import { runMigrations } from "../src/db/migrations.js";
import { pool } from "../src/db/pool.js";
import { createPdf, textPage } from "./helpers/pdf.js";

process.env.JWT_SECRET ??=
  "integration-test-secret-that-is-at-least-32-characters";

const createdUserIds: string[] = [];
const embedding = Array.from({ length: 768 }, (_, index) =>
  index === 0 ? 1 : 0,
);
let uploadDirectory = "";

type TestAgent = {
  get(path: string): ReturnType<typeof request>;
  post(path: string): ReturnType<typeof request>;
  delete(path: string): ReturnType<typeof request>;
};

function createTestProvider(): AiProvider {
  return {
    embed: async () => embedding,
    embedMany: async (texts) => texts.map(() => embedding),
    generate: async () => "Unused document-test response [S1].",
  };
}

function createAgent(app: ReturnType<typeof createApp>): {
  agent: TestAgent;
  userId: string;
} {
  const userId = randomUUID();
  return {
    userId,
    agent: {
      get: (path) =>
        request(app)
          .get(path)
          .set("Cookie", `auth_token=${jwt.sign({}, process.env.JWT_SECRET!, { subject: userId })}`),
      post: (path) =>
        request(app)
          .post(path)
          .set("Cookie", `auth_token=${jwt.sign({}, process.env.JWT_SECRET!, { subject: userId })}`),
      delete: (path) =>
        request(app)
          .delete(path)
          .set("Cookie", `auth_token=${jwt.sign({}, process.env.JWT_SECRET!, { subject: userId })}`),
    },
  };
}

async function createUser(userId: string): Promise<void> {
  await pool.query(
    "INSERT INTO users (id, email, password_hash) VALUES ($1, $2, $3)",
    [userId, `documents-${userId}@example.test`, "test-only"],
  );
  createdUserIds.push(userId);
}

async function waitForStatus(
  agent: TestAgent,
  documentId: string,
): Promise<Record<string, unknown>> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const response = await agent.get(`/documents/${documentId}`);
    expect(response.status).toBe(200);
    const document = response.body.document as Record<string, unknown>;
    if (document.status !== "processing") {
      return document;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Document ${documentId} did not finish processing.`);
}

function upload(
  agent: TestAgent,
  filename: string,
  contents: Buffer,
) {
  return agent
    .post("/documents")
    .attach("file", contents, { filename });
}

async function getFilePath(documentId: string): Promise<string> {
  const result = await pool.query<{ file_path: string }>(
    "SELECT file_path FROM documents WHERE id = $1",
    [documentId],
  );
  return result.rows[0].file_path;
}

describe("document upload, indexing, versioning, and deletion", () => {
  beforeAll(async () => {
    await runMigrations(pool);
    uploadDirectory = await mkdtemp(join(tmpdir(), "documents-test-"));
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await pool.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [
        createdUserIds,
      ]);
    }
    await rm(uploadDirectory, { recursive: true, force: true });
    await pool.end();
  });

  it("extracts PDF pages, converts aligned table rows to Markdown, and stores matching vectors", async () => {
    const app = createApp(createTestProvider(), 0.25, { uploadDirectory });
    const { userId, agent } = createAgent(app);
    await createUser(userId);
    const pdf = createPdf([
      textPage([
        { text: "Quarter", x: 50, y: 740 },
        { text: "Revenue", x: 250, y: 740 },
        { text: "2025", x: 50, y: 720 },
        { text: "$100", x: 250, y: 720 },
      ]),
      textPage([{ text: "PageTwoMarker", x: 50, y: 740 }]),
    ]);

    const accepted = await upload(agent, "financial.pdf", pdf).expect(202);
    expect(accepted.body.document.status).toBe("processing");
    const finished = await waitForStatus(agent, accepted.body.document.id);
    expect(finished.status).toBe("ready");
    const stored = await pool.query<{
      page: number;
      content: string;
      embedding: string;
      page_count: number;
    }>(
      `SELECT chunks.page, chunks.content, chunks.embedding::text AS embedding,
         documents.page_count
       FROM chunks
       JOIN documents
         ON documents.id = chunks.document_id
        AND documents.user_id = chunks.user_id
       WHERE chunks.user_id = $1
       ORDER BY chunks.page, chunks.created_at`,
      [userId],
    );

    expect(stored.rows).toHaveLength(2);
    expect(stored.rows[0].page).toBe(1);
    expect(stored.rows[0].content).toContain("| Quarter | Revenue |");
    expect(stored.rows[0].content).toContain("| 2025 | $100 |");
    expect(stored.rows[0].content).not.toContain("PageTwoMarker");
    expect(stored.rows[1]).toMatchObject({
      page: 2,
      content: "PageTwoMarker",
    });
    expect(stored.rows[0].embedding.slice(1, -1).split(",")).toHaveLength(768);
    expect(stored.rows[0].page_count).toBe(2);
  });

  it("keeps an existing ready version and its chunks when a re-upload fails", async () => {
    const app = createApp(createTestProvider(), 0.25, { uploadDirectory });
    const { userId, agent } = createAgent(app);
    await createUser(userId);
    const oldPdf = createPdf([
      textPage([{ text: "OldVersionText remains available.", x: 50, y: 740 }]),
    ]);
    const first = await upload(agent, "manual.pdf", oldPdf).expect(202);
    expect((await waitForStatus(agent, first.body.document.id)).status).toBe(
      "ready",
    );
    const oldStorageKey = await getFilePath(first.body.document.id);

    const scannedPdf = createPdf(["q 50 50 200 200 re f Q"]);
    const replacement = await upload(agent, "manual.pdf", scannedPdf).expect(
      202,
    );
    const failed = await waitForStatus(agent, replacement.body.document.id);

    expect(failed.status).toBe("failed");
    expect(failed.errorMessage).toBe(
      "This looks like a scanned PDF; scanned files are not supported yet",
    );
    const rows = await pool.query<{
      version: number;
      status: string;
      content: string | null;
    }>(
      `SELECT documents.version, documents.status, chunks.content
       FROM documents
       LEFT JOIN chunks
         ON chunks.document_id = documents.id
        AND chunks.user_id = documents.user_id
       WHERE documents.user_id = $1 AND documents.name = 'manual.pdf'
       ORDER BY documents.version`,
      [userId],
    );
    expect(rows.rows).toEqual([
      {
        version: 1,
        status: "ready",
        content: "OldVersionText remains available.",
      },
      { version: 2, status: "failed", content: null },
    ]);
    expect(existsSync(join(uploadDirectory, oldStorageKey))).toBe(true);
  });

  it("replaces old chunks and files atomically, and rejects identical content", async () => {
    const app = createApp(createTestProvider(), 0.25, { uploadDirectory });
    const { userId, agent } = createAgent(app);
    await createUser(userId);
    const old = await upload(
      agent,
      "notes.md",
      Buffer.from("# Notes\n\nOld version text."),
    ).expect(202);
    expect((await waitForStatus(agent, old.body.document.id)).status).toBe(
      "ready",
    );
    const oldStorageKey = await getFilePath(old.body.document.id);

    const newContents = Buffer.from("# Notes\n\nNew version text.");
    const replacement = await upload(agent, "notes.md", newContents).expect(
      202,
    );
    const ready = await waitForStatus(agent, replacement.body.document.id);
    expect(ready.status).toBe("ready");

    const documents = await pool.query(
      `SELECT version, status
       FROM documents
       WHERE user_id = $1 AND name = 'notes.md'`,
      [userId],
    );
    const chunks = await pool.query<{ content: string; page: number }>(
      "SELECT content, page FROM chunks WHERE user_id = $1",
      [userId],
    );
    expect(documents.rows).toEqual([{ version: 2, status: "ready" }]);
    expect(chunks.rows).toHaveLength(1);
    expect(chunks.rows[0]).toMatchObject({
      content: "# Notes\n\nNew version text.",
      page: 1,
    });
    expect(existsSync(join(uploadDirectory, oldStorageKey))).toBe(false);

    await upload(agent, "notes.md", newContents)
      .expect(409)
      .expect(({ body }) =>
        expect(body.error).toContain("same name and content"),
      );
  });

  it("hides another user's document, then deletes the owner's rows, chunks, and file", async () => {
    const app = createApp(createTestProvider(), 0.25, { uploadDirectory });
    const owner = createAgent(app);
    const otherUser = createAgent(app);
    await createUser(owner.userId);
    await createUser(otherUser.userId);
    const uploaded = await upload(
      owner.agent,
      "private.txt",
      Buffer.from("Private owner text."),
    ).expect(202);
    expect((await waitForStatus(owner.agent, uploaded.body.document.id)).status).toBe(
      "ready",
    );
    const storageKey = await getFilePath(uploaded.body.document.id);

    await otherUser.agent.get(`/documents/${uploaded.body.document.id}`).expect(404);
    await otherUser.agent
      .delete(`/documents/${uploaded.body.document.id}`)
      .expect(404);
    await pool
      .query("SELECT id FROM documents WHERE id = $1", [
        uploaded.body.document.id,
      ])
      .then(({ rowCount }) => expect(rowCount).toBe(1));

    await owner.agent
      .delete(`/documents/${uploaded.body.document.id}`)
      .expect(204);
    const remaining = await pool.query(
      `SELECT
         (SELECT count(*) FROM documents WHERE user_id = $1) AS documents,
         (SELECT count(*) FROM chunks WHERE user_id = $1) AS chunks`,
      [owner.userId],
    );
    expect(remaining.rows[0]).toEqual({ documents: "0", chunks: "0" });
    expect(existsSync(join(uploadDirectory, storageKey))).toBe(false);
  });

  it("rejects empty files, unsupported signatures, and files over 20 MB", async () => {
    const app = createApp(createTestProvider(), 0.25, { uploadDirectory });
    const { userId, agent } = createAgent(app);
    await createUser(userId);

    await upload(agent, "empty.txt", Buffer.alloc(0)).expect(400);
    await upload(agent, "not-a-pdf.pdf", Buffer.from("not a PDF")).expect(400);
    await upload(
      agent,
      "text-disguised-as-pdf.pdf",
      Buffer.from("This is text, not a PDF."),
    ).expect(400);
    await upload(
      agent,
      "pdf-disguised-as-markdown.md",
      createPdf([
        textPage([{ text: "This is a PDF file.", x: 50, y: 740 }]),
      ]),
    ).expect(400);
    await upload(
      agent,
      "too-large.txt",
      Buffer.alloc(maxUploadBytes + 1, 0x61),
    ).expect(413);
  });

  it("marks scanned PDFs and PDFs over 300 pages failed with clear messages", async () => {
    const app = createApp(createTestProvider(), 0.25, { uploadDirectory });
    const { userId, agent } = createAgent(app);
    await createUser(userId);

    const scanned = await upload(
      agent,
      "scanned.pdf",
      createPdf(["q 50 50 200 200 re f Q"]),
    ).expect(202);
    const scannedStatus = await waitForStatus(agent, scanned.body.document.id);
    expect(scannedStatus.status).toBe("failed");
    expect(scannedStatus.errorMessage).toBe(
      "This looks like a scanned PDF; scanned files are not supported yet",
    );

    const oversizedPdf = createPdf(
      Array.from({ length: 301 }, (_, index) =>
        textPage([{ text: `Page ${index + 1}`, x: 50, y: 740 }]),
      ),
    );
    const oversized = await upload(
      agent,
      "too-many-pages.pdf",
      oversizedPdf,
    ).expect(202);
    const oversizedStatus = await waitForStatus(
      agent,
      oversized.body.document.id,
    );
    expect(oversizedStatus.status).toBe("failed");
    expect(oversizedStatus.errorMessage).toContain("maximum is 300");
  });

  it("never splits a Markdown table row when creating a page chunk", () => {
    const largeRow = `| ${"cell ".repeat(20)} | value |`;
    const chunks = chunkPageText(
      `Introductory paragraph.\n${largeRow}\n| next | row |`,
      40,
    );
    expect(chunks).toContain(largeRow);
  });

  it("uses roughly 800-character chunks with overlapping sentence context", () => {
    const sentence =
      "This sentence is a stable sentence boundary and carries useful context for retrieval. ";
    const chunks = chunkPageText(sentence.repeat(24));

    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk) => chunk.length <= 800)).toBe(true);
    const lastSentence = chunks[0].slice(
      chunks[0].lastIndexOf("This sentence is a stable sentence boundary"),
    );
    expect(chunks[1].startsWith(lastSentence)).toBe(true);
  });

  it("retries failed embedding batches before marking a document ready", async () => {
    const provider = createTestProvider();
    const embedMany = vi
      .fn<NonNullable<AiProvider["embedMany"]>>()
      .mockRejectedValueOnce(new Error("temporary provider failure"))
      .mockImplementation(async (texts) => texts.map(() => embedding));
    const app = createApp(
      { ...provider, embedMany },
      0.25,
      { uploadDirectory },
    );
    const { userId, agent } = createAgent(app);
    await createUser(userId);

    const uploaded = await upload(
      agent,
      "retry.txt",
      Buffer.from("Retry the embedding batch after a temporary failure."),
    ).expect(202);
    const finished = await waitForStatus(agent, uploaded.body.document.id);

    expect(finished.status).toBe("ready");
    expect(embedMany).toHaveBeenCalledTimes(2);
  });
});
