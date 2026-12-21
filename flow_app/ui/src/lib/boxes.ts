import type { Geometry } from "@/api/types";

export function boundsOf(geometry: Geometry): [number, number, number, number] {
  if (geometry.type === "bbox") return geometry.xywh;
  if (geometry.type === "mask") return geometry.bbox_xywh;
  const xs = geometry.points.map((p) => p[0]);
  const ys = geometry.points.map((p) => p[1]);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  return [left, top, Math.max(...xs) - left, Math.max(...ys) - top];
}

export function objectAt(
  objects: { id: string; geometry: Geometry }[],
  x: number,
  y: number,
): string | null {
  let found: string | null = null;
  let least = Infinity;
  for (const o of objects) {
    const [left, top, w, h] = boundsOf(o.geometry);
    if (w * h === 0 || x < left || y < top || x > left + w || y > top + h) continue;
    if (w * h < least) {
      least = w * h;
      found = o.id;
    }
  }
  return found;
}

export function svgPoints(geometry: Geometry): string {
  if (geometry.type === "polygon") return geometry.points.map(([x, y]) => `${x},${y}`).join(" ");
  const [x, y, w, h] = boundsOf(geometry);
  return `${x},${y} ${x + w},${y} ${x + w},${y + h} ${x},${y + h}`;
}

function tagWidth(text: string, tagSize: number): number {
  let width = 8;
  for (const letter of text) width += letter.codePointAt(0)! > 0x2e80 ? tagSize : tagSize * 0.6;
  return width;
}

export function tagPlaces(
  tags: { geometry: Geometry; text: string }[],
  imageWidth: number,
  imageHeight: number,
  shownHeight: number,
  tagSize = 11,
): { left: number; top: number }[] {
  const scale = imageHeight / shownHeight;
  const height = tagSize * 1.4 * scale;
  const placed: [number, number, number, number][] = [];
  return tags.map(({ geometry, text }) => {
    const [x, y] = boundsOf(geometry);
    const width = tagWidth(text, tagSize) * scale;
    const left = Math.max(0, Math.min(x, imageWidth - width));
    const covers = (top: number) =>
      placed.some(
        ([l, t, w, h]) => left < l + w && l < left + width && top < t + h && t < top + height,
      );
    let top = y < height ? y : y - height;
    let up = top;
    while (covers(up) && up - height >= 0) up -= height;
    if (!covers(up)) top = up;
    else while (covers(top) && top + height <= imageHeight) top += height;
    placed.push([left, top, width, height]);
    return { left: (left / imageWidth) * 100, top: (top / imageHeight) * 100 };
  });
}

export function fitInside(
  areaWidth: number,
  areaHeight: number,
  imageWidth: number,
  imageHeight: number,
): { left: number; top: number; width: number; height: number } {
  const scale = Math.min(areaWidth / imageWidth, areaHeight / imageHeight);
  const width = imageWidth * scale;
  const height = imageHeight * scale;
  return { left: (areaWidth - width) / 2, top: (areaHeight - height) / 2, width, height };
}
