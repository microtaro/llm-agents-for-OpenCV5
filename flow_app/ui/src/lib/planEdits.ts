import type { AcceptanceRule, AttributeDefinition, PlanInput } from "@/api/types";

export function contentOf(plan: PlanInput): PlanInput {
  return {
    text: plan.text,
    label_definitions: plan.label_definitions,
    leave_out: plan.leave_out,
  };
}

export function withoutAttribute(plan: PlanInput, label: string, name: string): PlanInput {
  return {
    ...contentOf(plan),
    label_definitions: plan.label_definitions.map((d) =>
      d.name === label ? { ...d, attributes: d.attributes.filter((a) => a.name !== name) } : d,
    ),
  };
}

export function withAttribute(
  plan: PlanInput,
  label: string,
  attribute: Pick<AttributeDefinition, "name" | "type" | "choices" | "defined_by">,
): PlanInput {
  return {
    ...contentOf(plan),
    label_definitions: plan.label_definitions.map((d) =>
      d.name === label && !d.attributes.some((a) => a.name === attribute.name)
        ? {
            ...d,
            attributes: [
              ...d.attributes,
              {
                name: attribute.name,
                type: attribute.type,
                choices: attribute.type === "choice" ? attribute.choices : null,
                description: "",
                defined_by: attribute.defined_by ?? "plan",
              },
            ],
          }
        : d,
    ),
  };
}

export function withLeaveOut(plan: PlanInput, rules: string[]): PlanInput {
  const kept = rules.map((r) => r.trim()).filter(Boolean);
  return { ...contentOf(plan), leave_out: [...new Set(kept)] };
}

export function withAcceptance(plan: PlanInput, rules: AcceptanceRule[]): PlanInput {
  return { ...contentOf(plan), acceptance: rules };
}
