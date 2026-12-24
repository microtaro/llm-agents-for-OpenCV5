import type { ArrayPart, SavedPart } from "@/flow/arrayPart";

import type {
  AgentEvent,
  AgentInfo,
  Badge,
  AgentKey,
  EntryStep,
  ObjectType,
  OutcomePlace,
  Proposal,
  QuestionOption,
  Shown,
  StageName,
} from "@/api/types";
import type { Shown as FlowShown } from "@/flow/flowData";
import { t } from "@/i18n";
import type { Said } from "./decisions";
import { calledName, madeDataset } from "@/lib/library";
import { basisWords } from "./planParts";
import type { Purpose } from "./selection";
import { placeOfWorker } from "./home";
import { screenName, stageOf } from "./stages";
import {
  imageLoupe,
  type LoupeAt,
  type PlanRef,
  planOf,
  planQuery,
  resultLoupe,
  type Route,
  whereQuery,
} from "./route";
import { objectsOf, textOf } from "./values";

export interface LookingAt {
  flow_labels?: string[];
  view?: "gallery" | "flow" | "report" | "history" | "output";
  dataset_id?: string;
  step?: string;
  flow?: {
    array_part?: ArrayPart;
    plane?: number;
    result?: { selected_values?: SavedPart };
    compared_with?: { selected_values?: SavedPart };
    output_boxes?: number[][];
    channel?: number;
    signed_limit?: number;
    output_frame?: {
      width: number;
      height: number;
      dataset: string;
      color_space?: string;
      region_values?: {
        box: number[];
        channels: { finite: number; mean: number | null; min: number | null; max: number | null }[];
      }[];
    };
    targets?: string[];
    selection?: { key: string; kind: string; name: string }[];
    write?: number | null;
    revision?: number;
    section?: string;
    step?: string;
    section_name?: string;
    goal_output?: string;
    inlet?: string;
    outlet?: string;
    run?: string;
    before?: string;
    range?: string;
    study?: { trial_id: string; image_id: string; output: string; reference: number };
    study_preview_only?: { at: string; arg: string; call?: string | null; image: string };
    output?: string;
    item?: number;
    moved?: { at: string; arg: string; value: number }[];
    preview_only?: { at: string; arg: string; value: number; was?: unknown }[];
    correct?: boolean;
  };
  stage?: StageName;

  screen?: Purpose;
  image_id?: string;
  image_name?: string;

  previous_image?: string;
  next_image?: string;

  picked?: string[];

  came_from?: AgentKey;

  showing?: { type: ObjectType; where: Shown["where"]; title: string };

  record_id?: string;
  record_number?: number;

  write?: number;
  revision?: number;

  pointed?: { xywh: number[] }[];

  picture?: string;
}

export function marksOf(agent: AgentInfo | undefined): {
  count: number;
  trouble: boolean;
  working: boolean;
} {
  if (!agent) return { count: 0, trouble: false, working: false };
  return {
    count: agent.waiting + agent.trouble,
    trouble: agent.trouble > 0,
    working: agent.running + agent.queued > 0,
  };
}

export function hasNew(lastId: number | undefined, seenId: number | undefined): boolean {
  return lastId !== undefined && lastId > (seenId ?? 0);
}

export function turnBoxOf(proposals: Proposal[], agent: AgentKey): Proposal | undefined {
  return proposals.find((p) => p.agent === agent && (p.waiting || p.trouble));
}

export function boxesOn(proposals: Proposal[], stage: StageName): Proposal[] {
  return proposals.filter((p) => p.waiting && p.stage === stage);
}

export function targetsOf(proposal: Pick<Proposal, "args" | "preview">): string[] {
  const args = proposal.args;
  if (Array.isArray(args.image_ids)) return args.image_ids.map(String);
  if (typeof args.image_id === "string") return [args.image_id];
  const preview = proposal.preview ?? {};
  if (Array.isArray(preview.images)) {
    return preview.images
      .map((image) => (image && typeof image === "object" ? (image as { id?: string }).id : null))
      .filter((id): id is string => typeof id === "string");
  }
  return [];
}

