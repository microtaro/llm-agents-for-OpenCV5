import { MessageSquare, X } from "lucide-react";
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { t, useLang } from "@/i18n";
import { ExampleTextContext, exampleText } from "@/i18n/exampleText";
import type { LookingAt } from "@/lib/talk";
import { useSideLayout } from "@/lib/viewState";
import { AgentSide } from "./AgentSide";

const CloseTalk = createContext<() => void>(() => {});
export const useCloseTalk = () => useContext(CloseTalk);
const OpenTalk = createContext<() => void>(() => {});
export const useOpenTalk = () => useContext(OpenTalk);

const MIN = 260;
const MAX = 640;
const clampWidth = (width: number) => Math.round(Math.min(MAX, Math.max(MIN, width)));

export function FlowChatButton() {
  const open = useOpenTalk();
  return (
    <button
      type="button"
      onClick={open}
      aria-label={t("side.unfold")}
      title={t("side.unfold")}
      className="grid size-9 place-items-center rounded-md border border-line bg-sheet text-action min-[1000px]:hidden"
    >
      <MessageSquare className="size-5" aria-hidden />
    </button>
  );
}

export function AgentShell({
  datasetId,
  exampleKey,
  displayWords,
  looking,
  side,
  focusFlow = false,
  children,
}: {
  datasetId: string;
  exampleKey?: string;
  displayWords?: Record<string, string>;
  looking: LookingAt;

  side?: ReactNode;
  focusFlow?: boolean;
  children: ReactNode;
}) {
  const lang = useLang();
  const word = useMemo(
    () => exampleText(exampleKey, lang, displayWords),
    [exampleKey, lang, displayWords],
  );
  const [layout, setLayout] = useSideLayout();
  const [open, setOpen] = useState(false);
  const openTalk = () => {
    setOpen(window.innerWidth < 1000);
    if (layout.folded) setLayout({ folded: false });
    requestAnimationFrame(() =>
      document.querySelector<HTMLTextAreaElement>("form textarea")?.focus({ preventScroll: true }),
    );
  };
  const width = layout.folded ? 84 : layout.width;
  const drag = (event: React.PointerEvent<HTMLDivElement>) => {
    const line = event.currentTarget;
    line.setPointerCapture(event.pointerId);
    const move = (e: PointerEvent) =>
      setLayout({ width: clampWidth(layout.right ? window.innerWidth - e.clientX : e.clientX) });
    const up = () => {
      line.removeEventListener("pointermove", move);
      line.removeEventListener("pointerup", up);
    };
    line.addEventListener("pointermove", move);
    line.addEventListener("pointerup", up);
  };
  const shell = (
    <div
      className={`flex min-h-screen flex-col bg-background min-[1000px]:h-screen ${layout.right ? "min-[1000px]:flex-row-reverse" : "min-[1000px]:flex-row"}`}
      style={{ "--side-w": `${width}px` } as React.CSSProperties}
    >
      <div
        className={`${focusFlow ? (open ? "max-[999px]:fixed max-[999px]:max-h-[90dvh] max-[999px]:overflow-y-auto max-[999px]:bottom-0 max-[999px]:inset-x-0 max-[999px]:z-50 max-[999px]:shadow-2xl max-[999px]:border-t" : "max-[999px]:hidden") : ""} flex min-h-0 shrink-0 flex-col border-line max-[999px]:border-b min-[1000px]:w-(--side-w) ${layout.right ? "min-[1000px]:border-l" : "min-[1000px]:border-r"}`}
      >
        {focusFlow && open && (
          <button
            type="button"
            className="flex items-center justify-end gap-2 bg-surface px-4 py-2 text-body text-action min-[1000px]:hidden"
            onClick={() => setOpen(false)}
          >
            {t("side.fold")} <X size={18} />
          </button>
        )}
        <CloseTalk.Provider value={() => setOpen(false)}>
          {side ?? <AgentSide datasetId={datasetId} looking={looking} />}
        </CloseTalk.Provider>
      </div>
      {!layout.folded && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={t("side.split")}
          aria-valuenow={width}
          aria-valuemin={MIN}
          aria-valuemax={MAX}
          tabIndex={0}
          onPointerDown={drag}
          onKeyDown={(e) => {
            const by = e.key === "ArrowLeft" ? -20 : e.key === "ArrowRight" ? 20 : 0;
            if (!by) return;
            e.preventDefault();
            setLayout({ width: clampWidth(width + (layout.right ? -by : by)) });
          }}

          className="w-1.5 shrink-0 cursor-col-resize bg-[linear-gradient(var(--color-line),var(--color-line))] bg-[length:1px_100%] bg-center bg-no-repeat hover:bg-action focus-visible:bg-action focus-visible:outline-none max-[999px]:hidden"
        />
      )}
      { }
      <div
        className={`min-w-0 flex-1 ${!focusFlow ? "max-[999px]:pb-16" : ""} min-[1000px]:overflow-y-auto`}
      >
        <OpenTalk.Provider value={openTalk}>{children}</OpenTalk.Provider>
      </div>
      { }
      {!focusFlow && (
        <button
          type="button"
          onClick={() => {
            window.scrollTo({ top: 0, behavior: "smooth" });
            document
              .querySelector<HTMLTextAreaElement>("form textarea")
              ?.focus({ preventScroll: true });
          }}
          aria-label={t("side.toTalk")}
          title={t("side.toTalk")}

          className="fixed right-2 bottom-2 z-40 grid size-11 cursor-pointer place-items-center rounded-full border border-line bg-sheet text-ink shadow-md min-[1000px]:hidden"
        >
          <MessageSquare className="size-5" aria-hidden />
        </button>
      )}
    </div>
  );
  return <ExampleTextContext.Provider value={word}>{shell}</ExampleTextContext.Provider>;
}
