import { useComparisonLabels } from "./comparisonLabels";
import { implementationOf } from "./flowGraph";
import { SourceLabel } from "./Implementation";
import { operationText, useExampleText } from "@/i18n/exampleText";
import { useState } from "react";
import { GitBranch } from "lucide-react";
import type { DatasetImage } from "@/api/types";
import { api } from "@/api/client";
import { Dialog } from "@/components/ui/dialog";
import { t } from "@/i18n";
import { pressedLook } from "@/lib/pressed";
import { useApi, usePosted } from "@/lib/useApi";
import { FlowOutline } from "./FlowOutline";
import type { FlowLook, SectionTally } from "./flowData";
import { folded, type FlowGraph } from "./flowGraph";
import { lookValue, LookValue } from "./LookValue";
import { type Outcome, runName } from "./outcomes";
import { PythonExport } from "./PythonExport";

interface Drawing {
  graph: FlowGraph;
  sections: SectionTally[];
  linked: Record<string, string[]>;
  plan?: string;
  plan_fallback: boolean;
  earlier_conditions: boolean;
  outputs: Record<string, string>;
  files: Record<string, string>;
}

const button =
  "inline-flex items-center gap-1.5 rounded-md border border-line bg-sheet px-2.5 py-1.5 text-small font-medium hover:border-action disabled:opacity-60";

export function useTrace(
  base: string,
  imageId: string | undefined,
  run: Outcome | null,
  enabled: boolean,
) {
  const replay = enabled && imageId ? run?.availability?.actions.replay : undefined;
  const response = usePosted<FlowLook>(
    replay ? base + replay.path : null,
    replay ? { image_id: imageId } : null,
  );
  return { ...response, data: response.previous ? null : response.data };
}

export function ReplayStatus({ look, side }: { look: FlowLook | null; side?: string }) {
  const word = useExampleText();
  const proof = look?.replay;
  if (!proof) return null;
  const names = proof.status === "different" ? proof.different : proof.unavailable;
  const changed = proof.saved_opencv && proof.current_opencv !== proof.saved_opencv;
  return (
    <span
      data-replay={proof.status}
      className={`break-words text-small ${proof.status === "matched" ? "text-annotated-ink" : proof.status === "different" ? "font-medium text-failed" : "text-processing-ink"}`}
    >
      {side && side + " · "}
      {t(`replay.${proof.status}`, { n: proof.matched.length })}
      {names.length > 0 && " · " + names.map(word).join(", ")}
      {proof.status === "different" &&
        proof.unavailable.length > 0 &&
        " / " + t("replay.unavailable") + " · " + proof.unavailable.map(word).join(", ")}
      {changed && " · OpenCV " + proof.saved_opencv + " → " + proof.current_opencv}
    </span>
  );
}

