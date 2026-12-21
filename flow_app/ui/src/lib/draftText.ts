import { planPartItems } from "./decisions";

export interface DraftDiff {

  revision?: number | null;
  added: string[];
  removed: string[];

  renamed: [string, string][];
  changed: string[];

  described: string[];
  text_changed: boolean;
  references: [number, number];
  text: { added: string[]; removed: string[]; more: number };
  leave_out: { added: string[]; removed: string[]; more: number };
}

export function same(diff: DraftDiff): boolean {
  return !planPartItems(diff).length && !diff.text.added.length && !diff.text.removed.length;
}

export function labelMark(
  diff: DraftDiff | null | undefined,
  name: string,
): "added" | "renamed" | "changed" | "described" | null {
  if (!diff) return null;
  if (diff.added.includes(name)) return "added";
  if (diff.renamed.some(([, now]) => now === name)) return "renamed";
  if (diff.changed.includes(name)) return "changed";
  if (diff.described.includes(name)) return "described";
  return null;
}

export function sentencesOf(text: string): string[][] {
  return text
    .split("\n")
    .map((line) =>
      line.split(/(?<=[\u3002.!?\uff01\uff1f])/).filter((piece) => piece.trim() !== ""),
    );
}