export function afterOf(proposal: Proposal): [string, Record<string, string | number>][] {
  const preview = proposal.preview ?? {};
  const lines: [string, Record<string, string | number>][] = [];
  const targets = targetsOf(proposal);
  if (targets.length) lines.push(["band.after.images", { count: targets.length }]);
  lines.push(...dataAfter(proposal.tool, preview));
  return lines;
}

function dataAfter(
  tool: string,
  preview: Record<string, unknown>,
): [string, Record<string, string | number>][] {
  const num = (value: unknown) => (typeof value === "number" ? value : 0);
  switch (tool) {
    case "flow_select":
      return [
        ["band.after.flow_select", { count: num(preview.images) }],
        ...(preview.previous
          ? [
              ["band.after.previousFlow", { revision: num(preview.previous) }] as [
                string,
                Record<string, string | number>,
              ],
            ]
          : []),
      ];
    case "confirm":
      return [
        ["band.after.confirm", { count: num(preview.images), revision: textOf(preview.revision) }],
      ];
    case "dataset_add_images":
      return [
        ...(num(preview.tasks) > 1 ? [["task.shared", { count: num(preview.tasks) }] as Said] : []),
        ["band.after.add", { found: num(preview.found), skipped: num(preview.skipped) }],
        ...kept(preview),
      ];
    case "dataset_remove_images":
      return [
        ...(num(preview.tasks) > 1 ? [["task.shared", { count: num(preview.tasks) }] as Said] : []),
        [
          "band.after.remove",
          {
            images: namesText(
              objectsOf<{ id: string; name: string }>(preview.images).map((i) => i.name),
            ),
          },
        ],
      ];
    case "dataset_rename":
      return [["band.after.rename", { from: textOf(preview.from), to: textOf(preview.to) }]];
    case "task_create":
      return [["band.after.task", { name: textOf(preview.name), title: textOf(preview.title) }]];
    case "dataset_create":
      return [
        [
          "band.after.create",
          {
            name: textOf(preview.name),
            found: num(preview.found),
            purpose: textOf(preview.purpose),
          },
        ],
        ...kept(preview),
      ];
    case "dataset_from": {
      const sources = objectsOf<{ id: string; name: string }>(preview.sources);
      return [
        [
          "band.after.from",
          {
            name: textOf(preview.name),
            sources: sources.map((d) => calledName(d)).join(t("text.list")),
            images: num(preview.images),
          },
        ],
        ...(!preview.instruction
          ? [["band.after.from.noplan", {}] as [string, Record<string, string>]]
          : []),
        ...(preview.instruction && sources[0]
          ? [
              ["band.after.from.plan", { source: calledName(sources[0]) }] as [
                string,
                Record<string, string>,
              ],
            ]
          : []),
      ];
    }
    case "dataset_import":
      return [
        [
          "band.after.import",
          {
            path: textOf(preview.path),
            names: objectsOf<{ id: string; name: string }>(preview.datasets)
              .map((d) => d.name)
              .join(t("text.list")),
            images: num(preview.images),
          },
        ],
      ];
    case "dataset_delete":
      return [
        [
          "band.after.delete",
          {
            name: calledName(preview.dataset as { number?: number; name: string }),
            runs: num(preview.runs),
            trials: num(preview.trials),
            versions: num(preview.instructions),
            freed: num(preview.freed_images),
          },
        ],
        ...(num(preview.tasks) > 1
          ? [["task.delete", { count: num(preview.tasks) }] as [string, Record<string, number>]]
          : []),
        ...(num(preview.unrecoverable)
          ? [
              ["band.after.delete.lost", { count: num(preview.unrecoverable) }] as [
                string,
                Record<string, number>,
              ],
            ]
          : []),
      ];
    default:
      return [];
  }
}

function namesText(names: string[]): string {
  const shown = names.slice(0, 3).join(t("text.list"));
  return names.length > 3 ? t("work.note.more", { names: shown, count: names.length - 3 }) : shown;
}

function kept(preview: Record<string, unknown>): [string, Record<string, number>][] {
  const count = typeof preview.kept === "number" ? preview.kept : 0;
  return count ? [["band.after.kept", { count }]] : [];
}

