import type { ReactNode } from "react";
import { FlowBack } from "./FlowBack";

export function Below({
  color,
  header,
  backLabel,
  covered,
  onClose,
  children,
}: {

  color: string;
  header: ReactNode;
  backLabel?: string;
  covered?: boolean;

  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <section
      inert={covered}
      className={`flex min-h-[240px] flex-1 flex-col ${covered ? "invisible" : ""}`}
    >
      <div className="h-1.5 shrink-0" style={{ background: color }} />
      <header className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 bg-surface px-3 py-1.5 text-small">
        {!covered && <FlowBack label={backLabel} onClose={onClose} />}
        {header}
      </header>
      <div className="relative min-h-0 flex-1">{children}</div>
    </section>
  );
}
