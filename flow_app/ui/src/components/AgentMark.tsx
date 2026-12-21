import type { AgentKey } from "@/api/types";
import { t } from "@/i18n";

export function AgentMark({ agent }: { agent: AgentKey }) {
  return (
    <span
      role="img"
      aria-label={t(`agent.${agent}`)}
      title={t(`agent.${agent}`)}
      className="inline-grid size-5 shrink-0 place-items-center rounded-[5px] border border-line bg-surface text-note font-semibold text-action no-underline"
    >
      {t(`agent.${agent}.icon`)}
    </span>
  );
}
