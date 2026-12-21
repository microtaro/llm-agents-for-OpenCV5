import { PictureZoom } from "@/components/PictureZoom";
import { useState } from "react";
import { imageUrl } from "@/api/client";
import type {
  AcceptanceKind,
  AcceptanceRule,
  LabelDefinition,
  PlanMeasures,
  Reference,
} from "@/api/types";
import type { FigureImage } from "@/components/PlanFigure";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import { kindsFor, placeOf, type RulePlace, ruleProblem, UNIT } from "@/lib/acceptance";
import type { PlanWriting } from "@/lib/viewState";

const FIELD = "rounded-md border border-line bg-surface px-2 py-0.5";
const FIGURE_WIDTH = 168;
const NO_RULE = { words: "", kind: "size", label: "", value: "" };

export function ruleValue(rule: AcceptanceRule): string {
  const unit = UNIT[rule.kind];
  if (unit === null || rule.value === null || rule.value === undefined) return "";
  return t(`acc.value.${unit === "%" ? "percent" : unit}`, { value: rule.value });
}

export function AcceptanceRow({
  rules,
  labels,
  references,
  measures,
  images,
  colors,
  editing,
  writing,
  onWriting,
  onWrite,
}: {
  rules: AcceptanceRule[];
  labels: LabelDefinition[];
  references: Reference[];
  measures: PlanMeasures | null;
  images: Map<string, FigureImage>;
  colors: Record<string, string>;
  editing: boolean;

  writing: PlanWriting;
  onWriting: (next: PlanWriting) => void;

  onWrite: (rules: AcceptanceRule[]) => Promise<boolean>;
}) {
  const smallest = Object.entries(measures?.smallest ?? {});
  return (
    <div className="flex flex-col gap-2">
      {smallest.length > 0 && (
        <p className="m-0 text-note text-muted-foreground tabular-nums">
          {t("acc.smallest", {
            sizes: smallest
              .map(([label, s]) =>
                [
                  label,
                  s.side !== undefined ? t("acc.size.side", { value: s.side }) : "",
                  s.length !== undefined ? t("acc.size.length", { value: s.length }) : "",
                ]
                  .filter(Boolean)
                  .join(" "),
              )
              .join(t("acc.sep")),
          })}
        </p>
      )}
      {rules.length === 0 && <p className="m-0 text-muted-foreground">{t("acc.none")}</p>}
      {rules.map((rule, index) => (
        <RuleLine

          key={`${rule.id ?? index}:${rule.value ?? ""}:${rule.words}`}
          rule={rule}
          problem={ruleProblem(rule, labels)}
          place={placeOf(rule, references, measures)}
          images={images}
          color={colors[rule.label ?? ""] ?? "var(--color-action)"}
          editing={editing}
          onFix={(fixed) => onWrite(rules.map((r, i) => (i === index ? fixed : r)))}
          onRemove={() => void onWrite(rules.filter((_, i) => i !== index))}
        />
      ))}
      {editing && (
        <NewRule
          labels={labels}
          value={writing.passRule ?? NO_RULE}
          onValue={(next) => onWriting({ ...writing, passRule: next })}
          onAdd={(rule) =>
            onWrite([...rules, rule]).then((done) => {

              if (done)
                onWriting({
                  ...writing,
                  passRule: { ...(writing.passRule ?? NO_RULE), words: "", value: "" },
                });
              return done;
            })
          }
        />
      )}
    </div>
  );
}

