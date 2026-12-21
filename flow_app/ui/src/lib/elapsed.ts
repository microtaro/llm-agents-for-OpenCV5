import { useEffect, useState } from "react";
import type { AgentKey, Job } from "@/api/types";
import { has, t } from "@/i18n";

export function answeringJobs(jobs: Job[], agent: AgentKey, lines?: Set<number>): Job[] {
  return jobs.filter(
    (j) =>
      j.agent === agent &&
      j.kind !== "run" &&
      j.active &&
      (!lines || (j.request_event_id !== null && lines.has(j.request_event_id))),
  );
}

export function answeringSince(jobs: Job[], agent: AgentKey, lines?: Set<number>): string | null {
  return (
    answeringJobs(jobs, agent, lines)
      .map((j) => j.created_at)
      .sort()[0] ?? null
  );
}

export function secondsSince(iso: string, nowMs: number): number {
  return Math.max(0, Math.floor((nowMs - Date.parse(iso)) / 1000));
}

export function turnTimer(clock: NonNullable<Job["turn_time"]>): string {
  const mmss = (s: number) => Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  return t("side.timer", {
    elapsed: mmss(clock.limit_seconds - clock.remaining_seconds),
    remaining: mmss(clock.remaining_seconds),
  });
}

export function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [on]);
  return now;
}

export function toolName(name: string, args: Record<string, unknown> = {}): string {
  const [tool, kind] = name.split(":");
  const page = typeof args.page === "number" && args.page > 1 ? args.page : null;
  const words = has(`tool.${tool}`)
    ? t(`tool.${tool}`, { type: kind && has(`object.${kind}`) ? t(`object.${kind}`) : kind })
    : tool;
  return page ? words + t("tool.page", { page }) : words;
}

export function doingWords(job: Job | undefined): {
  now: string | null;
  done: string | null;
  last: string | null;
} {
  const going = job?.doing?.going ?? [];
  const counts = new Map<string, number>();
  const latest = job?.doing?.done?.at(-1);
  for (const tool of job?.doing?.done ?? []) {
    const name = toolName(tool);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return {
    last: latest ? toolName(latest) : null,
    now: going.length
      ? t("doing.now", { what: going.map((c) => toolName(c.tool, c.args)).join(t("doing.join")) })
      : null,
    done: counts.size
      ? t("doing.done", {
          what: [...counts]
            .map(([tool, count]) => t("doing.count", { what: tool, count }))
            .join(t("doing.join")),
        })
      : null,
  };
}
