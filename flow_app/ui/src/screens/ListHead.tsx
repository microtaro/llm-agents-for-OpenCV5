import { useExampleText } from "@/i18n/exampleText";
import type { ReactNode } from "react";
import { SetEye } from "@/components/LooksMenu";
import { t } from "@/i18n";
import { listShows, setDisplay, useDisplay } from "@/lib/display";
import type { PlanRef } from "@/lib/route";
import { IMAGE_ORDERS, type ImageOrder } from "@/lib/shown";
import { useBackdrop, useImageOrder } from "@/lib/viewState";

export function ListHead({
  title,
  note,
  children,
}: {
  title?: string;

  note?: string;

  children?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {title && <h2 className="m-0 text-large">{title}</h2>}
      {note && <span className="text-body text-muted-foreground">{note}</span>}
      <span className="flex-1" />
      {children}
    </div>
  );
}

export function OrderChoice<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <label className="flex items-center gap-1.5 text-body text-muted-foreground">
      {t("list.order")}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        className="rounded-md border border-line bg-surface px-2 py-0.5 text-ink"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function ImageListHead({
  datasetId,
  plan,
  title,
  note,
  cardMax,
  table = true,
  valuesShown = false,
  pictures = [],
  sample,
}: {
  datasetId: string;

  plan: PlanRef | null;
  title?: string;
  note?: string;

  cardMax?: number;

  table?: boolean;

  valuesShown?: boolean;

  pictures?: string[];
  sample?: { record: string; name: string };
}) {
  const [order, setOrder] = useImageOrder(datasetId);
  return (
    <ListHead title={title} note={note}>
      <OrderChoice<ImageOrder>
        value={order}
        options={IMAGE_ORDERS.map((o) => ({ value: o, label: t(`gallery.order.${o}`) }))}
        onChange={setOrder}
      />
      {table && <CardsOrTable valuesShown={valuesShown} />}
      <PictureChoice datasetId={datasetId} names={pictures} sample={sample} />
      <SetEye datasetId={datasetId} plan={plan} cardMax={cardMax} />
    </ListHead>
  );
}

export function PictureChoice({
  datasetId,
  names,
  sample,
}: {
  datasetId: string;
  names: string[];
  sample?: { record: string; name: string };
}) {
  const word = useExampleText();
  const [chosen, setChosen] = useBackdrop(datasetId, sample);
  if (!names.length) return null;
  const shown = chosen && names.includes(chosen) ? chosen : null;
  return (
    <div className="flex flex-wrap gap-1" role="group" aria-label={t("picture.choice")}>
      {[null, ...names].map((name) => (
        <button
          key={name ?? ""}
          type="button"
          aria-pressed={shown === name}
          title={name ? t("picture.output", { name: word(name) }) : undefined}
          onClick={() => setChosen(name)}
          className={`cursor-pointer rounded-md border px-2.5 py-0.5 text-body ${shown === name ? "border-ink bg-selected font-semibold text-ink" : "border-line bg-surface"}`}
        >
          {name ? word(name) : t("picture.image")}
        </button>
      ))}
    </div>
  );
}

function CardsOrTable({ valuesShown }: { valuesShown: boolean }) {
  const shows = listShows(useDisplay(), true, valuesShown);
  return (
    <div className="flex gap-1" role="group" aria-label={t("table.layout")}>
      {(["cards", "table"] as const).map((key) => {
        const other = key === "cards" ? "table" : "cards";
        return (
          <button
            key={key}
            type="button"
            aria-pressed={shows[key]}
            title={shows[key] && !shows[other] ? t("decision.shown.last") : undefined}
            onClick={() => {
              if (shows[key] && !shows[other]) return;

              setDisplay({ ...shows, [key]: !shows[key] });
            }}
            className={`cursor-pointer rounded-md border px-2.5 py-0.5 text-body ${shows[key] ? "border-ink bg-selected font-semibold text-ink" : "border-line bg-surface"}`}
          >
            {t(key === "table" ? "table.layout.table" : "table.layout.cards")}
          </button>
        );
      })}
    </div>
  );
}
