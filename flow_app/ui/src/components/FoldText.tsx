import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { t } from "@/i18n";

export const TEXT_LINES = 4;
export const DESCRIPTION_LINES = 2;

export function FoldText({
  lines,
  className = "",
  children,
}: {

  lines: number;
  className?: string;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [over, setOver] = useState(false);

  useLayoutEffect(() => {
    const element = box.current;
    if (!element || open) return;
    const measure = () => setOver(element.scrollHeight > element.clientHeight + 1);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(element);
    return () => watch.disconnect();
  }, [open, lines, children]);
  return (
    <div className={className}>
      <div ref={box} style={open ? undefined : { maxHeight: `${lines}lh`, overflow: "hidden" }}>
        {children}
      </div>
      {(over || open) && (
        <button
          type="button"
          aria-expanded={open}
          className="mt-0.5 cursor-pointer text-xs text-action underline"
          onClick={() => setOpen(!open)}
        >
          {open ? t("common.close") : t("common.showAll")}
        </button>
      )}
    </div>
  );
}
