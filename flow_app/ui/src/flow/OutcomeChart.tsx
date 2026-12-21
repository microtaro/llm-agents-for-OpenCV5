import { t } from "@/i18n";
import { amount, total, type Pair, type Result } from "./outcomes";

function point(result?: Result, name?: string) {
  if (!result || result.refusal) return;
  const output = name ? result.outputs[name] : undefined;
  if (typeof output?.value === "number") return output.value;
  if (output?.mask) return output.mask.foreground;
  if (output?.items) return output.len;
  return total(result, name);
}

export function OutcomeChart({
  pairs,
  output,
  current,
  onPick,
  comparing,
}: {
  pairs: Pair[];
  output?: string;
  current: string;
  onPick: (id: string) => void;
  comparing: boolean;
}) {
  if (pairs.length < 2 || pairs.length > 120) return null;
  const rows = pairs.map((p) => [point(p.left, output), point(p.right, output)]);
  const values = rows.flat().filter((v): v is number => v !== undefined && Number.isFinite(v));
  if (!values.length) return null;
  const min = Math.min(0, ...values),
    max = Math.max(0, ...values);
  const span = max - min || 1;
  const axis = (100 * -min) / span;
  return (
    <div
      className="flex h-9 w-[clamp(10rem,22vw,26rem)] gap-px border-b border-line"
      role="group"
      aria-label={t("out.plot")}
    >
      {pairs.map((p, i) => {
        const label = [
          p.image.name,
          comparing ? amount(p.left, output) + " →" : "",
          amount(p.right, output),
        ]
          .filter(Boolean)
          .join(" ");
        return (
          <button
            key={p.image.image_id}
            type="button"
            title={label}
            aria-label={label}
            aria-pressed={p.image.image_id === current}
            className="relative min-w-0 flex-1 cursor-pointer rounded-sm hover:bg-selected aria-pressed:bg-selected aria-pressed:outline aria-pressed:outline-action"
            onClick={() => onPick(p.image.image_id)}
          >
            {rows[i].map((v, j) =>
              v === undefined ? null : (
                <span
                  key={j}
                  className={`absolute min-h-px rounded-t-[1px] ${!j ? "bg-slate-400" : p.changed ? "bg-action" : "bg-indigo-500/75"}`}
                  style={{
                    bottom: axis + (100 * Math.min(v, 0)) / span + "%",
                    height: (Math.abs(v) / span) * 100 + "%",
                    width: comparing ? "38%" : "68%",
                    left: comparing ? (j ? "52%" : "10%") : "16%",
                  }}
                />
              ),
            )}
          </button>
        );
      })}
    </div>
  );
}
