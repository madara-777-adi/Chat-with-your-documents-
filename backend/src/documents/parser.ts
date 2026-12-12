import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

export const maxPdfPages = 300;
const minReadablePageCharacters = 10;
const scannedPdfMessage =
  "This looks like a scanned PDF; scanned files are not supported yet";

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

    const extractedPages: Array<{
      page: number;
      text: string;
      items: PositionedItem[];
    }> = [];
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
      const text = items.map(({ text: itemText }) => itemText).join("");
      page.cleanup();
      extractedPages.push({ page: pageNumber, text, items });
    }

    if (extractedPages.every(({ text }) => text.trim().length === 0)) {
      throw new DocumentProcessingError(scannedPdfMessage);
    }

    const unreadablePage = extractedPages.find(
      ({ text }) =>
        text.replace(/\s/g, "").length < minReadablePageCharacters,
    );
    if (unreadablePage) {
      throw new DocumentProcessingError(
        `PDF page ${unreadablePage.page} has almost no extractable text and is unreadable.`,
      );
    }

    return extractedPages.map(({ page, items }) => ({
      page,
      content: renderPageText(items),
    }));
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
  maxCharacters = 800,
  overlapCharacters = 100,
): string[] {
  if (maxCharacters < 1 || overlapCharacters < 0) {
    throw new Error("Chunk size must be positive and overlap cannot be negative.");
  }

  const units: Array<{
    text: string;
    separator: string;
    tableRow: boolean;
  }> = [];
  const addProse = (paragraph: string, separator: string) => {
    const sentences = paragraph.trim().split(/(?<=[.!?])\s+/);
    let first = true;
    for (const sentence of sentences) {
      let remainder = sentence.trim();
      while (remainder.length > maxCharacters) {
        let splitAt = remainder.lastIndexOf(" ", maxCharacters);
        if (splitAt < Math.floor(maxCharacters / 2)) {
          splitAt = maxCharacters;
        }
        units.push({
          text: remainder.slice(0, splitAt).trim(),
          separator: first ? separator : " ",
          tableRow: false,
        });
        first = false;
        remainder = remainder.slice(splitAt).trimStart();
      }
      if (remainder) {
        units.push({
          text: remainder,
          separator: first ? separator : " ",
          tableRow: false,
        });
        first = false;
      }
    }
  };

  let paragraphSeparator = "";
  for (const paragraph of text.split(/\n\s*\n/)) {
    const lines = paragraph.split("\n");
    let proseLines: string[] = [];
    let nextSeparator = paragraphSeparator;
    const flushProse = () => {
      if (proseLines.length > 0) {
        addProse(proseLines.join(" "), nextSeparator);
        proseLines = [];
        nextSeparator = "\n";
      }
    };
    for (const line of lines) {
      if (/^\s*\|.*\|\s*$/.test(line)) {
        flushProse();
        units.push({
          text: line.trim(),
          separator: nextSeparator,
          tableRow: true,
        });
        nextSeparator = "\n";
      } else {
        proseLines.push(line);
      }
    }
    flushProse();
    paragraphSeparator = "\n\n";
  }

  const render = (
    chunkUnits: Array<{ text: string; separator: string; tableRow: boolean }>,
  ) =>
    chunkUnits
      .map((unit, index) => `${index === 0 ? "" : unit.separator}${unit.text}`)
      .join("")
      .trim();
  const chunks: string[] = [];
  let current: typeof units = [];
  let currentLength = 0;
  const flush = () => {
    const chunk = render(current);
    if (chunk) {
      chunks.push(chunk);
    }
    current = [];
    currentLength = 0;
  };
  const getOverlap = () => {
    const last = current.at(-1);
    if (!last || overlapCharacters === 0) {
      return null;
    }
    if (last.tableRow) {
      return last.text.length <= overlapCharacters
        ? { text: last.text, tableRow: true }
        : null;
    }
    const tail = last.text.slice(-overlapCharacters);
    const words = tail.trimStart();
    const firstSpace = words.indexOf(" ");
    const text =
      last.text.length <= overlapCharacters || firstSpace <= 0
        ? words
        : words.slice(firstSpace + 1);
    return text ? { text, tableRow: false } : null;
  };

  for (const unit of units) {
    const separator = current.length ? unit.separator : "";
    const addedLength = separator.length + unit.text.length;
    if (current.length > 0 && currentLength + addedLength > maxCharacters) {
      const overlap = getOverlap();
      flush();
      if (overlap) {
        current.push({ ...overlap, separator: "" });
        currentLength = overlap.text.length;
      }
    }

    const nextSeparator = current.length ? unit.separator : "";
    if (
      current.length > 0 &&
      currentLength + nextSeparator.length + unit.text.length > maxCharacters
    ) {
      current = [];
      currentLength = 0;
    }
    current.push({
      ...unit,
      separator: current.length ? unit.separator : "",
    });
    currentLength +=
      (current.length > 1 ? unit.separator.length : 0) + unit.text.length;

    if (unit.tableRow && unit.text.length > maxCharacters) {
      flush();
    }
  }
  flush();
  return chunks;
}
