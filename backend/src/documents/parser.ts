import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

export const maxPdfPages = 300;

export type ParsedPage = {
  page: number;
  content: string;
};

type PdfTextItem = {
  str: string;
  transform: number[];
  width: number;
};

type PositionedItem = {
  text: string;
  x: number;
  y: number;
  width: number;
};

type TextCell = {
  x: number;
  text: string;
  endX: number;
};

type TextRow = {
  y: number;
  cells: TextCell[];
  separateNextCell?: boolean;
};

export class DocumentProcessingError extends Error {}

function isPdfTextItem(item: unknown): item is PdfTextItem {
  return (
    typeof item === "object" &&
    item !== null &&
    "str" in item &&
    typeof item.str === "string" &&
    "transform" in item &&
    Array.isArray(item.transform) &&
    item.transform.length >= 6 &&
    "width" in item &&
    typeof item.width === "number"
  );
}

function makeRows(items: PositionedItem[]): TextRow[] {
  const ordered = [...items].sort(
    (left, right) => right.y - left.y || left.x - right.x,
  );
  const rows: TextRow[] = [];

  for (const item of ordered) {
    let row = rows.at(-1);
    if (!row || Math.abs(row.y - item.y) > 3) {
      row = { y: item.y, cells: [] };
      rows.push(row);
    }

    if (!item.text.trim()) {
      if (item.width >= 18) {
        row.separateNextCell = true;
      }
      continue;
    }

    const previous = row.cells.at(-1);
    if (!previous || row.separateNextCell || item.x - previous.endX >= 18) {
      row.cells.push({ x: item.x, text: item.text, endX: item.x + item.width });
    } else {
      const gap = item.x > previous.endX + 1 ? " " : "";
      previous.text += `${gap}${item.text}`;
      previous.endX = Math.max(previous.endX, item.x + item.width);
    }
    row.separateNextCell = false;
  }

  return rows;
}

function tableRowsStartAtSameColumns(left: TextRow, right: TextRow): boolean {
  return (
    left.cells.length >= 2 &&
    left.cells.length === right.cells.length &&
    left.cells.every(
      (cell, index) => Math.abs(cell.x - right.cells[index].x) <= 16,
    )
  );
}

function renderPageText(items: PositionedItem[]): string {
  const rows = makeRows(items);
  const output: string[] = [];

  for (let index = 0; index < rows.length; ) {
    const current = rows[index];
    const next = rows[index + 1];
    if (
      next &&
      current.y - next.y <= 30 &&
      tableRowsStartAtSameColumns(current, next)
    ) {
      const table: TextRow[] = [current, next];
      index += 2;
      while (index < rows.length) {
        const previous = table.at(-1)!;
        const candidate = rows[index];
        if (
          previous.y - candidate.y > 30 ||
          !tableRowsStartAtSameColumns(previous, candidate)
        ) {
          break;
        }
        table.push(candidate);
        index += 1;
      }

      const header = table[0].cells.map(({ text }) => text.trim());
      output.push(`| ${header.map((cell) => cell.replaceAll("|", "\\|")).join(" | ")} |`);
      output.push(`| ${header.map(() => "---").join(" | ")} |`);
      for (const row of table.slice(1)) {
        output.push(
          `| ${row.cells
            .map(({ text }) => text.trim().replaceAll("|", "\\|"))
            .join(" | ")} |`,
        );
      }
      continue;
    }

    output.push(
      current.cells
        .map(({ text }) => text.trim())
        .filter(Boolean)
        .join(" "),
    );
    index += 1;
  }

  return output.join("\n").trim();
}

async function parsePdf(contents: Buffer): Promise<ParsedPage[]> {
  const loadingTask = getDocument({
    data: new Uint8Array(contents),
    useSystemFonts: true,
  });
  let document: Awaited<typeof loadingTask.promise>;
  try {
    document = await loadingTask.promise;
  } catch (error) {
    if (
      error instanceof Error &&
      (error.name === "PasswordException" || /password/i.test(error.message))
    ) {
      throw new DocumentProcessingError(
        "Password-protected PDF files are not supported.",
      );
    }
    throw new DocumentProcessingError("Unable to read this PDF file.");
  }

  try {
    if (document.numPages > maxPdfPages) {
      throw new DocumentProcessingError(
        `PDF has ${document.numPages} pages; the maximum is ${maxPdfPages}.`,
      );
    }

    const pages: ParsedPage[] = [];
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const textContent = await page.getTextContent();
      const items = textContent.items.flatMap((item) => {
        if (!isPdfTextItem(item)) {
          return [];
        }
        return [
          {
            text: item.str,
            x: item.transform[4],
            y: item.transform[5],
            width: item.width,
          },
        ];
      });
      const content = renderPageText(items);
      page.cleanup();
      if (!content) {
        throw new DocumentProcessingError(
          `PDF page ${pageNumber} contains no extractable text; scanned or image-only PDFs are not supported.`,
        );
      }
      pages.push({ page: pageNumber, content });
    }
    return pages;
  } finally {
    await loadingTask.destroy();
  }
}

export async function parseDocument(
  filename: string,
  contents: Buffer,
): Promise<ParsedPage[]> {
  if (contents.length === 0) {
    throw new DocumentProcessingError("The uploaded file is empty.");
  }

  const extension = filename.toLowerCase().split(".").at(-1);
  if (extension === "pdf") {
    return parsePdf(contents);
  }
  if (extension !== "txt" && extension !== "md") {
    throw new DocumentProcessingError("Only PDF, TXT, and MD files are supported.");
  }

  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(contents);
  } catch {
    throw new DocumentProcessingError(
      "Text and Markdown files must contain valid UTF-8 text.",
    );
  }
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)) {
    throw new DocumentProcessingError(
      "The uploaded text file contains binary data.",
    );
  }
  text = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
  if (!text) {
    throw new DocumentProcessingError("The uploaded file contains no text.");
  }
  return [{ page: 1, content: text }];
}

export function chunkPageText(
  text: string,
  maxCharacters = 1200,
): string[] {
  const chunks: string[] = [];
  let current = "";
  const flush = () => {
    if (current.trim()) {
      chunks.push(current.trim());
    }
    current = "";
  };
  const append = (line: string) => {
    if (!current) {
      current = line;
    } else if (current.length + line.length + 1 <= maxCharacters) {
      current += `\n${line}`;
    } else {
      flush();
      current = line;
    }
  };

  for (const line of text.split("\n")) {
    if (line.includes("|")) {
      if (current && current.length + line.length + 1 > maxCharacters) {
        flush();
      }
      append(line);
      if (line.length > maxCharacters) {
        flush();
      }
      continue;
    }

    let remainder = line;
    while (remainder.length > maxCharacters) {
      let splitAt = remainder.lastIndexOf(" ", maxCharacters);
      if (splitAt < Math.floor(maxCharacters / 2)) {
        splitAt = maxCharacters;
      }
      append(remainder.slice(0, splitAt));
      flush();
      remainder = remainder.slice(splitAt).trimStart();
    }
    append(remainder);
  }
  flush();
  return chunks;
}
