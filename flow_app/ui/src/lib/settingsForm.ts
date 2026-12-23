export type Problem = "empty" | "whole" | "range" | null;

export interface AgentModel {
  model: string;
  display_name: string;
  efforts: string[];
  default_effort: string | null;
}

/** Keep a shared effort when switching CLIs. Never send a Codex-only level to Claude. */
export function effortFor(model: AgentModel, previous: string): string {
  if (model.efforts.includes(previous)) return previous;
  if (model.default_effort && model.efforts.includes(model.default_effort))
    return model.default_effort;
  return model.efforts.includes("medium") ? "medium" : model.efforts[0];
}

const DECIMAL = ["usd_to_jpy", "run_budget_per_image_usd"];

export function problemOf(key: string, text: string, [min, max]: [number, number]): Problem {
  if (text.trim() === "") return "empty";
  const value = Number(text);
  if (!Number.isFinite(value)) return "empty";
  if (!DECIMAL.includes(key) && !Number.isInteger(value)) return "whole";
  if (value < min || value > max) return "range";
  return null;
}
