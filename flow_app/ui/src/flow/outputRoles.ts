export interface OutputRole {
  name: string;
  ref: string;
  role: "final" | "intermediate" | "condition" | "check" | "display" | "support";
}

export function mainOutputs(roles: OutputRole[] = []) {
  return roles.filter((r) => r.role === "final" || r.role === "intermediate");
}

export function numberedOutput(names: string[], name: string, label = name) {
  const n = names.indexOf(name);
  if (n < 0 || names.length < 2) return label;
  return (n < 20 ? String.fromCodePoint(0x2460 + n) : `(${n + 1})`) + " " + label;
}

export function outputLabel(roles: OutputRole[] | undefined, name: string, label = name) {
  return {
    role: roles?.find((r) => r.name === name)?.role,
    name: numberedOutput(
      mainOutputs(roles).map((r) => r.name),
      name,
      label,
    ),
  };
}
