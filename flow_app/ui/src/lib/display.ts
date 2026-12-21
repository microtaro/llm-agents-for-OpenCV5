import { useSyncExternalStore } from "react";

export const LINE = { min: 0.5, max: 12, step: 0.5, initial: 2 };
export const TAG = { min: 8, max: 20, step: 1, initial: 11 };
export const CARD = { min: 120, max: 1600, step: 10, initial: 220, ratio: true };

export const LIBRARY_CARD = { min: 150, max: 640, step: 10, initial: 400, ratio: true };
export const LIBRARY_COMPACT = 300;

export const RATIO_STEPS = 100;

export function ratioStep(value: number, range: { min: number; max: number }): number {
  return Math.round((RATIO_STEPS * Math.log(value / range.min)) / Math.log(range.max / range.min));
}

export function valueAt(place: number, range: { min: number; max: number; step: number }) {
  const value = range.min * (range.max / range.min) ** (place / RATIO_STEPS);
  return Math.min(range.max, Math.max(range.min, Math.round(value / range.step) * range.step));
}

export const byLabel = (a: string, b: string) => a.localeCompare(b);

interface Labeled {
  label: string;
  image_answer?: boolean;
  attributes?: Record<string, string | number>;
}

export function imageAnswer(
  a: Labeled,
  word: (s: string) => string = (s) => s,
): string | undefined {
  if (!a.image_answer) return;
  const values = Object.entries(a.attributes ?? {});
  if (!values.length) return word(a.label) + " —";
  if (values.length === 1) return word(a.label) + " " + String(values[0][1]);
  return word(a.label) + " " + values.map(([k, v]) => word(k) + " " + String(v)).join(" / ");
}

export function labelCounts(
  annotations: Labeled[],
  word: (s: string) => string = (s) => s,
): string {
  const by = new Map<string, Labeled[]>();
  for (const a of annotations) {
    const rows = by.get(a.label) ?? [];
    rows.push(a);
    by.set(a.label, rows);
  }
  return [...by.keys()]
    .sort(byLabel)
    .map((label) => {
      const rows = by.get(label)!;
      return (
        (rows.length === 1 ? imageAnswer(rows[0], word) : undefined) ??
        `${word(label)} ${rows.length}`
      );
    })
    .join(" · ");
}

export function inkOn(color: string): string {
  const hex = /^#([0-9a-f]{6})$/i.exec(color)?.[1];
  if (!hex) return "#ffffff";
  const linear = (at: number) => {
    const c = parseInt(hex.slice(at, at + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const lum = 0.2126 * linear(0) + 0.7152 * linear(2) + 0.0722 * linear(4);
  const DARK = 0.0129;
  return (lum + 0.05) / (DARK + 0.05) > 1.05 / (lum + 0.05) ? "#1b1f24" : "#ffffff";
}

export interface Display {
  overlay: boolean;
  tags: boolean;
  tagSize: number;
  lineWidth: number;
  cardSize: number;
  libraryCardSize: number;

  cards: boolean;
  table: boolean | null;

  epoch: number;
}

export function tableOn(display: Pick<Display, "table">, valuesShown: boolean): boolean {
  return display.table ?? valuesShown;
}

export function listShows(
  display: Pick<Display, "cards" | "table">,
  tableOffered: boolean,
  valuesShown: boolean,
) {
  const table = tableOffered && tableOn(display, valuesShown);
  return { table, cards: display.cards || !table };
}

export const INITIAL: Display = {
  overlay: true,
  tags: true,
  tagSize: TAG.initial,
  lineWidth: LINE.initial,
  cardSize: CARD.initial,
  libraryCardSize: LIBRARY_CARD.initial,
  cards: true,
  table: null,
  epoch: 0,
};

const KEY = "agent-app.display.2";

const withinRange = (value: unknown, range: { min: number; max: number; initial: number }) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(range.max, Math.max(range.min, number)) : range.initial;
};

export function readDisplay(saved: unknown): Display {
  const raw = (saved && typeof saved === "object" ? saved : {}) as Partial<Display>;
  return {
    overlay: raw.overlay !== false,
    tags: raw.tags !== false,
    tagSize: withinRange(raw.tagSize, TAG),
    lineWidth: withinRange(raw.lineWidth, LINE),
    cardSize: withinRange(raw.cardSize, CARD),
    libraryCardSize: withinRange(raw.libraryCardSize, LIBRARY_CARD),

    cards: raw.cards !== false || raw.table !== true,
    table: typeof raw.table === "boolean" ? raw.table : null,
    epoch: 0,
  };
}

function load(): Display {
  try {
    return readDisplay(JSON.parse(window.localStorage.getItem(KEY) ?? "{}"));
  } catch {
    return INITIAL;
  }
}

let current: Display = typeof window === "undefined" ? INITIAL : load();
const listeners = new Set<() => void>();

export function setDisplay(change: Partial<Display>) {
  current = { ...current, ...change };
  try {
    window.localStorage.setItem(KEY, JSON.stringify(current));
  } catch {

  }
  listeners.forEach((listener) => listener());
}

export function resetDisplay() {

  setDisplay({
    ...INITIAL,
    cards: current.cards,
    table: current.table,
    libraryCardSize: current.libraryCardSize,
    epoch: current.epoch + 1,
  });
}

export function resetLibraryLook() {
  setDisplay({ libraryCardSize: LIBRARY_CARD.initial });
}

export function useDisplay(): Display {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
}
