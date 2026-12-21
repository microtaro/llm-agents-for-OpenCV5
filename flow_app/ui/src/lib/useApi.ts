import { keepPreviousData, QueryClient, useQuery } from "@tanstack/react-query";
import { useCallback } from "react";
import { api, ApiError } from "@/api/client";

export const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, staleTime: 0 } },
});

const READ_MS = 30_000;

export function readApi<T>(path: string, signal: AbortSignal, body?: unknown): Promise<T> {
  return api<T>(path, { body, signal: AbortSignal.any([signal, AbortSignal.timeout(READ_MS)]) });
}

export interface Loaded<T> {
  data: T | null;
  error: ApiError | null;
  loading: boolean;

  previous: boolean;
  reload: () => void;
}

export const keyOf = (path: string) => path.split("/").filter(Boolean);

export function useApi<T>(path: string | null): Loaded<T> {
  const result = useQuery<T, ApiError>({
    queryKey: path === null ? ["none"] : keyOf(path),
    queryFn: ({ signal }) => readApi<T>(path!, signal),
    enabled: path !== null,
    placeholderData: keepPreviousData,
  });
  const { refetch } = result;

  const reload = useCallback(() => {
    if (path !== null) void refetch();
  }, [refetch, path]);
  return {

    data: path === null || result.error ? null : (result.data ?? null),
    error: result.error ?? null,
    loading: result.isLoading,
    previous: result.isPlaceholderData,
    reload,
  };
}

export function usePosted<T>(path: string | null, body: unknown, staleTime = 0): Loaded<T> {
  const key = JSON.stringify(body);
  const result = useQuery<T, ApiError>({
    queryKey: path === null ? ["none"] : [...keyOf(path), key],
    staleTime,
    queryFn: async ({ signal }) => {

      await Promise.resolve();
      signal.throwIfAborted();
      return readApi<T>(path!, signal, body);
    },
    enabled: path !== null,
    placeholderData: keepPreviousData,
  });
  const { refetch } = result;
  const reload = useCallback(() => {
    if (path !== null) void refetch();
  }, [refetch, path]);
  return {
    data: path === null || result.error ? null : (result.data ?? null),
    error: result.error ?? null,
    loading: result.isLoading,
    previous: result.isPlaceholderData,
    reload,
  };
}

export function invalidate(datasetId: string, ...under: string[]): void {
  void queryClient.invalidateQueries({ queryKey: ["v1", "datasets", datasetId, ...under] });
  if (!under.length) {
    void queryClient.invalidateQueries({ queryKey: ["v1", "runs"] });

    void queryClient.invalidateQueries({ queryKey: ["v1", "turns"] });
  }
}
