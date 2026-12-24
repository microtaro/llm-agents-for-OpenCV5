import { useFlowChat } from "@/lib/chatDraft";
import { datasetName, exampleText } from "@/i18n/exampleText";
import { SettingsButton } from "@/components/SettingsButton";
import { ThemeToggle } from "@/components/ThemeToggle";
import { type ReactNode, useEffect, useRef, useState } from "react";
import type {
  GalleryItem,
  Dataset,
  GalleryPage,
  Progress,
  Proposal,
  StageName,
  View,
} from "@/api/types";
import { Button } from "@/components/ui/button";
import { workerAt } from "@/lib/home";
import { t, when } from "@/i18n";
import { SetEye } from "@/components/LooksMenu";
import { tableOn, useDisplay } from "@/lib/display";
import { usePlanLabels, usePlanSeen } from "@/lib/planParts";
import { closeLoupe, galleryQuery, go, goReplacing, type PlanRef, viewOf } from "@/lib/route";
import { amongOf } from "@/lib/loupeAmong";
import { modelLabel, versionOf } from "@/lib/runChoice";
import { shownImages } from "@/lib/shown";
import { useApi } from "@/lib/useApi";
import {
  useBackdrop,
  useFilter,
  useImageOrder,
  useLastObject,
  useTableFind,
  useRememberDataset,
  useShownOnRight,
  useViewedBox,
} from "@/lib/viewState";
import { LoupeActions } from "./LoupeActions";
import { focusImageNext } from "@/lib/focusBack";
import { LoupeSide } from "./LoupeSide";
import { LoupeView } from "./LoupeView";
import { PictureChoice } from "./ListHead";
import { galleryScale, outputOf, pictureNames, pictureShown, sampleBackdrop } from "@/lib/backdrop";
import { SignedScale } from "@/flow/SignedScale";
import { GalleryData } from "./GalleryData";
import { OutputPictures, outputFrame } from "./OutputPictures";
import { PointCanvas } from "./PointCanvas";
import { PinContext, usePins } from "@/flow/FlowPins";
import { SampleDraw } from "./SampleDraw";
import { DifferenceNote, DifferenceToggle, useDifference } from "./Difference";
import type { Finding as FlowFinding } from "@/flow/flowChanges";
import { pressedLook } from "@/lib/pressed";
import { AgentShell, FlowChatButton } from "./AgentShell";
import { boxesAbout, DecidedBand, DecisionBand, useBand } from "./DecisionBand";
import { useTalkTo } from "./AgentSide";
import { JobsButton } from "./WorkJobs";
import { errorText } from "@/lib/errorText";
import { attributeColumns, hasAnswer } from "@/lib/table";

