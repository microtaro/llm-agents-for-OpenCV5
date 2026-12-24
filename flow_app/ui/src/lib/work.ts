import type { AgentEvent, Job } from "@/api/types";
import { t } from "@/i18n";
import { budgetWords } from "./selection";
import { planChangeText } from "./decisions";
import { withdrawnWhy } from "./talk";
import { skipText } from "./skips";
import { textOf } from "@/lib/values";
import { formatBytes } from "@/lib/bytes";

const LABEL: Record<string, string> = {
  count: "box.key.count",
  image_ids: "box.key.images",
};

function shown(value: unknown): string {
  if (Array.isArray(value)) return t("box.value.images", { count: value.length });
  return typeof value === "string" || typeof value === "number" ? String(value) : "—";
}

export function changedText(
  changed: Record<string, [unknown, unknown]> | null | undefined,
): string {
  if (!changed) return "";
  return Object.entries(changed)
    .filter(([key]) => key in LABEL)
    .map(([key, [before, after]]) => `${t(LABEL[key])} ${shown(before)}→${shown(after)}`)
    .join(t("box.join"));
}

export function runState(status: string, errorCode: string | null | undefined): string {
  if (status === "stopped" && errorCode === "budget_reached") return "budget_reached";
  if (status === "failed" && errorCode === "memory_short") return "memory_short";
  return status;
}

export function turnDuration(seconds: number): string {
  return seconds % 60 === 0
    ? t("work.limit.minutes", { n: seconds / 60 })
    : t("work.limit.seconds", { n: seconds });
}

export function turnTimeout(text: string | null, code?: unknown): string | null {
  const match = /^Exceeded the time limit \((\d+) s\)\.?$/.exec(text ?? "");
  if (match) return t("work.limit.reached", { limit: turnDuration(Number(match[1])) });
  return code === "turn_timeout" ? t("error.turn_timeout") : null;
}

export function noteText(event: Pick<AgentEvent, "data" | "text">): string {
  const data = event.data ?? {};
  const note = textOf(data.note) || event.text;

  if (note === "flow_selected") return t("out.selectedVersion", { n: Number(data.revision) });
  const images = imagesText(
    note === "run_ended" ? data.images : (data.outcome as Record<string, unknown> | null)?.images,
  );
  const of = images ? t("work.note.images", { images }) : "";
  if (note === "run_ended") {
    const limit = budgetWords(data.budget_per_image_usd, Number(data.total));

    const which = data.not_done ? "work.note.images_not_done" : "work.note.images";
    return (
      t(`work.note.run.${runState(textOf(data.status) || "failed", textOf(data.error_code))}`, {
        succeeded: textOf(data.succeeded),
        total: textOf(data.total),
        budget: limit.budget,
        limit: limit.total,
      }) + (images ? t(which, { images }) : "")
    );
  }
  if (note === "handed")
    return t("work.note.handed", { agent: t(`agent.${textOf(data.to_agent)}`) });

  if (note === "answer_names")
    return t("work.note.answer_names", {
      names: (Array.isArray(data.parts) ? (data.parts as Record<string, unknown>[]) : [])
        .map((p) => t("work.names.pair", { number: textOf(p.number), name: textOf(p.name) }))
        .join(t("box.join")),
    });
  if (note === "answer_unused")
    return t("work.note.answer_unused", {
      parts: (Array.isArray(data.parts) ? (data.parts as Record<string, unknown>[]) : [])
        .map((p) => t(`work.unused.${textOf(p.part)}`, { label: textOf(p.label) }))
        .join(t("box.join")),
    });
  if (note === "box_withdrawn")
    return t("work.note.box_withdrawn", {
      title: textOf(data.title),
      why: t(...withdrawnWhy(data.outcome as Record<string, unknown> | null)),
    });
  if (note === "box_made")
    return t("work.note.boxMade", {
      agent: t(`agent.${textOf(data.by_agent)}`),
      title: textOf(data.title),
    });

  const outcome = (data.outcome ?? {}) as Record<string, unknown>;
  const skipped = Array.isArray(outcome.skipped) ? (outcome.skipped as { reason: string }[]) : [];
  const without = skipped.length
    ? ` ${t("create.skipped", { count: skipped.length, why: skipText(skipped) })}`
    : "";
  if (note === "box_applied" && data.changed)
    return (
      t("work.note.box.changed", {
        title: textOf(data.title),
        changes: changedText(data.changed as Record<string, [unknown, unknown]>),
      }) +
      without +
      of
    );
  return t(`work.note.${note}`, { title: textOf(data.title) }) + without + of;
}

export function rightText(changes: Record<string, unknown> | null): string {
  return planChangeText(changes) || t("right.other");
}

export function imagesText(names: unknown): string {
  if (!Array.isArray(names) || !names.length) return "";
  const shown = names.slice(0, 3).map(textOf).join(", ");
  return names.length > 3 ? t("work.note.more", { names: shown, count: names.length - 3 }) : shown;
}

export function waitText(job: Job): string {
  if (job.wait_reason === "memory" && job.memory?.free_mb != null)
    return t("work.wait.memoryAmount", {
      free: formatBytes(job.memory.free_mb * 1024 * 1024),
      need: formatBytes(job.memory.need_mb * 1024 * 1024),
    });
  return job.wait_reason ? t(`work.wait.${job.wait_reason}`) : "";
}

export function jobTitle(job: Job): string {
  if (job.kind === "run") {
    const [kind, count] = job.title.split(":");
    return t(kind === "trial" ? "work.job.trial" : "work.job.run", { count: count ?? "" });
  }

  return `${t(`work.job.kind.${job.kind}`)}: ${job.title}`;
}
