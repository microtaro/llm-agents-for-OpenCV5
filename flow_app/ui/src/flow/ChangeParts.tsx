import { ZoomBox } from "@/components/ZoomBox";
import { type ReactNode, useState } from "react";
import { api } from "@/api/client";
import type { DatasetImage } from "@/api/types";
import { t, when } from "@/i18n";
import { actorName } from "@/lib/actors";
import { invalidate } from "@/lib/useApi";
import {
  type ChangeWrite,
  type Finding,
  type FlowChange,
  movedArgs,
  netOf,
  stepCounts,
  swappedCalls,
} from "@/flow/flowChanges";
import type { Section } from "@/flow/flowGraph";
import { Drawn } from "@/screens/DrawnImage";

const FOUND_COLOR = "var(--color-action)";

function Fold({
  title,
  children,
  open = false,
}: {
  title: string;
  children: ReactNode;
  open?: boolean;
}) {
  return (
    <details open={open} className="group border-t border-line pt-1">
      <summary className="cursor-pointer text-small font-semibold">{title}</summary>
      <div className="flex flex-col gap-1.5 pt-1 pb-1 text-small">{children}</div>
    </details>
  );
}

export function ChangeParts({
  datasetId,
  change,
  images,
  sections,
  onFinding,
  onRange,
  onTrial,
  onSection,
}: {
  datasetId: string;
  change: FlowChange;
  images: DatasetImage[];
  sections: Section[];

  onFinding: (finding: Finding) => void;
  onRange: (trialId: string) => void;
  onTrial: (trialId: string) => void;
  onSection: (id: string) => void;
}) {
  const plans = change.reasons.filter((r) => r.kind === "plan");
  return (
    <div className="flex flex-col gap-1 px-2 pb-2">
      <p className="m-0 text-tiny text-muted-foreground">{t("flow.change.shownHint")}</p>
      <Fold title={t("flow.change.wrongCount", { count: change.findings.length + plans.length })}>
        {change.findings.map((f) => (
          <FindingLine key={f.id} finding={f} images={images} onOpen={() => onFinding(f)} />
        ))}
        {plans.map((r) => (
          <p key={r.ref} className="m-0">
            <span className="text-muted-foreground">
              {r.ref === "goal" ? t("flow.change.goal") : t("flow.change.condition")}
            </span>{" "}
            {r.words ?? t("flow.change.planGone", { ref: r.ref })}
          </p>
        ))}
        {!change.findings.length && !plans.length && (
          <>
            {change.asked && (
              <blockquote className="m-0 border-l-2 border-line pl-2 whitespace-pre-wrap">
                {change.asked.text}
                <span className="block text-tiny text-muted-foreground">
                  {actorName(change.asked.by)} {when(change.asked.at)}
                </span>
              </blockquote>
            )}
            <p className="m-0 text-muted-foreground">
              {change.old ? t("flow.change.oldNoFinding") : t("flow.change.noReason")}
            </p>
          </>
        )}
      </Fold>
      <Fold title={t("flow.change.what")}>
        <What change={change} sections={sections} onSection={onSection} />
      </Fold>
      <Fold title={t("flow.change.ground")}>
        <Grounds change={change} onRange={onRange} onTrial={onTrial} />
      </Fold>
      {(change.asked || change.told) && (
        <Fold title={t("flow.change.talk")}>
          <Told change={change} />
        </Fold>
      )}
      <Fold title={t("flow.judge.title")}>
        <Judge datasetId={datasetId} change={change} />
      </Fold>
    </div>
  );
}