export function Loupe({
  datasetId,
  imageId,
  stage,
  recordId,
  objectId = null,
  plan,
  among = false,
  sides = null,
  finding = null,
  xywh,
}: {
  xywh?: [number, number, number, number];
  datasetId: string;
  imageId: string;
  stage: StageName;
  recordId: string | null;

  objectId?: string | null;

  plan: PlanRef | null;

  among?: boolean;

  sides?: { before: string; after: string } | null;

  finding?: string | null;
}) {
  const base = `/v1/datasets/${datasetId}`;
  useRememberDataset(datasetId);
  const view: View = viewOf(stage);

  const annotating = stage === "production";
  const seen = usePlanSeen(datasetId, plan);

  const labels = usePlanLabels(datasetId, seen);

  const progress = useApi<Progress>(`${base}/progress`);
  const page = useApi<GalleryPage>(
    progress.data
      ? `${base}/gallery?${galleryQuery(stage, recordId, annotating, Boolean(progress.data.facts.revision), plan)}`
      : null,
  );

  const dataset = useApi<Dataset>(base);
  const all = page.data?.items ?? [];

  const [filter] = useFilter(datasetId, stage, recordId);
  const find = useTableFind(datasetId, stage);
  const display = useDisplay();
  const [imageOrder] = useImageOrder(datasetId);
  const order = shownImages(
    all,
    stage,
    filter,
    tableOn(display, attributeColumns(all, labels).length > 0) ? find : null,
    imageOrder,
    labels,
  );
  const byId = new Map(all.map((i) => [i.image.id, i]));

  const kept = new Set([...order, imageId]);

  const cards = among ? amongOf(datasetId) : null;
  const items =
    cards && cards.includes(imageId)
      ? cards.flatMap((id) => byId.get(id) ?? [])
      : order.includes(imageId)
        ? order.flatMap((id) => byId.get(id) ?? [])
        : order.length
          ? all.filter((i) => kept.has(i.image.id))
          : all;
  const index = items.findIndex((item) => item.image.id === imageId);
  const item = index >= 0 ? items[index] : null;

  const answer =
    stage !== "instruction" && item?.badge.result_id && hasAnswer(item.badge)
      ? item.badge.result_id
      : null;

  const seenRecord = view === "run" && item?.badge.record_at ? item.badge : null;

  const sample = sampleBackdrop(all);
  const [backdrop] = useBackdrop(datasetId, sample);
  const shownPicture = item
    ? pictureShown(datasetId, item, backdrop, undefined, galleryScale(all, backdrop))
    : undefined;
  const src = shownPicture?.overlay ? shownPicture.url : undefined;
  const apart = item && shownPicture && !shownPicture.overlay ? outputOf(item, backdrop) : null;

  const [differenceOn, setDifferenceOn] = useState(false);
  const [reference, setReference] = useState<string | null>(null);
  const [gain, setGain] = useState<number | null>(null);
  const difference = useDifference(
    datasetId,
    item && !apart ? item.image.id : null,
    differenceOn,
    reference,
    gain,
  );
  const shownSrc = differenceOn && difference.url ? difference.url : src;
  const differenceNote = differenceOn && !apart && (
    <DifferenceNote
      shown={difference}
      images={all.map((i) => i.image)}
      reference={reference}
      onReference={setReference}
      gain={gain}
      onGain={setGain}
    />
  );

  const [drawing, setDrawing] = useState(false);

  const drawingNow = !!item && drawing;
  const outputKey = JSON.stringify([
    datasetId,
    imageId,
    stage,
    recordId ?? item?.badge.record_id,
    item?.badge.flow_run,
    apart?.name,
  ]);
  const [opened, setOpened] = useState<{ key: string; index: number | null }>();
  const alone = apart?.pictures.length === 1 ? 0 : opened?.key === outputKey ? opened.index : null;
  const frame = outputFrame(
    datasetId,
    item?.badge.flow_run,
    imageId,
    apart,
    alone,
    shownPicture?.scale.limit,
  );
  const imageKey = item ? JSON.stringify([outputKey, alone]) : undefined;
  const pins = usePins(
    useFlowChat(datasetId),
    datasetId,
    item ? { ...item.image, image_id: item.image.id } : undefined,
    imageKey,
    imageKey,
  );
  const { boxes, mode, setMode } = pins;
  const canPoint = !!item && (!apart || !!frame) && !drawingNow;
  const canSelectValues = !!(item?.badge.flow_run && apart?.preview && !drawingNow);
  const pointing = canPoint && (frame ? mode === "output" : mode === "image");
  useEffect(() => {
    if (!pointing) return;
    const key = (e: KeyboardEvent) => {
      if (
        e.key !== "Escape" ||
        e.defaultPrevented ||
        (e.target instanceof Element &&
          e.target.closest("input,textarea,select,[contenteditable=true]"))
      )
        return;
      e.preventDefault();
      setMode(null);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [pointing, setMode]);
  const [lastObject, setLastObject] = useLastObject(datasetId);
  useEffect(() => {
    if (objectId && objectId !== lastObject) setLastObject(objectId);
  }, [objectId, lastObject, setLastObject]);

  const head = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = head.current;
    if (!element) return;
    const observer = new ResizeObserver(() =>
      document.documentElement.style.setProperty("--loupe-head", `${element.offsetHeight}px`),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const back = () => {
    focusImageNext(imageId);

    closeLoupe(datasetId, () => go({ screen: "gallery", datasetId, stage, recordId, plan }));
  };

  const carried = {
    ...(sides ? { sides } : {}),
    ...(finding ? { finding } : {}),
  };
  const sideShown =
    sides && recordId === sides.before
      ? "before"
      : sides && recordId === sides.after
        ? "after"
        : null;
  const toSide = (to: "before" | "after") =>
    sides &&
    goReplacing({
      screen: "loupe",
      datasetId,
      imageId,
      stage,
      recordId: sides[to],
      plan,
      ...(among ? { among } : {}),
      ...carried,
    });

  const findings = useApi<{ findings: FlowFinding[] }>(finding ? `${base}/flow/findings` : null);
  const found = findings.data?.findings.find((f) => f.id === finding) ?? null;
  const marked =
    found?.box && found.image_id === imageId
      ? { box: found.box, label: t("loupe.finding.mark") }
      : xywh
        ? { box: xywh, label: t("loupe.link.mark") }
        : null;
  const findingNote = found && found.image_id === imageId && (
    <p className="mx-5 mt-2 mb-0 rounded-md border border-dashed border-action px-2 py-1 text-body">
      <span className="text-muted-foreground">{t("loupe.finding.title")}</span> {found.text}
      {!found.box && (
        <span className="block text-small text-muted-foreground">{t("loupe.finding.noBox")}</span>
      )}
    </p>
  );

  const choose = (id: string | null) =>
    goReplacing({
      screen: "loupe",
      datasetId,
      imageId,
      stage,
      recordId,
      objectId: id,
      plan,
      ...(among ? { among } : {}),
      ...carried,
    });
  const step = (by: number) => {
    const next = items[index + by];
    if (next)
      goReplacing({
        screen: "loupe",
        datasetId,
        imageId: next.image.id,
        stage,
        recordId,
        plan,
        ...(among ? { among } : {}),
        ...carried,
      });
  };

  const stepRef = useRef(step);
  stepRef.current = step;
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable=true]")) return;
      if (event.key === "ArrowRight") stepRef.current(1);
      if (event.key === "ArrowLeft") stepRef.current(-1);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  const proposals = useApi<{ proposals: Proposal[] }>(`${base}/proposals`);
  const place = `image:${imageId}`;
  const [shownRight] = useShownOnRight(datasetId);
  const band = useBand(
    datasetId,
    place,
    boxesAbout(proposals.data?.proposals ?? [], imageId).filter((p) => shownRight.includes(p.id)),
  );
  const [viewed] = useViewedBox(datasetId);
  const viewedBox = useApi<Proposal>(viewed ? `/v1/proposals/${viewed}` : null);
  const talking = workerAt("dataset");
  const talkTo = useTalkTo(datasetId);

  const eye = (shown: GalleryItem) => (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      {sideShown && !drawingNow && (
        <span className="flex items-center gap-1" role="group" aria-label={t("loupe.sides.label")}>
          {(["before", "after"] as const).map((to) => (
            <button
              key={to}
              type="button"
              aria-pressed={sideShown === to}
              onClick={() => toSide(to)}
              title={t("loupe.sides.title")}
              className={`cursor-pointer rounded-md border px-2.5 py-0.5 text-body ${pressedLook(sideShown === to)}`}
            >
              {t(`loupe.sides.${to}`)}
            </button>
          ))}
        </span>
      )}
      {!drawingNow && !apart && <DifferenceToggle on={differenceOn} onChange={setDifferenceOn} />}
      {!pointing && (!apart || drawingNow) && (
        <button
          type="button"
          aria-pressed={drawing}
          onClick={() => setDrawing(!drawing)}
          title={t("sample.draw.toggle.title")}
          className={`cursor-pointer rounded-md border px-2.5 py-0.5 text-body ${drawing ? "border-action bg-selected font-semibold text-action" : "border-line bg-surface"}`}
        >
          {drawing ? t("sample.draw.toggle.off") : t("sample.draw.toggle.on")}
        </button>
      )}
      {!drawingNow && backdrop && !shownPicture && pictureNames(all).includes(backdrop) && (
        <span className="text-small text-processing-ink">
          {t("picture.loupeMissing", { name: exampleText(dataset.data?.example_key)(backdrop) })}
        </span>
      )}
      {!drawingNow && (
        <PictureChoice datasetId={datasetId} names={pictureNames([shown])} sample={sample} />
      )}
      {!drawingNow && shownPicture?.scale.limit && (
        <SignedScale limit={shownPicture.scale.limit} compact />
      )}
      <SetEye
        datasetId={datasetId}
        plan={
          recordId && shown.badge.record_revision ? { revision: shown.badge.record_revision } : plan
        }
        counts={labelCountsOf(shown)}
      />
    </span>
  );

  const side = (shown: GalleryItem, objects: ReactNode, note: ReactNode) => (
    <LoupeSide
      datasetId={datasetId}
      item={shown}
      view={annotating ? "run" : "images"}
      recordId={recordId ?? (annotating ? (shown.badge.record_id ?? null) : null)}
      selected={objectId}
      onSelect={choose}
      colors={page.data?.label_colors ?? {}}
      objects={objects}
      actions={
        <LoupeActions reference={answer ? { datasetId, imageId, resultId: answer } : undefined}>
          {note}
        </LoupeActions>
      }
    />
  );

  return (
    <PinContext.Provider
      value={
        canPoint || canSelectValues
          ? {
              ...pins,
              canPick: false,
              allowImage: canPoint && !frame,
              offered: frame,
              backdrop:
                shownPicture?.overlay && shownSrc
                  ? { src: shownSrc, name: shownPicture.name }
                  : undefined,
            }
          : null
      }
    >
      <AgentShell
        focusFlow
        exampleKey={dataset.data?.example_key}
        datasetId={datasetId}
        looking={{
          stage,
          ...(item?.badge.flow_run
            ? {
                flow: {
                  run: item.badge.flow_run,
                  ...(canSelectValues && pins.array
                    ? { output: pins.array.name, array_part: pins.array.part }
                    : {}),
                  ...(frame && apart && pins.outputBoxes.length
                    ? {
                        output: apart.name,
                        item: apart.list ? (alone ?? undefined) : undefined,
                        output_boxes: pins.outputBoxes,
                        signed_limit: frame.signedLimit,
                      }
                    : {}),
                },
              }
            : {}),
          ...(item ? { image_id: item.image.id, image_name: item.image.name } : {}),

          ...(item && items[index - 1] ? { previous_image: items[index - 1].image.name } : {}),
          ...(item && items[index + 1] ? { next_image: items[index + 1].image.name } : {}),
          ...(recordId ? { record_id: recordId, record_number: item?.badge.record_number } : {}),
          ...seen,

          ...(canPoint && !frame && boxes.length
            ? {
                pointed: boxes.map((xywh) => ({ xywh })),
                ...(shownPicture?.overlay ? { picture: shownPicture.name } : {}),
              }
            : {}),
        }}
      >
        <div className="flex min-h-screen flex-col">
          { }
          <div ref={head} className="top-0 z-20 min-[1000px]:sticky">
            <header className="flex flex-wrap items-center gap-x-3.5 gap-y-2 border-b border-line bg-sheet px-5 py-2.5">
              { }
              <h1 className="m-0 text-title">{item?.image.name ?? "…"}</h1>
              <span className="text-muted-foreground">
                {dataset.data ? datasetName(dataset.data) : "…"}
              </span>
              <span className="text-muted-foreground">
                {index >= 0 && t("loupe.position", { at: index + 1, total: items.length })}
              </span>
              <span className="flex-1" />
              <FlowChatButton />
              <JobsButton datasetId={datasetId} />
              <SettingsButton />
              <ThemeToggle />
            </header>
            <div
              className={`flex flex-wrap items-center gap-x-3.5 gap-y-1.5 border-b-2 px-5 py-2 ${
                stage === "production" ? "border-annotated bg-surface" : "border-action bg-surface"
              }`}
            >
              { }
              { }
              <span className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                <Button size="small" variant="primary" onClick={back}>
                  {t("common.close")}
                </Button>
                <span className="flex items-center gap-1.5">
                  <Button size="small" disabled={index <= 0} onClick={() => step(-1)}>
                    {t("loupe.previous")}
                  </Button>
                  <Button
                    size="small"
                    disabled={index < 0 || index >= items.length - 1}
                    onClick={() => step(1)}
                  >
                    {t("loupe.next")}
                  </Button>
                </span>
              </span>
              <span className="text-muted-foreground">
                {view === "production" && item?.badge.succeeded
                  ? t(

                      item.badge.by === "human"
                        ? "loupe.adopted.human"
                        : item.badge.by === "import"
                          ? "loupe.adopted.imported"
                          : "loupe.adopted.from",
                      {
                        time: when(item.badge.record_at),
                        model: modelLabel(item.badge.record_kind, item.badge.trial),
                      },
                    )
                  : seenRecord
                    ?

                      t("loupe.seeing.run", {
                        time: when(seenRecord.record_at),
                        model: modelLabel(seenRecord.record_kind, seenRecord.trial),
                        version: seenRecord.trial
                          ? t("run.trial.version", {
                              version: versionOf(seenRecord.record_revision ?? 0),
                            })
                          : versionOf(seenRecord.record_revision ?? 0),
                      })
                    : t(stage === "instruction" ? "loupe.readonly.result" : "loupe.readonly")}
              </span>
            </div>
          </div>
          {viewedBox.data && viewed === viewedBox.data.id && (
            <DecidedBand
              datasetId={datasetId}
              proposal={viewedBox.data}
              talking={talking}
              onTalk={talkTo}
              className="mx-5 mt-3"
            />
          )}
          <DecisionBand
            datasetId={datasetId}
            band={band}
            talking={talking}
            onTalk={talkTo}
            nameOf={(id) => all.find((i) => i.image.id === id)?.image.name}
            className="mx-5 mt-3"
            sticky=""
          />
          {item && drawingNow ? (
            <SampleDraw
              key={item.image.id}
              datasetId={datasetId}
              image={item.image}
              colors={page.data?.label_colors ?? {}}
              eye={eye(item)}
              side={(objects, note) => side(item, objects, note)}
              onDone={() => setDrawing(false)}
            />
          ) : item && pointing ? (
            <div className="flex flex-1 flex-wrap">
              <main className="flex min-w-0 flex-[999_1_420px] flex-col">
                <div className="flex justify-end px-5 pt-2">{eye(item)}</div>
                {differenceNote}
                {frame && (
                  <p className="mx-5 my-1 text-small text-muted-foreground">
                    {t("pin.onOutput", {
                      name: frame.name,
                      width: frame.width,
                      height: frame.height,
                    })}
                  </p>
                )}
                <PointCanvas
                  key={imageKey}
                  item={frame ? { image: { ...frame, id: frame.src }, annotations: [] } : item}
                  src={frame?.src ?? shownSrc}
                  colors={page.data?.label_colors ?? {}}
                  regions={frame ? pins.outputRegions : pins.regions}
                  onEdit={frame ? pins.editOutput : pins.editImage}
                  onFinish={() => setMode(null)}
                />
              </main>
              {side(item, null, null)}
            </div>
          ) : item && apart ? (
            <div className="flex flex-1 flex-wrap">
              <main className="flex min-w-0 flex-[999_1_420px] flex-col">
                <div className="flex justify-end px-5 pt-2">{eye(item)}</div>
                {apart.preview ? (
                  <GalleryData
                    key={item.image.id + ":" + apart.name}
                    {...{ item, datasetId }}
                    output={apart.name}
                    preview={apart.preview}
                  />
                ) : (
                  <OutputPictures
                    key={`${item.image.id}:${apart.name}`}
                    datasetId={datasetId}
                    output={apart}
                    alone={alone}
                    setAlone={(index) => setOpened({ key: outputKey, index })}
                    limit={shownPicture?.scale.limit}
                  />
                )}
              </main>
              {side(item, null, null)}
            </div>
          ) : item ? (
            <div className="flex flex-1 flex-wrap">
              <main className="flex min-w-0 flex-[999_1_420px] flex-col">
                { }
                <div className="flex justify-end px-5 pt-2">{eye(item)}</div>
                {differenceNote}
                {findingNote}
                <LoupeView
                  item={item}
                  src={shownSrc}
                  colors={page.data?.label_colors ?? {}}
                  selected={objectId}
                  onSelect={choose}
                  marked={marked}
                />
              </main>
              {side(
                item,
                null,
                answer ? (
                  <p className="m-0 text-body text-muted-foreground">{t("loupe.noFix")}</p>
                ) : null,
              )}
            </div>
          ) : (
            <p className="px-5 text-muted-foreground">{page.error ? errorText(page.error) : "…"}</p>
          )}
        </div>
      </AgentShell>
    </PinContext.Provider>
  );
}

function labelCountsOf(item: GalleryItem): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const a of item.annotations) counts[a.label] = (counts[a.label] ?? 0) + 1;
  return counts;
}
