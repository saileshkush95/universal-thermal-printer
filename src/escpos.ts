export interface PrintSection {
  type: string;
  value?: any;
}

export interface PrintColumn {
  text: string;
  width?: number;
  align?: "left" | "center" | "right";
  /** Omit to inherit the current Bold setting. */
  bold?: boolean;
}

export type PrinterControl =
  | { type: "ImpactMode"; value: "normal" | "tall" | "small" }
  | { type: "Ribbon"; value: boolean }
  | { type: "DefaultLineHeight" }
  | { type: "LetterSpacing"; value: number }
  | { type: "EpsonBeep"; value?: { times?: number; duration?: number } };

function integer(value: number, min: number, max: number): number {
  return Number.isFinite(value) ? Math.max(min, Math.min(max, Math.trunc(value))) : min;
}

// Compute padding before adding printer commands. The builder uses the same rows.
export function columnLines(column: PrintColumn): string[] {
  const width = integer(column.width ?? 10, 1, 65535);
  const result: string[] = [];
  for (const line of (column.text ?? "").split(/\r?\n/)) {
    for (let i = 0; i < line.length || i === 0; i += width) {
      const part = line.slice(i, i + width);
      const spare = width - part.length;
      const left = column.align === "right" ? spare : column.align === "center" ? Math.floor(spare / 2) : 0;
      result.push(" ".repeat(left) + part + " ".repeat(spare - left));
    }
  }
  return result;
}

