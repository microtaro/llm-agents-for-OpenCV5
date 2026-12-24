import { createContext, useContext } from "react";
import { t } from "@/i18n";
export const TrialComparison = createContext(false);
export function comparisonLabels(trial: boolean) {
  return trial
    ? { before: t("flow.testBefore"), after: t("flow.testAfter") }
    : { before: t("out.left"), after: t("out.right") };
}
export function useComparisonLabels() {
  return comparisonLabels(useContext(TrialComparison));
}
