export type Geometry =
  | { type: "bbox"; xywh: [number, number, number, number] }
  | { type: "polygon"; points: [number, number][] }
  | {
      type: "mask";
      bbox_xywh: [number, number, number, number];
      mask_url?: string;
    };

export interface Annotation {
  id: string;
  label: string;
  geometry: Geometry;
  attributes: Record<string, string | number>;
  parent_id: string | null;

  number?: number | null;
  image_answer?: boolean;
}

export interface Source {
  folder: string | null;
  count: number;
}

export interface DatasetSummary {
  collection_id?: string;
  tasks?: { id: string; title: string }[];
  id: string;

  example_key?: string;

  number: number;
  name: string;
  purpose: string;
  created_at: string;
  image_count: number;
  latest_revision: number | null;
  requirement_key: string | null;

  labels: PutLabel[];

  last_at: string;
  sources: Source[];

  thumbnails: string[];

  bytes: number;

  shared: SharedImages[];
}

export interface SharedImages {
  dataset_id: string;
  name: string;
  images: number;
  bytes: number;
}

export interface Deletion {
  tasks?: number;
  images: number;
  runs: number;
  trials: number;
  instructions: number;
  active_run: boolean;

  freed_images: number;
  freed_bytes: number;

  unrecoverable: number;

  shared: SharedImages[];
}

export interface DatasetImage {
  image_id: string;
  name: string;
  width: number;
  height: number;
  position: number;
  added_at: string;
  source_path: string | null;
}

export interface Dataset extends DatasetSummary {
  images: DatasetImage[];
}

export type StageName = "instruction" | "production";

export type PlanItemName =
  | "requirement"
  | "trial"
  | "leave_out"
  | "goal"
  | "references"
  | "acceptance"
  | "text";

export type PlanItemStatus = "open" | "agent" | "person" | "used" | "external";

export interface PlanRequest {
  text: string;
  looking_at?: import("@/lib/talk").LookingAt;
}

export interface PlanState {
  user_requests?: PlanRequest[];
  plan: InstructionContent | null;

  write_id: number | null;
  revision: number | null;
  items: {
    item: PlanItemName;
    status: PlanItemStatus;
    author?: "agent" | "person" | null;
    summary: unknown;
  }[];
  next: PlanItemName | null;
}

export interface TurnPlace {
  links?: { agent: AgentKey; chat: number; line?: number; box?: string; title: string }[];
  dataset_id: string | null;
  name: string | null;
  boxes: number;
  questions: number;
  trouble: number;
  count: number;
}

export interface Turns {
  count: number;
  places: TurnPlace[];
}

export interface PickedFolder {
  exported?: boolean;
  directory: string;
  files: string[];
  cancelled: boolean;
}

export interface QuestionOption {
  label: string;
  recommend: boolean;

  plan: (InstructionContent & { leave_out: string[] }) | null;

  start: {
    kind: "blank" | "version" | "other";
    dataset_id?: string;
    revision?: number;
  } | null;
  alias: { label_id: string; word: string } | null;

  key?: string | null;

  say?: "use" | "new" | "draft" | "plan" | "as_is" | "change";
  values?: Record<string, unknown>;

  ask?: { step: EntryStep; key?: string } | null;
}

export type EntryStep = "how";

export interface PutLabel {
  name: string;
  shape: string;

  parent?: string | null;

  attributes?: string[];
}

export interface StateCounts {
  images: number;
  done: number;

  other: number;
  checked: number;
  running: number;
  failed: number;
  stale: number;
  none: number;
}

export interface Progress {
  stages: { stage: StageName; state: StageState }[];
  facts: {
    images: number;
    revision: number | null;
    runs?: number;

    with_result?: number;

    counts?: StateCounts;

    running?: {
      run_id: string;
      total: number;
      done: number;
      stage: StageName;
    } | null;

    instruction?: Pick<PlanState, "items" | "next"> & {

      draft: boolean;
    };

    missing?: number;
  };

  overall?: {
    kind: "running" | "next" | "missing" | "other" | "complete";
    stage?: StageName;
    count?: number;
    total?: number;
    done?: number;
  };
}

export type StageState = "done" | "now" | "todo";

export type View = "images" | "run" | "production";

export interface Badge {
  kind: string;

  succeeded?: boolean;
  waiting?: boolean;
  result_id?: string;

  record_id?: string;
  record_at?: string;
  model?: string;
  elapsed_ms?: number | null;
  cost_usd?: string | null;

  trial?: boolean;

  record_number?: number;

  record_revision?: number;

  earlier_revision?: number;

  by?: ResultBy;

  record_kind?: RecordKind;

  criteria?: "this" | "other" | null;
  checked?: boolean | null;

  other?: boolean | null;

  unfilled?: string[];

  flow_revision?: number | null;
  flow_run?: string | null;

