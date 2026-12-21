import { useEffect, useRef, useState, type ComponentProps } from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Images,
  Link2,
  Maximize2,
  Workflow,
  SquareFunction,
} from "lucide-react";
import type { DatasetImage } from "@/api/types";
import { imageUrl, thumbnailUrl } from "@/api/client";
import { Dialog } from "@/components/ui/dialog";
import { ZoomBox, ZoomGroup } from "@/components/ZoomBox";
import { t } from "@/i18n";
import { operationText, useExampleText } from "@/i18n/exampleText";
import type { ProcessSelection } from "@/lib/route";
import { FlowImage } from "./FlowImage";
import { FlowOutline, SectionInfo } from "./FlowOutline";
import { sectionImplementations } from "./flowGraph";
import { SourceLabel, sources } from "./Implementation";
import { TrialMenu } from "./TrialMenu";
import { LookValue, lookValue } from "./LookValue";
import {
  followStage,
  imageStatus,
  inspections,
  selectInspection,
  stageConnections,
  stageNumber,
  viewportKey,
  wideImage,
  type Port,
} from "./inspection";
import type { FlowLook } from "./flowData";
import { numberedOutput } from "./outputRoles";
import "./inspection.css";

export function usePortName() {
  const word = useExampleText();
  return (port: Port, source = false) => {
    if (port.original) return t("logic.input");
    if (port.primary && port.result && port.primary.includes(port.result))
      return numberedOutput(port.primary, port.result, word(port.result)) + "  " + port.ref;
    const from = source && port.from ? stageNumber(port.from) + " · " : "";
    const name = port.result ?? port.spec?.does ?? port.spec?.info;
    return from + (name ? word(name) + "  " + port.ref : port.ref);
  };
}

export function PortChoice({
  ports,
  selected,
  label,
  onChoose,
  source,
}: {
  ports: Port[];
  selected?: Port;
  label: string;
  source?: boolean;
  onChoose: (ref: string) => void;
}) {
  const name = usePortName();
  if (!selected) return null;
  const title = name(selected, source);
  return ports.length === 1 ? (
    <b className="min-w-0 truncate font-medium" title={title}>
      {title}
    </b>
  ) : (
    <select
      className="min-w-0 max-w-full truncate rounded-md border border-line bg-sheet px-1.5 py-1 text-body"
      aria-label={label}
      value={selected.ref}
      onChange={(e) => onChoose(e.target.value)}
      title={title}
    >
      {ports.map((p) => (
        <option value={p.ref} key={p.ref}>
          {name(p, source)}
        </option>
      ))}
    </select>
  );
}

function PortPicture({
  port,
  image,
  look,
  large,
  miniature,
  onOpen,
  pending,
}: {
  port?: Port;
  image: DatasetImage;
  look: FlowLook | null;
  large?: boolean;
  miniature?: boolean;
  onOpen?: () => void;
  pending?: boolean;
}) {
  if (!port) return <span className="m-auto p-2">{t("inspect.none")}</span>;
  if (port.original) {
    const img = (
      <FlowImage
        src={large ? imageUrl(image.image_id) : thumbnailUrl(image.image_id, 640)}
        alt={image.name}
        draggable={false}
        className="size-full object-contain"
      />
    );
    return miniature ? (
      img
    ) : (
      <ZoomBox onOpen={onOpen} label={image.name} className="size-full">
        {img}
      </ZoomBox>
    );
  }
  const item = lookValue(look, port.ref, port.spec);
  if (!miniature && item.scalar && item.raw?.includes("\n")) {
    return (
      <pre
        className="m-0 max-h-full max-w-full overflow-auto px-4 py-2 font-mono text-lg leading-relaxed whitespace-pre tabular-nums select-text"
        data-logic-text
      >
        {item.raw}
      </pre>
    );
  }
  if (miniature && item.scalar && item.raw?.includes("\n")) {
    return (
      <span className="block min-w-0 max-w-full truncate px-2 text-body font-mono whitespace-pre">
        {item.raw.split("\n").slice(0, 2).join("\n")}…
      </span>
    );
  }
  if (!item.available)
    return (
      <span className="m-auto p-2 text-small">
        {miniature
          ? "—"
          : pending
            ? t("flow.loading")
            : t(port.from?.filled === false ? "inspect.empty" : "inspect.missing")}
      </span>
    );
  return (
    <LookValue
      inspect
      item={item}
      image={image}
      large={large}
      zoomable={!miniature}
      miniature={miniature}
      previewSize={miniature ? 192 : undefined}
      onOpen={item.scalar ? undefined : onOpen}
    />
  );
}

