import { useEffect, useState } from "react";
import { Search, ChevronDown } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/api/client";
import { Button } from "@/components/ui/button";
import { t, when } from "@/i18n";
import { formatRoute } from "@/lib/route";
import { useApi } from "@/lib/useApi";

type Port = {
  info?: string;
  unit?: string;
  port?: string;
  name?: string;
  does?: string;
  result_only?: boolean;
};
type Source = { number: number; name: string; at: string; write: number };
type Item = {
  version: string;
  code: string;
  does: string;
  section?: string;
  pinned?: boolean;
  here?: boolean;
  active: boolean;
  origin: Source;
  source: Source;
  uses: string[];
  inputs: Record<string, Port | null>;
  outputs: Record<string, Port>;
  args: Record<string, unknown>;
  assumes: { on: string; is: string }[];
  expects: { on: string; measure: string; min?: number; max?: number }[];
  dictionaries?: { path: string; name: string; count: number; samples: number; letters: string }[];
  example?: {
    summary?: string;
    run?: string;
    dataset?: string;
    images: number;
    failed: number;
    source_assessment?: string | null;
    conditions?: string | null;
    limits?: string;
  };
};
type Props = { base: string; ask: (prompt: string) => void };

function ports(values: Record<string, Port | null>) {
  return Object.entries(values)
    .map(([key, v]) =>
      [v?.name ?? key, v?.info ?? v?.port ?? v?.does, v?.unit].filter(Boolean).join(" · "),
    )
    .join(" / ");
}
function Details({ item, base, ask }: Props & { item: Item }) {
  const path = base + "/functions/" + item.version;
  const [code, setCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const source = useApi<{ files: Record<string, string> }>(code ? path : null);
  async function reuse() {
    setBusy(true);
    try {
      await api(path, { method: "POST" });
      ask(t("functions.request", { code: item.code, version: item.version.slice(0, 12) }));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const run = item.example;
  function range(a: Item["expects"][number]) {
    const port = item.outputs[a.on];
    const label = port?.does || port?.name || a.on;
    const value = a.measure === "value" ? "" : " " + a.measure;
    const bounds =
      a.min != null && a.max != null
        ? a.min === a.max
          ? "= " + a.min
          : a.min + " – " + a.max
        : a.min != null
          ? "≥ " + a.min
          : a.max != null
            ? "≤ " + a.max
            : "";
    return label + value + " " + bounds;
  }
  return (
    <div className="space-y-2 pt-2 text-body">
      <div>{item.does}</div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 rounded-md bg-surface px-3 py-2 text-small [&_dd]:m-0 [&_dd]:break-words [&_dt]:text-muted-foreground">
        <dt>{t("inspect.before")}</dt>
        <dd>{ports(item.inputs)}</dd>
        <dt>{t("inspect.after")}</dt>
        <dd>{ports(item.outputs)}</dd>
        {!!Object.keys(item.args).length && (
          <>
            <dt>{t("functions.args")}</dt>
            <dd>
              {Object.entries(item.args)
                .map(([k, v]) => k + " = " + JSON.stringify(v))
                .join(" · ")}
            </dd>
          </>
        )}
        <dt>{t("functions.origin")}</dt>
        <dd>
          #{item.origin.number} {item.origin.name} · {t("out.write", { n: item.origin.write })} ·{" "}
          {when(item.origin.at)}
        </dd>
        <dt>{t("functions.uses")}</dt>
        <dd>{item.uses.join(" · ")}</dd>
        <dt>{t("functions.source")}</dt>
        <dd>
          #{item.source.number} {item.source.name} · {t("out.write", { n: item.source.write })}{" "}
          {item.section}{" "}
        </dd>
        {!!item.assumes.length && (
          <>
            <dt>{t("scope.conditions")}</dt>
            <dd>{item.assumes.map((a) => a.on + " " + a.is).join(" · ")}</dd>
          </>
        )}
        {!!item.expects.length && (
          <>
            <dt>{t("functions.checks")}</dt>
            <dd>{item.expects.map(range).join(" · ")}</dd>
          </>
        )}
        <dt>{t("functions.runs")}</dt>
        <dd>
          {run ? t("functions.result", { n: run.images, f: run.failed }) : t("scope.unknown")}
        </dd>
        {!!item.dictionaries?.length && (
          <>
            <dt>{t("scope.prior")}</dt>
            <dd>
              {item.dictionaries.map((d) => (
                <div key={d.path + d.name}>
                  {t("scope.glyphs", { n: d.count, k: d.samples })}　<code>{d.letters}</code>
                </div>
              ))}
              {t("scope.dictionaryRisk")}
            </dd>
          </>
        )}
        {run?.summary && (
          <>
            <dt>{t("functions.summary")}</dt>
            <dd>
              {run.summary}
              {run.dataset && run.run && (
                <a
                  target="_blank"
                  rel="noopener"
                  className="ml-2 text-action underline"
                  href={formatRoute({
                    screen: "flow",
                    results: true,
                    shown: null,
                    imageId: null,
                    datasetId: run.dataset,
                    report: run.run,
                  })}
                >
                  {t("functions.report")}
                </a>
              )}
            </dd>
          </>
        )}
        {(run?.limits || !run?.summary) && (
          <>
            <dt>{t("scope.limits")}</dt>
            <dd>
              {run?.conditions && <div>{run.conditions}</div>}
              {run?.limits || t("scope.unknown")}
            </dd>
          </>
        )}
      </dl>
      <details onToggle={(e) => setCode(e.currentTarget.open)}>
        <summary className="cursor-pointer text-small text-action">
          {t("functions.sourceCode")}
        </summary>
        {source.error && <p role="alert">{source.error.message}</p>}
        {source.data &&
          !source.previous &&
          Object.entries(source.data.files).map(([name, text]) => (
            <div key={name}>
              <code>{name}</code>
              <pre className="max-h-80 overflow-auto rounded bg-surface p-3 text-small select-text">
                {text}
              </pre>
            </div>
          ))}
      </details>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="max-w-md text-small text-muted-foreground">{t("functions.explain")}</span>
        <Button size="small" variant="primary" disabled={busy} onClick={() => void reuse()}>
          {t("functions.reuse")}
        </Button>
      </div>
    </div>
  );
}

export function FunctionLibrary({ base, ask, initial = "" }: Props & { initial?: string }) {
  const short = initial.slice(0, 12);
  const [q, setQ] = useState(short);
  const [term, setTerm] = useState(q);
  const [history, setHistory] = useState(Boolean(initial));
  const [offset, setOffset] = useState(0);
  const [expanded, setExpanded] = useState(initial);
  useEffect(() => {
    const id = setTimeout(() => setTerm(q.trim()), 200);
    return () => clearTimeout(id);
  }, [q]);
  const res = useApi<{ items: Item[]; total: number }>(
    base +
      "/functions?" +
      new URLSearchParams({
        q: short && term === short ? initial : term,
        history: String(history),
        offset: String(offset),
      }),
  );
  const data = !res.previous && term === q.trim() ? res.data : null;
  return (
    <>
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-3 bg-sheet py-1">
        <label className="flex min-w-32 flex-1 items-center gap-2 rounded-md border border-line px-2 py-1.5">
          <Search size={16} />
          <input
            type="search"
            value={q}
            placeholder={t("functions.search")}
            aria-label={t("functions.search")}
            onChange={(e) => {
              setQ(e.target.value);
              setOffset(0);
              setExpanded("");
            }}
            className="min-w-0 flex-1"
          />
        </label>
        <label className="flex items-center gap-2 text-small">
          <input
            type="checkbox"
            checked={history}
            onChange={(e) => {
              setHistory(e.target.checked);
              setOffset(0);
            }}
          />
          {t("functions.history")}
        </label>
      </div>
      {res.error ? (
        <p role="alert">{res.error.message}</p>
      ) : !data ? (
        <p role="status">{t("flow.loading")}</p>
      ) : (
        <>
          <p className="text-small text-muted-foreground">
            {t("functions.intro", { n: data.total })}
          </p>
          <div className="divide-y divide-line">
            {data.items.map((item) => {
              const open = expanded === item.version;
              return (
                <div key={item.version} data-function={item.version} className="py-2">
                  <button
                    type="button"
                    className="flex w-full cursor-pointer items-center gap-2 rounded py-1 text-left hover:bg-selected"
                    aria-expanded={open}
                    onClick={() => setExpanded(open ? "" : item.version)}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <b>{item.section || item.code}</b>
                        {item.pinned && (
                          <span className="text-small text-action">{t("functions.pinned")}</span>
                        )}
                        {item.here && (
                          <span className="text-small text-action">{t("functions.here")}</span>
                        )}
                        {!item.active && (
                          <span className="text-small text-muted-foreground">
                            {t("functions.older")}
                          </span>
                        )}
                      </div>
                      <div className="truncate text-small text-muted-foreground">
                        <code>{item.code}</code> ·{" "}
                        <span title={item.version}>{item.version.slice(0, 12)}</span> · #
                        {item.origin.number} {item.origin.name}
                      </div>
                      {!open && <div className="truncate text-small">{item.does}</div>}
                    </div>
                    <ChevronDown size={16} className={open ? "rotate-180" : ""} />
                  </button>
                  {open && <Details item={item} base={base} ask={ask} />}
                </div>
              );
            })}
          </div>
          {data.total > 24 && (
            <div className="flex justify-center gap-3">
              <Button disabled={!offset} onClick={() => setOffset(offset - 24)}>
                ←
              </Button>
              {offset + 1} – {offset + data.items.length} / {data.total}
              <Button disabled={offset + 24 >= data.total} onClick={() => setOffset(offset + 24)}>
                →
              </Button>
            </div>
          )}
        </>
      )}
    </>
  );
}
