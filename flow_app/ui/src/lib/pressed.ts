export function pressedLook(on: boolean): string {
  return on ? "border-ink bg-selected font-semibold text-ink" : "border-line bg-surface";
}
