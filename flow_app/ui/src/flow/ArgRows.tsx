import { operationText, useExampleText } from "@/i18n/exampleText";
import type { FixedInput } from "./flowGraph";
import { choicesFor, type ArgumentChoices } from "./argumentChoices";
import { useContext, useState } from "react";
import { StudyContext } from "./flowStudy";
import { AIReset, ParameterSource, SavedReset, useArgumentFocus } from "./StudyPanel";
import { ColorBounds, channelsOf } from "./ColorBounds";
import { RangeBox } from "@/flow/RangeBox";
import {
  type Moved,
  movedList,
  heldValues,
  type ArgRow,
  fixedRows,
  parameterLabel,
  indexedArgument,
  argRows,
  movedKey,
  type RangeMark,
} from "@/flow/flowRanges";
import type { FlowSweep } from "@/flow/flowSweep";
import { t } from "@/i18n";

export interface ArgGroup {
  at: string;
  input?: FixedInput;
  name: string;
  call?: string;
  inputShape?: number[];
  inputType?: string;
  colorSpace?: string;
  planes?: [string, number][];
  args: Record<string, unknown>;

  marks: RangeMark[];
  byteThreshold?: boolean;
  meanings?: Record<string, string>;
}

export function ArgRows({
  groups,
  images,
  moved,
  fixed = false,
  onMove,
  onEnter,
  onSweep,
}: {
  groups: ArgGroup[];
  images?: number;
  moved: Record<string, number>;

  fixed?: boolean;

  onMove: (at: string, arg: string, value: number | null) => void;

  onEnter?: (at: string) => void;
  onSweep?: (at: string, arg: string, values: number[]) => Promise<FlowSweep>;
}) {
  const [step, arg] = useContext(StudyContext)?.focus?.split("\u0000") ?? [];
  const addressed = (at: string) =>
    step === at && moved[movedKey(at, arg.split(".")[0])] === undefined ? arg : undefined;
  return (
    <section className="flex flex-col gap-2">
      <h3 className="m-0 text-small font-semibold">{t("flow.args.title")}</h3>
      {!groups.length && (
        <p className="m-0 text-small text-muted-foreground">{t("flow.args.none")}</p>
      )}
      {groups.map((group) => (
        <div key={group.at} className="flex flex-col gap-1">
          {group.input && (
            <div data-fixed-input={group.at} className="text-small break-words">
              <b>{t("constant.name", { name: group.name })}</b>
              <span className="ml-1 text-muted-foreground">{group.input.dtype}</span>
              {group.input.uses.length > 1 && (
                <div className="text-processing-ink">
                  {t("constant.shared", {
                    ports: group.input.uses.map((x) => x.step + "." + x.port).join(", "),
                  })}
                </div>
              )}
            </div>
          )}
          {onEnter && !group.input && (
            <button
              type="button"
              onClick={() => onEnter(group.at)}
              title={t("flow.args.enter")}
              className="cursor-pointer self-start text-small text-action underline"
            >
              {group.at} {group.name}
            </button>
          )}
          {!fixed && <AIReset at={group.at} />}
          {!fixed && channelsOf(group, moved) ? (
            <ColorBounds group={group} {...{ moved, images, onSweep, onMove }} />
          ) : (
            (group.input ? fixedRows(group.input) : argRows(group.args, addressed(group.at))).map(
              (row) => (
                <ArgLine
                  key={row.arg}
                  step={group.at}
                  caption={group.input ? parameterLabel({ at: group.at, arg: row.arg }) : undefined}
                  images={images}
                  others={heldValues(movedList(moved), group.at, row.arg)}
                  choices={choicesFor(group, row.arg)}
                  row={row}
                  meaning={group.meanings?.[row.arg.split(".")[0]]}
                  byteThreshold={group.byteThreshold && row.arg === "thresh"}
                  mark={group.marks.find((m) => m.arg === row.arg)}
                  moved={moved[movedKey(group.at, row.arg)]}
                  fixed={fixed}
                  onMove={(value) => onMove(group.at, row.arg, value)}
                  sweep={
                    onSweep && row.written !== null
                      ? (arg, values) => onSweep(group.at, arg, values)
                      : undefined
                  }
                />
              ),
            )
          )}
        </div>
      ))}
    </section>
  );
}

