import type { StageName } from "@/api/types";

const BOX: Record<string, Record<string, string>> = {
  instruction: { trial: "trial", save: "save" },
  production: { run: "run", exclude: "drop" },
};

export function stepOfBox(stage: StageName, boxStep: string | null | undefined): string | null {
  const found = Object.entries(BOX[stage]).find(([, box]) => box === boxStep);
  return found ? found[0] : null;
}
