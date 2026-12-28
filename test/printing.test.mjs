import assert from "node:assert/strict";
import { test } from "node:test";
import { PDFDocument, PDFArray, decodePDFRawStream } from "pdf-lib";
import { buildEscPos } from "../dist/escpos.js";
import { buildPdf } from "../dist/pdf.js";
import { print } from "../dist/index.js";

test("Epson hardware controls are opt-in and do not change generic Beep", () => {
  const cases = [
    ["ImpactMode", "normal", [27, 33, 0]],
    ["ImpactMode", "tall", [27, 33, 16]],
    ["ImpactMode", "small", [27, 33, 1]],
    ["Ribbon", true, [27, 114, 1]],
    ["Ribbon", false, [27, 114, 0]],
    ["DefaultLineHeight", undefined, [27, 50]],
    ["EpsonBeep", undefined, [27, 66, 1, 1]],
    ["EpsonBeep", { times: 2, duration: 3 }, [27, 66, 2, 3]],
    ["EpsonBeep", { times: -1, duration: 11 }, [27, 66, 1, 9]],
    ["Beep", undefined, [27, 40, 65, 5, 0, 97, 1, 5]],
    ["LetterSpacing", 0, [27, 32, 0]],
    ["LetterSpacing", 2, [27, 32, 2]],
    ["LetterSpacing", 256, [27, 32, 255]],
    ["ResetStyle", undefined, [27, 64]],
  ];
  for (const [type, value, bytes] of cases) {
    assert.deepEqual([...buildEscPos([{ type, value }])], bytes, type);
  }
});

test("column emphasis preserves padding, multiline alignment and the parent style", () => {
  const on = "\x1bE\x01", off = "\x1bE\x00";
  const bytes = buildEscPos([
    { type: "Bold", value: true },
    { type: "MultiColumn", value: { gap: 0, columns: [
      { text: "ABCDEF", width: 4, align: "center", bold: false },
      { text: "5\n60", width: 3, align: "right" },
    ] } },
    { type: "Text", value: "still bold" },
    { type: "ResetStyle" },
    { type: "MultiColumn", value: { columns: [
      { text: "Qty", width: 4, bold: true }, { text: "1", width: 1 },
    ] } },
  ]);
  assert.equal(Buffer.from(bytes).toString("latin1"),
    `${on}${off}ABCD${on}  5\n${off} EF ${on} 60\nstill bold\n\x1b@${on}Qty ${off}  1\n`);
});

// Inspect the actual PDF text operators rather than counting blank pages.
async function pages(sections, options) {
  const doc = await PDFDocument.load(await buildPdf(sections, options));
  return doc.getPages().map(page => {
    const streams = page.node.Contents();
    const refs = streams instanceof PDFArray ? streams.asArray() : [streams];
    const source = refs.map(ref => Buffer.from(decodePDFRawStream(doc.context.lookup(ref)).decode()).toString()).join("\n");
    return [...source.matchAll(/<([\da-f]+)> Tj/gi)].map(m => Buffer.from(m[1], "hex").toString());
  });
}

test("long tables repeat headers without dropping, reordering or duplicating rows", async () => {
  const ids = Array.from({ length: 150 }, (_, i) => `row-${i}`);
  for (const pageSize of ["A4", "Letter"]) {
    const result = await pages([
      { type: "Table", value: { header: ["Item"], rows: ids.map(id => [id]), borderAll: true } },
      { type: "Text", value: "Total" },
    ], { pageSize });
    assert.ok(result.length >= 3);
    for (const page of result) assert.equal(page[0], "Item");
    assert.deepEqual(result.flat().filter(t => t !== "Item"), [...ids, "Total"]);
  }
});

test("a long Text or MultiColumn section can span pages", async () => {
  const lines = Array.from({ length: 100 }, (_, i) => `line-${i}`);
  const text = lines.join("\n");
  for (const row of [
    { type: "Text", value: text },
    { type: "MultiColumn", value: { columns: [{ text, bold: true }, { text: "once" }] } },
  ]) {
    const output = await pages([row]);
    assert.ok(output.length > 1);
    assert.deepEqual(output.flat().filter(t => t !== "once"), lines);
    if (row.type === "MultiColumn") assert.equal(output.flat().filter(t => t === "once").length, 1);
  }
});

test("images move to a fresh page when there is insufficient space", async () => {
  const base64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const result = await pages([
    { type: "Text", value: "Before" }, { type: "Feed", value: 48 },
    { type: "Image", value: { mimeType: "image/png", base64, displayWidth: 180 } },
    { type: "Text", value: "After" },
  ]);
  assert.deepEqual(result, [["Before"], ["After"]]);
});

test("the public API preserves PDF rendering errors", async () => {
  await assert.rejects(print("network", "127.0.0.1", [], { format: "a4", margins: 500 }), /margins/);
});

test("a heading stays with a wrapped first row that fits on the next page", async () => {
  const result = await pages([
    { type: "Text", value: "Before" }, { type: "Feed", value: 51 },
    { type: "Table", value: { header: ["Item"], rows: [["first\nsecond"]] } },
  ]);
  assert.deepEqual(result, [["Before"], ["Item", "first", "second"]]);
});
