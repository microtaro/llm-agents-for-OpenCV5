import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";

export interface ZoomPan {
  scale: number;
  x: number;
  y: number;
}

export const START: ZoomPan = { scale: 1, x: 0, y: 0 };
export type ZoomState = [ZoomPan, Dispatch<SetStateAction<ZoomPan>>];

export function zoomAt(view: ZoomPan, factor: number, px: number, py: number, max = 16): ZoomPan {
  const scale = Math.min(max, Math.max(1, view.scale * factor));
  if (scale === 1) return START;
  const k = scale / view.scale;
  return { scale, x: px - (px - view.x) * k, y: py - (py - view.y) * k };
}

export function fitPreview(view: ZoomPan): ZoomPan {
  const limit = (n: number) => Math.min(0, Math.max(1 - view.scale, n));
  return { scale: view.scale, x: limit(view.x), y: limit(view.y) };
}

export function reframePreview(
  view: ZoomPan,
  aspect: number,
  sourceAspect: number,
  targetAspect: number,
): ZoomPan {
  const half = (view.scale - 1) / 2;
  const width = (frame: number) => Math.min(1, aspect / frame);
  const height = (frame: number) => Math.min(1, frame / aspect);
  return fitPreview({
    scale: view.scale,
    x: ((view.x + half) * width(targetAspect)) / width(sourceAspect) - half,
    y: ((view.y + half) * height(targetAspect)) / height(sourceAspect) - half,
  });
}

export function useZoomPan<T extends HTMLElement>(relative?: ZoomState) {
  const ref = useRef<T | null>(null);
  const local = useState<ZoomPan>(START);
  const [view, setView] = relative ?? local;
  const normalized = !!relative;
  const drag = useRef<{ x: number; y: number; id: number; moved: boolean } | null>(null);

  useEffect(() => {
    const box = ref.current;
    if (!box) return;

    const wheel = (event: WheelEvent) => {
      if (!event.deltaY || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      const rect = box.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const factor = event.deltaY < 0 ? 1.2 : 1 / 1.2;
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      setView((v) =>
        normalized
          ? fitPreview(zoomAt(v, factor, x / rect.width, y / rect.height))
          : zoomAt(v, factor, x, y),
      );
    };
    box.addEventListener("wheel", wheel, { passive: false });
    return () => box.removeEventListener("wheel", wheel);
  }, [normalized, setView]);

  const onPointerDown = useCallback((event: React.PointerEvent<T>) => {
    if (event.button !== 0 || drag.current) return;
    if (event.isTrusted) event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY, id: event.pointerId, moved: false };
  }, []);
  const onPointerMove = useCallback(
    (event: React.PointerEvent<T>) => {
      const start = drag.current;
      if (!start || start.id !== event.pointerId) return;
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      if (!start.moved && Math.hypot(dx, dy) <= 3) return;
      drag.current = { ...start, x: event.clientX, y: event.clientY, moved: true };
      if (view.scale === 1) return;
      const rect = normalized ? event.currentTarget.getBoundingClientRect() : undefined;
      setView((v) =>
        rect
          ? fitPreview({
              scale: v.scale,
              x: v.x + dx / (rect.width || 1),
              y: v.y + dy / (rect.height || 1),
            })
          : { ...v, x: v.x + dx, y: v.y + dy },
      );
    },
    [view.scale, normalized, setView],
  );
  const onPointerUp = useCallback(() => {
    const moved = drag.current?.moved ?? false;
    drag.current = null;
    return moved;
  }, []);
  const reset = useCallback(() => setView(START), [setView]);

  return { ref, view, setView, reset, onPointerDown, onPointerMove, onPointerUp };
}

export function useViewArea(element: React.RefObject<HTMLElement | null>, bottom = 16) {
  const [area, setArea] = useState({ width: 800, height: 600 });
  useEffect(() => {
    const box = element.current;
    if (!box) return;
    const measure = () => {
      const top = box.getBoundingClientRect().top + window.scrollY;
      setArea({
        width: box.clientWidth,
        height: Math.max(320, window.innerHeight - top - bottom),
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [element, bottom]);
  return area;
}
