import type { FlowLook } from "./flowData";
import { said } from "./flowChanges";
import { displayNumber } from "./preview";

type Observation = Pick<FlowLook, "image_id" | "write_id" | "revision" | "final" | "refusal">;

function scalarLabel(value: unknown) {
  if (typeof value === "number") return displayNumber(value);
  if (typeof value === "boolean" || typeof value === "string") return said(value);
}

export function trialImpact(before: Observation | null, after: Observation | null) {
  if (
    !before?.final ||
    !after?.final ||
    before.refusal ||
    after.refusal ||
    before.image_id !== after.image_id ||
    before.write_id !== after.write_id ||
    before.revision !== after.revision
  )
    return;
  const lhs = before.final;
  const rhs = after.final;
  const keys = Object.keys(rhs);
  if (
    !keys.length ||
    keys.length !== Object.keys(lhs).length ||
    keys.some((key) => !lhs[key]?.key || !rhs[key].key)
  )
    return;
  return keys.flatMap((key) => {
    if (lhs[key].key === rhs[key].key) return [];
    const a = scalarLabel(lhs[key].value),
      b = scalarLabel(rhs[key].value);
    const value = a !== undefined && b !== undefined && a !== b ? a + " → " + b : undefined;
    return [{ key, value }];
  });
}
