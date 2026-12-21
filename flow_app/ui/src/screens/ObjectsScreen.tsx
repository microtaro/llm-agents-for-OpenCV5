import type {
  AgentKey,
  Dataset,
  GalleryItem,
  ObjectSet,
  ObjectType,
  Proposal,
  RecordKind,
  Run,
  Shown,
} from "@/api/types";
import { Button } from "@/components/ui/button";
import { has, t, when } from "@/i18n";
import { go, PLAN_FIELDS, planOf, resultLoupe, whereQuery } from "@/lib/route";
import { modelLabel, spentText, versionOf, wayText } from "@/lib/runChoice";
import { screenName } from "@/lib/stages";
import { stepOfBox } from "@/lib/stageSteps";
import { planChangeText } from "@/lib/decisions";
import { screenOfBox } from "@/lib/talk";
import { useApi } from "@/lib/useApi";
import { BackButton } from "@/components/BackButton";
import { enterToTalk, useDraftView, useRememberDataset } from "@/lib/viewState";
import { errorText } from "@/lib/errorText";
import { runState } from "@/lib/work";
import { AgentShell } from "./AgentShell";
import { useShowBox } from "./DecisionBand";
import { GalleryHeader } from "./GalleryHeader";
import { PlanBasis } from "./PlanBasis";
import { PlanScreen } from "./PlanScreen";
import { DraftView } from "./DraftView";
import { APP_TYPES, FIELD_VALUES } from "@/lib/objectTypes";
import { TrialView } from "./TrialView";
import { ImageSet } from "./ImageSet";
import { type SettingRow, SettingsRead } from "./SettingsRead";
import { textOf } from "@/lib/values";