export const openQuestion = (lines: AgentEvent[]): AgentEvent | undefined =>
  lines.filter((e) => e.kind === "question" && !e.closed_at && !e.data?.superseded).at(-1);
export function decisionIds(line: AgentEvent) {
  const ids = line.data?.decision_ids ?? line.data?.proposal_ids;
  return Array.isArray(ids)
    ? [...new Set(ids.filter((id): id is string => typeof id === "string"))]
    : [];
}
export function answeredIn(lines: AgentEvent[]) {
  const owners = new Map<string, number>();
  const question = openQuestion(lines);
  for (const line of lines) {
    const ids = decisionIds(line);
    if (
      question &&
      line.id > question.id &&
      ids.every((id) => (owners.get(id) ?? Infinity) <= question.id)
    )
      continue;
    if (Array.isArray(line.data?.decision_ids) || ids.some((id) => !owners.has(id)))
      for (const id of ids) owners.set(id, line.id);
  }
  return owners;
}
export function numbered(
  lines: AgentEvent[],
  waiting: Proposal[],
  lineOf: Map<string, number>,
): { question?: AgentEvent; line?: number } {
  const question = openQuestion(lines);
  const line = waiting.reduce((latest, box) => Math.max(latest, lineOf.get(box.id) ?? 0), 0);
  if (question && question.id >= line) return { question };
  return line ? { line } : {};
}
export interface ProposalChoice {
  what: "do" | "leave" | "all" | "none";
  boxes: Proposal[];
}
export function choicesOf(boxes: Proposal[]): ProposalChoice[] {
  if (!boxes.length) return [];
  if (boxes.length === 1)
    return [
      { what: "do", boxes },
      { what: "leave", boxes },
    ];
  const waiting = boxes.filter((b) => b.waiting);
  return [
    ...boxes.map((b): ProposalChoice => ({ what: "do", boxes: [b] })),
    { what: "all", boxes: waiting },
    { what: "none", boxes: waiting },
  ];
}
export function withdrawnWhy(
  outcome: Record<string, unknown> | null | undefined,
): [string, Record<string, string>] {
  const cause = (outcome?.cause ?? null) as {
    kind?: string;
    images?: { name: string; record_number: number | null; going?: boolean }[];

    names?: string[];
    image?: string;
    revision?: number;
  } | null;
  switch (cause?.kind) {
    case "passed":
      return ["withdrawn.cause.passed", {}];
    case "results":
      return [
        "withdrawn.cause.results",
        {
          images: (cause.images ?? [])
            .map((i) =>
              t(
                !i.record_number
                  ? "withdrawn.cause.image"
                  : i.going
                    ? "withdrawn.cause.image.going"
                    : "withdrawn.cause.image.done",
                { name: i.name, run: String(i.record_number ?? "") },
              ),
            )
            .join(t("text.list")),
        },
      ];

    case "flow_plan":
      return ["withdrawn.cause.flowPlan", {}];
    case "flow_images":
      return ["withdrawn.cause.flowImages", {}];
    case "flow_draft":
      return ["withdrawn.cause.flowDraft", {}];
    case "flow_selection":
      return ["withdrawn.cause.flowSelection", {}];
    case "flow_changed":
      return ["withdrawn.cause.flowChanged", {}];
    case "gone":
      return ["withdrawn.cause.gone", {}];
    case "removed":
      return ["withdrawn.cause.removed", { images: (cause.names ?? []).join(t("text.list")) }];
    case "renamed":
      return ["withdrawn.cause.renamed", { name: textOf((cause as { name?: string }).name) }];
    case "sources":
      return ["withdrawn.cause.sources", { names: (cause.names ?? []).join(t("text.list")) }];
    case "dataset":
      return ["withdrawn.cause.dataset", { name: textOf((cause as { name?: string }).name) }];
    default:

      return ["withdrawn.cause.unknown", {}];
  }
}

export function lookingOf(event: AgentEvent): LookingAt | null {
  const looking = event.data?.looking_at as LookingAt | undefined;
  return looking && (looking.image_name || looking.stage || looking.flow || looking.view)
    ? looking
    : null;
}