function ArgLine({
  step,
  row,
  caption,
  images,
  others,
  choices,
  meaning,
  byteThreshold,
  mark,
  moved,
  fixed,
  onMove,
  sweep,
}: {
  step: string;
  row: ArgRow;
  caption?: string;
  images?: number;
  others: Moved[];
  choices?: ArgumentChoices;
  meaning?: string;
  byteThreshold?: boolean;
  mark?: RangeMark;
  moved?: number;
  fixed: boolean;
  onMove: (value: number | null) => void;
  sweep?: (arg: string, values: number[]) => Promise<FlowSweep>;
}) {
  const word = useExampleText();
  const target = useArgumentFocus(step, row.arg);
  const shown = moved ?? row.written;
  const [at, setAt] = useState<number | null>(shown);

  const [followed, setFollowed] = useState(shown);
  if (shown !== followed) {
    setFollowed(shown);
    setAt(shown);
  }
  const invalid = at !== null && at !== row.written && choices && !choices.accepts(at);
  const letGo = () => {
    if (invalid) return;
    if (at === null || !Number.isFinite(at)) {
      setAt(shown);
      return;
    }
    if (row.written === null || at === shown) return;
    onMove(at === row.written ? null : at);
  };
  const slider = byteThreshold && row.written !== null && row.written >= 0 && row.written <= 255;
  const movable = !fixed && row.written !== null;
  const closed = choices?.closed && choices.values.includes(row.written ?? NaN);

  return (
    <div
      {...target}
      className="flex flex-col gap-1 rounded-md border border-line px-2 py-1 text-small"
    >
      {meaning && (
        <div className="text-small leading-snug break-words">{operationText(word(meaning))}</div>
      )}
      <div className="flex items-baseline gap-2 tabular-nums">
        <span className="min-w-0 flex-1 break-all" title={caption ?? row.arg}>
          {caption ?? indexedArgument(row.arg)}
        </span>
        {row.written === null ? (
          <span className="min-w-0 truncate text-muted-foreground" title={t("flow.args.notNumber")}>
            {row.text}
          </span>
        ) : moved === undefined ? (
          <b>{row.text}</b>
        ) : (
          <b className="text-action">{t("flow.args.moved", { from: row.text, value: moved })}</b>
        )}
        {moved !== undefined && !fixed && (
          <SavedReset at={step} arg={row.arg} undo={() => onMove(null)} />
        )}
      </div>
      {movable && (
        <>
          <ParameterSource at={step} arg={row.arg} />
          <span className="text-small text-muted-foreground">
            {t("study.domain")}{" "}
            {closed ? choices?.values.join(" / ") : choices?.hint || t("study.unknown")}
          </span>
          {mark && (
            <span className="text-small text-muted-foreground">
              {t("flow.args.range", { low: mark.low, high: mark.high })}
            </span>
          )}
        </>
      )}
      {movable && choices && (
        <div className="flex flex-wrap items-center gap-1" data-choices={row.arg}>
          {choices.values.map((v) => (
            <button
              key={v}
              type="button"
              data-value={v}
              aria-pressed={shown === v}
              onClick={() => {
                setAt(v);
                onMove(v === row.written ? null : v);
              }}
              className="rounded border border-line bg-sheet px-2 py-1 tabular-nums hover:border-action aria-pressed:border-action aria-pressed:bg-selected aria-pressed:text-action"
            >
              {choices.label?.(v) ?? v}
            </button>
          ))}
        </div>
      )}
      {movable && !closed && slider && (
        <>
          <input
            type="range"
            min={0}
            max={255}
            step={1}
            value={at ?? 0}
            aria-label={t("logic.threshold", { arg: row.arg })}
            onChange={(e) => setAt(Number(e.target.value))}
            onPointerUp={letGo}
            onKeyUp={letGo}
            onBlur={letGo}
            className="w-full accent-action"
          />
          <span className="text-tiny text-muted-foreground tabular-nums">{t("study.pixels")}</span>
        </>
      )}
      {movable && !closed && (
        <input
          type="number"
          step={
            choices?.decimal
              ? "any"
              : choices?.stride && Number(row.written) % 2 === 1
                ? choices.stride
                : Number.isInteger(row.written)
                  ? 1
                  : "any"
          }
          aria-invalid={!!invalid}
          value={at ?? ""}
          aria-label={t("flow.args.input", { arg: caption ?? row.arg })}
          title={t("flow.args.input", { arg: caption ?? row.arg })}
          onChange={(e) => setAt(e.target.value === "" ? null : Number(e.target.value))}
          onKeyDown={(e) => {
            if (e.key === "Enter") letGo();
            if (e.key === "Escape") {
              e.stopPropagation();
              setAt(shown);
            }
          }}
          onBlur={letGo}
          className="w-28 rounded-md border border-line bg-sheet px-2 py-0.5 tabular-nums"
        />
      )}
      {movable && invalid && (
        <p role="alert" className="text-failed">
          {t("tune.invalid", { range: choices.hint, shown: shown ?? "" })}
        </p>
      )}
      {sweep && !fixed && row.written !== null && !invalid && (
        <RangeBox
          arg={row.arg}
          caption={caption ?? indexedArgument(row.arg)}
          now={row.written}
          moved={moved}
          others={others}
          images={images}
          byte={!!slider}
          choices={choices}
          stride={choices?.stride ?? mark?.stride}
          onSweep={sweep}
        />
      )}
    </div>
  );
}
