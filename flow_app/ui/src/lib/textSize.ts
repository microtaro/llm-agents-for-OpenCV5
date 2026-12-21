import { useSyncExternalStore } from "react";

const KEY = "agent-app.text-size";
export const STANDARD = 13;
export const SIZES = [11, 12, 13, 14, 15, 16];
const listeners = new Set<() => void>();

export function currentTextSize(): number {
  try {
    const value = Number(window.localStorage.getItem(KEY));
    return SIZES.includes(value) ? value : STANDARD;
  } catch {
    return STANDARD;
  }
}

export function rootSize(body: number): number {
  return (body * 14) / STANDARD;
}

export function applyTextSize(body: number = currentTextSize()): void {
  document.documentElement.style.fontSize = `${rootSize(body)}px`;
}

export function setTextSize(body: number): void {
  try {
    window.localStorage.setItem(KEY, String(body));
  } catch {

  }
  applyTextSize(body);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useTextSize(): number {
  return useSyncExternalStore(subscribe, currentTextSize);
}
