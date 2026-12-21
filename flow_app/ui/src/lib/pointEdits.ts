import { remember } from "./editing";

export type Box = [number, number, number, number];
export const POINTED_MAX = 20;
type Snapshot = { items: Box[]; selected: number | null };
export type Regions = Snapshot & { history: Snapshot[] };
export type RegionEdit =
  | { type: "select"; index: number | null }
  | { type: "add"; box: Box }
  | { type: "change"; index: number; box: Box }
  | { type: "remove"; index: number }
  | { type: "clear" }
  | { type: "undo" };

export const emptyRegions: Regions = { items: [], selected: null, history: [] };

export function editRegions(state: Regions, action: RegionEdit): Regions {
  const { items, selected, history } = state;
  const commit = (next: Box[], index: number | null) => ({
    items: next,
    selected: index,
    history: remember(history, { items, selected }),
  });
  switch (action.type) {
    case "select":
      return selected === action.index || (action.index != null && !items[action.index])
        ? state
        : { ...state, selected: action.index };
    case "undo": {
      const previous = history.at(-1);
      return previous ? { ...previous, history: history.slice(0, -1) } : state;
    }
    case "clear":
      return items.length ? commit([], null) : state;
    case "remove": {
      const { index } = action;
      if (!items[index]) return state;
      const next =
        selected == null || index === selected ? null : selected > index ? selected - 1 : selected;
      return commit(
        items.filter((_, i) => i !== index),
        next,
      );
    }
    case "add":
      return items.length >= POINTED_MAX ? state : commit([...items, action.box], items.length);
    case "change": {
      const { index, box } = action;
      if (!items[index] || box.every((n, i) => n === items[index][i])) return state;
      return commit(
        items.map((old, i) => (i === index ? box : old)),
        index,
      );
    }
  }
}

export function boxBetween(
  a: { x: number; y: number },
  b: { x: number; y: number },
  width: number,
  height: number,
): Box {
  const clamp = (v: number, most: number) => Math.min(most, Math.max(0, Math.round(v)));
  const left = clamp(Math.min(a.x, b.x), width);
  const top = clamp(Math.min(a.y, b.y), height);
  const right = clamp(Math.max(a.x, b.x), width);
  const bottom = clamp(Math.max(a.y, b.y), height);
  return [left, top, right - left, bottom - top];
}
