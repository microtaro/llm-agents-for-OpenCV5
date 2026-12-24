import { useComparisonLabels } from "./comparisonLabels";
import { useExampleText } from "@/i18n/exampleText";
import { SignedScale, sharedLimit } from "./SignedScale";
import { Expand } from "lucide-react";
import { t } from "@/i18n";
import { outputShort } from "./flowChanges";
import { OutcomeFrame } from "./OutcomePicture";
import { outputValueLabel, sameOutput, type Saved, type Pair, type Result } from "./outcomes";
import { displayNumber, previewDifference } from "./preview";

function visual(s?: Saved) {
  return !!(s?.preview || s?.items || s?.marks || s?.shape);
}

export function visualNames(results: Result[], keys: string[]) {
  return keys.filter((key) => results.some((result) => visual(result.outputs[key])));
}

export function OutputBoard({
  datasetId,
  pair,
  run,
  previous,
  keys,
  small,
  palette,
  onOpen,
}: {
  datasetId: string;
  pair: Pair;
  run: string;
  previous?: string;
  keys: string[];
  small: string[];
  palette: Record<string, string>;
  onOpen: (name: string) => void;
}) {
  const word = useExampleText();
  const labels = useComparisonLabels();
  const { image, left, right } = pair;
  const pictures = keys.filter((k) => !small.includes(k));
  const column = previous ? "24rem" : "19rem";
  const minimum = [4, 2].includes(pictures.length) ? `max(${column},calc(50% - 0.5rem))` : column;
  return (
    <div
      data-output-board
      className="mx-4 flex min-h-60 flex-1 flex-col gap-2 overflow-y-auto pb-1"
    >
      {!!small.length && (
        <div className="flex flex-wrap gap-2">
          {small.map((key) => {
            const first = left?.outputs[key],
              last = right?.outputs[key];
            const before = concise(first),
              after = concise(last);
            const changed = previous && !!first && !!last && !sameOutput(first, last);
            const missing = previous && (!left || !right || !!left.refusal || !!right.refusal);
            return (
              <button
                key={key}
                type="button"
                data-output-key={key}
                title={word(key)}
                aria-label={t("board.open", { name: word(key) })}
                onClick={() => onOpen(key)}
                className="inline-flex max-w-full flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-line bg-sheet px-3 py-2 text-left tabular-nums hover:border-action"
              >
                <span className="max-w-64 truncate text-small text-muted-foreground">
                  {word(outputShort(key))}
                </span>
                {(changed || missing) && <span className="text-muted-foreground">{before} →</span>}
                <b className={changed ? "text-action" : ""}>
                  {previous && first && !last && !missing ? before : after}
                </b>
                {previous && !missing && (!first || !last || (changed && before === after)) && (
                  <span className="text-small text-action">
                    {t(!first ? "board.new" : !last ? "board.gone" : "out.diff")}
                  </span>
                )}
                <Expand size={13} className="text-action" />
              </button>
            );
          })}
        </div>
      )}
      <div
        className="grid flex-1 auto-rows-[minmax(11rem,1fr)] gap-2"
        style={{ gridTemplateColumns: `repeat(auto-fit,minmax(min(100%,${minimum}),1fr))` }}
      >
        {pictures.map((key) => {
          const first = left?.outputs[key],
            last = right?.outputs[key];
          const limit = sharedLimit([first, last].filter((v) => v?.signed));
          const showBefore = !!previous && (!!first || !left || !!left.refusal);
          const showAfter = !previous || !!last || !right || !!right.refusal;
          const changed = !!last && !!first && !sameOutput(first, last);
          const identical =
            !!previous &&
            !!first &&
            !!last &&
            !changed &&
            first.sha256 === last.sha256 &&
            first.ext === last.ext &&
            String(first.shape) === String(last.shape);
          const delta = last?.preview ? previewDifference(last.preview, first?.preview) : undefined;
          const status = !previous
            ? null
            : identical
              ? t("board.same")
              : !showBefore
                ? t("board.new")
                : !showAfter
                  ? t("board.gone")
                  : changed
                    ? delta && delta.changed
                      ? t("chart.difference", { total: delta.total, changed: delta.changed })
                      : t("out.diff")
                    : null;
          function side(earlier: boolean) {
            const result = earlier ? left : right;
            const saved = earlier ? first : last;
            const words = outputValueLabel(saved);
            return (
              <span className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[#151e2e] text-white">
                {previous && !identical && (
                  <span className="flex items-center gap-2 bg-slate-800 px-2 py-1 text-small tabular-nums">
                    <span className="shrink-0 text-slate-300">
                      {earlier ? labels.before : labels.after}
                    </span>
                    {visual(saved) && <b className="truncate">{words}</b>}
                  </span>
                )}
                <span className="relative block min-h-0 flex-1">
                  {saved && !visual(saved) ? (
                    <span className="grid h-full place-items-center p-3 text-xl font-semibold break-all tabular-nums">
                      {words}
                    </span>
                  ) : (
                    <OutcomeFrame
                      compact
                      limit={limit}
                      datasetId={datasetId}
                      image={image}
                      name={key}
                      layer={{ result, run: earlier ? previous : run }}
                      item={0}
                      palette={palette}
                      samples={false}
                      overlay={false}
                      other={(earlier ? last : first)?.preview}
                    />
                  )}
                </span>
              </span>
            );
          }
          return (
            <button
              type="button"
              key={key}
              title={word(key)}
              data-output-key={key}
              aria-label={t("board.open", { name: word(key) })}
              onClick={() => onOpen(key)}
              className="group flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border border-line bg-sheet text-left hover:border-action focus-visible:ring-2 focus-visible:ring-action"
            >
              <span className="flex w-full items-center gap-2 px-3 py-2">
                <b className="min-w-0 flex-1 truncate" title={word(key)}>
                  {word(outputShort(key))}
                </b>
                {limit ? (
                  <SignedScale compact limit={limit} />
                ) : (
                  (!previous || identical) &&
                  visual(last) && (
                    <span className="max-w-[48%] truncate text-small tabular-nums">
                      {outputValueLabel(last)}
                    </span>
                  )
                )}
                {status && (
                  <span
                    className={`max-w-[50%] truncate rounded px-2 py-0.5 text-small ${identical ? "bg-surface text-muted-foreground" : "bg-selected font-semibold text-action"}`}
                  >
                    {status}
                  </span>
                )}
                <Expand size={15} className="shrink-0 text-action" />
              </span>
              <span className="board-tile pointer-events-none block min-h-0 w-full flex-1">
                <span className="board-pair flex size-full gap-px bg-slate-500">
                  {showBefore && !identical && side(true)}
                  {showAfter && side(false)}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function smallReadings(results: Result[], keys: string[]) {
  return keys.filter((key) =>
    results.every((r) => {
      const s = r.outputs[key];
      if (!s) return true;
      if (s.preview)
        return s.preview.mode === "graph" && !s.preview.sampled && s.preview.count <= 5;
      return (
        !visual(s) &&
        (typeof s.value === "number" ||
          typeof s.value === "boolean" ||
          (typeof s.value === "string" && s.value.length < 38))
      );
    }),
  );
}

function concise(s?: Saved) {
  const p = s?.preview;
  if (p?.mode === "graph" && p.count && p.data[0])
    return "[" + p.data[0].map(displayNumber).join(", ") + "]";
  return outputValueLabel(s);
}
