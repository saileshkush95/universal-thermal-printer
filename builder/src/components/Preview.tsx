import { useEffect, useState } from "react";
import type { PrintSection, PaperFormat } from "../types";
import { buildLines } from "./preview/utils";
import { RenderLine } from "./preview/RenderLine";

interface Props { sections: PrintSection[]; format: PaperFormat }

function PdfPreview({ sections, format }: { sections: PrintSection[]; format: "A4" | "Letter" }) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    let next = "";
    const timer = setTimeout(async () => {
      try {
        const { buildPdf } = await import("../../../src/pdf");
        const bytes = await buildPdf(sections, { pageSize: format }, await import("pdf-lib"));
        if (!active) return;
        next = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "application/pdf" }));
        setError("");
        setUrl(next);
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : "PDF preview failed");
      }
    }, 200);
    return () => {
      active = false;
      clearTimeout(timer);
      if (next) URL.revokeObjectURL(next);
    };
  }, [sections, format]);
  if (error) return <p role="alert">{error}</p>;
  return url ? <iframe className="w-full h-[75vh]" title={`${format} preview`} src={url} /> : <p>Preparing PDF…</p>;
}

export function Preview({ sections, format }: Props) {
  if (format === "A4" || format === "Letter") return <PdfPreview sections={sections} format={format} />;
  const lines = buildLines(sections);
  const pw = format === "58mm" ? 280 : 384;
  const minH = 200;

  return (
    <div className="w-full max-w-[700px]">
      <div className="text-[10px] uppercase tracking-wider text-slate-400 dark:text-slate-500 mb-1 font-semibold text-center">Preview</div>
      <div className="bg-white text-black border border-slate-200 dark:border-slate-600 rounded-sm shadow-md mx-auto"
        style={{ width: pw, minHeight: minH, fontFamily: "'Courier New', Courier, monospace" }}>
        <div className="whitespace-pre-wrap break-all text-[11px] leading-relaxed p-3"
          style={{ minHeight: minH - 28 }}>
          {lines.map((l, i) => <RenderLine key={i} line={l} pw={pw} format={format} />)}
        </div>
        <div className="border-t border-dashed border-slate-300 dark:border-slate-600 mx-3 py-1 text-center text-[8px] tracking-wider text-slate-400 dark:text-slate-500 select-none">
          ~ tear here ~
        </div>
      </div>
      <div className="text-center text-[10px] text-slate-400 dark:text-slate-500 mt-1">{sections.length} sections · {pw}px</div>
    </div>
  );
}