type Row = Record<string, unknown>;
const CELL = "px-2.5 py-1.5 align-middle";
export function ObjectsScreen({
  datasetId,
  type,
  where,
  id,
  title,
}: {
  datasetId: string;
  type: ObjectType;
  where: Shown["where"];
  id: string | null;
  title: string;
}) {
  const base = `/v1/datasets/${datasetId}`;
  useRememberDataset(datasetId);
  const dataset = useApi<Dataset>(base);

  const runs = useApi<{ runs: Run[] }>(`${base}/runs`);
  const names = new Map([
    ...(dataset.data?.images ?? []).map((i): [string, string] => [i.image_id, i.name]),
    ...(runs.data?.runs ?? []).flatMap((r): [string, string][] =>
      r.number == null ? [] : [[r.id, t("run.number", { number: r.number })]],
    ),
  ]);
  const query = new URLSearchParams(whereQuery(where)).toString();
  const found = useApi<ObjectSet>(
    id ? `${base}/objects/${type}?${query}` : `${base}/objects/${type}${query ? `?${query}` : ""}`,
  );
  const items = ((found.data?.items ?? []) as Row[]).filter(
    (item) => !id || idOf(type, item as Row) === id,
  );

  const record =
    type === "result" &&
    items.length &&
    items.every((r) => r.record_id === items[0].record_id && r.trial)
      ? textOf(items[0].record_id)
      : null;
  const heading = title || t(`object.${type}`);
  return (
    <AgentShell
      exampleKey={dataset.data?.example_key}
      datasetId={datasetId}
      looking={{ showing: { type, where, title: heading } }}
    >
      <div className="flex min-h-screen flex-col">
        <GalleryHeader
          datasetId={datasetId}
          dataset={dataset.data}
          stage="production"
          plan={planOf(where)}
        />
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 border-b-2 border-action bg-surface px-5 py-2">
          <BackButton
            fallback={() => go({ screen: "gallery", datasetId, stage: null, recordId: null })}
          />
          <b className="text-heading">{heading}</b>
          {!record && !APP_TYPES.includes(type) && (
            <PlanBasis datasetId={datasetId} plan={planOf(where)} />
          )}
          <span className="text-muted-foreground">
            {t("objects.count", { count: items.length })}
          </span>
          { }
          <span className="text-muted-foreground">
            {[
              heading !== t(`object.${type}`) ? t(`object.${type}`) : "",
              conditions(
                record
                  ? Object.fromEntries(Object.entries(where).filter(([k]) => k !== "ids"))
                  : where,
                (id) => names.get(id) ?? id,
              ),
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </div>
        <main className="px-5 py-3">
          {found.error ? (
            <p className="m-0 text-failed">{errorText(found.error)}</p>
          ) : !found.data ? (
            <p className="m-0 text-muted-foreground">…</p>
          ) : items.length === 0 ? (
            <p className="m-0 text-muted-foreground">{t("objects.none")}</p>
          ) : record ? (
            <TrialView
              datasetId={datasetId}
              runId={record}
              imageIds={items.map((i) => textOf(i.image_id))}
            />
          ) : type === "version" && id ? (

            <>
              <VersionAsks datasetId={datasetId} revision={id} />
              <PlanScreen
                datasetId={datasetId}
                version={id}
                images={
                  new Map(
                    (dataset.data?.images ?? []).map((i) => [
                      i.image_id,
                      {
                        id: i.image_id,
                        name: i.name,
                        width: i.width,
                        height: i.height,
                        origin: "real" as const,
                        source_path: i.source_path,
                      },
                    ]),
                  )
                }
                colors={{}}
              />
            </>
          ) : (
            <Shown datasetId={datasetId} type={type} items={items as Row[]} where={where} />
          )}
        </main>
      </div>
    </AgentShell>
  );
}

function idOf(type: ObjectType, item: Row): string {
  if (type === "image") return textOf((item.image as Row)?.id);
  if (type === "result") return textOf(item.result_id);
  if (type === "version") return textOf(item.revision);
  return textOf(item.id);
}

export function conditions(where: Shown["where"], nameOf: (id: string) => string): string {
  return Object.entries(where)
    .filter(([key]) => !PLAN_FIELDS.includes(key))
    .map(([key, value]) => {
      const own = FIELD_VALUES[key];
      if (own) return own(String(value));
      if (value === true || value === "true") return t(`object.where.${key}`);
      if (value === false || value === "false")
        return t("object.where.not", { what: t(`object.where.${key}`) });
      const parts = Array.isArray(value) ? value.map(String) : String(value).split(",");
      if (key === "run") {
        const name = nameOf(parts[0]);
        return name === parts[0] ? t("object.where.run") : name;
      }
      const text = (key === "ids" || key === "image" ? parts.map(nameOf) : parts).join(
        t("text.list"),
      );
      const word = `object.value.${key}.${text}`;
      return `${t(`object.where.${key}`)}: ${has(word) ? t(word) : text}`;
    })
    .join(" · ");
}

function Shown({
  datasetId,
  type,
  items,
  where,
}: {
  datasetId: string;
  type: ObjectType;
  items: Row[];

  where: Shown["where"];
}) {
  const dataset = useApi<Dataset>(`/v1/datasets/${datasetId}`);
  const colors = useApi<{ colors: Record<string, string> }>(
    `/v1/datasets/${datasetId}/label-colors`,
  );
  const showBox = useShowBox(datasetId);
  const [, setDraftView] = useDraftView(datasetId);
  const names = new Map((dataset.data?.images ?? []).map((i) => [i.image_id, i.name]));

  if (type === "settings") return <SettingsRead items={items as unknown as SettingRow[]} />;

  if (type === "image")
    return (
      <ImageSet
        datasetId={datasetId}
        items={items as unknown as GalleryItem[]}
        view="production"
        colors={colors.data?.colors ?? {}}
        plan={planOf(where)}

        stepWithin
      />
    );
  if (type === "draft")

    return (
      <DraftView datasetId={datasetId} view="current" onView={(v) => v ?? setDraftView(null)} />
    );
  const table = (
    head: string[],
    rows: [string, string[], (() => void) | null][],
    extra?: (key: string) => React.ReactNode,
  ) => (
    <div className="max-w-full overflow-x-auto">
      <table className="w-full border-collapse text-body">
        <thead>
          <tr className="border-b border-line text-left text-muted-foreground">
            {head.map((h) => (
              <th key={h} className={`${CELL} font-normal`}>
                {t(h)}
              </th>
            ))}
            <th className={CELL} />
          </tr>
        </thead>
        <tbody>
          {rows.map(([key, cells, open]) => (
            <tr key={key} className="border-b border-line">
              {cells.map((cell, i) => (
                <td key={i} className={`${CELL} ${i === 0 ? "font-semibold" : ""}`}>
                  {cell}
                </td>
              ))}
              <td className={`${CELL} text-right whitespace-nowrap`}>
                {extra?.(key)}
                { }
                {open && (
                  <Button size="small" onClick={open}>
                    {t("objects.open")}
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  if (type === "result")
    return table(
      [
        "objects.col.image",
        "objects.col.when",
        "objects.col.model",
        "objects.col.state",
        "objects.col.objects",
      ],
      items.map((r) => [
        textOf(r.result_id),
        [
          names.get(textOf(r.image_id)) ?? textOf(r.image_id),
          when(textOf(r.record_at)),
          `${modelLabel(textOf(r.record_kind) as RecordKind)} · ${versionOf(Number(r.instruction_revision))}`,
          t(`badge.${textOf(r.status)}`),
          t("common.objects", { count: Number(r.annotation_count ?? 0) }),
        ],
        () =>
          go({
            screen: "loupe",
            datasetId,
            ...resultLoupe({
              image_id: textOf(r.image_id),
              record_id: textOf(r.record_id),
              trial: Boolean(r.trial),
              revision: Number(r.instruction_revision),
            }),
          }),
      ]),
    );
  if (type === "run")

    return table(
      [
        "objects.col.record",
        "objects.col.when",
        "objects.col.way",
        "objects.col.state",
        "objects.col.succeeded",
        "objects.col.time",
        "objects.col.cost",
      ],
      (items as unknown as Run[]).map((r) => [
        r.id,
        [

          `${t("run.number", { number: r.number ?? "" })}${r.trial ? ` · ${t("run.trial")}` : ""}`,
          when(r.started_at),
          wayText(r),
          t(`run.status.${runState(r.status, r.error_code)}`),
          `${r.succeeded}/${r.total}`,
          spentText(r.elapsed_ms, null) || "—",
          spentText(null, r.cost?.usd) || "—",
        ],
        () =>
          go({
            screen: "gallery",
            datasetId,
            stage: r.of_version ? "production" : "instruction",
            recordId: r.id,
          }),
      ]),
    );
  if (type === "proposal")
    return table(
      [
        "decision.list.col.title",
        "decision.list.col.stage",
        "objects.col.state",
        "decision.list.col.made",
      ],
      (items as unknown as Proposal[]).map((p) => [
        p.id,
        [
          p.title,
          p.stage ? screenName(p.stage, screenOfBox(p)) : "—",
          t(`work.box.state.${p.state}`),
          when(p.created_at),
        ],
        () => {
          showBox(p);
          go({
            screen: "gallery",
            datasetId,
            stage: p.stage ?? null,
            recordId: null,
            step: p.stage ? stepOfBox(p.stage, p.step) : null,
          });
        },
      ]),
    );
  if (type === "version") {

    const story = (v: Row) => {
      if (Number(v.revision) === 1) return t("objects.version.first");
      const from = (v.from_previous ?? null) as Record<string, unknown> | null;
      return planChangeText(from) || t("objects.version.same");
    };
    const talkOf = (key: string) => {
      const v = items.find((x) => textOf(x.revision) === key);
      const talk = v?.talk as Talk | null | undefined;
      return talk ? (
        <Button
          size="small"
          variant="link"
          onClick={() => {
            enterToTalk(datasetId, talk.chat_id, talk.line ?? undefined);
            go({ screen: "gallery", datasetId, stage: "instruction", recordId: null });
          }}
        >
          {t("objects.version.talk")}
        </Button>
      ) : null;
    };
    return table(
      ["objects.col.version", "objects.col.when", "objects.col.fromPrevious"],
      items.map((v) => [
        textOf(v.revision),
        [versionOf(Number(v.revision)), when(textOf(v.created_at)), story(v)],
        () =>
          go({
            screen: "objects",
            datasetId,
            type: "version",
            where: {},
            id: textOf(v.revision),
            title: t("plan.version.title", { revision: textOf(v.revision) }),
          }),
      ]),
      talkOf,
    );
  }
  return table(
    ["objects.col.name"],
    items.map((d) => [
      textOf(d.id),
      [textOf(d.name)],
      () => go({ screen: "gallery", datasetId, stage: null, recordId: null }),
    ]),
  );
}

interface Talk {
  agent: AgentKey;
  chat_id: number;
  line: number | null;
}

function VersionAsks({ datasetId, revision }: { datasetId: string; revision: string }) {
  const found = useApi<{ items: { asks?: { id: number; text: string }[]; talk?: Talk | null }[] }>(
    `/v1/datasets/${datasetId}/objects/version?revision=${revision}`,
  );
  const story = found.data?.items[0];
  if (!story) return null;
  const asks = story.asks ?? [];
  const talk = story.talk;
  return (
    <section className="mb-3 flex flex-col gap-1.5 rounded-md border border-line bg-surface px-3 py-2 text-lead">
      <b>{t("version.asks.title", { revision })}</b>
      {asks.length ? (
        <ol className="m-0 flex flex-col gap-1 pl-5">
          {asks.map((a) => (
            <li key={a.id}>{a.text}</li>
          ))}
        </ol>
      ) : (
        <span className="text-muted-foreground">{t("version.asks.none")}</span>
      )}
      <span className="text-body text-muted-foreground">{t("version.asks.ai")}</span>
      {talk && (
        <Button
          size="small"
          variant="link"
          className="self-start"
          onClick={() => {
            enterToTalk(datasetId, talk.chat_id, talk.line ?? undefined);
            go({ screen: "gallery", datasetId, stage: "instruction", recordId: null });
          }}
        >
          {t("objects.version.talk")}
        </Button>
      )}
    </section>
  );
}
