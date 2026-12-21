import { useSyncExternalStore } from "react";

const KEY = "agent-app.flow-zoom-max";
export const STANDARD_ZOOM = 4;
export const ZOOMS = [2, 3, 4, 6, 8];
const listeners = new Set<() => void>();

export function currentFlowZoomMax(): number {
  try {
    const value = Number(window.localStorage.getItem(KEY));
    return ZOOMS.includes(value) ? value : STANDARD_ZOOM;
  } catch {
    return STANDARD_ZOOM;
  }
}

export function setFlowZoomMax(times: number): void {
  try {
    window.localStorage.setItem(KEY, String(times));
  } catch {

  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useFlowZoomMax(): number {
  return useSyncExternalStore(subscribe, currentFlowZoomMax);
}