function FindingLine({
  finding,
  images,
  onOpen,
}: {
  finding: Finding;
  images: DatasetImage[];
  onOpen: () => void;
}) {
  const image = images.find((i) => i.image_id === finding.image_id);
  const mark = t("loupe.finding.mark");
  return (
    <button
      type="button"
      onClick={onOpen}
      title={t("flow.change.findingOpen")}
      className="flex cursor-pointer items-start gap-2 rounded-md border border-line p-1 text-left hover:bg-hover"
    >
      {image && (

        <span className="shrink-0">
          <ZoomBox>
            <Drawn
              image={{
                id: image.image_id,
                name: image.name,
                width: image.width,
                height: image.height,
              }}
              width={72}
              colors={{ [mark]: FOUND_COLOR }}
              objects={
                finding.box
                  ? [
                      {
                        id: finding.id,
                        label: mark,
                        geometry: { type: "bbox", xywh: finding.box },
                        attributes: {},
                        parent_id: null,
                      },
                    ]
                  : []
              }
            />
          </ZoomBox>
        </span>
      )}
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="line-clamp-3">{finding.text}</span>
        <span className="text-tiny text-muted-foreground">
          {image?.name} {t(`flow.finding.state.${finding.state}`)}
        </span>
      </span>
    </button>
  );
}

function writeWhat(write: ChangeWrite, nameOf: (id: string) => string): string {
  const op = write.operation?.op ?? "";
  const at = write.operation?.at ?? "";
  if (op === "outline") return t("flow.writes.outline");
  if (op === "section") return t("flow.writes.section", { name: nameOf(at) });
  if (op === "args") return t("flow.writes.args", { at });
  if (op === "swap") return t("flow.writes.swap", { at });
  if (op === "write") return t("flow.writes.write");
  return op;
}

function What({
  change,
  sections,
  onSection,
}: {
  change: FlowChange;
  sections: Section[];
  onSection: (id: string) => void;
}) {
  const nameOf = (id: string) => sections.find((s) => s.id === id)?.name ?? id;
  return (
    <>
      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        {change.writes.map((w) => {
          const section =
            w.operation?.op === "section" && sections.some((s) => s.id === w.operation?.at)
              ? (w.operation.at ?? null)
              : null;
          const moved = [...movedArgs(w), ...swappedCalls(w)];
          const steps = stepCounts(w);
          return (
            <li key={w.id} className="flex flex-col gap-0.5">
              <span className="flex flex-wrap items-baseline gap-x-2">
                {section ? (
                  <button
                    type="button"
                    onClick={() => onSection(section)}
                    className="cursor-pointer border-0 bg-transparent p-0 font-semibold text-foreground underline"
                  >
                    {writeWhat(w, nameOf)}
                  </button>
                ) : (
                  <b>{writeWhat(w, nameOf)}</b>
                )}
                {moved.map((m) => (
                  <code key={m} className="break-all text-processing-ink">
                    {m}
                  </code>
                ))}
                {(steps.added > 0 || steps.removed > 0) && (
                  <span className="text-muted-foreground">{t("flow.change.steps", steps)}</span>
                )}
              </span>
              {w.reason && <span className="whitespace-pre-wrap">{w.reason}</span>}
            </li>
          );
        })}
      </ol>
      <Net change={change} />
    </>
  );
}

function Net({ change }: { change: FlowChange }) {
  const net = netOf(change);
  if (!net) return null;
  return (
    <p className="m-0 mt-1 flex flex-wrap items-baseline gap-x-2 border-t border-line pt-1">
      <b>{t("flow.change.net")}</b>
      {net.nothing ? (
        <span>{t("flow.change.netNothing")}</span>
      ) : (
        <>
          {net.moved.map((m) => (
            <code key={m} className="break-all text-processing-ink">
              {m}
            </code>
          ))}
          {(net.added > 0 || net.removed > 0) && (
            <span className="text-muted-foreground">
              {t("flow.change.steps", { added: net.added, removed: net.removed })}
            </span>
          )}
          {!net.moved.length && !net.added && !net.removed && (
            <span className="text-muted-foreground">{t("flow.change.netOther")}</span>
          )}
        </>
      )}
    </p>
  );
}

