import type { Instruction, InstructionDraft, Reference } from "@/api/types";
import { DESCRIPTION_LINES, FoldText, TEXT_LINES } from "@/components/FoldText";
import { SetEye } from "@/components/LooksMenu";
import { t } from "@/i18n";
import { type DraftDiff, labelMark, same, sentencesOf } from "@/lib/draftText";
import { planPartItems } from "@/lib/decisions";
import { useApi } from "@/lib/useApi";
import type { Image } from "./DrawnImage";
import { PlanRequests } from "./PlanRequests";
import { ReferenceFigure } from "./ReferenceFigure";

export function PlanScreen({
  datasetId,
  images,
  colors,
  version,
  write,
}: {
  datasetId: string;
  images: Map<string, Image>;
  colors: Record<string, string>;

  version?: string;

  write?: number;
}) {
  const base = `/v1/datasets/${datasetId}/drafts/instruction`;
  const saved = useApi<Instruction>(
    version ? `/v1/datasets/${datasetId}/instructions/${version}` : null,
  );
  const written = useApi<InstructionDraft>(write ? `${base}/writes/${write}` : null);
  const fromDraft = useApi<InstructionDraft>(version || write ? null : base);

  const diff = useApi<DraftDiff>(
    version
      ? `/v1/datasets/${datasetId}/instructions/${version}/diff`
      : write
        ? null
        : `${base}/diff`,
  );

  const plan: InstructionDraft | null = saved.data
    ? { ...saved.data, written_by: saved.data.created_by, updated_at: saved.data.created_at }
    : write
      ? written.data
      : fromDraft.data;
  const draft = { data: plan };
  if (!draft.data) return null;
  const changes = diff.data;
  const added = new Set(changes?.text.added ?? []);
  const cell = "px-2 py-1 align-top";
  return (
    <section aria-label={t("box.plan.label")} className="flex flex-col gap-3 px-5 py-3 text-body">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="m-0 text-heading">
          {saved.data
            ? t("plan.version.title", { revision: saved.data.revision })
            : write
              ? t("plan.write.title")
              : t("box.plan.title", { revision: (changes?.revision ?? 0) + 1 })}
        </h2>
        <span className="flex-1" />
        <SetEye
          datasetId={datasetId}
          plan={saved.data ? { revision: saved.data.revision } : write ? { write } : null}
        />
      </div>
      {changes && (
        <div className="flex flex-wrap items-center gap-2 rounded-md bg-draft px-2.5 py-1.5">
          <span className="text-muted-foreground">
            {changes.revision
              ? t("box.plan.changes", { revision: changes.revision })
              : t("box.plan.first")}
          </span>
          {same(changes) ? (
            <span>{t("draft.changes.none")}</span>
          ) : (
            planPartItems(changes).map(([key, values]) => (
              <span key={t(key, values)} className="font-semibold">
                {t(key, values)}
              </span>
            ))
          )}
          {changes.text_changed && (
            <span className="font-semibold">{t("box.plan.textChanged")}</span>
          )}
        </div>
      )}
      { }
      {!!plan?.user_requests?.length && (
        <div>
          <h3 className="mb-2 font-semibold">{t("plan.requests")}</h3>
          <PlanRequests requests={plan.user_requests} />
        </div>
      )}
      <Heading who={t("plan.who.instruction")}>{t("box.plan.text")}</Heading>
      <FoldText lines={TEXT_LINES}>
        <div className="flex flex-col gap-1">
          {sentencesOf(draft.data.text).map((line, index) => (
            <p key={index} className="m-0">
              {line.map((piece, at) => (
                <span key={at} className={added.has(piece.trim()) ? "rounded-sm bg-added" : ""}>
                  {piece}
                </span>
              ))}
            </p>
          ))}
        </div>
      </FoldText>
      <Heading who={t("plan.who.output")}>
        {t("decision.output", {
          count: draft.data.label_definitions.length + (draft.data.output_goals?.length ?? 0),
        })}
      </Heading>
      <div className="max-w-full overflow-x-auto">
        <table className="w-full border-collapse text-body">
          <thead>
            <tr className="border-b border-line text-left text-muted-foreground">
              <th className={`${cell} font-normal`}>
                {t(draft.data.output_goals?.length ? "sample.output" : "decision.col.label")}
              </th>
              <th className={`${cell} font-normal`}>{t("decision.col.shape")}</th>
              <th className={`${cell} font-normal`}>{t("decision.col.attributes")}</th>
              <th className={`${cell} font-normal max-[640px]:hidden`}>
                {t("decision.col.description")}
              </th>
            </tr>
          </thead>
          <tbody>
            {draft.data.output_goals?.map((g) => (
              <tr key={g.name} className="border-b border-line">
                <td className={cell}>
                  <b>{g.name}</b>
                </td>
                <td className={cell}>{g.kind}</td>
                <td className={cell} colSpan={2}>
                  {g.description}
                  <div className="text-muted-foreground">
                    {t("sample.check")} {g.check}
                  </div>
                </td>
              </tr>
            ))}
            {draft.data.label_definitions.map((d) => {
              const changed = labelMark(changes, d.name);
              return [
                <tr key={d.name} className="border-b border-line max-[640px]:border-b-0">
                  <td className={`${cell} whitespace-nowrap`}>
                    <b>{d.name}</b>
                    {changed && (
                      <span className="ml-2 rounded-sm bg-added px-1 text-xs">
                        {t(`draft.mark.${changed}`)}
                      </span>
                    )}
                  </td>
                  <td className={`${cell} whitespace-nowrap`}>{t(`shape.${d.shape}`)}</td>
                  <td className={cell}>
                    {d.attributes.map((a) => a.name).join(t("box.plan.separator")) || "—"}
                  </td>
                  <td className={`${cell} text-muted-foreground max-[640px]:hidden`}>
                    {d.description ? (
                      <FoldText lines={DESCRIPTION_LINES}>{d.description}</FoldText>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>,

                <tr key={`${d.name}-text`} className="border-b border-line min-[641px]:hidden">
                  <td colSpan={3} className={`${cell} pt-0 text-muted-foreground`}>
                    {d.description ? (
                      <FoldText lines={DESCRIPTION_LINES}>{d.description}</FoldText>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>,
              ];
            })}
          </tbody>
        </table>
      </div>
      <Heading who={t("plan.who.references")}>
        {t("box.plan.references", { count: draft.data.references.length })}
      </Heading>
      {draft.data.references.length === 0 && (
        <p className="m-0 text-muted-foreground">{t("box.plan.noReferences")}</p>
      )}
      <div className="flex flex-wrap gap-3">
        {draft.data.references.map((reference: Reference) => (
          <ReferenceFigure
            key={reference.image_id}
            reference={reference}
            image={images.get(reference.image_id)}
            colors={colors}
            width={328}
          />
        ))}
      </div>
    </section>
  );
}

function Heading({ who, children }: { who: string; children: React.ReactNode }) {
  return (
    <h3 className="m-0 flex flex-wrap items-baseline gap-x-2 text-lead">
      <span>{children}</span>
      <span className="text-xs font-normal text-muted-foreground">{who}</span>
    </h3>
  );
}
