import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { ApiError } from "@/api/client";
import type { JobList } from "@/api/types";
import { keyOf, queryClient, readApi } from "@/lib/useApi";

const BUSY_MS = 2000;
const IDLE_MS = 5000;
const JOBS = "/v1/jobs";

export function turned(before: boolean | null, now: boolean): boolean {
  return before !== null && before !== now;
}

export function busy(jobs: JobList | undefined): boolean {
  return Boolean(jobs && jobs.running + jobs.queued > 0);
}

export function every(jobs: JobList | undefined): number {
  return busy(jobs) ? BUSY_MS : IDLE_MS;
}

export function notAnswering(error: unknown): boolean {
  if (error instanceof ApiError) return error.status >= 502 && error.status <= 504;
  return (
    error instanceof TypeError || (error instanceof DOMException && error.name === "TimeoutError")
  );
}

export function recentWork(jobs: JobList | undefined) {
  return jobs?.jobs.map((j) => j.id + ":" + j.state).join("|") ?? "";
}

export function refreshDuringWork(key: readonly unknown[], success: boolean) {
  if (key.length === 2 && key[0] === "v1" && key[1] === "jobs") return false;
  return !success || key[3] !== "flow" || key[4] !== "looks";
}

export function useWorkWatch(): boolean {
  const jobs = useQuery<JobList>({
    queryKey: keyOf(JOBS),
    queryFn: ({ signal }) => readApi<JobList>(JOBS, signal),

    refetchOnWindowFocus: "always",
    refetchInterval: (query) => every(query.state.data),
  });
  const now = busy(jobs.data);
  const before = useRef<boolean | null>(null);
  const recent = useRef<string | null>(null);
  const stamp = recentWork(jobs.data);

  useEffect(() => {
    if (jobs.dataUpdatedAt === 0) return;
    if (now || turned(before.current, now) || (recent.current !== null && recent.current !== stamp))
      void queryClient.invalidateQueries(
        {
          predicate: (query) => refreshDuringWork(query.queryKey, query.state.status === "success"),
        },
        { cancelRefetch: false },
      );
    before.current = now;
    recent.current = stamp;
  }, [jobs.dataUpdatedAt, now, stamp]);
  return jobs.isError && notAnswering(jobs.error);
}
