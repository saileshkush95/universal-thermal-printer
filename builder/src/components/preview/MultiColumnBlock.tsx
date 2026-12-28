import { columnLines } from "../../../../src/escpos";
import type { TextLine } from "./utils";

export function MultiColumnBlock({ line }: { line: TextLine }) {
  const { cols, gap } = line.mc!;
  const cells = cols.map(columnLines);
  const height = cells.reduce((n, lines) => Math.max(n, lines.length), 0);
  return (
    <div className="whitespace-pre" style={{
      textAlign: line.center ? "center" : line.right ? "right" : "left",
      color: line.red ? "#b91c1c" : undefined,
      letterSpacing: line.ls,
      fontSize: (line.font === "B" ? 10 : 11) * line.size,
      lineHeight: (line.tall ? 3 : 1.5) * ((line.lh || 30) / 30),
    }}>
      {Array.from({ length: height }, (_, i) => (
        <div key={i} style={{ transform: line.tall ? "scaleY(2)" : undefined }}>
          {cols.map((col, j) => (
            <span key={j} style={{ fontWeight: (col.bold ?? line.bold) ? 700 : 400 }}>
              {j > 0 && " ".repeat(Math.max(0, gap))}
              {cells[j][i] ?? " ".repeat(cells[j][0].length)}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}
