import { createContext, useContext } from "react";
import type { ReviewMark } from "./outcomes";
import { useChatPins } from "./FlowPins";

export const ReviewMarkContext = createContext<ReviewMark | undefined>(undefined);
export function useMarkedPart() {
  const saved = useContext(ReviewMarkContext);
  const pins = useChatPins();
  return pins?.array?.part ?? saved?.area;
}

export function MarkedBoxes({ shape, scale }: { shape: number[] | undefined; scale: number }) {
  const saved = useContext(ReviewMarkContext);
  if (!saved?.boxes?.length || !shape) return null;
  const [h, w] = shape;
  return (
    <svg
      aria-hidden
      data-review-boxes
      className="pointer-events-none absolute inset-0 size-full"
      viewBox={`0 0 ${w} ${h}`}
    >
      {saved.boxes.map(([x, y, width, height], i) => (
        <g key={i} fill="none">
          {["#111827", "#ffcf56"].map((color, j) => (
            <rect
              key={color}
              {...{ x, y, width, height }}
              stroke={color}
              strokeWidth={(j ? 2 : 4) / scale}
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </g>
      ))}
    </svg>
  );
}
