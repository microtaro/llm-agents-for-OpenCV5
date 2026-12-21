import { useState } from "react";
import { Bookmark, ChevronDown, Search } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import type { Shown } from "@/flow/flowData";
import { answerReferences, t, when } from "@/i18n";
import { formatRoute } from "@/lib/route";
import type { LookingAt } from "@/lib/talk";
import { useApi } from "@/lib/useApi";
import { AnswerText } from "./AnswerText";
import { PointedImage } from "./PointedImage";

type Endpoint = { ref: string; label: string };
type Sketch = { stage: string; inputs: Endpoint[]; outputs: Endpoint[] };
function Diagram({ value }: { value: Sketch }) {
  const ports = (values: Endpoint[]) => (
    <ul className="m-0 space-y-1 break-words p-0">
      {values.map((p) => (
        <li key={p.ref}>
          {p.label}
          {p.ref !== p.label && (
            <span className="ml-1 text-tiny text-muted-foreground">{p.ref}</span>
          )}
        </li>
      ))}
    </ul>
  );
  return (
    <div
      data-notebook-diagram
      className="grid grid-cols-[1fr_auto_1fr_auto_1fr] items-center gap-2 rounded-md border border-line px-3 py-2 text-small"
    >
      {ports(value.inputs)}
      <span>→</span>
      <strong className="rounded bg-selected px-2 py-1 text-center break-words">
        {value.stage}
      </strong>
      <span>→</span>
      {ports(value.outputs)}
    </div>
  );
}
type Entry = {
  diagram?: Sketch;
  key: string;
  kind: "chat" | "note";
  question?: string;
  answer?: string;
  author?: string;
  at: string;
  context?: LookingAt;
  saved?: boolean;
  resolved?: boolean;
  comment?: string;
  outdated?: boolean;
  version?: Shown;
};
type Props = { dataset: string; close: () => void };

