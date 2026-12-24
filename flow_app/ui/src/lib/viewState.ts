import { useEffect, useSyncExternalStore } from "react";
import type { AgentKey, AttributeDefinition } from "@/api/types";
import { placeOfWorker, workerAt } from "./home";
import type { Purpose } from "./selection";
import { IMAGE_ORDERS, type ImageOrder } from "./shown";

const memory = new Map<string, string>();
const listeners = new Set<() => void>();

function readStored(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return memory.get(key) ?? null;
  }
}

function write(key: string, value: string | null) {
  try {
    if (value === null) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, value);
  } catch {
    if (value === null) memory.delete(key);
    else memory.set(key, value);
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function useStored(key: string): [string | null, (value: string | null) => void] {
  const value = useSyncExternalStore(subscribe, () => readStored(key));
  return [value, (next) => write(key, next)];
}

export function useStudyList(dataset: string, writeId: number) {
  const key = `agent-app.study.${dataset}.${writeId}`;
  const [order, saveOrder] = useStored(key + ".order");
  const [filter, saveFilter] = useStored(key + ".filter");
  return {
    order: order === "flow" || order === "goal" || order === "time" ? order : "priority",
    filter: filter ?? "",
    setOrder: (value: string) => saveOrder(value === "priority" ? null : value),
    setFilter: (value: string) => saveFilter(value || null),
  } as const;
}

export function useStudyPictures(dataset: string, trial: string) {
  const key = `agent-app.study.${dataset}.${trial}`;
  const [whole, setWhole] = useStored(key + ".whole");
  const [hidden, setHidden] = useStored(key + ".hidden");
  const [tinted, setTinted] = useStored(key + ".tint");
  return {
    all: whole === "1",
    marked: hidden !== "1",
    tint: tinted === "1",
    setAll: (value: boolean) => setWhole(value ? "1" : null),
    setMarked: (value: boolean) => setHidden(value ? null : "1"),
    setTint: (value: boolean) => setTinted(value ? "1" : null),
  };
}
export function useHistoryList(dataset: string) {
  const key = "opencv5.history.list." + dataset;
  const [filter, saveFilter] = useStored(key + ".filter");
  const [limit, saveLimit] = useStored(key + ".limit");
  const [more, saveMore] = useStored(key + ".details");
  return {
    filter: filter === "report" || filter === "plan" || filter === "decision" ? filter : "all",
    setFilter: (value: string) => saveFilter(value === "all" ? null : value),
    limit: Math.max(12, Number(limit) || 0),
    setLimit: (n: number) => saveLimit(n > 12 ? String(n) : null),
    more: more === "1",
    setMore: (value: boolean) => saveMore(value ? "1" : null),
  } as const;
}

export function useReportSections(scope: string) {
  const [value, save] = useStored("agent-app.report." + scope);
  const opened = new Set(value?.split(","));
  return (section: string) => ({
    open: opened.has(section),
    onToggle: ({ currentTarget }: { currentTarget: HTMLDetailsElement }) => {
      if (currentTarget.open === opened.has(section)) return;
      const next = new Set(opened);
      if (currentTarget.open) next.add(section);
      else next.delete(section);
      save([...next].join(",") || null);
    },
  });
}

export function useBackdrop(
  datasetId: string,
  sample?: { record: string; name: string },
): [string | null, (name: string | null) => void] {
  const [value, setValue] = useStored(
    "agent-app.backdrop." + datasetId + (sample ? ".sample." + sample.record : ""),
  );
  if (!sample) return [value, setValue];
  return [value === null ? sample.name : value || null, (name) => setValue(name ?? "")];
}

export function useTaskInput(taskId: string) {
  return useStored(`agent-app.taskInput.${taskId}`);
}

export function useImageOrder(datasetId: string): [ImageOrder, (next: ImageOrder) => void] {
  const [value, set] = useStored(`agent-app.order.${datasetId}`);
  const order = IMAGE_ORDERS.includes(value as ImageOrder) ? (value as ImageOrder) : "old";
  return [order, (next) => set(next === "old" ? null : next)];
}

export function usePurpose(datasetId: string): [Purpose, (next: Purpose) => void] {
  const [, set] = useStored(`agent-app.purpose.${datasetId}`);
  return ["annotate", (next) => set(next === "annotate" ? null : next)];
}

export type LibraryScreen = "import" | "delete" | "export";
export function useLibraryScreen(): [LibraryScreen, (next: LibraryScreen) => void] {
  const [value, set] = useStored("agent-app.library-screen");
  return [
    value === "delete" || value === "export" ? value : "import",
    (next) => set(next === "import" ? null : next),
  ];
}

export function useExportFolder(): [string | null, (path: string | null) => void] {
  return useLocal("agent-app.exportFolder");
}

export function useLibraryPicks(screen: LibraryScreen): [string[], (ids: string[]) => void] {
  const [value, set] = useStored(`agent-app.library-picks.${screen}`);
  const picks = value ? (JSON.parse(value) as string[]) : [];
  return [picks, (ids) => set(ids.length ? JSON.stringify(ids) : null)];
}

export function useLastObject(datasetId: string): [string | null, (id: string | null) => void] {
  return useStored(`agent-app.object.${datasetId}`);
}

export function useFilter(
  datasetId: string,
  stage: string,
  recordId: string | null,
): [string | null, (group: string | null) => void] {
  const run = stage !== "instruction" ? `.${recordId ?? ""}` : "";
  return useStored(`agent-app.filter.${datasetId}.${stage}${run}`);
}

export interface TableFind {
  text: string;
  mode: string;
  column: string | null;
  up: boolean;
}

export function useTableFind(
  datasetId: string,
  stage = "",
): TableFind & {
  set: (text: string, mode: string) => void;
  sort: (column: string | null, up: boolean) => void;
} {

  const [value, setValue] = useStored(`agent-app.find.${datasetId}${stage ? `.${stage}` : ""}`);
  const now: TableFind = {
    text: "",
    mode: "all",
    column: null,
    up: true,
    ...(value ? (JSON.parse(value) as Partial<TableFind>) : {}),
  };
  const save = (next: TableFind) =>
    setValue(next.text || next.mode !== "all" || next.column ? JSON.stringify(next) : null);
  return {
    ...now,
    set: (text, mode) => save({ ...now, text, mode }),
    sort: (column, up) => save({ ...now, column, up }),
  };
}

export function toggled(picks: string[], imageId: string, on: boolean): string[] {
  const rest = picks.filter((id) => id !== imageId);
  return on ? [...rest, imageId] : rest;
}

export function useLibraryFind(): [
  { query: string; order: string },
  (next: { query: string; order: string }) => void,
] {
  const [value, set] = useStored("agent-app.library");
  const found = value ? (JSON.parse(value) as { query: string; order: string }) : null;
  return [found ?? { query: "", order: "new" }, (next) => set(JSON.stringify(next))];
}

export function useHighlight(datasetId: string): [string[], (ids: string[]) => void] {
  const [value, set] = useStored(`agent-app.highlight.${datasetId}`);
  return [
    value ? (JSON.parse(value) as string[]) : [],
    (ids) => set(ids.length ? JSON.stringify(ids) : null),
  ];
}

export function useDraftView(datasetId: string): [string | null, (view: string | null) => void] {
  return useStored(`agent-app.draft-view.${datasetId}`);
}

function readLocal(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return memory.get(`local:${key}`) ?? null;
  }
}