  failures?: { parts: { revision: number; count: number }[]; reason: string };
}

export interface GalleryItem {
  sample_values?: Record<string, unknown>;
  image: {
    id: string;
    name: string;
    width: number;
    height: number;
    origin: "real" | "generated";
    source_path: string | null;
  };
  badge: Badge;
  annotations: Annotation[];

  outputs?: FlowOutput[];
}

export interface FlowPicture {
  sha256: string;
  ext: string;

  shape: number[] | null;
}

export interface FlowOutput {
  name: string;
  binary_thumbnail?: boolean;
  preview?: import("@/flow/preview").DataPreview;
  signed?: boolean;
  color_space?: string;
  min?: number;
  max?: number;
  frame?: string;
  pictures: FlowPicture[];
  list: boolean;
}

export interface GalleryPage {

  view: View;
  record_id: string | null;
  requirement_key: string | null;
  label_colors: Record<string, string>;
  items: GalleryItem[];

  missing_labels: string[];

  counts: StateCounts;

  unfilled: Record<string, number>;
}

export interface AttributeDefinition {
  name: string;
  type: "text" | "number" | "choice";
  choices: string[] | null;
  description: string;
  scope?: "image" | "group";

  defined_by?: "plan" | "flow";
}

export interface LabelDefinition {

  id?: string;
  name: string;

  shape: "bbox" | "polygon" | "image";
  parent: string | null;
  description: string;
  attributes: AttributeDefinition[];
  scope?: "image" | "group";
}

export interface Reference {
  image_id: string;

  result_id: string | null;

  drawn_by?: string;
  note: string;
  set_id: string;
  revision: number;
  annotations: Annotation[];
}

export interface Applicability {
  method: string;
  prior: string;
  conditions: string;
  limits: string;
  validation: string;
}
export interface PlanInput {
  applicability?: Applicability | null;
  output_goals?: {
    name: string;
    kind: string;
    description: string;
    check: string;
    frame: "camera" | "other";
  }[];
  text: string;
  label_definitions: LabelDefinition[];

  leave_out: string[];

  goal?: string;

  references_why?: string;

  acceptance?: AcceptanceRule[];
}

export type AcceptanceKind =
  | "found"
  | "size"
  | "length"
  | "count"
  | "nothing"
  | "offset"
  | "cover"
  | "gap"
  | "extra"
  | "closed"
  | "person";

export interface AcceptanceRule {
  id?: string | null;
  words: string;
  kind: AcceptanceKind;
  label?: string | null;

  value?: number | null;

  images?: string[];
  judged_by?: "flow" | "person";

  why?: string;
}

export interface ShapeMeasures {
  width: number;
  height: number;
  side: number;
  area: number;
  perimeter?: number;
  thickness?: number;
  length?: number;

  edge_blur?: number | null;
}

export interface PlanMeasures {
  samples: {
    image_id: string;
    name: string;
    objects: { id: string | null; label: string; shape: string; measures: ShapeMeasures }[];
  }[];
  smallest: Record<string, { side?: number; length?: number; thickness?: number }>;
}

export interface InstructionContent extends PlanInput {
  user_requests?: PlanRequest[];
  references: Reference[];
}

export interface Instruction extends InstructionContent {
  revision: number;
  created_at: string;
  created_by: string;
  requirement_key: string;

  runs?: number;
  trials?: number;
  trial_images?: number;
}

export interface InstructionDraft extends InstructionContent {
  written_by: string;
  updated_at: string;

  write_id?: number | null;
}

export interface Cost {
  usd: string | null;
  known_usd: string | null;
}

export interface Decision {
  id: string;
  dataset_id: string;
  kind: "run" | "stop" | "use";
  content: Record<string, unknown>;
  decided_by: string;
  requested_by: string;
  proposal_id: string | null;
  outcome: Record<string, unknown> | null;
  decided_at: string;

  title?: string;
}

export type RecordKind = "run" | "fix" | "import" | "relabel" | "carry";

export type ResultBy = "ai" | "human" | "import";

export interface Run {
  id: string;
  kind?: RecordKind;

  number?: number;
  dataset_id: string;

  trial?: boolean;

  status: "queued" | "running" | "stopping" | "succeeded" | "failed" | "stopped" | "interrupted";

  going: boolean;

  of_version: boolean;

  usable: boolean;
  earlier: boolean;
  instruction_revision: number;
  requirement_key: string;
  settings: {
    model?: string;
    effort?: string;
    tier?: string | null;

    shared_revision?: number | null;
  };
  started_at: string;
  ended_at: string | null;
  elapsed_ms: number | null;
  error: string | null;
  error_code: string | null;
  total: number;
  processed: number;
  succeeded: number;
  cost: Cost | null;

  budget_per_image_usd?: string | null;

