import { Activity } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { api } from "@/api/client";
import type { Job, JobList } from "@/api/types";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { t, when } from "@/i18n";
import { errorText } from "@/lib/errorText";
import { queryClient, useApi } from "@/lib/useApi";
import { jobTitle, turnTimeout, waitText } from "@/lib/work";

export function JobsButton({ datasetId }: { datasetId: string | null }) {
  const jobs = useApi<JobList>(datasetId ? `/v1/jobs?dataset=${datasetId}` : "/v1/jobs");
  const [open, setOpen] = useState(false);

  const act = (path: string, done: string) =>
    void api(path, { body: {} })
      .then(() => toast.success(done))
      .catch((reason) => toast.error(errorText(reason)))
      .finally(() => void queryClient.invalidateQueries());
  return (
    <>
      { }
      <Button onClick={() => setOpen(true)} title={t("work.jobs.title")}>
        <Activity className="size-4" aria-hidden />
        {t("work.jobs.summary", {
          running: jobs.data?.running ?? 0,
          queued: jobs.data?.queued ?? 0,
        })}
      </Button>
      <WorkJobs
        open={open}
        onOpenChange={setOpen}
        list={jobs.data ?? null}
        onCancel={(job) => act(`/v1/jobs/${job.id}/cancel`, t("work.job.cancelled"))}
      />
    </>
  );
}

export function WorkJobs({
  open,
  onOpenChange,
  list,
  onCancel,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  list: JobList | null;
  onCancel: (job: Job) => void;
}) {
  const jobs = list?.jobs ?? [];
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t("work.jobs.title")} wide>
      <div className="px-5 py-3">
        {jobs.length === 0 ? (
          <p className="m-0 text-sm text-muted-foreground">{t("work.jobs.none")}</p>
        ) : (
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted-foreground">
                <th className="py-1 pr-2 font-normal">{t("work.jobs.agent")}</th>
                <th className="py-1 pr-2 font-normal">{t("work.jobs.what")}</th>
                <th className="py-1 pr-2 font-normal">{t("work.jobs.state")}</th>
                <th className="py-1 pr-2 font-normal">{t("work.jobs.when")}</th>
                <th className="py-1 font-normal" />
              </tr>
            </thead>
            <tbody>
              {jobs.map((job) => {
                const live = job.active;
                const timeout =
                  job.kind === "answer_heavy" && job.state === "failed"
                    ? turnTimeout(job.error)
                    : null;
                return (
                  <tr key={job.id} className="border-b border-line align-top">
                    <td className="whitespace-nowrap py-1 pr-2">
                      {job.agent ? t(`agent.${job.agent}`) : ""}
                    </td>
                    <td className="py-1 pr-2">
                      <span className="line-clamp-2">{jobTitle(job)}</span>
                      {job.error && !timeout && (
                        <span className="block text-xs text-failed">{job.error}</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap py-1 pr-2">
                      {job.partial
                        ? t("work.partial")
                        : (timeout ?? t(`work.job.state.${job.state}`))}
                      { }
                      {!timeout && !job.partial && job.said && (
                        <span className="block text-xs text-muted-foreground">
                          {t(`work.job.said.${job.said}`)}
                        </span>
                      )}
                      {job.state === "queued" && (
                        <span className="block text-xs text-muted-foreground">
                          {t("work.job.position", { position: job.position ?? "" })} {waitText(job)}
                        </span>
                      )}
                      { }
                      {job.state === "running" && job.wait_reason && (
                        <span className="block text-xs text-muted-foreground">{waitText(job)}</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap py-1 pr-2 text-xs text-muted-foreground">
                      {when(job.ended_at ?? job.started_at ?? job.created_at)}
                    </td>
                    <td className="py-1 text-right">
                      { }
                      {live && job.kind !== "run" && (
                        <Button size="small" variant="link" onClick={() => onCancel(job)}>
                          {t("work.job.cancel")}
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </Dialog>
  );
}
