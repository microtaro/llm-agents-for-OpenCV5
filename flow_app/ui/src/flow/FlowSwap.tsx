import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { t } from "@/i18n";
import { operationText } from "@/i18n/exampleText";
import type { GraphNode } from "@/flow/flowGraph";
import { readApi } from "@/lib/useApi";

export interface SwapItem {
  axis: string;
  value: string;
  other: string;
  other_value: string;

  other_does?: string | null;
  other_note?: string | null;
  does?: string | null;
}

export type Step = Extract<GraphNode, { kind: "step" }>;

export function useSwaps(call: string | null) {
  return useQuery({
    queryKey: ["v1", "flow", "levels", "swap", call ?? ""],
    queryFn: ({ signal }) =>
      readApi<{ items: SwapItem[] }>(
        `/v1/opencv/levels/swap?id=${encodeURIComponent(call!)}&limit=200`,
        signal,
      ),
    enabled: call !== null,
  });
}

export function SwapMenu({
  step,
  at,
  onPick,
  onClose,
}: {
  step: Step;
  at: { x: number; y: number };
  onPick: (call: string) => void;
  onClose: () => void;
}) {
  const swaps = useSwaps(step.call);
  useEffect(() => {
    const close = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [onClose]);
  const items = swaps.data?.items ?? [];

  const choices = new Map<string, SwapItem[]>();
  for (const item of items) {
    const group = choices.get(item.other);
    if (group) group.push(item);
    else choices.set(item.other, [item]);
  }
  return (
    <>
      <div
        className="fixed inset-0 z-40"
        onClick={onClose}
        onContextMenu={(e) => e.preventDefault()}
      />
      <div
        role="menu"
        aria-label={t("flow.swap.title")}
        className="fixed z-50 max-h-[50vh] w-80 max-w-full overflow-y-auto rounded-md border border-line bg-sheet py-1 text-small shadow-lg"
        style={{
          left: `clamp(0px, ${at.x}px, 100vw - 20rem)`,
          ...(at.y > window.innerHeight / 2
            ? { bottom: window.innerHeight - at.y }
            : { top: at.y }),
        }}
      >
        <div className="px-3 py-1 text-note text-muted-foreground">
          {t("flow.swap.title")}: {step.call}
          {items[0]?.does && (
            <span className="block text-foreground">{operationText(items[0].does)}</span>
          )}
        </div>
        {swaps.isLoading && <div className="px-3 py-1">{t("flow.loading")}</div>}
        {swaps.data && items.length === 0 && (
          <div className="px-3 py-1 text-muted-foreground">{t("flow.swap.none")}</div>
        )}
        {Array.from(choices, ([call, options]) => (
          <button
            key={call}
            type="button"
            role="menuitem"
            className="block w-full cursor-pointer px-3 py-1 text-left hover:bg-hover"
            title={Array.from(
              new Set(
                options
                  .flatMap((item) => [
                    item.other_does && operationText(item.other_does),
                    item.other_note && operationText(item.other_note),
                    `${item.axis}: ${item.value} → ${item.other_value}`,
                  ])
                  .filter(Boolean),
              ),
            ).join("\n")}
            onClick={() => onPick(call)}
          >
            <span className="font-medium">
              {operationText(options[0].other_does || options[0].other_value)}
            </span>
            <span className="block break-all text-tiny text-muted-foreground">{call}</span>
          </button>
        ))}
      </div>
    </>
  );
}
