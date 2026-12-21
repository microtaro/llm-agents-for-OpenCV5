import type { PutLabel, StateCounts } from "@/api/types";
import { t } from "@/i18n";

export type BarKind = "annotation";

export interface BarPart {
  key: string;
  count: number;

  color: "annotated" | "processing" | "failed" | "unprocessed";
}

export function barParts(counts: StateCounts, _kind: BarKind): BarPart[] {
  return [
    { key: "done", count: counts.done, color: "annotated" },

    { key: "other", count: counts.other, color: "unprocessed" },
    { key: "running", count: counts.running, color: "processing" },
    { key: "failed", count: counts.failed, color: "failed" },
    { key: "stale", count: counts.stale, color: "unprocessed" },
    { key: "none", count: counts.none, color: "unprocessed" },
  ];
}

export function barNumber(counts: StateCounts, _kind: BarKind): string {
  return t("apply.fact.done", { done: counts.done, total: counts.images });
}

export function unfilledLine(unfilled: Record<string, number> | null | undefined): string {
  return Object.entries(unfilled ?? {})
    .filter(([, count]) => count > 0)
    .map(([name, count]) => t("apply.fact.unfilled", { name, count }))
    .join(t("text.dot"));
}

export function barWords(counts: StateCounts, kind: BarKind): string {
  return barParts(counts, kind)
    .filter((p) => p.count)
    .map((p) => `${t(`state.${p.key}`)} ${p.count}`)
    .join(t("text.dot"));
}

export function labelsLine(labels: PutLabel[], word: (s: string) => string = (s) => s): string {
  const plain = labels.every((l) => !l.parent && !l.attributes?.length);
  const one = plain && new Set(labels.map((l) => l.shape)).size === 1;
  const names = labels.slice(0, 3).map((l) => (one ? word(l.name) : labelWords(l, word)));
  const more = labels.length > 3 ? t("put.more", { count: labels.length - 3 }) : "";
  const shape = one && labels.length ? t(`tree.shape.${labels[0].shape}`) : "";
  return names.join(t("put.join")) + more + shape;
}

export function labelsFull(labels: PutLabel[], word: (s: string) => string = (s) => s): string {
  return labels.map((l) => labelWords(l, word)).join(t("book.summary.join"));
}

function labelWords(label: PutLabel, word: (s: string) => string): string {
  const parts = [
    t(`put.shape.${label.shape}`),
    label.parent ? t("tree.inside", { label: word(label.parent) }) : "",
    label.attributes?.length
      ? t("put.attributes", { names: label.attributes.map(word).join(t("put.join")) })
      : "",
  ].filter(Boolean);
  return t("put.label", { name: word(label.name), holds: parts.join(t("put.join")) });
}
