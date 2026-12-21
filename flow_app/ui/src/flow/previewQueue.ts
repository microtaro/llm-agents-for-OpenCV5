import { useQuery } from "@tanstack/react-query";
import { keyOf, readApi } from "@/lib/useApi";
import type { FlowLook } from "./flowData";

export function previewQueue(limit: number) {
  let running = 0;
  const waiting = new Set<() => void>();
  return async function preview<T>(signal: AbortSignal, read: () => Promise<T>) {
    signal.throwIfAborted();
    if (running >= limit) {
      await new Promise<void>((resolve, reject) => {
        const cancel = () => {
          waiting.delete(start);
          reject(signal.reason);
        };
        const start = () => {
          waiting.delete(start);
          signal.removeEventListener("abort", cancel);
          resolve();
        };
        waiting.add(start);
        signal.addEventListener("abort", cancel, { once: true });
      });
    } else running++;
    try {
      signal.throwIfAborted();
      return await read();
    } finally {
      const next = waiting.values().next().value;
      if (next) next();
      else running--;
    }
  };
}

const schedule = previewQueue(2);
export const LOOK_FRESH_MS = 3 * 60 * 1000;

export function useGalleryLook(path: string, body: object) {
  return useQuery({
    queryKey: [...keyOf(path), JSON.stringify(body)],
    queryFn: async ({ signal }) => {

      await Promise.resolve();
      return schedule(signal, () => readApi<FlowLook>(path, signal, body));
    },
    staleTime: LOOK_FRESH_MS,
  });
}
