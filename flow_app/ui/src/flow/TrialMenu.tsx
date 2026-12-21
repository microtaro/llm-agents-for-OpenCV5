import { operationText, useExampleText } from "@/i18n/exampleText";
import { SlidersHorizontal, ChevronRight } from "lucide-react";
import { Popover } from "radix-ui";
import { t } from "@/i18n";
import { implementationOf, type FlowGraph } from "./flowGraph";
import { SourceLabel } from "./Implementation";
import { sourceSpace, byteInput, channelsOf, swatchFor } from "./ColorBounds";
import type { FlowLook } from "./flowData";
import { argRows } from "./flowRanges";
import { stageNumber } from "./inspection";

export function tunableSteps(graph: FlowGraph, look?: FlowLook | null) {
  return (graph.sections ?? []).flatMap((section) => {
    const steps = graph.nodes
      .flatMap((n) => {
        if (
          n.kind !== "step" ||
          n.part !== section.id ||
          !n.outputs[0] ||
          n.edit?.state === "removed"
        )
          return [];
        const names = n.role === "code" ? Object.keys(n.args) : (n.free_args ?? []);
        const params = names.flatMap((name) => {
          const value = n.args[name];
          if (value === undefined || !argRows({ [name]: value }).some((r) => r.written !== null))
            return [];
          return [{ name, value: JSON.stringify(value), meaning: n.arg_meanings?.[name] }];
        });
        for (const input of n.fixed_inputs ?? []) {
          params.push({
            name: input.at,
            value: JSON.stringify(input.value),
            meaning: t("constant.name", { name: input.name }),
          });
        }
        if (!params.length) return [];
        const colors =
          n.function === "inRange" && byteInput(graph, look, n.id)
            ? channelsOf(
                {
                  ...sourceSpace(graph, look, n.id),
                  at: n.id,
                  name: n.function,
                  call: n.call,
                  args: n.args,
                  marks: [],
                },
                {},
              )
            : undefined;
        return [
          {
            id: n.id,
            ref: n.outputs[0].name,
            fn: n.function,
            kind: implementationOf(n),
            color: colors && swatchFor(colors),
            description: n.table_does,
            params,
            order: n.order,
          },
        ];
      })
      .sort((a, b) => a.order - b.order);
    return steps.length ? [{ section, steps }] : [];
  });
}

export function TrialMenu({
  look,
  graph,
  onEnter,
}: {
  graph: FlowGraph;
  look: FlowLook | null;
  onEnter: (part: string, ref: string) => void;
}) {
  const word = useExampleText();
  const list = tunableSteps(graph, look);
  if (!list.length) return null;
  return (
    <Popover.Root>
      <Popover.Trigger className="inline-flex items-center gap-1 rounded-md border border-line bg-sheet px-2.5 py-1 font-medium text-action hover:border-action data-[state=open]:bg-selected">
        <SlidersHorizontal size={15} />
        {t("tune.open")}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          collisionPadding={12}
          aria-label={t("tune.open")}
          className="z-50 w-[min(29rem,92vw)] overflow-y-auto rounded-xl border border-line bg-sheet p-3 text-body text-foreground shadow-lg"
          style={{ maxHeight: "min(70vh,var(--radix-popover-content-available-height))" }}
        >
          <p className="m-0 pb-1 text-small leading-relaxed text-muted-foreground">
            {t("tune.hint")}
          </p>
          {list.map(({ section, steps }) => (
            <section key={section.id}>
              <h3 className="my-1 border-b border-line px-1 py-1.5 font-semibold">
                {stageNumber(section)}　{word(section.name)}
              </h3>
              {steps.map((step) => (
                <Popover.Close key={step.id} asChild>
                  <button
                    type="button"
                    data-tune={step.id}
                    onClick={() => onEnter(section.id, step.ref)}
                    className="flex w-full items-center gap-2 rounded-lg p-2 text-left hover:bg-selected"
                  >
                    {step.color && (
                      <span
                        data-tune-color={step.color}
                        className="size-7 shrink-0 rounded border border-line"
                        title={t("bounds.middle")}
                        style={{ backgroundColor: step.color }}
                      />
                    )}
                    <span className="min-w-0 flex-1">
                      {step.description && (
                        <b className="mb-1 block text-small">
                          {operationText(word(step.description))}
                        </b>
                      )}
                      {step.params.map((p) => (
                        <span key={p.name} className="flex items-baseline gap-3">
                          <span className="min-w-0 flex-1 break-words">
                            {operationText(word(p.meaning || p.name))}
                          </span>
                          <b className="max-w-[46%] truncate text-action tabular-nums">{p.value}</b>
                        </span>
                      ))}
                      <span className="text-small text-muted-foreground">
                        {step.id} {step.fn} <SourceLabel kind={step.kind} />
                      </span>
                    </span>
                    <ChevronRight size={16} className="shrink-0 text-action" />
                  </button>
                </Popover.Close>
              ))}
            </section>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
