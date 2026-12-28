import type { PDFFont } from "pdf-lib";
import type { PrintColumn, PrintSection } from "./escpos.js";

export interface PdfOptions {
  pageSize?: "A4" | "Letter";
  margins?: number;
  fontSize?: number;
  title?: string;
}

async function loadPdfLib() {
  try {
    // Keep the optional peer out of thermal-only bundles.
    const name = "pdf-lib";
    return await import(/* @vite-ignore */ name) as typeof import("pdf-lib");
  } catch (cause) {
    const code = (cause as { code?: string })?.code;
    if ((code === "ERR_MODULE_NOT_FOUND" || code === "MODULE_NOT_FOUND") &&
        cause instanceof Error && /['"]pdf-lib['"]/.test(cause.message)) {
      throw Object.assign(new Error("A4/PDF printing requires pdf-lib. Install it with: npm install pdf-lib"), { cause });
    }
    throw cause;
  }
}

function wrapText(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    let line = "";
    for (const word of paragraph.split(" ")) {
      const candidate = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= width) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      line = "";
      // An unbroken identifier can be wider than a column by itself.
      for (const char of word) {
        if (line && font.widthOfTextAtSize(line + char, size) > width) {
          lines.push(line);
          line = "";
        }
        line += char;
      }
    }
    lines.push(line);
  }
  return lines;
}