type Props = ComponentProps<typeof FlowOutline> & {
  current?: ProcessSelection;
  picks?: Map<string, ProcessSelection>;
  versions?: Record<string, string>;
  onFunction?: (version: string) => void;
  expanded: boolean;
  onExpand: () => void;
  onCollapse: () => void;
  onChoose: (p: ProcessSelection) => void;
  onGallery?: (p: ProcessSelection) => void;
  pending: boolean;
};

export function StageCompare(props: Props) {
  const {
    functions,
    graph,
    look,
    image,
    tallies,
    onPart,
    onEnter,
    current,
    expanded: full,
    onExpand,
    onCollapse,
    onChoose,
    onGallery,
    pending,
  } = props;
  const word = useExampleText();
  const fullGraph = functions ?? graph;
  const groups = sectionImplementations(fullGraph);
  const list = inspections(fullGraph);
  const active = selectInspection(list, current);
  const [selectedPorts, rememberPorts] = useState<Record<string, ProcessSelection>>({});
  const portName = usePortName();
  const stageButton = useRef<HTMLButtonElement>(null);
  const readingsBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = readingsBox.current;
    const selected = box?.querySelector<HTMLElement>('button[aria-pressed="true"]');
    if (!box || !selected) return;
    const row = selected.getBoundingClientRect();
    const area = box.getBoundingClientRect();
    if (row.top < area.top || row.height > area.height) box.scrollTop += row.top - area.top;
    else if (row.bottom > area.bottom) box.scrollTop += row.bottom - area.bottom;
  }, [active?.output?.ref, full, look]);
  const [enlarged, setEnlarged] = useState<"input" | "output">();
  const ready =
    !!image && !!active && list.some((s) => s.outputs.length && s.part.filled !== false);
  useEffect(() => {
    const button = stageButton.current;
    const rail = button?.parentElement;
    if (!ready || !button || !rail) return;

    const observer = new ResizeObserver(() => {
      const slot = button.getBoundingClientRect();
      const box = rail.getBoundingClientRect();
      if (slot.left < box.left) rail.scrollLeft += slot.left - box.left;
      else if (slot.right > box.right) rail.scrollLeft += slot.right - box.right;
    });
    observer.observe(rail);
    return () => observer.disconnect();
  }, [active?.part.id, ready]);
  if (!ready || !active || !image) return <FlowOutline {...props} />;
  const { part, inputs, outputs, input, output, selection } = active;
  const single = enlarged === "input" ? input : enlarged === "output" ? output : undefined;
  const links = stageConnections(list, active);
  const stageNames = (parts: typeof links.from) =>
    parts.map((p) => stageNumber(p) + (parts.length === 1 ? " " + word(p.name) : ""));
  const from = [...(links.original ? [t("logic.input")] : []), ...stageNames(links.from)];
  const position = list.findIndex((s) => s.part.id === part.id);
  const status = imageStatus(
    tallies?.find((s) => s.id === part.id),
    image.image_id,
  );
  const frame = viewportKey(input, look, image);
  const linked = !!frame && frame === viewportKey(output, look, image);
  const implementations = groups.get(part.id);
  const custom = fullGraph.nodes.flatMap((node) =>
    node.kind === "step" &&
    node.part === part.id &&
    node.role === "code" &&
    node.edit?.state !== "removed"
      ? [node]
      : [],
  );
  const title = stageNumber(part) + "　" + word(part.name);
  const prior = (id: string) => selectedPorts[id] ?? props.picks?.get(id);
  const choose = (n: number) => {
    rememberPorts((ports) => ({ ...ports, [part.id]: selection }));
    const next = list[n];

    const picked = followStage(next, selection, prior(next.part.id));
    onChoose(selectInspection([next], picked)?.selection ?? picked);
  };
  const beforeRatio = wideImage(input, look, image),
    afterRatio = wideImage(output, look, image);
  const wide = !!beforeRatio && !!afterRatio;
  const readings = outputs
    .filter((p) => !output?.producer || p.producer === output.producer)
    .map((p) => ({ port: p, value: lookValue(look, p.ref, p.spec) }));
  const chooseOutput = (ref: string) => {
    const updated = selectInspection(list, { ...selection, outlet: ref });
    if (updated) onChoose(updated.selection);
  };
  const relation = output?.uses && inputs.length > 1 && (
    <div
      className="flex flex-wrap items-baseline gap-x-1.5 text-small text-muted-foreground"
      data-input-links
    >
      <span>{t("inspect.connected")}</span>
      {inputs.map((p, i) => {
        const value = lookValue(look, p.ref, p.spec);
        return (
          <span key={p.ref}>
            {i > 0 && " + "}
            <span className={p.ref === input?.ref ? "font-semibold text-action" : ""}>
              {portName(p)}
              {!pending && value.scalar && p.spec?.info === "numeric_scalar" && " = " + value.text}
            </span>
          </span>
        );
      })}
      <span>→ {portName(output)}</span>
    </div>
  );
  const allNumbers =
    readings.length > 1 &&
    readings.every(
      (v) => v.value.scalar && !v.port.spec?.result_only && !v.value.raw?.includes("\n"),
    );
  const arrows = (
    <>
      <button
        className="inspect-arrow"
        type="button"
        disabled={position === 0}
        aria-label={t("inspect.prev")}
        title={t("inspect.prev")}
        onClick={() => choose(position - 1)}
      >
        <ChevronLeft size={18} />
      </button>
      <button
        className="inspect-arrow"
        type="button"
        disabled={position === list.length - 1}
        aria-label={t("inspect.next")}
        title={t("inspect.next")}
        onClick={() => choose(position + 1)}
      >
        <ChevronRight size={18} />
      </button>
    </>
  );
  function pair(expanded: boolean, sample: DatasetImage) {
    return (
      <div className="inspect-pair" data-inspect-linked={linked} data-wide={wide}>
        {([true, false] as const).map((before) => {
          const port = before ? input : output;
          const label = t(before ? "inspect.before" : "inspect.after");
          return (
            <section
              key={label}
              className="inspect-pane"
              data-inspect-port={port?.ref}
              style={wide ? { flexGrow: 100 * (before ? beforeRatio : afterRatio) } : undefined}
            >
              <div className="flex min-h-10 shrink-0 items-center gap-2 px-3 py-1 text-body">
                <span className="shrink-0 text-small font-semibold text-muted-foreground">
                  {label}
                </span>
                <PortChoice
                  source={before}
                  ports={before ? inputs : outputs}
                  selected={port}
                  label={label}
                  onChoose={(ref) =>
                    before ? onChoose({ ...selection, inlet: ref }) : chooseOutput(ref)
                  }
                />
                {!before && port && !expanded && part.filled !== false && (
                  <button
                    type="button"
                    className="ml-auto shrink-0 cursor-pointer text-action"
                    aria-label={t("inspect.detail")}
                    title={t("inspect.detail")}
                    onClick={() => onEnter(part.id, port.ref)}
                  >
                    <SquareFunction size={18} />
                  </button>
                )}
              </div>
              <div
                className="relative grid min-h-0 flex-1 place-items-center overflow-hidden bg-[#192233] text-white"
                title={t("inspect.zoomOne")}
              >
                {!before && allNumbers ? (
                  <div
                    className="inspect-readings"
                    ref={expanded === full ? readingsBox : undefined}
                  >
                    {readings.map(({ port: p, value }) => (
                      <button
                        type="button"
                        key={p.ref}
                        aria-pressed={p.ref === output?.ref}
                        onClick={() => chooseOutput(p.ref)}
                      >
                        <span>{portName(p)}</span>
                        <strong
                          title={value.raw}
                          className={value.raw?.includes("\n") ? "inspect-lines" : undefined}
                        >
                          {value.text}
                        </strong>
                      </button>
                    ))}
                  </div>
                ) : (
                  <PortPicture
                    key={linked ? "shared" : port?.ref}
                    image={sample}
                    look={look}
                    port={port}
                    pending={pending}
                    large
                    onOpen={() => setEnlarged(before ? "input" : "output")}
                  />
                )}
              </div>
            </section>
          );
        })}
      </div>
    );
  }
  const views = (
    <>
      {relation}
      {pair(false, image)}
      <Dialog
        full
        title={title + "　" + image.name}
        open={full}
        onOpenChange={(next) => {
          if (!next) onCollapse();
        }}
      >
        <div className="inspect-expanded">
          {relation}
          {pair(true, image)}
          <div className="flex items-center gap-2 text-small text-muted-foreground">
            {arrows}
            <span>{t(linked ? "inspect.linked" : "inspect.separate")}</span>
            <span className="ml-auto truncate">{t("review.zoomHint")}</span>
          </div>
        </div>
      </Dialog>
    </>
  );
  return (
    <div className="inspect-root" data-inspection={part.id}>
      <div className="inspect-rail" aria-label={t("inspect.sections")}>
        {list.map(({ part: s, outputs: ports }, i) => {
          const selected = s.id === part.id;
          const parents = [
            ...new Set(list[i].inputs.flatMap((p) => (p.from ? [stageNumber(p.from)] : []))),
          ];
          const port = selected ? output : selectInspection([list[i]], prior(s.id))?.output;
          return (
            <button
              type="button"
              key={s.id}
              data-pick-node={"section:" + s.id}
              data-inspect-stage={s.id}
              aria-pressed={selected}
              ref={selected ? stageButton : null}
              className="inspect-stage"
              title={[word(s.name), sources(groups.get(s.id))].filter(Boolean).join("\n")}
              onClick={() => {
                if (!selected) choose(i);
              }}
            >
              <span className="flex items-baseline gap-1.5">
                <b className="text-action tabular-nums">{stageNumber(s)}</b>
                <span className="line-clamp-2 text-left leading-tight font-medium text-balance break-words">
                  {word(s.name)}
                </span>
              </span>
              {parents.length > 0 && (
                <span className="truncate text-tiny text-muted-foreground" data-stage-parents>
                  {t("logic.from", { s: parents.join(" · ") })}
                </span>
              )}
              {groups.get(s.id) && (
                <span
                  className="max-w-full truncate text-tiny leading-tight text-muted-foreground"
                  data-stage-summary
                >
                  {sources(groups.get(s.id))}
                </span>
              )}
              <span className="mt-auto grid h-16 min-h-0 place-items-center overflow-hidden rounded bg-[#192233] text-white">
                {ports.length ? (
                  <PortPicture port={port} image={image} look={look} miniature />
                ) : (
                  t("inspect.empty")
                )}
              </span>
            </button>
          );
        })}
      </div>
      <div className="inspect-head">
        <details key={part.id} className="inspect-description group min-w-0 flex-1">
          <summary
            className="flex w-fit max-w-full cursor-pointer list-none items-center gap-1.5 hover:text-action"
            title={t("logic.rules")}
          >
            <h2 className="m-0 min-w-0 truncate text-title font-semibold">{title}</h2>
            {implementations && (
              <span
                className="truncate text-small font-normal text-muted-foreground"
                data-stage-sources
              >
                {sources(implementations)}
                {custom.length === 1 && <code className="ml-2">{custom[0].call}</code>}
              </span>
            )}
            <ChevronDown size={17} className="shrink-0 text-action group-open:rotate-180" />
          </summary>
          <div className="mt-2 overflow-y-auto rounded-md border border-line bg-sheet px-4 pt-3 text-body">
            <div className="mb-2 flex flex-wrap gap-x-5 gap-y-1 text-small" data-stage-connections>
              {from.length > 0 && <span>{t("logic.from", { s: from.join(" · ") })}</span>}
              {links.to.length > 0 && (
                <span>{t("logic.to", { s: stageNames(links.to).join(" · ") })}</span>
              )}
              {links.results.length > 0 && (
                <span>
                  {t(output?.role ? `logic.role.${output.role}` : "report.output")}　
                  {links.results.map((name) => word(name)).join(" · ")}
                </span>
              )}
            </div>
            {custom.map((step) => (
              <div key={step.id} className="mb-2 text-small" data-custom-function>
                <SourceLabel kind="custom" />{" "}
                {props.versions?.[step.call] && props.onFunction ? (
                  <button
                    type="button"
                    className="cursor-pointer break-all text-action underline"
                    onClick={() => props.onFunction?.(props.versions![step.call])}
                  >
                    <code>
                      {step.id} {step.call} · {props.versions[step.call].slice(0, 12)}
                    </code>
                  </button>
                ) : (
                  <code className="break-all">
                    {step.id} {step.call}
                  </code>
                )}
                {step.does && <p className="mt-0.5">{operationText(word(step.does))}</p>}
              </div>
            ))}
            <SectionInfo section={part} goals={props.linked?.[part.id]} />
          </div>
        </details>
        {onGallery && (
          <button
            type="button"
            className="inspect-action"
            data-stage-gallery
            onClick={() => onGallery(selection)}
          >
            <Images size={16} />
            {t("inspect.other")}
          </button>
        )}
        <button
          type="button"
          className="inspect-arrow"
          aria-label={t("inspect.open")}
          title={t("inspect.open")}
          onClick={onExpand}
        >
          <Maximize2 size={17} />
        </button>
      </div>
      {linked ? <ZoomGroup key={image.image_id + frame}>{views}</ZoomGroup> : views}
      {single && (
        <Dialog
          full
          open
          title={[
            t(enlarged === "input" ? "inspect.before" : "inspect.after"),
            portName(single, enlarged === "input"),
            image.name,
          ].join(" · ")}
          onOpenChange={(next) => {
            if (!next) setEnlarged(undefined);
          }}
        >
          <div
            className="grid size-full min-h-0 grid-rows-[minmax(0,1fr)_auto] bg-[#192233] text-white"
            data-inspect-single={enlarged}
          >
            <PortPicture
              key={image.image_id + single.ref}
              port={single}
              image={image}
              look={look}
              pending={pending}
              large
            />
            <span className="px-3 py-1 text-center text-small text-slate-300">
              {t("picture.zoomHint")}
            </span>
          </div>
        </Dialog>
      )}
      <div className="inspect-foot">
        <span
          className="inline-flex items-center gap-1 text-muted-foreground"
          title={t("picture.zoomHint")}
        >
          {linked && <Link2 size={15} />}
          {t(linked ? "inspect.linked" : "inspect.separate")}
        </span>
        {status && status !== "unchecked" && (
          <span
            className={
              status === "passed" ? "text-muted-foreground" : "font-semibold text-processing-ink"
            }
          >
            {t(`flow.status.${status}`)}
          </span>
        )}
        <span className="flex-1" />
        {functions && (
          <TrialMenu graph={{ ...functions, sections: [part] }} look={look} onEnter={onEnter} />
        )}
        <button type="button" className="inspect-action" onClick={() => onPart(part.id)}>
          <Workflow size={15} />
          {t("inspect.functions")}
        </button>
        {props.problemBar}
      </div>
    </div>
  );
}