function RuleLine({
  rule,
  problem,
  place,
  images,
  color,
  editing,
  onFix,
  onRemove,
}: {
  rule: AcceptanceRule;
  problem: "label" | "shape" | null;
  place: RulePlace | null;
  images: Map<string, FigureImage>;
  color: string;
  editing: boolean;
  onFix: (rule: AcceptanceRule) => Promise<boolean>;
  onRemove: () => void;
}) {
  const [words, setWords] = useState(rule.words);
  const [value, setValue] = useState(rule.value?.toString() ?? "");
  const unit = UNIT[rule.kind];
  const changed =
    words.trim() !== rule.words || (unit !== null && value !== (rule.value?.toString() ?? ""));
  const shown = (rule.images ?? []).map((id) => images.get(id)?.name ?? id);
  return (
    <div className="flex flex-wrap items-start gap-3 border-t border-line pt-2 first:border-t-0 first:pt-0">
      {place && (
        <RuleFigure
          rule={rule}
          place={place}
          image={images.get(place.reference.image_id)}
          color={color}
        />
      )}
      <div className="flex min-w-[14rem] flex-1 flex-col gap-0.5">
        {editing ? (
          <form
            className="flex flex-wrap items-center gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              if (!words.trim() || !changed) return;
              void onFix({
                ...rule,
                words: words.trim(),
                ...(unit === null ? {} : { value: Number(value) }),
              });
            }}
          >
            <input
              aria-label={t("acc.edit.words")}
              className={`${FIELD} min-w-[12rem] flex-1`}
              value={words}
              onChange={(e) => setWords(e.target.value)}
            />
            {unit !== null && (
              <input
                aria-label={t("acc.edit.value", {
                  unit: t(`acc.unit.${unit === "%" ? "percent" : unit}`),
                })}
                type="number"
                min={0}
                step="any"
                className={`${FIELD} w-20 tabular-nums`}
                value={value}
                onChange={(e) => setValue(e.target.value)}
              />
            )}
            <Button size="small" type="submit" disabled={!changed || !words.trim()}>
              {t("acc.edit.fix")}
            </Button>
            <Button
              variant="link"
              size="small"
              aria-label={t("acc.edit.remove", { words: rule.words })}
              onClick={onRemove}
            >
              ×
            </Button>
          </form>
        ) : (
          <b className="font-semibold">{rule.words}</b>
        )}
        <span className="text-note text-muted-foreground tabular-nums">
          {[
            t(`acc.kind.${rule.kind}`),
            rule.label ?? "",
            ruleValue(rule),
            t(`acc.judged.${rule.judged_by ?? "flow"}`),
          ]
            .filter(Boolean)
            .join(t("acc.sep"))}
        </span>
        {rule.why && (
          <span className="text-note text-muted-foreground">{t("acc.why", { why: rule.why })}</span>
        )}
        {shown.length > 0 && (
          <span className="text-note text-muted-foreground">
            {t("acc.images", { names: shown.join(t("acc.sep")) })}
          </span>
        )}
        {problem && (
          <span className="text-note text-failed">
            {t(`acc.problem.${problem}`, { label: rule.label ?? "" })}
          </span>
        )}
      </div>
    </div>
  );
}

