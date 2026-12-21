import { currentLang } from "@/i18n";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export async function api<T>(
  path: string,
  init: { method?: string; body?: unknown; actor?: "ui"; signal?: AbortSignal } = {},
): Promise<T> {

  const headers: Record<string, string> = {
    "X-Actor": init.actor ?? "ui",
    "Accept-Language": currentLang(),
  };
  const form = init.body instanceof FormData ? init.body : undefined;
  if (!form && init.body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(path, {
    method: init.method ?? (init.body === undefined ? "GET" : "POST"),
    headers,
    body: form ?? (init.body === undefined ? undefined : JSON.stringify(init.body)),
    signal: init.signal,
  });
  if (!response.ok) {
    let error = { code: "http_" + response.status, message: response.statusText, details: {} };
    try {
      const body = await response.json();
      if (body?.error) error = body.error;
    } catch {

    }
    throw new ApiError(response.status, error.code, error.message, error.details);
  }
  return (await response.json()) as T;
}

export function thumbnailUrl(imageId: string, maxSide = 320): string {
  return `/v1/images/${imageId}/thumbnail?max_side=${maxSide}`;
}

export function flowPictureUrl(
  datasetId: string,
  picture: { sha256: string; ext: string },
  size?: number,
): string {
  const at = `/v1/datasets/${datasetId}/flow/outputs/${picture.sha256}.${picture.ext}`;
  return size ? `${at}?size=${Math.min(2048, Math.max(16, Math.round(size)))}` : at;
}

export function imageUrl(imageId: string): string {
  return `/v1/images/${imageId}/file?display=true`;
}
