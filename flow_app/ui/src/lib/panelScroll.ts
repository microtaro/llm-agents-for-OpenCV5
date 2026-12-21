type Span = { top: number; bottom: number };

export function nearestTop(scrollTop: number, line: Span, panel: Span): number {
  if (line.top < panel.top) return scrollTop - (panel.top - line.top);
  if (line.bottom > panel.bottom) return scrollTop + (line.bottom - panel.bottom);
  return scrollTop;
}

export function showInSide(line: Element | null | undefined) {
  const panel = line?.closest("aside");
  if (!line || !panel) return;
  panel.scrollTop = nearestTop(
    panel.scrollTop,
    line.getBoundingClientRect(),
    panel.getBoundingClientRect(),
  );
}
