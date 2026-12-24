import { datasetName, useExampleText } from "@/i18n/exampleText";
import { Ellipsis } from "lucide-react";
import { QuitButton } from "@/components/QuitButton";
import { SettingsButton } from "@/components/SettingsButton";
import { ThemeToggle } from "@/components/ThemeToggle";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { api } from "@/api/client";
import type { Dataset, JobList, Proposal, StageName } from "@/api/types";
import { answeringSince, secondsSince, useNow } from "@/lib/elapsed";
import { errorText } from "@/lib/errorText";
import { WORKERS } from "@/lib/home";
import { queryClient, useApi } from "@/lib/useApi";
import { formatRoute, go, openFromPlan, type PlanRef, type FlowRoute } from "@/lib/route";
import type { Purpose } from "@/lib/selection";
import { useSideLayout } from "@/lib/viewState";
import { screenName } from "@/lib/stages";
import { boxesOn, screenOfBox } from "@/lib/talk";
import { t } from "@/i18n";
import { FlowChatButton } from "./AgentShell";
import { JobsButton } from "./WorkJobs";
import { sourceLines } from "@/lib/sources";

export function GalleryHeader({
  datasetId,
  dataset,
  stage,
  plan,
  screen,
  flowLocation,
  onPlan,
  onResults,
  onHistory,
  onGallery,
  onFlow,
}: {
  datasetId: string;
  dataset: Dataset | null;

  stage: StageName;

  plan: PlanRef | null;

  screen?: "flow" | "results" | "history" | "annotate";
  onPlan?: () => void;
  onResults?: () => void;
  onHistory?: () => void;
  onGallery?: () => void;
  onFlow?: () => void;
  flowLocation?: Pick<FlowRoute, "shown" | "imageId" | "process">;
}) {
  const word = useExampleText();

  const head = useRef<HTMLElement>(null);
  const [more, setMore] = useState(false);
  const mainPage = !!screen || stage === "instruction";
  const current = screen ?? (stage === "instruction" ? "plan" : "annotate");
  useEffect(() => {
    const element = head.current;
    if (!element) return;
    const observer = new ResizeObserver(() =>
      document.documentElement.style.setProperty("--gallery-head", `${element.offsetHeight}px`),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const jobs = useApi<JobList>(`/v1/jobs?dataset=${datasetId}`);

  const thinking = WORKERS.flatMap((agent) => {
    const since = answeringSince(jobs.data?.jobs ?? [], agent);
    return since ? [{ agent, since }] : [];
  });
  const nowMs = useNow(thinking.length > 0);

  const proposals = useApi<{ proposals: Proposal[] }>(`/v1/datasets/${datasetId}/proposals`);
  const waitingAt = (place: StageName, screen?: Purpose) =>
    boxesOn(proposals.data?.proposals ?? [], place).filter(
      (p) => p.waiting && p.tool !== "flow_select" && (!screen || screenOfBox(p) === screen),
    ).length;
  const screens: {
    key: "plan" | "flow" | "results" | "history" | Purpose;
    name: string;
    waiting: number;
  }[] = [
    { key: "plan", name: screenName("instruction"), waiting: waitingAt("instruction") },

    { key: "flow", name: t("flow.screen"), waiting: 0 },
    { key: "results", name: t("runs.screen"), waiting: 0 },
    { key: "history", name: t("report.tab.history"), waiting: 0 },
    {
      key: "annotate",
      name: t("apply.screen.annotate"),
      waiting: waitingAt("production", "annotate"),
    },
  ];
  const choose = (key: "plan" | "flow" | "results" | "history" | Purpose) => {
    if (mainPage && key === current) return;
    if (key === "plan" && onPlan) return onPlan();
    if (key === "results" && onResults) return onResults();
    if (key === "history" && onHistory) return onHistory();
    if (key === "flow" && onFlow) return onFlow();
    if (key === "annotate" && onGallery) return onGallery();
    if (key === "flow" || key === "results" || key === "history" || key === "annotate") {
      if (current === "plan" && openFromPlan(datasetId, key)) return;
      go({
        screen: "flow",
        datasetId,
        shown: null,
        imageId: null,
        ...flowLocation,
        results: key === "results" || key === "history" ? true : undefined,
        tab: key === "history" ? "history" : undefined,
        gallery: key === "annotate" ? true : undefined,
      });
      return;
    }
    go({
      screen: "gallery",
      datasetId,
      stage: "instruction",
      recordId: null,
      plan,
    });
  };
  const sources = sourceLines(dataset?.sources ?? []);
  return (

    <header ref={head} className="@container/dataset sticky top-0 z-30 shrink-0 bg-sheet">
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 border-b border-line px-4 py-1.5 @max-[700px]/dataset:gap-x-1.5">
        <div className="dataset-location flex min-w-0 flex-1 items-center gap-x-3 @max-[700px]/dataset:gap-x-2">
          <div className="flex min-w-0 shrink-0 items-center gap-x-2.5">
            { }
            <nav
              aria-label={t("gallery.path")}
              className="flex shrink-0 items-center gap-x-1.5 text-title @max-[700px]/dataset:text-small"
            >
              <a
                href={formatRoute({ screen: "library" })}
                title={t("gallery.close.title")}
                className="text-action underline underline-offset-2"
              >
                {t("gallery.path.library")}
              </a>
              <span aria-hidden className="text-muted-foreground">
                {t("gallery.path.separator")}
              </span>
            </nav>
            { }
            <h1 className="m-0 flex min-w-0 items-baseline overflow-hidden text-title @max-[700px]/dataset:text-body [&_button]:min-w-0 [&_button]:truncate">
              { }
              {dataset ? (
                <>
                  { }
                  <span className="mr-1.5 shrink-0 text-muted-foreground tabular-nums">
                    {t("dataset.number", { number: String(dataset.number) })}
                  </span>
                  <NameInPlace
                    dataset={dataset}
                    about={[
                      t("gallery.purpose", {
                        purpose: word(dataset.purpose) || t("task.unset"),
                        count: dataset.image_count,
                      }),
                      ...sources,
                    ]}
                  />
                </>
              ) : (
                "…"
              )}
            </h1>
          </div>
          {dataset && <TaskPicker dataset={dataset} />}
        </div>
        {mainPage && <FlowChatButton />}
        <button
          type="button"
          aria-expanded={more}
          onClick={() => setMore(!more)}
          aria-label={t("logic.moreActions")}
          className="relative grid size-9 place-items-center rounded-md border border-line bg-sheet @min-[700px]/dataset:hidden"
        >
          <Ellipsis size={18} />
          {!!thinking.length && (
            <span className="absolute top-0 right-0 size-2 rounded-full bg-processing" />
          )}
        </button>
        <div
          className={`flex max-w-full shrink-0 flex-wrap items-center gap-x-3.5 gap-y-2 ${more ? "@max-[700px]/dataset:w-full" : "@max-[700px]/dataset:hidden"}`}
        >
          {thinking.map(({ agent, since }) => (
            <span
              key={agent}
              role="status"
              className="flex items-center gap-1.5 text-body text-muted-foreground tabular-nums min-[1000px]:max-[1450px]:hidden"
            >
              <span className="size-3 animate-spin rounded-full border-2 border-processing border-t-transparent motion-reduce:animate-none" />
              {t("right.thinking", {
                agent: t(`agent.${agent}`),
                seconds: secondsSince(since, nowMs),
              })}
            </span>
          ))}
          <JobsButton datasetId={datasetId} />
          { }
          <SettingsButton />
          <ThemeToggle />
          <QuitButton />
        </div>
      </div>
      <nav
        aria-label={t("apply.screen")}
        className="dataset-pages flex gap-1 border-b-2 border-action bg-surface px-4"
      >
        {screens.map(({ key, name, waiting }) => {
          const label = waiting ? `${name} ${t("apply.screen.waiting", { count: waiting })}` : name;
          return (
            <button
              key={key}
              type="button"
              data-screen={key}
              aria-current={current === key ? "page" : undefined}
              aria-label={label}
              title={waiting ? label : undefined}
              onClick={() => choose(key)}
              className="relative cursor-pointer rounded-t-md font-medium whitespace-nowrap text-ink hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-action aria-[current=page]:bg-selected aria-[current=page]:font-bold aria-[current=page]:text-selected-ink"
            >
              {name}
              {waiting > 0 && (
                <span
                  aria-hidden
                  className="absolute top-0 -right-1 min-w-4 rounded-full bg-action px-1 text-tiny leading-4 text-primary-foreground tabular-nums"
                >
                  {waiting}
                </span>
              )}
            </button>
          );
        })}
      </nav>
    </header>
  );
}

function NameInPlace({ dataset, about }: { dataset: Dataset; about: string[] }) {
  const [name, setName] = useState<string | null>(null);
  const save = async () => {
    const next = name?.trim();
    setName(null);
    if (!next || next === datasetName(dataset)) return;
    try {
      await api(`/v1/datasets/${dataset.id}`, { method: "PATCH", body: { name: next } });
      void queryClient.invalidateQueries();
    } catch (reason) {
      toast.error(errorText(reason));
    }
  };
  if (name === null)
    return (
      <button
        type="button"
        title={[...about, t("dataset.rename")].join("\n")}
        onClick={() => setName(datasetName(dataset))}
        className="cursor-text rounded px-0.5 text-left hover:bg-hover"
      >
        {datasetName(dataset)}
      </button>
    );
  return (
    <input
      // oxlint-disable-next-line jsx-a11y/no-autofocus -- the name was pressed to be edited
      autoFocus
      aria-label={t("dataset.rename")}
      value={name}
      maxLength={100}
      onChange={(e) => setName(e.target.value)}
      onBlur={() => void save()}
      onKeyDown={(e) => {
        if (e.key === "Enter") void save();
        if (e.key === "Escape") setName(null);
      }}
      className="w-[24ch] min-w-0 max-w-full rounded-md border border-line bg-surface px-1.5 text-title"
    />
  );
}

function TaskPicker({ dataset }: { dataset: Dataset }) {
  const [busy, setBusy] = useState(false);
  const [, setLayout] = useSideLayout();
  const word = useExampleText();
  const tasks = dataset.tasks;
  if (!tasks?.length) return null;
  async function switchTo(value: string) {
    if (!value || busy || value === dataset.id) return;
    setBusy(true);
    try {
      let datasetId = value;
      if (value === "new") {
        const created = await api<Dataset>(`/v1/datasets/${dataset.id}/tasks`, { body: {} });
        datasetId = created.id;
        setLayout({ folded: false });
        void queryClient.invalidateQueries({ queryKey: ["v1", "datasets"] });
        void queryClient.invalidateQueries({ queryKey: ["v1", "library"] });
      }
      go({ screen: "flow", datasetId, shown: null, imageId: null });
    } catch (reason) {
      toast.error(errorText(reason));
    } finally {
      setBusy(false);
    }
  }
  return (
    <select
      className="min-w-0 max-w-[38rem] flex-1 truncate rounded-md border border-line bg-surface py-1 pl-1 text-body"
      aria-label={t("task.label")}
      title={word(dataset.purpose) || t("task.label")}
      value={dataset.id}
      disabled={busy}
      onChange={(e) => void switchTo(e.target.value)}
    >
      {tasks.map((task, i) => (
        <option key={task.id} value={task.id}>
          {t("task.number", { n: i + 1 })}
          {task.title ? " · " + word(task.title) : ""}
        </option>
      ))}
      <option value="new">{t("task.new")}</option>
    </select>
  );
}