  decision?: Decision | null;

  fixed_by?: string;
  from_result_id?: string | null;
  image_id?: string;
  version?: number;
}

export interface ScanResult {
  files: { path: string; name: string }[];
  count: number;
  skipped: { path: string; reason: string }[];

  written: Written | null;
}

export type Written = {
  kind: "app";
  path: string;
  datasets: {
    folder: string;
    name: string;
    purpose: string;
    images: number;
    revision: number | null;
    records: number;
  }[];
};

export type DecisionTool =
  | "flow_select"
  | "confirm"
  | "dataset_add_images"
  | "dataset_remove_images"
  | "dataset_rename"
  | "dataset_create"
  | "task_create"
  | "dataset_from"
  | "dataset_import"
  | "dataset_delete";

export interface Proposal {
  id: string;

  dataset_id: string | null;
  bot: "library" | StageName;

  agent: AgentKey;
  tool: DecisionTool;
  args: Record<string, unknown>;
  title: string;
  reason: string;
  made_by: string;

  state: "open" | "applying" | "applied" | "declined" | "failed" | "withdrawn";

  waiting: boolean;
  trouble: boolean;
  decided: boolean;
  created_at: string;
  decided_at: string | null;
  decided_by: string | null;
  outcome: Record<string, unknown> | null;

  preview?: Record<string, unknown> | null;

  changed?: Record<string, [unknown, unknown]> | null;
  from_event_id?: number | null;

  chat_id?: number | null;
  seen_at?: string | null;

  stage?: StageName | null;
  step?: "drop" | "save" | "trial" | "run" | null;
}

export type AgentKey = "reception" | "steward";

export type WorkerPlace = "library" | "dataset";

export interface AgentInfo {
  agent: AgentKey;
  icon: string;

  place: WorkerPlace;

  state: "idle" | "working" | "you" | "trouble";
  running: number;
  queued: number;

  answering?: number;

  bound?: number;

  boxes: number;
  questions: number;
  waiting: number;
  trouble: number;

  last_event?: number | null;

  last_event_chat?: number | null;
}

export interface AgentEvent {
  id: number;
  agent: AgentKey;

  kind: "human" | "ai" | "question" | "handoff_offer" | "open" | "note" | "failed";
  text: string;
  by: string;
  created_at: string;
  model: string | null;
  elapsed_ms: number | null;
  cost: Cost | null;

  tools: {
    tool: string;
    ok: boolean;
    at?: number | null;
    ms?: number | null;
  }[];
  job_id: string | null;
  data: Record<string, unknown> | null;
  closed_at: string | null;

  chat_id?: number | null;
}

export interface AgentChat {
  has_question?: boolean;
  id: number;
  created_at: string;
  updated_at: string;
  lines: number;

  title: string | null;
}

export interface Job {
  id: string;

  dataset_id: string | null;
  agent: AgentKey | null;
  kind: "run" | "answer_heavy";
  state: "queued" | "running" | "done" | "failed" | "cancelled";

  active: boolean;
  title: string;
  run_id: string | null;
  request_event_id: number | null;
  wait_reason: "slots" | "memory" | "same_agent" | "same_images" | null;

  memory?: { free_mb: number | null; need_mb: number };
  error: string | null;
  created_at: string;
  started_at: string | null;
  ended_at: string | null;
  position: number | null;

  said?: AgentEvent["kind"] | null;
  partial?: boolean;
  turn_time?: {
    limit_seconds: number;
    remaining_seconds: number;
    phase: "work" | "finish" | "report";
  };

  doing?: {
    going: { tool: string; args: Record<string, unknown> }[];
    done: string[];
  } | null;
}

export interface JobList {
  jobs: Job[];
  running: number;
  queued: number;
}

export type ObjectType =
  | "image"
  | "version"
  | "draft"
  | "run"
  | "result"
  | "proposal"
  | "dataset"
  | "settings"

  | "flow"

  | "study"
  | "range"

  | "change"
  | "finding"
  | "trial"
  | "outcome";

export interface OutcomePlace {
  run: string;
  image: string;
  against?: string;
  step?: string;
  output?: string;
  item?: number;
  channel?: number;
  plane?: number;
}

export interface Shown {

  xywh?: [number, number, number, number];
  display?: { write?: number; revision?: number };
  outcome?: OutcomePlace;
  type: ObjectType;
  id: string | null;
  where: Record<string, string | number | boolean | string[]>;
  count: number;
  title: string;

  image_id?: string;

  record?: { id: string; trial: boolean; revision: number };

  flow?: string | null;

  range?: string;

  change?: string;
  finding?: string;
  trial?: string;
}

export interface ObjectSet<T = unknown> {
  type: ObjectType;
  where: Shown["where"];
  id: string | null;
  count: number;
  items: T[];
}