function messageFields<T extends object>(source: T, keys: (keyof T)[]): Partial<T> {
  const result: Partial<T> = {};
  for (const key of keys) if (Object.hasOwn(source, key)) result[key] = source[key];
  return result;
}

export function resendMessage(event: AgentEvent, chat: number | null) {
  if (
    event.kind !== "human" ||
    event.by !== "person" ||
    chat == null ||
    event.chat_id !== chat ||
    !event.text.trim()
  )
    return null;
  const message = { text: event.text, chat_id: chat };
  const saved = event.data?.looking_at as LookingAt | undefined;
  if (!saved) return message;
  const looking = messageFields(saved, [
    "view",
    "flow_labels",
    "dataset_id",
    "stage",
    "screen",
    "step",
    "image_id",
    "image_name",
    "previous_image",
    "next_image",
    "came_from",
    "picked",
    "showing",
    "record_id",
    "record_number",
    "write",
    "revision",
    "picture",
  ]);
  if (saved.pointed) looking.pointed = saved.pointed.map(({ xywh }) => ({ xywh }));
  if (saved.flow) {
    const f = saved.flow;
    looking.flow = messageFields(f, [
      "run",
      "before",
      "write",
      "revision",
      "section",
      "goal_output",
      "inlet",
      "outlet",
      "step",
      "targets",
      "output",
      "item",
      "channel",
      "plane",
      "signed_limit",
      "output_boxes",
      "array_part",
      "range",
      "study",
      "correct",
    ]);
    const moved = f.preview_only ?? f.moved;
    if (moved) looking.flow.moved = moved.map(({ at, arg, value }) => ({ at, arg, value }));
  }
  return { ...message, looking_at: looking };
}

export function runParts(
  badges: Pick<Badge, "kind" | "succeeded" | "waiting">[],
  total: number,
): { succeeded: number; failed: number; working: number; waiting: number } {
  const succeeded = badges.filter((b) => b.succeeded).length;
  const failed = badges.filter((b) => !b.succeeded && !b.waiting).length;
  const working = badges.filter((b) => b.kind === "running").length;
  return {
    succeeded,
    failed,
    working,
    waiting: Math.max(0, total - succeeded - failed - working),
  };
}

export function showLinkWords(shown: Shown): string {
  const title = shown.title || t(`object.${shown.type}`);
  if (shown.type === "outcome") return title;
  if (shown.type === "run" && shown.id) return t("side.show.images", { title, count: shown.count });
  if (shown.type === "image" && shown.image_id && !shown.xywh)
    return t("side.show.fullImage", { title });
  if (shown.id) return t("side.show.one", { title });
  if (shown.type === "image" || shown.type === "result")
    return t("side.show.images", { title, count: shown.count });
  if (shown.type === "run") return t("side.show.records", { title, count: shown.count });
  return t("side.show", { title, count: shown.count });
}

export function questionText(event: AgentEvent): string {
  const entry = event.data?.entry as { step?: EntryStep } | undefined;
  if (!entry?.step) return event.text;
  return t(`entry.q.${entry.step}`);
}

export function optionWords(option: QuestionOption): string {
  if (!option.say) return option.label;

  return t(`entry.o.${option.say}`);
}

