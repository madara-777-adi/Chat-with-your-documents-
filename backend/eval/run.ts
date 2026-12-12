import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { rm, writeFile } from "node:fs/promises";
import { geminiProvider } from "../src/ai/gemini.js";
import { retrieveRelevantChunks } from "../src/chat/service.js";
import { pool } from "../src/db/pool.js";
import { runMigrations } from "../src/db/migrations.js";
import { vectorLiteral } from "../src/ai/provider.js";

const fixturePages = [
  "Support is available Monday through Friday from 9:00 AM to 5:00 PM.",
  "Refund requests must be submitted within 30 days of purchase.",
  "The standard plan includes 10 projects.",
  "Service status is published at status.example.com.",
  "To export an archive, open Settings and choose Export.",
];

const evaluations = [
  { question: "When is customer support available?", expectedPage: 1 },
  { question: "How soon must I request a refund?", expectedPage: 2 },
  { question: "How many projects come with the standard plan?", expectedPage: 3 },
  { question: "Where do I check whether the service is working?", expectedPage: 4 },
  { question: "How can I download an archive of my data?", expectedPage: 5 },
];

function escapePdfText(text: string): string {
  return text.replaceAll("\\", "\\\\").replaceAll("(", "\\(").replaceAll(")", "\\)");
}

function createPdf(pages: string[]): Buffer {
  const firstPageId = 3;
  const fontId = firstPageId + pages.length * 2;
  const objects = new Map<number, string>();
  const pageIds = pages.map((_, index) => firstPageId + index * 2);
  objects.set(1, "<< /Type /Catalog /Pages 2 0 R >>");
  objects.set(
    2,
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`,
  );
  objects.set(fontId, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");

  pages.forEach((text, index) => {
    const pageId = pageIds[index];
    const contentId = pageId + 1;
    const stream = `BT /F1 12 Tf 50 740 Td (${escapePdfText(text)}) Tj ET`;
    objects.set(
      pageId,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    objects.set(
      contentId,
      `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
    );
  });

  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (let id = 1; id <= fontId; id += 1) {
    offsets[id] = Buffer.byteLength(pdf);
    pdf += `${id} 0 obj\n${objects.get(id)}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${fontId + 1}\n0000000000 65535 f \n`;
  for (let id = 1; id <= fontId; id += 1) {
    pdf += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${fontId + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, "ascii");
}

async function run(): Promise<void> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY must be configured to run the eval.");
  }

  const userId = randomUUID();
  const pdfPath = join(tmpdir(), `chat-citations-eval-${userId}.pdf`);
  let userCreated = false;

  try {
    await runMigrations(pool);
    await writeFile(pdfPath, createPdf(fixturePages));
    await pool.query(
      "INSERT INTO users (id, email, password_hash) VALUES ($1, $2, $3)",
      [userId, `eval-${userId}@example.test`, "eval-only"],
    );
    userCreated = true;
    const documentResult = await pool.query<{ id: string }>(
      `INSERT INTO documents (user_id, name, version, status)
       VALUES ($1, 'retrieval-eval-fixture.pdf', 1, 'ready')
       RETURNING id`,
      [userId],
    );
    const documentId = documentResult.rows[0].id;

    for (const [index, pageText] of fixturePages.entries()) {
      const embedding = vectorLiteral(await geminiProvider.embed(pageText));
      await pool.query(
        `INSERT INTO chunks (user_id, document_id, page, content, embedding)
         VALUES ($1, $2, $3, $4, $5::vector)`,
        [userId, documentId, index + 1, pageText, embedding],
      );
    }

    let hits = 0;
    console.log(`Fixture PDF: ${pdfPath}`);
    for (const evaluation of evaluations) {
      const retrieved = await retrieveRelevantChunks(
        pool,
        geminiProvider,
        userId,
        evaluation.question,
      );
      const matchedPage = retrieved.find(
        (chunk) => chunk.page === evaluation.expectedPage,
      );
      const result = matchedPage ? "HIT" : "MISS";
      if (matchedPage) {
        hits += 1;
      }
      console.log(
        `${result} expected page ${evaluation.expectedPage}; retrieved ${retrieved.map(({ page }) => page).join(",") || "none"} — ${evaluation.question}`,
      );
    }
    console.log(`Evaluation: ${hits}/${evaluations.length} hits`);
    if (hits !== evaluations.length) {
      process.exitCode = 1;
    }
  } finally {
    if (userCreated) {
      await pool.query("DELETE FROM users WHERE id = $1", [userId]);
    }
    await rm(pdfPath, { force: true });
    await pool.end();
  }
}

run().catch((error: unknown) => {
  console.error("Retrieval evaluation failed:", error);
  process.exitCode = 1;
});
