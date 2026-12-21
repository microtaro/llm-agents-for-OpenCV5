import { createContext, type ReactNode, useContext, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ZoomBox, ZoomGroup } from "@/components/ZoomBox";
import { FlowBack, ownsFlowKeys } from "./FlowBack";
import { t } from "@/i18n";

export const PictureHost = createContext<HTMLElement | null>(null);

export interface PictureWay {

  name: string;

  at: string;
  prev?: () => void;
  next?: () => void;
}

export function BigPicture({
  src,
  small,
  label,
  title,
  upDown,
  leftRight,
  more,
  backLabel,
  onClose,
  children,
}: {

  src?: string;

  small?: string | null;
  label: string;
  title: ReactNode;
  upDown?: PictureWay;
  leftRight?: PictureWay;

  more?: ReactNode;
  backLabel?: string;
  onClose: () => void;
  children?: ReactNode;
}) {
  const host = useContext(PictureHost);
  const [loaded, setLoaded] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if (!ownsFlowKeys(event)) return;
      const go =
        event.key === "ArrowUp"
          ? upDown?.prev
          : event.key === "ArrowDown"
            ? upDown?.next
            : event.key === "ArrowLeft"
              ? leftRight?.prev
              : event.key === "ArrowRight"
                ? leftRight?.next
                : undefined;
      if (!go) return;
      event.preventDefault();
      go();
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, [upDown, leftRight]);
  const ready = !src || loaded === src;
  const shown = ready || !small ? src : small;
  const view = (
    <div data-big-picture className="absolute inset-0 z-20 flex flex-col bg-sheet">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line px-3 py-1.5 text-small">
        <FlowBack label={backLabel} onClose={onClose} />
        <span className="min-w-0 flex-[1_1_200px] truncate text-body">{title}</span>
        {upDown && <Way way={upDown} keys={["↑", "↓"]} />}
        {leftRight && <Way way={leftRight} keys={["←", "→"]} />}
        {more}
      </div>
      <div className="relative min-h-0 flex-1 p-2">
        <ZoomGroup>
          {children ?? (
            <ZoomBox label={label} onOpen={onClose} className="h-full w-full">
              <img
                src={shown}
                alt={label}
                draggable={false}
                className="h-full w-full object-contain"
              />
            </ZoomBox>
          )}
        </ZoomGroup>
        { }
        {!ready && small && (
          <img
            src={src}
            alt=""
            hidden
            onLoad={() => setLoaded(src)}
            onError={() => setFailed(src)}
          />
        )}
        {!ready && small && (
          <p className="absolute top-3 left-3 m-0 rounded-md bg-sheet px-2 py-1 text-small shadow-sm">
            {failed === src ? t("flow.big.failed") : t("flow.big.making")}
          </p>
        )}
      </div>
      <p className="m-0 border-t border-line px-3 py-1 text-tiny text-muted-foreground">
        {t("flow.big.hint")}
      </p>
    </div>
  );
  return host ? createPortal(view, host) : view;
}

function Way({ way, keys }: { way: PictureWay; keys: [string, string] }) {
  return (
    <span className="flex items-center gap-1">
      <span className="text-muted-foreground">{way.name}</span>
      <button
        type="button"
        disabled={!way.prev}
        onClick={way.prev}
        aria-label={t("flow.big.prev", { name: way.name })}
        className="rounded-md border border-line px-1.5 disabled:opacity-30"
      >
        {keys[0]}
      </button>
      <b className="tabular-nums">{way.at}</b>
      <button
        type="button"
        disabled={!way.next}
        onClick={way.next}
        aria-label={t("flow.big.next", { name: way.name })}
        className="rounded-md border border-line px-1.5 disabled:opacity-30"
      >
        {keys[1]}
      </button>
    </span>
  );
}
