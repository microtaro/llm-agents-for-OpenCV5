import { useExampleText } from "@/i18n/exampleText";
import { toast } from "sonner";
import { api } from "@/api/client";
import type {
  AttributeDefinition,
  PlanInput,
  InstructionDraft,
  LabelDefinition,
  PlanItemName,
  PlanMeasures,
  PlanState,
  Run,
} from "@/api/types";
import type { FigureImage } from "@/components/PlanFigure";
import { FoldText, TEXT_LINES } from "@/components/FoldText";
import { RequirementTree } from "@/components/RequirementTree";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import { errorText } from "@/lib/errorText";
import { PlanRequests } from "./PlanRequests";
import { withAcceptance, withAttribute, withLeaveOut, withoutAttribute } from "@/lib/planEdits";
import { summaryLine } from "@/lib/planParts";
import { chooseReference } from "@/lib/reference";
import { versionOf } from "@/lib/runChoice";
import { schemaRows } from "@/lib/requirementTree";
import { invalidate, useApi } from "@/lib/useApi";
import { type FieldWriting, usePlanWriting } from "@/lib/viewState";
import { AcceptanceRow } from "./AcceptanceRow";
import { ReferenceFigure } from "./ReferenceFigure";
import { AskSteward } from "./AskSteward";

const FIELD = "rounded-md border border-line bg-surface px-2 py-0.5";

import { Method } from "@/flow/Applicability";

function PlanRow({
  name,
  tag,
  children,
}: {
  name: string;
  tag?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="grid grid-cols-[11rem_minmax(0,1fr)_auto] items-baseline gap-3 border-b border-line px-4 py-2 last:border-b-0 max-[600px]:grid-cols-1">
      <span className="text-body text-muted-foreground">{name}</span>
      <div className="min-w-0 text-body">{children}</div>
      <span className="flex flex-wrap items-center justify-end gap-1.5">{tag}</span>
    </div>
  );
}

const NO_FIELD: FieldWriting = { name: "", type: "text", choices: "" };

function NewAttribute({
  value: { name, type, choices },
  onValue,
  onAdd,
}: {

  value: FieldWriting;
  onValue: (next: FieldWriting) => void;

  onAdd: (
    a: Pick<AttributeDefinition, "name" | "type" | "choices" | "defined_by">,
  ) => Promise<boolean>;
}) {
  const setName = (next: string) => onValue({ name: next, type, choices });
  const setType = (next: FieldWriting["type"]) => onValue({ name, type: next, choices });
  const setChoices = (next: string) => onValue({ name, type, choices: next });
  return (
    <form
      className="mt-1.5 flex flex-wrap items-center gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        void onAdd({
          name: name.trim(),

          type: type === "flow" ? "text" : type,
          defined_by: type === "flow" ? "flow" : "plan",
          choices:
            type === "choice"
              ? choices
                  .split(/[,/\u3001\uff0c\uff0f]/)
                  .map((c) => c.trim())
                  .filter(Boolean)
              : null,
        }).then((done) => done && onValue({ ...NO_FIELD, type }));
      }}
    >
      <input
        aria-label={t("book.attr.name")}
        placeholder={t("book.attr.name")}
        className={FIELD}
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <select
        aria-label={t("book.attr.type")}
        className={FIELD}
        value={type}
        onChange={(e) => setType(e.target.value as FieldWriting["type"])}
      >
        {(["text", "number", "choice", "flow"] as const).map((k) => (
          <option key={k} value={k}>
            {t(`book.attr.type.${k}`)}
          </option>
        ))}
      </select>
      {type === "choice" && (
        <input
          aria-label={t("book.attr.choices")}
          placeholder={t("book.attr.choices")}
          className={FIELD}
          value={choices}
          onChange={(e) => setChoices(e.target.value)}
        />
      )}
      <Button size="small" type="submit">
        {t("book.attr.add")}
      </Button>
    </form>
  );
}

function SampleSizes({ objects }: { objects: PlanMeasures["samples"][number]["objects"] }) {
  if (!objects.length) return null;
  return (
    <span className="flex flex-col text-note text-muted-foreground tabular-nums">
      {objects.map((o, i) => (
        <span key={o.id ?? i}>
          {[
            t("acc.sample.box", {
              label: o.label,
              width: o.measures.width,
              height: o.measures.height,
            }),
            o.measures.perimeter !== undefined
              ? t("acc.sample.outline", {
                  perimeter: o.measures.perimeter,
                  thickness: o.measures.thickness ?? 0,
                })
              : "",
            o.measures.edge_blur != null
              ? t("acc.sample.blur", { value: o.measures.edge_blur })
              : "",
          ]
            .filter(Boolean)
            .join(t("acc.sep"))}
        </span>
      ))}
    </span>
  );
}

