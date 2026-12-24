import { useSyncExternalStore, type SetStateAction } from "react";
import { useApi } from "./useApi";
import { useAskDraft, useChatOf } from "./viewState";
export function useFlowChat(dataset: string) {
  const [chosen] = useChatOf(dataset);
  const id = chosen.steward;
  const events = useApi<{ chat_id: number }>(
    `/v1/datasets/${dataset}/agents/steward/events${id ? `?chat=${id}` : ""}`,
  );
  return events.previous ? null : (events.data?.chat_id ?? null);
}
export function useFlowDraft(dataset: string) {
  return useAskDraft(dataset, "steward", useFlowChat(dataset));
}
const parts = new Map<string, unknown>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function useDraftPart<T>(chat: number | null, name: string, initial: T) {
  const key = `${chat}:${name}`;
  const saved = useSyncExternalStore(subscribe, () => parts.get(key)) as T | undefined;
  function set(value: SetStateAction<T>) {
    if (chat === null) return;
    const old = (parts.get(key) as T | undefined) ?? initial;
    const next = typeof value === "function" ? (value as (previous: T) => T)(old) : value;
    if (Object.is(next, old)) return;
    if (next === undefined || next === false) parts.delete(key);
    else parts.set(key, next);
    for (const notify of listeners) notify();
  }
  return [saved ?? initial, set] as const;
}
