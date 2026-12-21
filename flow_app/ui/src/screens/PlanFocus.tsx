import type { ReactNode } from "react";
import type { AgentEvent, Run, Shown } from "@/api/types";
import type { FigureImage } from "@/components/PlanFigure";
import { type About, planShows } from "@/lib/talk";
import { TrialView } from "./TrialView";

export function planFocus({
  datasetId,
  lines,
  about,
  trialRun,
}: {
  datasetId: string;
  lines: AgentEvent[];

  about: About | null;
  images: Map<string, FigureImage>;
  trialRun: Run | undefined;
}): ReactNode {

  const trial = trialRun ? (
    <TrialView datasetId={datasetId} runId={trialRun.id} imageIds={[]} />
  ) : null;

  const shown = (show: Shown): ReactNode => {

    const record = show.type === "run" ? show.id : (show.where.run as string | undefined);
    if ((show.type === "run" || show.type === "result") && record)
      return <TrialView datasetId={datasetId} runId={record} imageIds={[]} title={show.title} />;
    return null;
  };

  const shows = planShows(about, lines);
  if (shows?.kind === "entry") return null;
  if (shows?.kind === "show") return shown(shows.show);
  if (trial) return trial;
  return null;
}