export function PlanBook({
  datasetId,
  state,
  purpose,
  base,
  colors,
  images,
  folded,
  asking,
  trial,
}: {
  datasetId: string;
  state: PlanState;
  purpose: string;

  base: LabelDefinition[] | null;
  colors: Record<string, string>;
  images: Map<string, FigureImage>;
  folded: boolean;

  asking: PlanItemName | null;

  trial: Run | undefined;
}) {
  const word = useExampleText();
  const path = `/v1/datasets/${datasetId}/drafts/instruction`;
  const draft = useApi<InstructionDraft>(path);

  const measures = useApi<PlanMeasures>(`/v1/datasets/${datasetId}/plan/measures`);
  const [writing, setWriting] = usePlanWriting(datasetId);
  const editing = writing.editing ?? null;
  const setEditing = (next: "requirement" | "leave_out" | "acceptance" | null) =>
    setWriting({ ...writing, editing: next ?? undefined });
  const rule = writing.rule ?? "";
  const setRule = (next: string) => setWriting({ ...writing, rule: next });
  const plan = state.plan;
  if (!plan)

    return (
      <div className="flex flex-wrap items-baseline gap-3 rounded-md border border-line bg-surface px-4 py-2">
        <h2 className="m-0 shrink-0 text-large">{t("book.title")}</h2>
        <span className="text-body text-muted-foreground">{t("book.none")}</span>
        <AskSteward />
      </div>
    );
  const authors = new Map(state.items.map((i) => [i.item, i.author]));
  const status = new Map(state.items.map((i) => [i.item, i.status]));

  const write = (next: PlanInput) =>
    api(path, {
      method: "PUT",
      body: { ...next, ...(draft.data ? { if_updated_at: draft.data.updated_at } : {}) },
    })
      .then(() => true)
      .catch((reason) => {
        toast.error(errorText(reason));
        return false;
      })
      .finally(() => invalidate(datasetId));
  const tag = (item: PlanItemName, edit?: "requirement" | "leave_out" | "acceptance") => (
    <>
      {asking === item ? (
        <span className="rounded-sm border border-processing bg-draft px-1.5 text-note font-semibold">
          {t("book.asking")}
        </span>
      ) : authors.get(item) === "agent" ? (
        <span className="rounded-sm border border-line px-1.5 text-note text-muted-foreground">
          {t("book.agentWrote")}
        </span>
      ) : authors.get(item) === "person" ? (
        <span className="rounded-sm border border-ink px-1.5 text-note">{t("book.byPerson")}</span>
      ) : null}
      {edit && (
        <Button
          variant="link"
          size="small"
          aria-expanded={editing === edit}
          onClick={() => setEditing(editing === edit ? null : edit)}
        >
          {t(editing === edit ? "common.close" : "book.edit")}
        </Button>
      )}
    </>
  );

  const unset = (imageId: string) =>
    void chooseReference(datasetId, imageId, null).catch((reason) =>
      toast.error(errorText(reason)),
    );
  const book = (
    <div className="flex flex-col">
      <PlanRow name={t("book.what")}>{word(purpose)}</PlanRow>
      {!!state.user_requests?.length && (
        <PlanRow name={t("plan.requests")}>
          <PlanRequests requests={state.user_requests} />
        </PlanRow>
      )}
      <PlanRow name={t("plan.item.goal")} tag={tag("goal")}>
        {plan.goal && <p className="m-0 whitespace-pre-wrap">{word(plan.goal)}</p>}
      </PlanRow>
      <PlanRow name={t("scope.proposal")}>
        {plan.applicability ? (
          <Method value={plan.applicability} />
        ) : (
          <span className="text-muted-foreground">{t("scope.unplanned")}</span>
        )}
      </PlanRow>
      <PlanRow name={t("plan.item.requirement")} tag={tag("requirement", "requirement")}>
        {plan.output_goals?.map((g) => (
          <div key={g.name} className="mb-2 text-body">
            <b>{word(g.name)}</b> <span className="text-small text-muted-foreground">{g.kind}</span>
            <div>{word(g.description)}</div>
            <div className="text-small">
              {t("sample.check")}　{word(g.check)}
            </div>
          </div>
        ))}
        {plan.label_definitions.length > 0 && (
          <RequirementTree
            rows={schemaRows(plan.label_definitions, base ? { base } : {})}
            root={t("tree.root.schema")}
            colors={colors}
            descriptions={Object.fromEntries(
              plan.label_definitions.map((d) => [d.name, d.description]),
            )}
          />
        )}
        {editing === "requirement" &&
          plan.label_definitions.map((d) => (
            <div key={d.name} className="mt-2 border-t border-line pt-1.5">
              <b>{word(d.name)}</b>
              <span className="ml-2 inline-flex flex-wrap gap-1">
                {d.attributes.map((a) => (
                  <Button
                    key={a.name}
                    size="small"
                    aria-label={t("book.attr.remove", { name: word(a.name) })}
                    onClick={() => void write(withoutAttribute(plan, d.name, a.name))}
                  >
                    {word(a.name)} ×
                  </Button>
                ))}
              </span>
              <NewAttribute
                value={writing.fields?.[d.name] ?? NO_FIELD}
                onValue={(next) =>
                  setWriting({ ...writing, fields: { ...writing.fields, [d.name]: next } })
                }
                onAdd={(a) => write(withAttribute(plan, d.name, a))}
              />
            </div>
          ))}
      </PlanRow>
      <PlanRow name={t("plan.item.trial")} tag={tag("trial")}>
        {(() => {
          const tried = state.items.find((i) => i.item === "trial")?.summary as {
            revision: number;
            trials: number;
            runs: number;
            fits?: boolean;
          } | null;

          if (trial)
            return (
              <>
                {t("trial.record", {
                  run: trial.number ?? "",
                  version: versionOf(trial.instruction_revision),
                  count: trial.total,
                })}
                {tried?.fits === false && (
                  <span className="ml-2 text-note text-processing-ink">
                    {t("book.samplesStale")}
                  </span>
                )}
              </>
            );
          return tried ? t("book.tried", { revision: tried.revision, runs: tried.runs }) : null;
        })()}
      </PlanRow>
      <PlanRow name={t("plan.item.leave_out")} tag={tag("leave_out", "leave_out")}>
        {plan.leave_out.length > 0 && (
          <ul className="m-0 flex flex-col gap-0.5 p-0">
            {plan.leave_out.map((r) => (
              <li key={r}>
                {word(r)}
                {editing === "leave_out" && (
                  <Button
                    variant="link"
                    size="small"
                    aria-label={t("book.rule.remove", { rule: word(r) })}
                    onClick={() =>
                      void write(
                        withLeaveOut(
                          plan,
                          plan.leave_out.filter((x) => x !== r),
                        ),
                      )
                    }
                  >
                    ×
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {editing === "leave_out" && (
          <form
            className="mt-1.5 flex flex-wrap gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              if (!rule.trim()) return;
              void write(withLeaveOut(plan, [...plan.leave_out, rule])).then(
                (done) => done && setRule(""),
              );
            }}
          >
            <input
              aria-label={t("book.rule.new")}
              placeholder={t("book.rule.new")}
              className={`${FIELD} min-w-[16rem] flex-1`}
              value={rule}
              onChange={(e) => setRule(e.target.value)}
            />
            <Button size="small" type="submit">
              {t("book.rule.add")}
            </Button>
          </form>
        )}
      </PlanRow>
      <PlanRow name={t("plan.item.references")} tag={tag("references")}>
        { }
        {(plan.references_why || plan.references.length === 0) && (
          <p className="m-0 whitespace-pre-wrap">
            {plan.references_why ||
              (status.get("references") === "open" ? null : t("book.referencesNone"))}
          </p>
        )}
        { }
        {plan.references.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {plan.references.map((r) => (
              <ReferenceFigure
                key={r.image_id}
                reference={r}
                image={images.get(r.image_id)}
                colors={colors}
                width={180}
              >
                {r.result_id === null && (
                  <span className="text-note font-semibold">{t("ref.drawn")}</span>
                )}
                <SampleSizes
                  objects={
                    measures.data?.samples.find((s) => s.image_id === r.image_id)?.objects ?? []
                  }
                />
                <Button
                  variant="link"
                  size="small"
                  className="self-start"
                  onClick={() => unset(r.image_id)}
                >
                  {t("ref.unset")}
                </Button>
              </ReferenceFigure>
            ))}
          </div>
        )}
      </PlanRow>
      <PlanRow name={t("plan.item.acceptance")} tag={tag("acceptance", "acceptance")}>
        <AcceptanceRow
          rules={plan.acceptance ?? []}
          labels={plan.label_definitions}
          references={plan.references}
          measures={measures.data}
          images={images}
          colors={colors}
          editing={editing === "acceptance"}
          writing={writing}
          onWriting={setWriting}
          onWrite={(rules) => write(withAcceptance(plan, rules))}
        />
      </PlanRow>
      <PlanRow name={t("plan.item.text")} tag={tag("text")}>
        {plan.text && (
          <FoldText lines={TEXT_LINES}>
            <p className="m-0 whitespace-pre-wrap">{word(plan.text)}</p>
          </FoldText>
        )}
      </PlanRow>
    </div>
  );
  return (
    <details
      open={!folded || undefined}
      className="group rounded-md border border-line bg-surface"

      key={folded ? "folded" : "open"}
    >
      <summary className="flex cursor-pointer items-baseline gap-3 border-b border-line px-4 py-2 [&::-webkit-details-marker]:hidden">
        <h2 className="m-0 shrink-0 text-large">{t("book.title")}</h2>
        <span className="min-w-0 truncate text-body text-muted-foreground">
          {[
            ...(plan.output_goals ?? []).map((g) => word(g.name)),
            summaryLine(plan.label_definitions, word),
          ]
            .filter(Boolean)
            .join(t("book.summary.join"))}
        </span>
        <span className="ml-auto shrink-0 text-body text-action underline">
          <span className="group-open:hidden">{t("book.open")}</span>
          <span className="hidden group-open:inline">{t("book.close")}</span>
        </span>
      </summary>
      {book}
    </details>
  );
}
