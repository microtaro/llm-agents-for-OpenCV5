import { useExampleText } from "@/i18n/exampleText";
import type { AgentEvent, AgentKey, Progress, Proposal, Run, Shown } from "@/api/types";
import { useRef } from "react";
import { t } from "@/i18n";
import { useApi } from "@/lib/useApi";
import { homeOf, stageNow, workerAt } from "@/lib/home";
import { usePlanSeen } from "@/lib/planParts";
import { go, planQuery, useRoute, whereQuery } from "@/lib/route";
import {
  type LookingAt,
  onRight,
  planAbout,
  rightOf,
  rightOfBox,
  rightOfShown,
  type RightNow,
  type RightTarget,
  rightWords,
} from "@/lib/talk";
import {
  useLater,
  usePurpose,
  useShownOnRight,
  useSideLayout,
  useViewedBox,
} from "@/lib/viewState";
import { api } from "@/api/client";
import { askToSee, useShowBox } from "./DecisionBand";
import { Talk, type TalkRight } from "./Talk";
import { WorkerTabs } from "./WorkerTabs";

export function useTalkTo(datasetId: string) {
  return (next: AgentKey) => {
    if (next !== workerAt("dataset")) go(homeOf(next, datasetId));
  };
}

export function AgentSide({
  datasetId,
  looking,
}: {
  datasetId: string;

  looking: LookingAt;
}) {
  const word = useExampleText();
  const base = `/v1/datasets/${datasetId}`;
  const agent = workerAt("dataset");
  const [layout, setLayout] = useSideLayout();
  const [purpose, setPurpose] = usePurpose(datasetId);
  const events = useApi<{ events: AgentEvent[] }>(`${base}/agents/${agent}/events`);
  const proposals = useApi<{ proposals: Proposal[] }>(`${base}/proposals`);
  const boxOf = (id: string) => proposals.data?.proposals.find((p) => p.id === id);
  const showBox = useShowBox(datasetId);
  const [, setViewed] = useViewedBox(datasetId);
  const runs = useApi<{ runs: Run[] }>(`${base}/runs`);

  const runOf = (id: string) => {
    const run = runs.data?.runs.find((r) => r.id === id);
    return run ? { trial: Boolean(run.trial), revision: run.instruction_revision } : undefined;
  };
  const route = useRoute();

  const flowShownFor = useRef<string | null>(null);

  const progress = useApi<Progress>(`${base}/progress`);
  const planNow = usePlanSeen(datasetId, null);
  const routePlan = usePlanSeen(datasetId, "plan" in route ? (route.plan ?? null) : null);
  const [shownRight] = useShownOnRight(datasetId);
  const [later] = useLater(datasetId);
  const [viewed] = useViewedBox(datasetId);
  const now: RightNow = {
    screen: route.screen,
    stage:
      route.screen === "gallery"
        ? (route.stage ?? (progress.data ? stageNow(progress.data) : null))
        : route.screen === "loupe"
          ? route.stage
          : null,
    purpose,
    recordId:
      route.screen === "gallery" || route.screen === "loupe" ? (route.recordId ?? null) : null,
    imageId: route.screen === "loupe" || route.screen === "flow" ? route.imageId : null,
    flow:
      route.screen === "flow"
        ? {
            shown: route.shown,
            reply:
              !route.process && !route.page && route.logicPath === undefined && !route.gallery
                ? route.reply
                : undefined,
            report: route.report,
            tab: route.tab,
            assessment: route.assessment,
            result: route.result,
            against: route.against,
            output: route.output,
            item: route.item,
            stepRef: route.stepRef,
            channel: route.channel,
            plane: route.plane,
            research: route.research,
            range: route.range ?? null,
            change: route.change ?? null,
            finding: route.finding ?? null,
            trial: route.trial ?? null,
          }
        : null,
    plan: planQuery(routePlan),
    about:
      route.screen === "gallery"
        ? (route.about ?? planAbout(events.data?.events ?? [], null, boxOf, runOf))
        : null,
    lines: events.data?.events ?? [],
    objects:
      route.screen === "objects"
        ? {
            type: route.type,
            where: new URLSearchParams(whereQuery(route.where)).toString(),
            id: route.id,
          }
        : null,
    boxes: shownRight.filter((id) => !later.includes(id)),
    viewed,
  };
  const isOnRight = (target: RightTarget | null) =>
    target !== null && onRight(target, now, planNow);

  const toRight = (target: RightTarget | null, asked = false) => {
    if (!target || isOnRight(target)) return;
    if ("taskId" in target) {
      go({ screen: "flow", datasetId: target.taskId, shown: null, imageId: null });
      return;
    }
    if ("library" in target) {
      go({ screen: "library" });
      return;
    }
    if ("objects" in target) {
      const { type, where, id, title } = target.objects;
      go({ screen: "objects", datasetId, type, where, id, title });
      return;
    }
    if ("loupe" in target) {
      go({ screen: "loupe", datasetId, ...target.loupe });
      return;
    }
    if ("flow" in target) {
      go({ screen: "flow", datasetId, ...target.flow });
      return;
    }
    if (target.stage === "production") {
      setPurpose(target.screen);

      const box = target.box ? boxOf(target.box) : undefined;
      if (box && asked) askToSee(box.id);

      if (box && asked) setViewed(box.waiting ? null : box.id);
      if (box && box.waiting) showBox(box);
    }
    const recordId = target.recordId ?? null;
    const about = target.stage === "instruction" ? target.about : null;

    go({
      screen: "gallery",
      datasetId,
      stage: target.stage,
      recordId,
      plan: target.plan,
      ...(about ? { about } : {}),
    });
  };
  const right: TalkRight = {

    follow: (lines, asked) => {
      if (
        !asked &&
        route.screen !== "gallery" &&
        route.screen !== "objects" &&
        route.screen !== "flow"
      )
        return;
      for (const line of [...lines].reverse()) {
        const target = rightOf(line, boxOf, runOf);
        if (target) {
          toRight(target, asked);
          return;
        }
      }
    },

    seeBox: (id) =>
      void (async () => {
        const box = boxOf(id) ?? (await api<Proposal>(`/v1/proposals/${id}`));
        toRight(rightOfBox(box), true);
      })(),
    seeShown: (shown: Shown, line: AgentEvent) =>
      toRight(rightOfShown(shown, line.id, boxOf, runOf), true),
    boxOnRight: (id) => {
      const box = boxOf(id);
      return box !== undefined && isOnRight(rightOfBox(box));
    },
    shownOnRight: (line) =>
      line.data?.show
        ? isOnRight(rightOfShown(line.data.show as Shown, line.id, boxOf, runOf))
        : false,

    noteOnRight: (line) => {
      const target = line.data?.proposal_id ? null : rightOf(line, boxOf, runOf);
      return target ? isOnRight(target) : null;
    },
    seeNote: (line) => toRight(rightOf(line, boxOf, runOf), true),

    decided: (box) => toRight(rightOfBox(box)),

    writingFlow: (jobId) => {
      if (flowShownFor.current === jobId) return;
      flowShownFor.current = jobId;
      if (route.screen !== "gallery" && route.screen !== "objects") return;
      toRight({ flow: { shown: `worker:${agent}`, imageId: null } });
    },
  };

  const choose = (next: AgentKey) => {
    if (layout.folded) setLayout({ folded: false });
    if (next !== agent) go(homeOf(next, datasetId));
  };

  return (
    <aside
      aria-label={t("side.panel")}
      className="flex min-h-0 min-w-0 flex-col bg-sheet max-[999px]:max-h-[70vh] min-[1000px]:h-full"
    >
      <WorkerTabs
        current={agent}
        datasetId={datasetId}
        folded={layout.folded}
        right={layout.right}
        onChoose={choose}
        onUnfold={() => setLayout({ folded: false })}
      />
      {!layout.folded && (
        <Talk
          place={datasetId}
          agent={agent}
          looking={looking}
          scope={
            route.screen === "flow" &&
            (route.results || route.research === "study" || route.research === "progress") &&
            !route.result
              ? t("runs.screen")
              : rightWords(looking, word)
          }
          right={right}
        />
      )}
    </aside>
  );
}
