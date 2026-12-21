import { useEffect, useRef, useState } from "react";
import { t } from "@/i18n";
import type { tracePath } from "./trace";

type Rows = ReturnType<typeof tracePath>;

export function TracePath({
  rows,
  step,
  onVisit,
}: {
  rows: Rows;
  step?: string;
  onVisit: (ref: string) => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [showAll, setAll] = useState(false);
  const changed = rows.filter((s) => s.state === "changed" || s.state === "added");
  const measured = changed.filter((r) => r.state === "changed").length;
  const added = changed.length - measured;
  const unknown = rows.filter((s) => s.state === "unknown").length;
  const all = showAll || !changed.length;
  const visible = all
    ? rows
    : rows.filter((s) => s.ref === step || s.state === "changed" || s.state === "added");
  useEffect(() => {
    const bar = panel.current;
    const now = bar?.querySelector<HTMLElement>("[aria-current=true]");
    if (!bar || !now) return;
    const r = now.getBoundingClientRect(),
      b = bar.getBoundingClientRect();
    if (r.left < b.left || r.right > b.right)
      bar.scrollLeft += r.left - b.left + (r.width - b.width) / 2;
  }, [step, all]);
  if (!rows.length || !rows.some((s) => s.state !== "preview")) return null;
  return (
    <div className="mx-4 mb-2 flex min-w-0 shrink-0 items-center gap-2 max-[650px]:flex-wrap">
      <button
        type="button"
        disabled={!changed.length}
        className="flex shrink-0 flex-wrap gap-1 text-small text-muted-foreground"
        onClick={() => setAll(!showAll)}
      >
        <b>{t("trace.changed", { n: measured })}</b>
        {!!added && <span>{t("trace.added", { n: added })}</span>}
        {!!unknown && <span>{t("trace.unknown", { n: unknown })}</span>}
        {changed.length > 0 && (
          <span className="text-action underline">{t(showAll ? "trace.only" : "trace.all")}</span>
        )}
      </button>
      <div
        ref={panel}
        aria-label={t("trace.series")}
        className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto max-[650px]:basis-full"
      >
        {visible.map((s) => (
          <button
            key={s.ref}
            type="button"
            aria-current={step === s.ref}
            title={[s.section, s.call, s.names.join(" / ")].filter(Boolean).join(" · ")}
            onClick={() => onVisit(s.ref)}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-1 text-small whitespace-nowrap tabular-nums hover:border-action ${s.ref === step ? "border-action bg-selected" : "border-line bg-sheet"}`}
          >
            {s.first && (
              <span className="font-semibold text-processing-ink">{t("flow.starts")}</span>
            )}
            {s.other !== s.ref && <span className="text-muted-foreground">{s.other} →</span>}
            <span
              className={
                s.state === "changed" || s.state === "added"
                  ? "font-semibold text-action"
                  : "text-muted-foreground"
              }
            >
              {s.ref}
            </span>
            <span className="max-w-36 truncate">{s.names[0] ?? s.fn}</span>
            {s.state === "added" && <span>{t("trace.new")}</span>}
            {s.state === "unknown" && <span>—</span>}
          </button>
        ))}
      </div>
    </div>
  );
}
