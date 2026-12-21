import { useExampleText } from "@/i18n/exampleText";
import type { LabelDefinition } from "@/api/types";
import { DESCRIPTION_LINES, FoldText } from "@/components/FoldText";
import { t } from "@/i18n";
import type { Mark, TreeRow } from "@/lib/requirementTree";

function what(row: TreeRow): string {
  if (row.value !== undefined)
    return row.value === null || row.value === "" ? t("tree.empty") : String(row.value);
  if (row.kind === "label") return row.folded ? t("tree.folded") : row.path ? "" : t("tree.any");
  if (!row.attribute) return "";

  if (row.attribute.defined_by === "flow") return t("tree.type.flow");
  return row.attribute.type === "choice"
    ? t("tree.type.choice", { choices: (row.attribute.choices ?? []).join(t("tree.choices.join")) })
    : t(`tree.type.${row.attribute.type}`);
}

export function RequirementTree({
  rows,
  root,
  colors,
  definitions = [],
  only,
  descriptions,
}: {
  rows: TreeRow[];

  root: string;
  colors: Record<string, string>;

  definitions?: LabelDefinition[];

  only?: string;

  descriptions?: Record<string, string>;
}) {
  const word = useExampleText();
  const markText: Record<Mark, string> = {
    same: t("tree.mark.same"),
    add: t("tree.mark.add"),
    drop: t("tree.mark.drop"),
    only: only ?? "",
  };
  return (
    <div className="flex flex-col text-body" role="list">
      {rows.map((row, index) => {
        if (row.kind === "root")
          return (
            <div key={index} role="listitem" className="py-0.5 font-semibold text-muted-foreground">
              {root}
            </div>
          );
        const indent = { paddingLeft: `${(row.depth - 1) * 1.1}em` };
        if (row.blank)
          return (

            <div key={index} aria-hidden="true" className="invisible border-b border-line py-0.5">
              {word(row.name)}
            </div>
          );
        const parent = definitions.find((d) => d.name === row.label)?.parent;
        return (
          <div
            key={index}
            role="listitem"
            className={`grid grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_auto] items-baseline gap-2 border-b border-line py-0.5 last:border-b-0 ${row.mark === "drop" ? "text-muted-foreground line-through" : ""}`}
          >
            <span className="min-w-0 truncate" style={indent} title={word(row.name)}>
              {row.depth > 1 && <span className="text-muted-foreground no-underline">└ </span>}
              {row.kind === "label" ? (
                <>
                  <span
                    aria-hidden="true"
                    className="mr-1 inline-block size-2.5 rounded-[2px] border-2 align-[-1px]"
                    style={{ borderColor: colors[row.name] ?? "#4363D8" }}
                  />
                  <b>
                    {row.path ? `${row.path} ` : ""}
                    {word(row.name)}
                  </b>
                  {row.shape && ` ${t(`tree.shape.${row.shape}`)}`}
                  {row.inside && (
                    <span className="ml-1.5 rounded-sm border border-line px-1 text-note text-muted-foreground">
                      {t("tree.inside", { label: row.inside })}
                    </span>
                  )}
                  {row.outside && parent && (
                    <span className="ml-1.5 text-note text-muted-foreground">
                      {t("tree.outside", { label: parent })}
                    </span>
                  )}
                </>
              ) : (
                word(row.name)
              )}
            </span>
            <span className="min-w-0 truncate text-muted-foreground" title={what(row)}>
              {what(row)}
            </span>
            {row.mark ? (
              <span className="justify-self-end whitespace-nowrap rounded-sm border border-line px-1.5 text-note">
                {markText[row.mark]}
              </span>
            ) : (
              <span />
            )}
            {row.kind === "label" && !row.path && descriptions?.[row.name]?.trim() && (

              <div
                className="col-span-3"
                style={{ paddingLeft: `calc(${indent.paddingLeft} + 1.1em)` }}
              >
                <FoldText lines={DESCRIPTION_LINES} className="text-note text-muted-foreground">
                  <p className="m-0 whitespace-pre-wrap">{word(descriptions[row.name])}</p>
                </FoldText>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
