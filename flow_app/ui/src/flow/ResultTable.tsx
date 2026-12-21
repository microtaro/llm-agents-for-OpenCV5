import { useExampleText } from "@/i18n/exampleText";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { useEffect, useRef } from "react";
import { t } from "@/i18n";
import { outputShort } from "./flowChanges";
import { amount, count, sameOutput, type Pair, type Result } from "./outcomes";

function value(row: Pair, key?: string) {
  if (!key) return row.image.name;
  const output = row.right?.outputs[key];
  if (!output) return null;
  const raw = output.value;
  if (typeof raw === "number" || typeof raw === "string" || typeof raw === "boolean") return raw;
  return output.mask?.foreground ?? count(output) ?? amount(row.right, key);
}

export function sortPairs(rows: Pair[], key?: string, reverse = false) {
  return [...rows].sort((a, b) => {
    const x = value(a, key),
      y = value(b, key);
    if (x == null || y == null) return Number(x == null) - Number(y == null);
    const order =
      typeof x === "number" && typeof y === "number"
        ? x - y
        : String(x).localeCompare(String(y), undefined, { numeric: true });
    return reverse ? -order : order;
  });
}

export interface TableSort {
  key?: string;
  reverse: boolean;
}
export function ResultTable({
  rows,
  keys,
  added,
  current,
  comparing,
  onPick,
  sort,
  setSort,
}: {
  sort?: TableSort;
  setSort: (value: TableSort) => void;
  rows: Pair[];
  keys: string[];
  added: string[];
  current: string;
  comparing: boolean;
  onPick: (image: string) => void;
}) {
  const word = useExampleText();
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const view = scroller.current;
    const row = view?.querySelector<HTMLElement>("[aria-current=true]");
    if (!view || !row) return;
    const rect = row.getBoundingClientRect(),
      bounds = view.getBoundingClientRect();
    if (rect.top < bounds.top + 38 || rect.bottom > bounds.bottom)
      view.scrollTop += rect.top - bounds.top - view.clientHeight / 2;
  }, [current, sort]);
  const head = (label: string, key?: string) => {
    const selected = sort && sort.key === key;
    const Arrow = selected ? (sort.reverse ? ArrowDown : ArrowUp) : ArrowUpDown;
    return (
      <th
        key={key ?? ""}
        scope="col"
        className="sticky top-0 z-10 whitespace-nowrap border-b border-line bg-surface px-3 py-2 text-left"
        aria-sort={selected ? (sort.reverse ? "descending" : "ascending") : "none"}
      >
        <button
          type="button"
          onClick={() => setSort({ key, reverse: selected ? !sort.reverse : false })}
          title={label}
          className="inline-flex items-center gap-1 text-small font-medium"
        >
          <span className="max-w-40 truncate">{label}</span>
          <Arrow size={13} className={selected ? "text-action" : "text-muted-foreground"} />
        </button>
      </th>
    );
  };
  return (
    <div ref={scroller} className="min-h-0 overflow-auto rounded-lg border border-line bg-sheet">
      <table
        className="w-full border-separate border-spacing-0 text-body tabular-nums"
        aria-label={t("out.table")}
      >
        <thead>
          <tr>
            {head(t("out.file"))}
            {keys.map((k) => head(word(outputShort(k)), k))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ image, left, right }) => {
            const marked = current === image.image_id;
            const select = () => onPick(image.image_id);
            return (
              <tr
                key={image.image_id}
                onClick={select}
                className={`cursor-pointer ${marked ? "bg-selected text-action" : "hover:bg-hover"}`}
              >
                <th
                  scope="row"
                  className="max-w-44 truncate border-b border-line px-3 py-2 text-left font-medium"
                >
                  <button
                    type="button"
                    aria-current={marked}
                    title={image.name}
                    className="max-w-full truncate"
                  >
                    {image.name}
                  </button>
                </th>
                {keys.map((k) => {
                  const changed =
                    comparing &&
                    !added.includes(k) &&
                    !sameOutput(left?.outputs[k], right?.outputs[k]);
                  return (
                    <td
                      key={k}
                      className="whitespace-nowrap border-b border-line px-3 py-2 text-right"
                    >
                      {comparing && changed && (
                        <span className="mr-1 text-muted-foreground">{amount(left, k)} →</span>
                      )}
                      <span
                        className={
                          right?.refusal
                            ? "text-failed"
                            : changed
                              ? "rounded bg-selected px-1 font-bold text-action"
                              : "font-medium"
                        }
                      >
                        {amount(right, k)}
                      </span>
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function Categories({
  results,
  baseline,
  keys,
  onSelect,
}: {
  results: Result[];
  baseline?: Result[];
  keys: string[];
  onSelect: (name: string) => void;
}) {
  const word = useExampleText();
  return (
    <>
      {keys.map((k) => {
        const values = results.map((r) => r.outputs[k]?.value);
        if (
          !values.length ||
          !values.every((v) => typeof v === "boolean" || (typeof v === "string" && v.length < 22))
        )
          return null;
        const old = baseline
          ?.map((r) => r.outputs[k]?.value)
          .filter((v) => v != null)
          .map(String);
        const groups = [...new Set([...values.map(String), ...(old ?? [])])];
        if (!groups.length || groups.length > 5) return null;
        return (
          <button
            key={k}
            type="button"
            className="inline-flex items-center gap-2 rounded-md border border-line bg-sheet px-2 py-1 text-small"
            onClick={() => onSelect(k)}
          >
            {word(outputShort(k))}
            {groups.sort().map((v) => (
              <span key={v}>
                {v}{" "}
                {old?.length ? (
                  <span className="text-muted-foreground">
                    {old.filter((x) => x === v).length} →{" "}
                  </span>
                ) : null}
                <b>{values.filter((x) => String(x) === v).length}</b>
              </span>
            ))}
          </button>
        );
      })}
    </>
  );
}