function writeLocal(key: string, value: string | null) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    if (value === null) memory.delete(`local:${key}`);
    else memory.set(`local:${key}`, value);
  }
  for (const listener of listeners) listener();
}

function useLocal(key: string): [string | null, (value: string | null) => void] {
  const value = useSyncExternalStore(subscribe, () => readLocal(key));
  return [value, (next) => writeLocal(key, next)];
}

export function useLater(datasetId: string): [string[], (ids: string[]) => void] {
  const [value, set] = useStored(`agent-app.later.${datasetId}`);
  return [
    value ? (JSON.parse(value) as string[]) : [],
    (ids) => set(ids.length ? JSON.stringify(ids) : null),
  ];
}

export function placeKey(datasetId: string | null): string {
  return datasetId ?? "library";
}

export function useSeenLines(
  datasetId: string,
): [Partial<Record<AgentKey, number>>, (agent: AgentKey, id: number) => void] {
  const [value, set] = useLocal(`agent-app.seen.${datasetId}`);
  const seen = value ? (JSON.parse(value) as Partial<Record<AgentKey, number>>) : {};
  return [seen, (agent, id) => set(JSON.stringify({ ...seen, [agent]: id }))];
}

export interface SideLayout {
  width: number;
  right: boolean;
  folded: boolean;
}

export function useSideLayout(): [SideLayout, (next: Partial<SideLayout>) => void] {
  const [value, set] = useLocal("agent-app.side-layout");
  const now: SideLayout = {
    width: 360,
    right: false,
    folded: false,
    ...(value ? (JSON.parse(value) as Partial<SideLayout>) : {}),
  };
  return [now, (next) => set(JSON.stringify({ ...now, ...next }))];
}

export interface FlowPanel {
  right: boolean;
  folded: boolean;
}

export function useFlowPanel(): [FlowPanel, (next: Partial<FlowPanel>) => void] {
  const [value, set] = useLocal("agent-app.flow-panel");
  const now: FlowPanel = {
    right: true,
    folded: false,
    ...(value ? (JSON.parse(value) as Partial<FlowPanel>) : {}),
  };
  return [now, (next) => set(JSON.stringify({ ...now, ...next }))];
}

export function useChartHeight(): [number | undefined, (percent?: number) => void] {
  const [stored, save] = useLocal("agent-app.chart-height");
  const percent = Number(stored);
  return [
    percent > 0 && percent < 100 ? percent : undefined,
    (next) => save(next === undefined ? null : String(next)),
  ];
}

export function useFlowMiniMapFolded(): [boolean, (folded: boolean) => void] {
  const [value, set] = useLocal("agent-app.flow-minimap");
  return [value === "folded", (folded) => set(folded ? "folded" : null)];
}

