import type { ReactNode } from "react";
import { t } from "@/i18n";

function inline(text: string) {
  return text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g).map((part, i) => {
    if (i % 2 === 0) return part;
    return part.startsWith("`") ? (
      <code className="rounded bg-sheet px-0.5 text-small" key={i}>
        {part.slice(1, -1)}
      </code>
    ) : (
      <strong key={i}>{part.slice(2, -2)}</strong>
    );
  });
}

function cells(line: string) {
  const row = line.trim();
  return row.startsWith("|") && row.endsWith("|")
    ? row
        .slice(1, -1)
        .split("|")
        .map((s) => s.trim())
    : [];
}

export function AnswerText({ text }: { text: string }) {
  const lines = text.split(/\r?\n/);
  const blocks: ReactNode[] = [];
  let start = 0;
  function paragraph(end: number) {
    const words = lines.slice(start, end).join("\n").trim();
    if (words)
      blocks.push(
        <p key={start} className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere]">
          {inline(words)}
        </p>,
      );
  }
  for (let i = 0; i + 2 < lines.length; i++) {
    const head = cells(lines[i]);
    if (head.length < 2) continue;
    const rule = cells(lines[i + 1]);
    if (rule.length !== head.length || !rule.every((v) => /^:?-+:?$/.test(v))) continue;
    let j = i + 2;
    const rows: string[][] = [];
    for (; j < lines.length; j++) {
      const row = cells(lines[j]);
      if (row.length !== head.length) break;
      rows.push(row);
    }
    if (!rows.length) continue;
    paragraph(i);
    const table = (
      <div key={i} className="max-h-64 overflow-auto text-small">
        <table className="w-full text-left tabular-nums">
          <thead className="sticky top-0 bg-sheet">
            <tr>
              {head.map((cell, n) => (
                <th scope="col" className="p-1" key={n}>
                  {inline(cell)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => (
              <tr key={r} className="border-t border-line">
                {row.map((cell, n) => (
                  <td key={n} className="px-1 py-0.5 whitespace-nowrap">
                    {inline(cell)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
    blocks.push(
      rows.length > 5 ? (
        <details key={i} className="min-w-0">
          <summary className="cursor-pointer text-small font-medium text-action">
            {t("chat.rows", { n: rows.length })}
          </summary>
          {table}
        </details>
      ) : (
        table
      ),
    );
    start = j;
    i = j - 1;
  }
  paragraph(lines.length);
  return <>{blocks}</>;
}