export function rightWords(
  looking: LookingAt,
  word: (text: string) => string = (text) => text,
): string {
  const view =
    looking.view &&
    t(
      (
        {
          gallery: "apply.screen.annotate",
          flow: "flow.screen",
          report: "runs.screen",
          history: "report.tab.history",
          output: "out.title",
        } as const
      )[looking.view],
    );
  if (looking.flow) {
    const f = looking.flow;
    if (f.study) {
      const info = f.study_preview_only;
      return [
        t("review.compare"),
        info?.at,
        info?.call,
        info?.arg.replace(/\.(\d+)$/, "[$1]"),
        t("study.reference", { n: f.study.reference }),
        word(f.study.output),
        info?.image,
      ]
        .filter(Boolean)
        .join(" · ");
    }
    return [
      f.correct ? t("out.correction") : "",
      view ?? (f.run ? t("out.title") : t("out.flow")),
      looking.flow_labels?.map(word).join(" / ") ||
        (f.section_name && word(f.section_name)) ||
        f.selection?.map((item) => word(item.name)).join(" / ") ||
        f.targets
          ?.filter((key) => /^(result|input):/.test(key))
          .map((key) => word(key.slice(key.indexOf(":") + 1)))
          .join(" / "),
      f.goal_output && word(f.goal_output),
      f.output && word(f.output),
      f.plane != null ? t("planes.number", { n: f.plane + 1 }) : "",
      f.channel != null ? t("channels.index", { n: f.channel + 1 }) : "",
      f.output_boxes?.length ? t("pin.outputCount", { n: f.output_boxes.length }) : "",
      f.item != null ? "#" + (f.item + 1) : undefined,
      looking.image_name,
      looking.pointed?.length ? t("side.looking.pointed", { count: looking.pointed.length }) : "",
    ]
      .filter(Boolean)
      .join(" · ");
  }
  if (view) return [view, looking.image_name].filter(Boolean).join(" · ");
  const stage = looking.stage ? (stageOf(String(looking.stage)) ?? "production") : null;
  const place = looking.image_name
    ? t("side.looking.image", { image: looking.image_name })
    : stage
      ? t("side.looking.stage", { stage: screenName(stage, looking.screen) })
      : "";

  const plan = planOf(looking);
  return [
    place,
    looking.pointed?.length ? t("side.looking.pointed", { count: looking.pointed.length }) : "",
    looking.record_number ? t("run.number", { number: looking.record_number }) : "",
    plan ? basisWords(plan) : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

export type About = { line: number } | { box: string };

type FlowPlace = {
  reply?: import("./route").FlowRoute["reply"];
  results?: true;
  report?: string;
  assessment?: number;
  tab?: import("./route").ReportTab;
  shown: FlowShown | null;
  imageId: string | null;
  result?: string | null;
  against?: string | null;
  stepRef?: string | null;
  output?: string;
  item?: number;
  plane?: number;
  channel?: number;
  research?: "study" | "progress" | "goals" | "past" | "functions";
  range?: string | null;
  change?: string | null;
  finding?: string | null;
  trial?: string | null;
};

export function savedPlace(view: OutcomePlace): FlowPlace {
  const { run, image, against, step, ...detail } = view;
  return {
    shown: null,
    imageId: image ?? null,
    result: run,
    against: against ?? "",
    ...(step ? { stepRef: step } : {}),
    ...detail,
  };
}

export function changedPlace(change: {
  run: string;
  before?: string;
  image?: string;
  outcome?: OutcomePlace | null;
}): FlowPlace {
  return change.outcome
    ? savedPlace(change.outcome)
    : {
        shown: null,
        imageId: change.image ?? null,
        result: change.run,
        against: change.before ?? "",
      };
}

export type RightTarget =
  | { taskId: string }
  | {
      stage: "instruction";
      plan: PlanRef | null;
      about: About | null;

      recordId?: string;
    }
  | {
      stage: "production";
      screen: Purpose;
      recordId?: string;
      plan: PlanRef | null;

      box?: string;
    }
  | { objects: Shown }

  | { loupe: LoupeAt }

  | {
      flow: FlowPlace;
    }
  | { library: true };

const PLAN_TYPES: ObjectType[] = ["version", "draft"];

const RECORD_TYPES: ObjectType[] = ["run", "result"];

export function flowShown(id: string | null): FlowShown | null {
  if (!id) return null;
  if (id === "draft" || id.startsWith("worker:")) return id as FlowShown;
  const revision = Number(id);
  return Number.isInteger(revision) && revision > 0 ? revision : null;
}

export function screenOfBox(_box: Proposal): Purpose {
  return "annotate";
}

export function planOfBox(
  box: Pick<Proposal, "args" | "preview"> & Partial<Pick<Proposal, "state" | "outcome">>,
): PlanRef | null {
  const ran = box.state === "applied" ? box.outcome?.revision : undefined;
  if (typeof ran === "number") return { revision: ran };
  const held = (box.preview?.plan as { revision?: unknown } | null | undefined)?.revision;
  if (typeof held === "number") return { revision: held };
  return planOf({
    write: box.args.draft_write_id,
    revision: box.args.revision,
  });
}

export function rightOfBox(box: Proposal): RightTarget | null {
  if (box.tool === "task_create")
    return box.state === "applied" && typeof box.outcome?.id === "string"
      ? { taskId: box.outcome.id }
      : null;
  if (box.tool === "flow_select" && typeof box.args.run_id === "string")
    return { flow: { shown: null, imageId: null, result: box.args.run_id } };
  const plan = planOfBox(box);
  if (box.stage === "instruction") return { stage: "instruction", plan, about: { box: box.id } };
  if (box.stage === "production")
    return { stage: "production", screen: screenOfBox(box), plan, box: box.id };
  return null;
}

function rightOfRecord(recordId: string, trial: boolean, plan: PlanRef | null): RightTarget {
  return trial
    ? { stage: "instruction", plan, about: null, recordId }
    : { stage: "production", screen: "annotate", recordId, plan };
}

export function rightOfShown(
  shown: Shown,
  line: number,
  boxOf: (id: string) => Proposal | undefined,
  runOf: (runId: string) => { trial: boolean; revision: number } | undefined,
): RightTarget | null {
  if (PLAN_TYPES.includes(shown.type))
    return { stage: "instruction", plan: planOf(shown.where), about: { line } };
  if (shown.type === "outcome" && shown.outcome) return { flow: savedPlace(shown.outcome) };
  if (shown.type === "flow")
    return {
      flow: {
        shown: flowShown(shown.id),
        imageId: shown.image_id ?? null,
        ...(shown.display ? { reply: { line, write: shown.display.write } } : {}),
      },
    };
  if (shown.type === "study")
    return { flow: { shown: flowShown(shown.flow ?? shown.id), imageId: null, research: "study" } };
  if (shown.type === "range")
    return {
      flow: {
        shown: flowShown(shown.flow ?? null),
        imageId: null,
        range: shown.range ?? shown.id ?? "all",
      },
    };

  if (shown.type === "change" || shown.type === "finding" || shown.type === "trial")
    return {
      flow: {
        shown: flowShown(shown.flow ?? null),
        imageId: null,
        ...(shown.range ? { range: shown.range } : {}),

        ...((shown.change ?? (shown.type === "change" ? shown.id : null))
          ? { change: shown.change ?? shown.id }
          : {}),
        ...((shown.finding ?? (shown.type === "finding" ? shown.id : null))
          ? { finding: shown.finding ?? shown.id }
          : {}),
        ...((shown.trial ??
        (shown.type === "trial" && !shown.range && !shown.change ? shown.id : null))
          ? { trial: shown.trial ?? shown.id }
          : {}),
      },
    };
  const { image_id: image, record } = shown;
  if (shown.id && image && record)
    return {
      loupe: resultLoupe({
        image_id: image,
        record_id: record.id,
        trial: record.trial,
        revision: record.revision,
      }),
    };
  if (shown.id && image)
    return {
      loupe: {
        ...imageLoupe(image, planOf(shown.where)),
        ...(shown.xywh ? { xywh: shown.xywh } : {}),
      },
    };

  const shownBox = shown.type === "proposal" && shown.id ? boxOf(shown.id) : undefined;
  if (shownBox) return rightOfBox(shownBox);
  const id = shown.type === "run" ? shown.id : (shown.where.run as string | undefined);
  const run = id ? runOf(id) : undefined;
  if ((shown.type === "run" || shown.type === "result") && id && run)
    return rightOfRecord(id, run.trial, { revision: run.revision });
  return { objects: shown };
}

export function reportedPlace(line: AgentEvent): FlowPlace | undefined {
  const data = line.data;
  if (line.kind !== "ai" || !data || (Array.isArray(data.proposal_ids) && data.proposal_ids.length))
    return;
  const progress = data.flow_progress as { report?: { run: string; id: number } } | undefined;
  const submitted = progress?.report;
  if (!submitted?.run || !submitted.id) return;
  const show = data.show as Shown | undefined;
  if (show && !["outcome", "study", "change", "run", "result"].includes(show.type)) return;
  if (show?.outcome?.run && show.outcome.run !== submitted.run) return;
  return {
    shown: `worker:${line.agent}`,
    imageId: null,
    results: true,
    tab: "overview",
    report: submitted.run,
    assessment: submitted.id,
  };
}

export function rightOf(
  line: AgentEvent,
  boxOf: (id: string) => Proposal | undefined,
  runOf: (runId: string) => { trial: boolean; revision: number } | undefined,
): RightTarget | null {
  const data = line.data ?? {};
  const options = Array.isArray(data.options) ? data.options : [];
  const shown = data.show && typeof data.show === "object" ? (data.show as Shown) : null;
  if (
    line.kind === "question" &&
    (data.entry || data.item || options.some((o) => o?.plan || o?.start))
  )

    return shown && !PLAN_TYPES.includes(shown.type) && !RECORD_TYPES.includes(shown.type)
      ? rightOfShown(shown, line.id, boxOf, runOf)
      : {
          stage: "instruction",
          plan: planOf((data.premise ?? {}) as Record<string, unknown>),
          about: { line: line.id },
        };
  const made = madeDataset(line);
  if (made && (data.outcome as { collection_id?: string })?.collection_id) return { taskId: made };
  const submitted = reportedPlace(line);
  if (submitted) return { flow: submitted };

  const change = data.flow_change as
    | {
        status?: string;
        run?: string;
        before?: string;
        image?: string;
        outcome?: OutcomePlace | null;
      }
    | undefined;
  if (
    line.kind === "ai" &&
    change?.status === "ran" &&
    change.run &&
    (!shown || shown.type === "run" || shown.type === "result" || shown.type === "change") &&
    !(Array.isArray(data.proposal_ids) && data.proposal_ids.length)
  ) {
    return { flow: changedPlace({ ...change, run: change.run }) };
  }
  if (shown) return rightOfShown(shown, line.id, boxOf, runOf);
  const boxes = Array.isArray(data.proposal_ids) ? (data.proposal_ids as string[]) : [];
  const box = boxOf(boxes[0] ?? (data.note === "box_applied" ? String(data.proposal_id) : ""));
  if (box) return rightOfBox(box);
  if (data.note === "run_ended") {
    const plan = planOf({ revision: data.revision });
    return data.trial && typeof data.run_id === "string"
      ? rightOfRecord(data.run_id, true, plan)
      : { stage: "production", screen: "annotate", plan };
  }

  if (data.note === "handed" && placeOfWorker(String(data.to_agent) as AgentKey) === "library")
    return { library: true };
  return null;
}

export function planAbout(
  lines: AgentEvent[],
  about: About | null,
  boxOf: (id: string) => Proposal | undefined,
  runOf: (runId: string) => { trial: boolean; revision: number } | undefined,
): About | null {
  if (about) return about;
  for (const line of [...lines].reverse()) {
    if (line.data?.entry && line.closed_at) continue;
    const target = rightOf(line, boxOf, runOf);
    if (target && "stage" in target && target.stage === "instruction") return target.about;
  }
  return null;
}

export type PlanShows =
  | { kind: "entry"; line: AgentEvent }
  | { kind: "show"; show: Shown; line: AgentEvent }
  | { kind: "trial" };

export function planShows(about: About | null, lines: AgentEvent[]): PlanShows | null {
  if (!about) return null;
  if ("box" in about) return { kind: "trial" };
  const line = lines.find((l) => l.id === about.line);
  if (!line) return null;
  if (line.data?.entry) return line.closed_at ? null : { kind: "entry", line };
  const show = line.data?.show as Shown | undefined;
  return show ? { kind: "show", show, line } : { kind: "trial" };
}

function planShowsKey(shows: PlanShows | null): string {
  if (!shows) return "";
  if (shows.kind === "trial") return "trial";
  if (shows.kind === "entry") return `entry:${JSON.stringify(shows.line.data?.entry ?? null)}`;
  const { show } = shows;
  return `show:${show.type}:${show.id ?? ""}:${new URLSearchParams(whereQuery(show.where))}`;
}

export interface RightNow {
  screen: Route["screen"];
  stage: StageName | null;
  purpose: Purpose;
  recordId: string | null;

  imageId: string | null;

  plan: string;
  about: About | null;

  lines: AgentEvent[];
  objects: { type: ObjectType; where: string; id: string | null } | null;

  flow?: Omit<FlowPlace, "imageId"> | null;
  boxes: string[];
  viewed: string | null;
}

export function onRight(target: RightTarget, now: RightNow, planNow: PlanRef | null): boolean {
  if ("taskId" in target) return false;
  if ("library" in target) return now.screen === "library";
  if ("flow" in target && target.flow.report) {
    return (
      now.screen === "flow" &&
      !now.flow?.result &&
      now.flow?.tab === "overview" &&
      now.flow.report === target.flow.report &&
      now.flow.assessment === target.flow.assessment
    );
  }

  if (
    "flow" in target &&
    target.flow.result &&
    target.flow.imageId === null &&
    target.flow.against === undefined
  )
    return now.screen === "flow" && now.flow?.result === target.flow.result;
  if ("flow" in target)
    return (
      now.screen === "flow" &&
      now.flow?.shown === target.flow.shown &&
      now.flow?.reply?.line === target.flow.reply?.line &&
      (now.flow?.result ?? null) === (target.flow.result ?? null) &&
      (now.flow?.against ?? null) === (target.flow.against ?? null) &&
      (now.flow?.stepRef ?? null) === (target.flow.stepRef ?? null) &&
      (target.flow.output === undefined || now.flow?.output === target.flow.output) &&
      (target.flow.item === undefined || (now.flow?.item ?? 0) === target.flow.item) &&
      (target.flow.plane === undefined || (now.flow?.plane ?? 0) === target.flow.plane) &&
      (target.flow.channel === undefined || now.flow?.channel === target.flow.channel) &&
      (now.flow?.research ?? null) === (target.flow.research ?? null) &&
      (now.flow?.range ?? null) === (target.flow.range ?? null) &&
      (now.flow?.change ?? null) === (target.flow.change ?? null) &&
      (now.flow?.finding ?? null) === (target.flow.finding ?? null) &&
      (now.flow?.trial ?? null) === (target.flow.trial ?? null) &&
      now.imageId === target.flow.imageId
    );
  if ("loupe" in target)
    return (
      now.screen === "loupe" &&
      now.imageId === target.loupe.imageId &&
      now.stage === target.loupe.stage &&
      now.recordId === target.loupe.recordId &&
      now.plan === planQuery(target.loupe.plan ?? planNow)
    );
  if ("objects" in target)
    return (
      now.objects !== null &&
      now.screen === "objects" &&
      now.objects.type === target.objects.type &&
      now.objects.id === (target.objects.id ?? null) &&
      now.objects.where === new URLSearchParams(whereQuery(target.objects.where)).toString()
    );
  if (now.screen !== "gallery" || now.stage !== target.stage) return false;
  if (now.plan !== planQuery(target.plan ?? planNow)) return false;
  if (now.recordId !== (target.recordId ?? null)) return false;
  if (target.stage === "instruction")
    return (
      target.recordId !== undefined ||
      planShowsKey(planShows(now.about, now.lines)) ===
        planShowsKey(planShows(target.about, now.lines))
    );
  if (now.purpose !== target.screen) return false;
  return !target.box || now.boxes.includes(target.box) || now.viewed === target.box;
}

export function runEndCarded(
  event: AgentEvent,
  carded: Map<string, number>,
  boxOf: (id: string) => Proposal | undefined,
): boolean {
  const run = event.data?.note === "run_ended" ? event.data.run_id : null;
  return typeof run === "string" && [...carded.keys()].some((id) => boxOf(id)?.outcome?.id === run);
}

export function focusAsk() {
  document.querySelector<HTMLTextAreaElement>("[data-ask]")?.focus();
}

export function historyWords(chats: { id: number }[], current: number | null): string {
  const past = chats.filter((c) => c.id !== current).length;
  return past ? t("side.chat.history", { count: past }) : t("side.chat.historyNone");
}

export function toldByCard(event: AgentEvent, carded: Map<string, number>): boolean {
  const note = event.kind === "note" ? event.data?.note : null;
  const id = event.data?.proposal_id;
  return (
    typeof note === "string" &&
    note.startsWith("box_") &&
    note !== "box_made" &&
    typeof id === "string" &&
    carded.has(id)
  );
}