function RuleFigure({
  rule,
  place,
  image,
  color,
}: {
  rule: AcceptanceRule;
  place: RulePlace;
  image: FigureImage | undefined;
  color: string;
}) {
  if (!image) return null;
  const g = place.geometry;
  const points = g.type === "bbox" ? null : g.points;
  const [x, y, w, h] =
    g.type === "bbox"
      ? g.xywh
      : (() => {
          const xs = g.points.map((p) => p[0]);
          const ys = g.points.map((p) => p[1]);
          const left = Math.min(...xs);
          const top = Math.min(...ys);
          return [left, top, Math.max(...xs) - left, Math.max(...ys) - top];
        })();
  const value = rule.value ?? 0;
  const pad = Math.max(8, 0.3 * Math.max(w, h));

  const view =
    rule.kind === "size"
      ? [x - pad, y - pad, w + value + 3 * pad, Math.max(h, value) + 2 * pad]
      : rule.kind === "length"
        ? [x - pad, y - pad, Math.max(w, value) + 2 * pad, h + 3 * pad]
        : [x - pad - value, y - pad - value, w + 2 * (pad + value), h + 2 * (pad + value)];
  const height = Math.round((FIGURE_WIDTH * view[3]) / view[2]);
  const found = place.measures;
  return (
    <figure className="m-0 flex shrink-0 flex-col gap-0.5" style={{ width: FIGURE_WIDTH }}>
      <PictureZoom title={t("acc.figure.alt", { name: image.name })}>
        <svg
          width={FIGURE_WIDTH}
          height={height}
          viewBox={view.join(" ")}
          className="review-photo rounded-sm border border-line bg-table"
          role="img"
          aria-label={t("acc.figure.alt", { name: image.name })}
        >
          <image href={imageUrl(image.id)} x={0} y={0} width={image.width} height={image.height} />
          {rule.kind !== "size" && rule.kind !== "length" && points && (
            <polygon
              points={points.map((p) => p.join(",")).join(" ")}
              fill="none"
              stroke={color}
              strokeOpacity={0.3}
              strokeWidth={Math.max(2 * value, 1)}
              strokeLinejoin="round"
            />
          )}
          {points ? (
            <polygon
              points={points.map((p) => p.join(",")).join(" ")}
              fill="none"
              stroke={color}
              strokeWidth={1.5}
              vectorEffect="non-scaling-stroke"
            />
          ) : (
            <rect
              x={x}
              y={y}
              width={w}
              height={h}
              fill="none"
              stroke={color}
              strokeWidth={1.5}
              vectorEffect="non-scaling-stroke"
            />
          )}
          {rule.kind === "size" && (
            <rect
              x={x + w + pad}
              y={y}
              width={value}
              height={value}
              fill="none"
              stroke="var(--color-ink)"
              strokeWidth={1.5}
              strokeDasharray="4 3"
              vectorEffect="non-scaling-stroke"
            />
          )}
          {rule.kind === "length" && (
            <line
              x1={x}
              y1={y + h + pad}
              x2={x + value}
              y2={y + h + pad}
              stroke="var(--color-ink)"
              strokeWidth={2}
              strokeDasharray="4 3"
              vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>
      </PictureZoom>
      <figcaption className="text-note text-muted-foreground tabular-nums">
        <span className="block truncate">{image.name}</span>
        {found && (
          <span className="block">
            {t(
              `acc.figure.found.${rule.kind === "length" && found.length !== undefined ? "length" : "box"}`,
              {
                width: found.width,
                height: found.height,
                length: found.length ?? 0,
              },
            )}
          </span>
        )}
        {ruleValue(rule) && (
          <span className="block font-semibold text-ink">
            {t("acc.figure.rule", { value: ruleValue(rule) })}
          </span>
        )}
      </figcaption>
    </figure>
  );
}

function NewRule({
  labels,
  value,
  onValue,
  onAdd,
}: {
  labels: LabelDefinition[];
  value: NonNullable<PlanWriting["passRule"]>;
  onValue: (next: NonNullable<PlanWriting["passRule"]>) => void;
  onAdd: (rule: AcceptanceRule) => Promise<boolean>;
}) {
  const label = labels.find((d) => d.name === value.label) ?? null;
  const kinds = kindsFor(label?.shape);
  const kind = (
    kinds.includes(value.kind as AcceptanceKind) ? value.kind : kinds[0]
  ) as AcceptanceKind;
  const unit = UNIT[kind];
  const ready =
    value.words.trim() !== "" &&
    (unit === null || value.value.trim() !== "") &&
    (kind === "person" || label !== null);
  return (
    <form
      className="flex flex-wrap items-center gap-1.5 border-t border-line pt-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        void onAdd({
          words: value.words.trim(),
          kind,
          label: kind === "person" ? null : (label?.name ?? null),
          value: unit === null ? null : Number(value.value),
          judged_by: kind === "person" ? "person" : "flow",
        });
      }}
    >
      <select
        aria-label={t("acc.new.label")}
        className={FIELD}
        value={value.label}
        onChange={(e) => onValue({ ...value, label: e.target.value })}
      >
        <option value="">{t("acc.new.noLabel")}</option>
        {labels.map((d) => (
          <option key={d.name} value={d.name}>
            {d.name}
          </option>
        ))}
      </select>
      <select
        aria-label={t("acc.new.kind")}
        className={FIELD}
        value={kind}
        onChange={(e) => onValue({ ...value, kind: e.target.value })}
      >
        {kinds.map((k) => (
          <option key={k} value={k}>
            {t(`acc.kind.${k}`)}
          </option>
        ))}
      </select>
      {unit !== null && (
        <input
          aria-label={t("acc.edit.value", {
            unit: t(`acc.unit.${unit === "%" ? "percent" : unit}`),
          })}
          placeholder={t(`acc.unit.${unit === "%" ? "percent" : unit}`)}
          type="number"
          min={0}
          step="any"
          className={`${FIELD} w-20 tabular-nums`}
          value={value.value}
          onChange={(e) => onValue({ ...value, value: e.target.value })}
        />
      )}
      <input
        aria-label={t("acc.new.words")}
        placeholder={t("acc.new.words")}
        className={`${FIELD} min-w-[14rem] flex-1`}
        value={value.words}
        onChange={(e) => onValue({ ...value, words: e.target.value })}
      />
      <Button size="small" type="submit" disabled={!ready}>
        {t("acc.new.add")}
      </Button>
    </form>
  );
}
