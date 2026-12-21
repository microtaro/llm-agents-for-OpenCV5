import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import { type Narrowing, shownWhich } from "@/lib/selection";

export function ChooseLine({
  who,
  hint,
  by,
  datasets = false,
  shown,
  chosen,
  onChosen,
  onClear,
  children,
}: {

  who: string;

  hint: boolean;

  by: Narrowing;

  datasets?: boolean;

  shown: string[];
  chosen: string[];
  onChosen: (ids: string[]) => void;
  onClear: () => void;
  children?: ReactNode;
}) {
  const missing = shown.filter((id) => !chosen.includes(id));
  return (
    <div className="flex min-h-9 flex-wrap items-center gap-2">
      <Step name={t("select.step.choose")} />
      <b>{who}</b>
      {hint && (
        <span className="text-muted-foreground">
          {t(datasets ? "select.hint.datasets" : "select.hint")}
        </span>
      )}
      <Button
        size="small"
        disabled={!missing.length}
        title={missing.length ? undefined : t("select.shown.all")}
        onClick={() => onChosen([...chosen, ...missing])}
      >
        {t("select.shown", { which: shownWhich(shown.length, by, datasets) })}
      </Button>
      <Button size="small" disabled={!chosen.length} onClick={onClear}>
        {t("select.clear")}
      </Button>
      {children}
    </div>
  );
}

export function DecideLine({ children, name }: { children: ReactNode; name?: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Step name={name ?? t("select.step.decide")} />
      {children}
    </div>
  );
}

function Step({ name }: { name: string }) {

  return (
    <span className="w-[4.6em] shrink-0 whitespace-nowrap text-small text-muted-foreground">
      {name}
    </span>
  );
}