function EntryView({
  row,
  dataset,
  close,
  reload,
  expanded,
}: Props & { row: Entry; reload: () => void; expanded: boolean }) {
  const [open, setOpen] = useState(expanded);
  const [busy, setBusy] = useState(false);
  const [comment, setComment] = useState(row.comment ?? "");
  const [resolved, setResolved] = useState(!!row.resolved);
  const [removing, setRemoving] = useState(false);
  const flow = row.context?.flow;
  async function save(saved = true) {
    setBusy(true);
    try {
      await api(`/v1/datasets/${dataset}/flow/notebook`, {
        body: { key: row.key, saved, comment, resolved },
      });
      if (!saved) {
        setComment("");
        setResolved(false);
        setRemoving(false);
      }
      reload();
      toast.success(t(saved ? "bookmarks.savedMessage" : "bookmarks.removed"));
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const title = row.question || row.answer || "";
  return (
    <article className="border-b border-line py-2" data-notebook-entry={row.key}>
      <button
        type="button"
        className="flex w-full cursor-pointer items-center gap-2 rounded px-2 py-1 text-left hover:bg-selected"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 text-small text-muted-foreground">
            {row.saved && (
              <span className="flex items-center gap-1 font-medium text-action">
                <Bookmark size={12} />
                {t(row.resolved ? "bookmarks.resolved" : "bookmarks.open")}
              </span>
            )}
            {t(
              row.kind === "chat"
                ? "bookmarks.chat"
                : row.author === "person"
                  ? "bookmarks.personal"
                  : "bookmarks.worker",
            )}{" "}
            · {when(row.at)}
            {flow?.goal_output && <span>{flow.goal_output}</span>}
            {flow?.section_name && <span>{flow.section_name}</span>}
            {row.context?.image_name && <span>{row.context.image_name}</span>}
          </div>
          <div
            className={
              open
                ? "mt-1 whitespace-pre-wrap break-words font-medium"
                : "mt-1 truncate font-medium"
            }
          >
            {title}
          </div>
        </div>
        <ChevronDown size={15} className={open ? "rotate-180" : ""} />
      </button>
      {open && (
        <div className="space-y-3 px-2 pt-2">
          {row.context && <PointedImage looking={row.context} />}
          {row.diagram && <Diagram value={row.diagram} />}
          {row.question && (
            <div className="space-y-2 rounded-md bg-surface p-3">
              <AnswerText
                text={row.answer ? answerReferences(row.answer) : t("bookmarks.noAnswer")}
              />
            </div>
          )}
          {flow && (
            <div className="flex flex-wrap gap-2 text-small text-muted-foreground">
              {flow.write && t("out.write", { n: flow.write })}
              {row.outdated && t("bookmarks.older")}
              {row.version != null && flow.section && (
                <a
                  className="text-action underline"
                  href={formatRoute({
                    screen: "flow",
                    datasetId: dataset,
                    shown: row.version,
                    imageId: row.context?.image_id ?? null,
                    process: { section: flow.section },
                    logicPath: flow.goal_output,
                  })}
                  onClick={close}
                >
                  {t("bookmarks.stage")}
                </a>
              )}
            </div>
          )}
          <textarea
            value={comment}
            maxLength={3000}
            aria-label={t("bookmarks.comment")}
            placeholder={t("bookmarks.comment")}
            onChange={(e) => setComment(e.target.value)}
            className="w-full rounded border border-line bg-sheet px-3 py-2"
            rows={2}
          />
          <div className="flex flex-wrap items-center gap-3 pb-2">
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={resolved}
                onChange={(e) => setResolved(e.target.checked)}
              />
              {t("bookmarks.resolved")}
            </label>
            <span className="flex-1 text-small text-muted-foreground">
              {row.kind === "chat" && !row.saved && t("bookmarks.keep")}
            </span>
            {row.saved && !removing && (
              <button
                type="button"
                className="cursor-pointer text-small text-muted-foreground hover:underline"
                onClick={() => setRemoving(true)}
              >
                {t("bookmarks.remove")}
              </button>
            )}
            <Button
              size="small"
              variant="primary"
              disabled={
                busy ||
                (row.saved && comment === (row.comment ?? "") && resolved === !!row.resolved)
              }
              onClick={() => void save()}
            >
              {t(row.saved ? "bookmarks.update" : "bookmarks.save")}
            </Button>
          </div>
          {removing && (
            <div className="flex flex-wrap items-center gap-2 rounded-md bg-surface p-2 text-small">
              <span className="min-w-52 flex-1">{t("bookmarks.removeWarning")}</span>
              <Button size="small" disabled={busy} onClick={() => setRemoving(false)}>
                {t("common.cancel")}
              </Button>
              <Button size="small" disabled={busy} onClick={() => void save(false)}>
                {t("bookmarks.remove")}
              </Button>
            </div>
          )}
        </div>
      )}
    </article>
  );
}

export function Notebook({ dataset, source, close }: Props & { source: string }) {
  const [focus, setFocus] = useState(source);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("all");
  const [offset, setOffset] = useState(0);
  const [writing, setWriting] = useState(false);
  const [memo, setMemo] = useState("");
  const [busy, setBusy] = useState(false);
  const base = `/v1/datasets/${dataset}`;
  const { data, previous, error, reload } = useApi<{ items: Entry[]; total: number }>(
    base +
      "/flow/notebook?" +
      new URLSearchParams({ q: query, kind, source: focus, offset: String(offset) }),
  );
  function reset() {
    setOffset(0);
    setFocus("");
  }
  function refresh() {
    if (offset && data?.items.length === 1) setOffset(offset - 30);
    reload();
  }
  async function add() {
    setBusy(true);
    try {
      await api(base + "/notes", { body: { text: memo } });
      setMemo("");
      setWriting(false);
      setKind("note");
      setQuery("");
      reset();
      reload();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      wide
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={t("bookmarks.title")}
    >
      <div className="px-5 pb-5 text-body">
        <div className="sticky top-0 z-10 flex flex-wrap items-center gap-3 border-b border-line bg-sheet py-3">
          <label className="flex min-w-32 flex-1 items-center gap-2 rounded-md border border-line px-2 py-1.5">
            <Search size={16} />
            <input
              type="search"
              value={query}
              placeholder={t("bookmarks.search")}
              aria-label={t("bookmarks.search")}
              onChange={(e) => {
                reset();
                setQuery(e.target.value);
              }}
              className="min-w-0 flex-1"
            />
          </label>
          {focus ? (
            <Button size="small" onClick={reset}>
              {t("bookmarks.all")}
            </Button>
          ) : (
            <select
              aria-label={t("bookmarks.filter")}
              value={kind}
              className="rounded border border-line bg-sheet p-1.5"
              onChange={(e) => {
                reset();
                setKind(e.target.value);
              }}
            >
              {(["all", "saved", "open", "chat", "note"] as const).map((k) => (
                <option value={k} key={k}>
                  {t(`bookmarks.${k}`)}
                </option>
              ))}
            </select>
          )}
          <Button size="small" onClick={() => setWriting(!writing)}>
            {t("bookmarks.new")}
          </Button>
        </div>
        {writing && (
          <div className="space-y-2 py-2">
            <textarea
              rows={4}
              className="w-full rounded-md border border-line px-3 py-2"
              placeholder={t("bookmarks.memo")}
              aria-label={t("bookmarks.memo")}
              maxLength={500}
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
            />
            <Button
              size="small"
              variant="primary"
              disabled={busy || !memo.trim()}
              onClick={() => void add()}
            >
              {t("bookmarks.save")}
            </Button>
          </div>
        )}
        {error ? (
          <p role="alert">{error.message}</p>
        ) : previous || !data ? (
          <p role="status">{t("flow.loading")}</p>
        ) : (
          <>
            {data.items.length === 0 && <p className="py-4">{t("bookmarks.empty")}</p>}
            {data.items.map((row) => (
              <EntryView
                key={row.key}
                row={row}
                dataset={dataset}
                close={close}
                reload={refresh}
                expanded={!!focus || data.total === 1}
              />
            ))}
            {data.total > 30 && (
              <div className="mt-3 flex items-center justify-center gap-3">
                <Button size="small" disabled={!offset} onClick={() => setOffset(offset - 30)}>
                  ←
                </Button>
                {offset + 1} – {offset + data.items.length} / {data.total}
                <Button
                  size="small"
                  disabled={offset + 30 >= data.total}
                  onClick={() => setOffset(offset + 30)}
                >
                  →
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
