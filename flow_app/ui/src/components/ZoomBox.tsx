import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { reframePreview, START, useZoomPan, type ZoomState } from "@/lib/useZoomPan";

const SharedView = createContext<ZoomState | null>(null);
const Magnification = createContext({ scale: 1, large: false });

export function useMagnification() {
  return useContext(Magnification);
}

export function ZoomGroup({ children }: { children: ReactNode }) {
  const parent = useContext(SharedView);
  const view = useState(START);
  return <SharedView.Provider value={parent ?? view}>{children}</SharedView.Provider>;
}

export function usePreviewZoom<T extends HTMLElement>(
  onOpen?: () => void,
  enlargedFrom?: RefObject<HTMLElement | null>,
) {
  const shared = useContext(SharedView);
  const source = enlargedFrom && shared?.[0];
  const local = useState(source ?? START);
  const zoom = useZoomPan<T>(enlargedFrom ? local : (shared ?? local));
  const { ref, setView } = zoom;
  useLayoutEffect(() => {
    const thumb = enlargedFrom?.current;
    const target = ref.current;
    if (!thumb || !target || !source || source.scale === 1) return;
    const picture = thumb.querySelector("[data-zoom-surface] :is(svg[viewBox], img)");
    const size = picture instanceof SVGSVGElement ? picture.viewBox.baseVal : null;
    const ratio = size
      ? size.width / size.height
      : picture instanceof HTMLImageElement
        ? picture.naturalWidth / picture.naturalHeight
        : 0;
    const from = thumb.getBoundingClientRect();
    const to = target.getBoundingClientRect();
    if (ratio && from.width && from.height && to.width && to.height) {
      setView(reframePreview(source, ratio, from.width / from.height, to.width / to.height));
    }
  }, [enlargedFrom, ref, setView, source]);
  const moved = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const cancel = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
  }, []);
  useEffect(() => cancel, [cancel]);

  const { view, reset } = zoom;
  const events = {
    onPointerDown(event: React.PointerEvent<T>) {
      cancel();
      moved.current = false;
      zoom.onPointerDown(event);
    },
    onPointerMove: zoom.onPointerMove,
    onPointerUp() {
      moved.current = zoom.onPointerUp();
    },
    onPointerCancel() {
      zoom.onPointerUp();
      moved.current = true;
    },
    onDragStart: (event: React.DragEvent) => event.preventDefault(),
    onClick(event: React.MouseEvent<T>) {

      if (!event.detail || (!moved.current && view.scale === 1)) {
        onOpen?.();
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      cancel();
      if (moved.current || event.detail > 1) return;
      const button = event.currentTarget.closest("button");
      const open = onOpen ?? (button ? () => button.click() : undefined);
      if (open) timer.current = window.setTimeout(open, 320);
    },
    onDoubleClick(event: React.MouseEvent<T>) {
      event.stopPropagation();
      cancel();
      reset();
    },
  };
  const transform = `translate(${view.x * 100}%, ${view.y * 100}%) scale(${view.scale})`;
  return { ref: zoom.ref, reset, view, events, transform };
}

export function ZoomBox({
  label,
  onOpen,
  className = "",
  enlargedFrom,
  children,
}: {

  label?: string;
  onOpen?: () => void;
  className?: string;

  enlargedFrom?: RefObject<HTMLElement | null>;
  children: ReactNode | ((scale: number) => ReactNode);
}) {
  const zoom = usePreviewZoom<HTMLSpanElement>(onOpen, enlargedFrom);
  return (
    <span
      ref={zoom.ref}
      role={onOpen ? "button" : label ? "img" : undefined}
      tabIndex={onOpen ? 0 : undefined}
      aria-label={label}
      data-zoom-surface={zoom.view.scale}
      onKeyDown={(event) => {
        if (onOpen && (event.key === "Enter" || event.key === " ")) {
          event.preventDefault();
          onOpen();
        }
      }}
      {...zoom.events}
      className={`relative block overflow-hidden select-none ${zoom.view.scale > 1 ? "touch-none cursor-grab active:cursor-grabbing" : onOpen ? "touch-pan-y cursor-zoom-in" : "touch-pan-y"} ${className}`}
    >
      <span className="block h-full origin-top-left" style={{ transform: zoom.transform }}>
        <Magnification.Provider value={{ scale: zoom.view.scale, large: !!enlargedFrom }}>
          {typeof children === "function" ? children(zoom.view.scale) : children}
        </Magnification.Provider>
      </span>
    </span>
  );
}