export function useBandAt(
  datasetId: string,
): [Partial<Record<string, string>>, (at: Partial<Record<string, string>>) => void] {
  const [value, set] = useStored(`agent-app.band.${datasetId}`);
  return [
    value ? (JSON.parse(value) as Partial<Record<string, string>>) : {},
    (at) => set(JSON.stringify(at)),
  ];
}

export function useShownOnRight(datasetId: string): [string[], (ids: string[]) => void] {
  const [value, set] = useStored(`agent-app.shown-right.${datasetId}`);
  return [
    value ? (JSON.parse(value) as string[]) : [],
    (ids) => set(ids.length ? JSON.stringify(ids) : null),
  ];
}

export function talkPlaceOfBox(box: { agent: AgentKey; dataset_id: string | null }): string {
  return placeKey(placeOfWorker(box.agent) === "library" ? null : box.dataset_id);
}

export function toLineOfBox(box: {
  id: string;
  agent: AgentKey;
  dataset_id: string | null;
  chat_id?: number | null;
  line?: number;
}) {
  const place = talkPlaceOfBox(box);
  write(`agent-app.talk.${place}`, box.agent);
  if (box.chat_id) {
    const key = `agent-app.chat.${place}`;
    const chats = JSON.parse(readStored(key) ?? "{}") as Record<string, number | null>;
    write(key, JSON.stringify({ ...chats, [box.agent]: box.chat_id }));
  }
  write(`agent-app.line.${place}`, box.line ? String(box.line) : `box:${box.id}`);
}

export function useLineToShow(datasetId: string): [string | null, (id: string | null) => void] {
  return useStored(`agent-app.line.${datasetId}`);
}

export function enterToTalk(datasetId: string, chat?: number, line?: number) {
  if (line !== undefined) write(`agent-app.line.${datasetId}`, String(line));
  const key = `agent-app.chat.${datasetId}`;
  let chats: Record<string, number> = {};
  try {
    chats = JSON.parse(window.sessionStorage.getItem(key) ?? "{}");
  } catch {

  }
  const worker = workerAt("dataset");
  const { [worker]: _, ...others } = chats;
  write(key, JSON.stringify(chat === undefined ? others : { ...others, [worker]: chat }));
}

export function useLastFolder(): [string | null, (path: string | null) => void] {
  return useLocal("agent-app.lastFolder");
}

export function useLastDataset(): [string | null, (id: string | null) => void] {
  return useLocal("agent-app.lastDataset");
}

export function useRememberDataset(datasetId: string) {
  useEffect(() => writeLocal("agent-app.lastDataset", datasetId), [datasetId]);
}

export function useViewedBox(datasetId: string): [string | null, (id: string | null) => void] {
  return useStored(`agent-app.viewed.${datasetId}`);
}

export function useChatOf(
  datasetId: string,
): [Partial<Record<AgentKey, number>>, (agent: AgentKey, chat: number | null) => void] {
  const [value, set] = useStored(`agent-app.chat.${datasetId}`);
  const chats = value ? (JSON.parse(value) as Partial<Record<AgentKey, number>>) : {};
  return [
    chats,
    (agent, chat) => {
      const next = { ...chats };
      if (chat === null) delete next[agent];
      else next[agent] = chat;
      set(JSON.stringify(next));
    },
  ];
}

export interface FieldWriting {
  name: string;

  type: AttributeDefinition["type"] | "flow";
  choices: string;
}

export interface PlanWriting {
  editing?: "requirement" | "leave_out" | "acceptance";

  passRule?: { words: string; kind: string; label: string; value: string };
  rule?: string;
  fields?: Record<string, FieldWriting>;
}

export function usePlanWriting(datasetId: string): [PlanWriting, (next: PlanWriting) => void] {
  const [value, set] = useStored(`agent-app.plan-writing.${datasetId}`);
  const writing = value ? (JSON.parse(value) as PlanWriting) : {};
  return [writing, (next) => set(JSON.stringify(next))];
}

export function useAskDraft(
  place: string,
  agent: AgentKey,
  chat: number | null,
): [string, (text: string) => void] {
  const [value] = useStored(askKey(place));
  const drafts = askDrafts(value);
  const slot = chat === null ? agent : `${agent}:${chat}`;
  const begun = chat === null ? undefined : drafts[agent];
  useEffect(() => {
    if (begun !== undefined) writeAsk(place, { [agent]: "", [slot]: begun });
  }, [begun, place, agent, slot]);
  return [begun ?? drafts[slot] ?? "", (text) => writeAsk(place, { [agent]: "", [slot]: text })];
}

export function setAskDraft(place: string, agent: AgentKey, text: string) {
  writeAsk(place, { [agent]: text });
}
const askKey = (place: string) => `agent-app.ask.${place}`;
const askDrafts = (value: string | null) =>
  value ? (JSON.parse(value) as Record<string, string>) : {};
function writeAsk(place: string, next: Record<string, string>) {
  const drafts = { ...askDrafts(readStored(askKey(place))), ...next };
  const kept = Object.entries(drafts).filter(([, text]) => text);
  write(askKey(place), kept.length ? JSON.stringify(Object.fromEntries(kept)) : null);
}