export async function buildPdf(sections: PrintSection[], options: PdfOptions = {}, pdfLib?: typeof import("pdf-lib")): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb, PageSizes } = pdfLib ?? await loadPdfLib();
  const doc = await PDFDocument.create();
  const [pw, ph] = options.pageSize === "Letter" ? PageSizes.Letter : PageSizes.A4;
  const margin = options.margins ?? 40;
  const baseSize = options.fontSize ?? 10;
  const width = pw - 2 * margin;
  const height = ph - 2 * margin;
  if (!(margin >= 0 && width > 0 && baseSize > 0 && height >= baseSize * 1.4)) {
    throw new RangeError("Page margins and font size must leave room for a line of text");
  }
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const heavy = await doc.embedFont(StandardFonts.HelveticaBold);
  const black = rgb(0, 0, 0);
  const gray = rgb(0.7, 0.7, 0.7);
  let page = doc.addPage([pw, ph]);
  let y = ph - margin;
  let size = baseSize;
  let bold = false;
  let align = "left";

  function nextPage() {
    page = doc.addPage([pw, ph]);
    y = ph - margin;
  }

  function ensureSpace(points: number) {
    if (points > height) throw new RangeError("Content is taller than the printable page");
    if (y - points < margin) nextPage();
  }

  function draw(text: string, font: PDFFont, x: number, available: number, alignment: string) {
    if (!text) return;
    const measured = font.widthOfTextAtSize(text, size);
    const free = Math.max(0, available - measured);
    const offset = alignment === "right" ? free : alignment === "center" ? free / 2 : 0;
    page.drawText(text, {
      x: x + offset, y: y - size, font, color: black,
      size: measured > available ? size * available / measured : size,
    });
  }

  function write(text: string) {
    const font = bold ? heavy : regular;
    for (const line of wrapText(text, font, size, width)) {
      ensureSpace(size * 1.4);
      draw(line, font, margin, width, align);
      y -= size * 1.4;
    }
  }

  function rule() {
    page.drawLine({ start: { x: margin, y }, end: { x: pw - margin, y }, thickness: 0.5, color: gray });
  }

  // Measure all cells first. Advance the page cursor once per visual line,
  // so a page break in one cell never overwrites or separates its neighbours.
  function grid(rows: PrintColumn[][], gap: number, header?: PrintColumn[], separator = false, borders = false) {
    const step = size * 1.4;
    if (step > height) throw new RangeError("Font size exceeds printable page height");
    function measure(cells: PrintColumn[]) {
      const weights = cells.map(cell => Math.max(1, cell.width ?? 1));
      const total = weights.reduce((sum, weight) => sum + weight, 0);
      const space = Math.min(Math.max(0, gap), width / (2 * cells.length));
      let x = margin;
      return cells.map((cell, i) => {
        const available = (width - space * (cells.length - 1)) * weights[i] / total;
        const font = (cell.bold ?? bold) ? heavy : regular;
        const lines = wrapText(cell.text ?? "", font, size, available);
        const result = { x, available, font, lines, alignment: cell.align ?? "left" };
        x += available + space;
        return result;
      });
    }
    const headings = header && measure(header);
    const length = (row: ReturnType<typeof measure>) => row.reduce((n, c) => Math.max(n, c.lines.length), 0);
    const headerHeight = headings ? length(headings) * step : 0;
    const repeat = headerHeight + step <= height;
    function paint(row: ReturnType<typeof measure>, isHeader = false) {
      const count = length(row);
      const pageCapacity = height - (!isHeader && repeat ? headerHeight : 0);
      const keepTogether = count * step <= pageCapacity;
      for (let i = 0; i < count; i++) {
        const required = i === 0 && keepTogether ? count * step : step;
        if (y - required < margin) {
          nextPage();
          if (!isHeader && repeat && headings) paint(headings, true);
        }
        if (borders && i === 0) rule();
        for (const cell of row) draw(cell.lines[i] ?? "", cell.font, cell.x, cell.available, cell.alignment);
        y -= step;
      }
      if (isHeader && separator && !borders) rule();
    }
    const first = rows.length ? measure(rows[0]) : undefined;
    if (headings) {
      if (repeat && first) {
        const firstHeight = length(first) * step;
        ensureSpace(headerHeight + (headerHeight + firstHeight <= height ? firstHeight : step));
      }
      paint(headings, true);
    }
    if (first) paint(first);
    for (let i = 1; i < rows.length; i++) paint(measure(rows[i]));
    if (borders) rule();
    y -= step;
  }

  if (options.title) {
    size = 16;
    bold = true;
    align = "center";
    write(options.title);
    size = baseSize;
    bold = false;
    align = "left";
    y -= 8;
  }
  for (const { type, value } of sections) {
    switch (type) {
      case "ResetStyle":
        bold = false;
        align = "left";
        size = baseSize;
        break;
      case "Text": write(value ?? ""); break;
      case "Align": align = value; break;
      case "Size": size = baseSize * Math.min(8, Math.max(1, value?.width || 1, value?.height || 1)); break;
      case "Bold": bold = !!value; break;
      case "Feed": case "FeedDots":
        y -= Math.min(255, Math.max(1, value || 1)) * size * 1.4 / (type === "FeedDots" ? 8 : 1);
        break;
      case "LineHeight": size = Math.max(4, Math.min(255, value || 30) / 3); break;
      case "DefaultLineHeight": size = baseSize; break;
      case "Line":
        ensureSpace(size * 0.7);
        y -= size * 0.35;
        rule();
        y -= size * 0.35;
        break;
      case "Table": {
        const header: string[] = value?.header ?? [];
        const rows: string[][] = value?.rows ?? [];
        const count = rows.reduce((max, row) => Math.max(max, row.length), header.length);
        if (!count) break;
        const cells = (row: string[], heading = false): PrintColumn[] => Array.from({ length: count }, (_, i) => ({
          text: row[i] ?? "", width: value.columnWidths?.[i], align: value.align?.[i],
          bold: heading && value.headerBold !== false ? true : bold,
        }));
        const separator = value.separator !== "none";
        grid(rows.map(row => cells(row)), value.gap ?? 1, header.length ? cells(header, true) : undefined,
          separator, separator && value.borderAll === true);
        break;
      }
      case "MultiColumn":
        if (value?.columns?.length) grid([value.columns], value.gap ?? 2);
        break;
      case "Image": {
        if (!value?.base64) break;
        const data = value.base64.split(",").pop();
        const image = value.mimeType?.includes("png") ? await doc.embedPng(data)
          : /jpe?g/.test(value.mimeType) ? await doc.embedJpg(data) : undefined;
        if (!image) break;
        const w = Math.min(width, Math.max(1, parseInt(value.displayWidth) || width), height * image.width / image.height);
        const h = Math.min(height, w * image.height / image.width);
        ensureSpace(h);
        const x = align === "center" ? (pw - w) / 2 : align === "right" ? pw - margin - w : margin;
        page.drawImage(image, { x, y: y - h, width: w, height: h });
        y -= h + size * 0.7;
        break;
      }
    }
  }
  return doc.save();
}