function Grounds({
  change,
  onRange,
  onTrial,
}: {
  change: FlowChange;
  onRange: (trialId: string) => void;
  onTrial: (trialId: string) => void;
}) {
  if (!change.grounds.length)
    return <p className="m-0 text-muted-foreground">{t("flow.change.noGround")}</p>;
  return (
    <>
      {change.grounds.map((g) => (
        <p key={g.trial_id} className="m-0">
          {g.kind === "range"
            ? t("flow.change.groundRange", {
                arg: g.arg ?? "",
                at: g.at ?? "",
                from: g.labels?.[0] ?? "",
                to: g.labels?.at(-1) ?? "",
                count: g.labels?.length ?? 0,
                chosen: g.label ?? "—",
              })
            : t("flow.change.groundTrial", {
                kind: g.kind ? t(`flow.trial.kind.${g.kind}`) : "",
                chosen: g.label ?? "—",
              })}{" "}
          {g.kind === "range" && (
            <button
              type="button"
              onClick={() => onRange(g.trial_id)}
              className="text-action underline"
            >
              {t("flow.change.openRange")}
            </button>
          )}
          {g.kind === "way" && (
            <button
              type="button"
              onClick={() => onTrial(g.trial_id)}
              className="text-action underline"
            >
              {t("flow.change.openTrial")}
            </button>
          )}
          {g.derived && (
            <span className="block text-tiny text-muted-foreground">
              {t("flow.change.derived")}
            </span>
          )}
        </p>
      ))}
    </>
  );
}

function Told({ change }: { change: FlowChange }) {
  return (
    <>
      {change.asked && (
        <p className="m-0 whitespace-pre-wrap">
          <span className="text-muted-foreground">
            {t("flow.change.asked", { who: actorName(change.asked.by) })}
          </span>{" "}
          {change.asked.text}
        </p>
      )}
      {change.told && (
        <p className="m-0 max-h-48 overflow-y-auto whitespace-pre-wrap">
          <span className="text-muted-foreground">
            {t("flow.change.told", { who: actorName(change.changed_by) })}
          </span>{" "}
          {change.told.text}
        </p>
      )}
    </>
  );
}

function Judge({ datasetId, change }: { datasetId: string; change: FlowChange }) {
  const [words, setWords] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const judge = async (judgment: "agree" | "disagree") => {
    setBusy(true);
    setProblem(null);
    try {
      await api(
        `/v1/datasets/${datasetId}/flow/changes/${encodeURIComponent(change.id)}/judgments`,
        { body: { judgment, ...(words.trim() ? { words: words.trim() } : {}) } },
      );
      setWords("");
      invalidate(datasetId, "flow");
    } catch (error) {
      setProblem(t("flow.judge.failed", { error: (error as Error).message }));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {change.judgments.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {change.judgments.map((j, i) => (
            <li key={j.id} className={i ? "text-tiny text-muted-foreground" : ""}>
              <b className={j.judgment === "agree" ? "text-annotated" : "text-failed"}>
                {t(`flow.judge.${j.judgment}`)}
              </b>{" "}
              {j.words} <span className="text-tiny text-muted-foreground">{when(j.judged_at)}</span>
            </li>
          ))}
        </ul>
      )}
      <textarea
        value={words}
        onChange={(e) => setWords(e.target.value)}
        rows={2}
        placeholder={t("flow.judge.words")}
        aria-label={t("flow.judge.words")}
        className="rounded-md border border-line bg-sheet px-2 py-1 text-body"
      />
      <span className="flex gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void judge("agree")}
          className="rounded-md border border-annotated px-3 py-0.5 text-annotated disabled:opacity-50"
        >
          {t("flow.judge.agree")}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void judge("disagree")}
          className="rounded-md border border-failed px-3 py-0.5 text-failed disabled:opacity-50"
        >
          {t("flow.judge.disagree")}
        </button>
      </span>
      {problem && (
        <p role="alert" className="m-0 text-small text-failed">
          {problem}
        </p>
      )}
    </>
  );
}
