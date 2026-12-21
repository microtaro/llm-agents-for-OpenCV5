import { t } from "@/i18n";

export const PERSON = "person";

export function actorName(who: string | null | undefined): string {
  if (who?.startsWith("agent:")) return t(`agent.${who.slice(6)}`);
  return t(`actor.${who === PERSON || who === "server" ? who : "outside"}`);
}
