export type Problem = "empty" | "whole" | "range" | null;

const DECIMAL = ["usd_to_jpy", "run_budget_per_image_usd"];

export function problemOf(key: string, text: string, [min, max]: [number, number]): Problem {
  if (text.trim() === "") return "empty";
  const value = Number(text);
  if (!Number.isFinite(value)) return "empty";
  if (!DECIMAL.includes(key) && !Number.isInteger(value)) return "whole";
  if (value < min || value > max) return "range";
  return null;
}