function Steps({
  data,
  look,
  image,
  part,
  onPick,
  back,
}: {
  data: Drawing;
  look: FlowLook | null;
  image: DatasetImage;
  part: string;
  onPick: (ref: string) => void;
  back?: () => void;
}) {
  const word = useExampleText();
  const section = data.graph.sections?.find((s) => s.id === part);
  const nodes = data.graph.nodes.filter((n) => n.kind === "step" && (!section || part === n.part));
  return (
    <div className="h-full overflow-y-auto p-4">
      <header className="mb-4 flex flex-wrap items-baseline gap-3">
        {back && (
          <button type="button" className="text-action underline" onClick={back}>
            ← {t("frozen.all")}
          </button>
        )}
        <h3 className="text-title font-semibold">
          {section?.name ? word(section.name) : t("frozen.inspect")}
        </h3>
        <span className="text-muted-foreground">{section?.does && word(section.does)}</span>
      </header>
      {section && data.linked[part]?.length > 0 && (
        <details className="mb-4 rounded-md bg-selected px-4 py-2">
          <summary className="cursor-pointer text-action">{t("logic.goalHint")}</summary>
          <ul className="list-disc pl-4">
            {data.linked[part].map((line, i) => (
              <li key={i}>{word(line)}</li>
            ))}
          </ul>
        </details>
      )}
      {!nodes.length && <p>{t("frozen.noStep")}</p>}
      <div
        className="grid gap-3"
        style={{ gridTemplateColumns: "repeat(auto-fit,minmax(min(100%, 330px), 1fr))" }}
      >
        {nodes.map((n) => {
          if (n.kind !== "step") return null;
          const inputs = data.graph.edges.filter((e) => e.target === n.id);
          const file = data.files[n.call.split(":")[0]];
          return (
            <article
              key={n.id}
              className="flex min-w-0 flex-col gap-3 rounded-lg border border-line bg-sheet p-3 text-body"
            >
              <div className="flex flex-wrap gap-2 font-semibold">
                <span className="text-action">{n.outputs.map((o) => o.name).join(" ")}</span>
                <SourceLabel kind={implementationOf(n)} />
                <code className="break-all">{n.call}</code>
              </div>
              <p className="m-0">{operationText(word(n.does || n.table_does || ""))}</p>
              <div className="flex flex-wrap items-baseline gap-1.5 text-small">
                {inputs.map((e) => (
                  <span key={e.id} className="rounded bg-selected px-2 py-1">
                    {e.port} ← {word(e.label)}
                  </span>
                ))}
                {Object.entries(n.args ?? {}).map(([k, v]) => (
                  <span key={k} className="rounded bg-surface px-2 py-1 break-all">
                    {k}　{JSON.stringify(v)}
                  </span>
                ))}
              </div>
              <div className="mt-auto grid gap-2">
                {n.outputs.map(({ name }) => {
                  const item = lookValue(look, name);
                  const result = Object.keys(data.outputs).filter((k) => data.outputs[k] === name);
                  return (
                    <button
                      key={name}
                      type="button"
                      title={t("frozen.value")}
                      onClick={() => onPick(name)}
                      className="cursor-zoom-in"
                    >
                      <span className="mb-1 block text-left text-small">
                        {name}　
                        {result.length
                          ? result.map(word).join(" · ")
                          : item.label === name
                            ? ""
                            : word(item.label)}
                      </span>
                      <span className={item.file || item.isBox ? "block h-48" : "block h-16"}>
                        <LookValue
                          zoomable
                          look={look}
                          image={image}
                          item={item}
                          missing={look ? "—" : "…"}
                        />
                      </span>
                    </button>
                  );
                })}
              </div>
              {file && (
                <details className="text-small">
                  <summary className="cursor-pointer text-action">{t("frozen.source")}</summary>
                  <pre className="mt-2 max-h-80 overflow-auto rounded bg-[#192233] p-3 text-white">
                    {file}
                  </pre>
                </details>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}

function RunContent({
  base,
  run,
  image,
  pick,
  onImage,
}: {
  base: string;
  run: Outcome;
  image: DatasetImage;
  pick: (ref: string) => void;
  onImage: (id: string) => void;
}) {
  const word = useExampleText();
  const read = useApi<Drawing>(base + "/outcomes/" + run.id + "/flow");
  const trace = useTrace(base, image.image_id, run, true);
  const [part, setPart] = useState<string | null>(null);
  if (!read.data || read.previous)
    return <p className="m-4">{read.error?.message ?? t("flow.loading")}</p>;
  const draw = read.data;
  const sections = draw.graph.sections ?? [];
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2 text-small text-muted-foreground">
        {draw.plan && (
          <details className="open:basis-full">
            <summary className="cursor-pointer text-action">{t("frozen.plan")}</summary>
            <p className="mt-2 max-h-32 overflow-auto whitespace-pre-wrap text-foreground">
              {word(draw.plan)}
            </p>
          </details>
        )}
        {draw.plan_fallback ? (
          <span>{t("frozen.missing")}</span>
        ) : (
          draw.earlier_conditions && <b className="text-processing-ink">{t("frozen.older")}</b>
        )}
        {trace.error ? (
          <span className="text-failed">{trace.error.message}</span>
        ) : (
          <>
            <ReplayStatus look={trace.data} />
            <span>{t("frozen.note")}</span>
          </>
        )}
      </div>
      <div className="relative min-h-0 flex-1 bg-surface">
        {!sections.length || part !== null ? (
          <Steps
            {...{ data: draw, image, part: part ?? "", look: trace.data, onPick: pick }}
            back={sections.length ? () => setPart(null) : undefined}
          />
        ) : (
          <FlowOutline
            graph={folded(draw.graph, new Set(sections.map((s) => s.id)))}
            image={image}
            look={trace.data}
            tallies={draw.sections}
            linked={draw.linked}
            onEnter={(_, ref) => pick(ref)}
            onPart={setPart}
            onImage={onImage}
            selected={null}
          />
        )}
      </div>
    </>
  );
}

export function RunFlowView({
  base,
  before,
  after,
  image,
  onInspect,
  onCopy,
  onImage,
}: {
  base: string;
  before: Outcome | null;
  after: Outcome;
  image: DatasetImage;
  onInspect: (run: Outcome, ref: string) => void;
  onCopy: () => void;
  onImage: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [left, setLeft] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const labels = useComparisonLabels();
  const run = left && before ? before : after;
  const actions = run.availability?.actions;
  async function fork() {
    if (!actions?.fork) return;
    setBusy(true);
    setError("");
    try {
      await api(base + actions.fork.path, { body: {} });
      setOpen(false);
      onCopy();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        type="button"
        className={button}
        onClick={() => {
          setOpen(true);
          setLeft(false);
          setError("");
        }}
      >
        <GitBranch size={14} />
        {t("frozen.tab")}
      </button>
      <Dialog open={open} onOpenChange={setOpen} title={t("frozen.tab")} full>
        {open && (
          <div className="flex h-full min-h-96 flex-col">
            <div className="flex flex-wrap items-center gap-2 px-4 pt-3 text-body">
              {(before ? [before, after] : [after]).map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => {
                    setLeft(r === before);
                    setError("");
                  }}
                  disabled={busy}
                  className={button + " " + pressedLook(run === r)}
                  aria-pressed={run === r}
                >
                  {before && (r === before ? labels.before : labels.after)} {runName(r)}{" "}
                  {r.moved?.length ? t("frozen.tried") : ""}
                </button>
              ))}
              <span className="mr-auto max-w-60 truncate">{image.name}</span>
              {actions?.python && (
                <PythonExport
                  base={base}
                  fromRun
                  path={actions.python.path}
                  trial={!!run.moved?.length}
                  refs={run.fixed_inputs}
                />
              )}
              <button
                className={button + " text-action"}
                type="button"
                disabled={busy || !actions?.fork}
                title={!actions?.fork ? t("frozen.conflict") : undefined}
                onClick={() => void fork()}
              >
                {t("frozen.copy")}
              </button>
              {error && (
                <span role="alert" className="text-failed">
                  {error}
                </span>
              )}
            </div>
            <RunContent
              key={run.id}
              {...{ base, run, image, onImage }}
              pick={(ref) => {
                setOpen(false);
                onInspect(run, ref);
              }}
            />
          </div>
        )}
      </Dialog>
    </>
  );
}
