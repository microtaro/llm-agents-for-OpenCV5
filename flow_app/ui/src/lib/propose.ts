import { api } from "@/api/client";

function inChat(chat?: number | null): string {
  return chat ? `?chat=${chat}` : "";
}

export function applyBox(
  id: string,
  args?: Record<string, unknown>,
  chat?: number | null,
): Promise<unknown> {
  return api(`/v1/proposals/${id}/apply${inChat(chat)}`, { body: args ? { args } : {} });
}

export function declineBox(id: string, chat?: number | null): Promise<unknown> {
  return api(`/v1/proposals/${id}/decline${inChat(chat)}`, { body: {} });
}

export function seenBox(id: string): Promise<unknown> {
  return api(`/v1/proposals/${id}/seen`, { body: {} });
}