export function buildEscPos(sections: PrintSection[]): Uint8Array {
  const parts: Uint8Array[] = [];
  let bold = false;
  const emphasis = (on: boolean) => parts.push(new Uint8Array([0x1b, 0x45, on ? 1 : 0]));

  for (const section of sections) {
    switch (section.type) {
      case "Init":
      case "ResetStyle":
        bold = false;
        parts.push(new Uint8Array([0x1b, 0x40]));
        break;

      case "Text":
        parts.push(new Uint8Array([...(section.value || "").split("").map((c: string) => c.charCodeAt(0)), 0x0a]));
        break;

      case "Align": {
        const val = section.value === "center" ? 0x01 : section.value === "right" ? 0x02 : 0x00;
        parts.push(new Uint8Array([0x1b, 0x61, val]));
        break;
      }

      case "Size": {
        const w = Math.min(Math.max(section.value?.width || 1, 1), 8);
        const h = Math.min(Math.max(section.value?.height || 1, 1), 8);
        const cmd = ((h - 1) & 0x07) | (((w - 1) & 0x07) << 4);
        parts.push(new Uint8Array([0x1d, 0x21, cmd]));
        break;
      }

      case "Bold":
        bold = !!section.value;
        emphasis(bold);
        break;

      case "Underline":
        parts.push(new Uint8Array(section.value ? [0x1b, 0x2d, 0x01] : [0x1b, 0x2d, 0x00]));
        break;

      case "Italic":
        parts.push(new Uint8Array(section.value ? [0x1b, 0x34] : [0x1b, 0x35]));
        break;

      case "Invert":
        parts.push(new Uint8Array(section.value ? [0x1d, 0x42, 0x01] : [0x1d, 0x42, 0x00]));
        break;

      case "Font": {
        const val = section.value === "B" ? 0x01 : section.value === "C" ? 0x02 : 0x00;
        parts.push(new Uint8Array([0x1b, 0x4d, val]));
        break;
      }

      case "Rotate":
        parts.push(new Uint8Array(section.value ? [0x1b, 0x56, 0x01] : [0x1b, 0x56, 0x00]));
        break;

      case "UpsideDown":
        parts.push(new Uint8Array(section.value ? [0x1b, 0x7b, 0x01] : [0x1b, 0x7b, 0x00]));
        break;

      case "Feed": {
        const n = Math.min(Math.max(section.value || 1, 1), 255);
        parts.push(new Uint8Array([0x1b, 0x64, n]));
        break;
      }

      case "FeedDots": {
        const n = Math.min(Math.max(section.value || 1, 1), 255);
        parts.push(new Uint8Array([0x1b, 0x4a, n]));
        break;
      }

      case "Cut":
        parts.push(new Uint8Array(section.value === "partial" ? [0x1d, 0x56, 0x01] : [0x1d, 0x56, 0x00]));
        break;

      case "Line": {
        const ch = (section.value || "=").charCodeAt(0);
        parts.push(new Uint8Array(Array(48).fill(ch)));
        parts.push(new Uint8Array([0x0a]));
        break;
      }

      case "Drawer": {
        const pin = section.value || 2;
        const pulse = 50;
        if (pin === 5) {
          parts.push(new Uint8Array([0x1b, 0x70, 0x01, pulse, pulse]));
        } else {
          parts.push(new Uint8Array([0x1b, 0x70, 0x00, pulse, pulse]));
        }
        break;
      }

      case "ImpactMode":
        // ESC ! also resets emphasis when selecting the new print mode.
        bold = false;
        parts.push(new Uint8Array([0x1b, 0x21, section.value === "tall" ? 0x10 : section.value === "small" ? 1 : 0]));
        break;

      case "Ribbon":
        parts.push(new Uint8Array([0x1b, 0x72, section.value ? 1 : 0]));
        break;

      case "DefaultLineHeight":
        parts.push(new Uint8Array([0x1b, 0x32]));
        break;

      case "EpsonBeep": {
        const times = integer(section.value?.times ?? 1, 1, 9);
        const duration = integer(section.value?.duration ?? 1, 1, 9);
        parts.push(new Uint8Array([0x1b, 0x42, times, duration]));
        break;
      }

      case "Beep": {
        const times = Math.min(Math.max(section.value?.times || 1, 1), 9);
        const dur = Math.min(Math.max(section.value?.duration || 5, 1), 9);
        parts.push(new Uint8Array([0x1b, 0x28, 0x41, 0x05, 0x00, 0x61, times, dur]));
        break;
      }

      case "Barcode": {
        const barcodeData = section.value?.data || "";
        const barcodeType = section.value?.barcode_type || "CODE128";
        const height = section.value?.height || 100;
        const width = Math.min(Math.max(section.value?.width || 3, 2), 6);
        const typeMap: Record<string, number> = {
          "UPC-A": 65, "UPC-E": 66, "EAN13": 67, "EAN8": 68,
          "CODE39": 69, "ITF": 70, "CODABAR": 71, "CODE93": 72, "CODE128": 73,
        };
        const typeByte = typeMap[barcodeType] || 73;
        const bytes = new TextEncoder().encode(barcodeData);
        const len = Math.min(bytes.length, 255);

        parts.push(new Uint8Array([0x1d, 0x68, height]));
        parts.push(new Uint8Array([0x1d, 0x77, width]));
        parts.push(new Uint8Array([0x1d, 0x48, 0x02]));
        parts.push(new Uint8Array([0x1d, 0x6b, typeByte, len]));
        parts.push(new Uint8Array(bytes.slice(0, len)));
        parts.push(new Uint8Array([0x0a]));
        break;
      }

      case "Qr": {
        const qrData = section.value?.data || "";
        const size = Math.min(Math.max(section.value?.size || 6, 1), 16);
        const ecMap: Record<string, number> = { L: 48, Q: 50, H: 51 };
        const ec = ecMap[section.value?.error_correction] || 49;
        const bytes = new TextEncoder().encode(qrData);
        const totalLen = bytes.length + 3;
        const pL = totalLen & 0xff;
        const pH = (totalLen >> 8) & 0xff;

        parts.push(new Uint8Array([0x1d, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00]));
        parts.push(new Uint8Array([0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, size]));
        parts.push(new Uint8Array([0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, ec]));
        parts.push(new Uint8Array([0x1d, 0x28, 0x6b, pL, pH, 0x31, 0x50, 0x30]));
        parts.push(new Uint8Array(bytes));
        parts.push(new Uint8Array([0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30]));
        parts.push(new Uint8Array([0x0a]));
        break;
      }

      case "Table": {
        const t = section.value || {};
        const headers: string[] = t.header || [];
        const rows: string[][] = t.rows || [];
        const sep = t.separator === "none" ? "" : t.separator === "double" ? "=" : t.separator === "custom" ? (t.customSeparator || "-") : "-";
        const headerBold = t.headerBold !== false;
        const borderAll = t.borderAll === true;
        const gap = t.gap ?? 1;

        if (headers.length === 0 && rows.length === 0) break;

        const colCount = Math.max(
          headers.length,
          ...rows.map((r: string[]) => r.length)
        );
        const colWidths: number[] = t.columnWidths
          ? t.columnWidths.slice(0, colCount)
          : Array(colCount).fill(0);

        for (let c = 0; c < colCount; c++) {
          if (!t.columnWidths) {
            if (headers[c]) colWidths[c] = Math.max(colWidths[c], headers[c].length);
            for (const row of rows) {
              if (row[c]) colWidths[c] = Math.max(colWidths[c], row[c].length);
            }
            colWidths[c] = Math.max(colWidths[c], 3);
          }
        }

        function padCell(text: string, width: number): string {
          return (text ?? "").padEnd(width, " ");
        }

        const totalWidth = colWidths.reduce((a: number, b: number) => a + b + gap, 0) - gap;
        const maxWidth = 48;
        if (totalWidth > maxWidth) {
          const availGap = (colWidths.length - 1) * gap;
          const scale = (maxWidth - availGap) / (totalWidth - availGap);
          for (let c = 0; c < colCount; c++) {
            colWidths[c] = Math.max(Math.floor(colWidths[c] * scale), 2);
          }
        }

        function renderRow(cells: string[], isHeader: boolean): void {
          if (borderAll && sep) {
            const borderParts = colWidths.map((w: number) => sep.repeat(w));
            parts.push(new Uint8Array([...borderParts.join(gap > 0 ? " ".repeat(gap) : "").split("").map((c: string) => c.charCodeAt(0)), 0x0a]));
          }
          const line = cells.map((cell, c) => padCell(cell, colWidths[c])).join(gap > 0 ? " ".repeat(gap) : "");
          if (isHeader && headerBold && !bold) emphasis(true);
          parts.push(new Uint8Array([...line.split("").map((c: string) => c.charCodeAt(0)), 0x0a]));
          if (isHeader && headerBold && !bold) emphasis(false);
          if (isHeader && sep) {
            const borderParts = colWidths.map((w: number) => sep.repeat(w));
            parts.push(new Uint8Array([...borderParts.join(gap > 0 ? " ".repeat(gap) : "").split("").map((c: string) => c.charCodeAt(0)), 0x0a]));
          }
        }

        if (headers.length > 0) {
          renderRow(headers, true);
        }
        for (const row of rows) {
          const padded: string[] = Array(colCount).fill("");
          for (let c = 0; c < colCount; c++) {
            padded[c] = row[c] ?? "";
          }
          renderRow(padded, false);
        }
        if (borderAll && sep) {
          const borderParts = colWidths.map((w: number) => sep.repeat(w));
          parts.push(new Uint8Array([...borderParts.join(gap > 0 ? " ".repeat(gap) : "").split("").map((c: string) => c.charCodeAt(0)), 0x0a]));
        }
        break;
      }

      case "MultiColumn": {
        const mc = section.value || {};
        const cols: PrintColumn[] = mc.columns || [];
        const gap = new Uint8Array(integer(mc.gap ?? 2, 0, 255)).fill(0x20);
        const cells = cols.map(columnLines);
        const height = cells.reduce((max, lines) => Math.max(max, lines.length), 0);
        for (let i = 0; i < height; i++) {
          cols.forEach((col, j) => {
            if (j) parts.push(gap);
            const cell = cells[j][i] ?? " ".repeat(cells[j][0].length);
            const useBold = col.bold ?? bold;
            if (useBold !== bold) emphasis(useBold);
            parts.push(Uint8Array.from(cell.split(""), c => c.charCodeAt(0)));
            if (useBold !== bold) emphasis(bold);
          });
          parts.push(new Uint8Array([0x0a]));
        }
        break;
      }

      case "Image": {
        const img = section.value || {};
        if (img.rasterData && img.bytesPerLine && img.height) {
          const m = img.algorithm ?? 0;
          const xL = img.bytesPerLine & 0xff;
          const xH = (img.bytesPerLine >> 8) & 0xff;
          const yL = img.height & 0xff;
          const yH = (img.height >> 8) & 0xff;
          parts.push(new Uint8Array([0x1d, 0x76, 0x30, m, xL, xH, yL, yH]));
          const binary = Uint8Array.from(atob(img.rasterData), (c) => c.charCodeAt(0));
          parts.push(binary);
          parts.push(new Uint8Array([0x0a]));
        }
        break;
      }

      case "CodePage":
        parts.push(new Uint8Array([0x1b, 0x74, section.value || 0]));
        break;

      case "LineHeight":
        parts.push(new Uint8Array([0x1b, 0x33, Math.min(Math.max(section.value || 30, 0), 255)]));
        break;

      case "LetterSpacing":
        parts.push(new Uint8Array([0x1b, 0x20, integer(section.value, 0, 255)]));
        break;
    }
  }

  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const result = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    result.set(p, offset);
    offset += p.length;
  }
  return result;
}
