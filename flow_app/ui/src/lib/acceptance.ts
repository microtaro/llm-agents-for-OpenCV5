import type {
  AcceptanceKind,
  AcceptanceRule,
  Geometry,
  LabelDefinition,
  PlanMeasures,
  Reference,
  ShapeMeasures,
} from "@/api/types";

export const DETECTION_KINDS: AcceptanceKind[] = ["found", "size", "length", "count", "nothing"];
export const OUTLINE_KINDS: AcceptanceKind[] = ["offset", "cover", "gap", "extra", "closed"];

export const UNIT: Record<AcceptanceKind, "px" | "%" | "count" | null> = {
  found: null,
  size: "px",
  length: "px",
  count: "count",
  nothing: null,
  offset: "px",
  cover: "%",
  gap: "px",
  extra: "px",
  closed: null,
  person: null,
};

export function kindsFor(shape: LabelDefinition["shape"] | undefined): AcceptanceKind[] {
  if (shape === "polygon") return [...DETECTION_KINDS, ...OUTLINE_KINDS, "person"];
  if (shape === "bbox") return [...DETECTION_KINDS, "person"];
  return ["person"];
}

export interface RulePlace {
  reference: Reference;
  geometry: Extract<Geometry, { type: "bbox" | "polygon" }>;
  measures?: ShapeMeasures;
}

const DRAWN: AcceptanceKind[] = ["size", "length", ...OUTLINE_KINDS];

function isShape(g: Geometry): g is RulePlace["geometry"] {
  return g.type === "bbox" || g.type === "polygon";
}

export function placeOf(
  rule: AcceptanceRule,
  references: Reference[],
  measures: PlanMeasures | null,
): RulePlace | null {
  if (!rule.label || !DRAWN.includes(rule.kind)) return null;
  const sizes = new Map(
    (measures?.samples ?? []).flatMap((s) => s.objects.map((o) => [o.id, o.measures] as const)),
  );
  const outline = OUTLINE_KINDS.includes(rule.kind);
  const places = references
    .filter((r) => !rule.images?.length || rule.images.includes(r.image_id))
    .flatMap((reference) =>
      reference.annotations.flatMap((a): RulePlace[] =>
        a.label === rule.label && isShape(a.geometry) && (!outline || a.geometry.type === "polygon")
          ? [{ reference, geometry: a.geometry, measures: sizes.get(a.id) }]
          : [],
      ),
    );
  const key = (p: RulePlace) =>
    !p.measures
      ? Number.POSITIVE_INFINITY
      : rule.kind === "length"
        ? (p.measures.length ?? Math.max(p.measures.width, p.measures.height))
        : p.measures.side;
  return places.reduce<RulePlace | null>(
    (best, p) => (best === null || key(p) < key(best) ? p : best),
    null,
  );
}

export function ruleProblem(
  rule: AcceptanceRule,
  labels: LabelDefinition[],
): "label" | "shape" | null {
  if (rule.kind === "person" || !rule.label) return null;
  const label = labels.find((d) => d.name === rule.label);
  if (!label) return "label";
  return kindsFor(label.shape).includes(rule.kind) ? null : "shape";
}
