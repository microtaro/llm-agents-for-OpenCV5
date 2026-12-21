import { type ReactNode, useCallback, useState } from "react";
import { toast } from "sonner";
import { api } from "@/api/client";
import type { Annotation, LabelDefinition, PlanState } from "@/api/types";
import { LabelDot } from "@/components/LabelColors";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import { type EditShape, nameOf, nested, remember } from "@/lib/editing";
import { errorText } from "@/lib/errorText";
import { invalidate, useApi } from "@/lib/useApi";
import { EditCanvas, type Tool } from "./EditCanvas";
import { EditTools, useEditKeys } from "./EditTools";
import { ObjectForm } from "./ObjectForm";

const FIELD = "rounded-md border border-line bg-surface px-2 py-1";

function drawable(a: Annotation): boolean {
  return a.geometry.type === "bbox" || a.geometry.type === "polygon";
}

export function SampleDraw({
  datasetId,
  image,
  colors,
  eye,
  side,
  onDone,
}: {
  datasetId: string;
  image: { id: string; width: number; height: number };
  colors: Record<string, string>;

  eye?: ReactNode;

  side: (objects: ReactNode, note: ReactNode) => ReactNode;

  onDone: () => void;
}) {
  const state = useApi<PlanState>(`/v1/datasets/${datasetId}/plan/state`);
  const plan = state.data?.plan;
  if (!plan)
    return (
      <p className="px-5 text-muted-foreground">
        {state.error ? errorText(state.error) : state.data ? t("sample.draw.noPlan") : "…"}
      </p>
    );
  const reference = plan.references.find((r) => r.image_id === image.id);
  return (
    <SampleEditor
      datasetId={datasetId}
      image={image}
      definitions={plan.label_definitions}
      start={reference?.annotations.filter(drawable) ?? []}
      startNote={reference?.note ?? ""}
      replaces={Boolean(reference)}
      colors={colors}
      eye={eye}
      side={side}
      onDone={onDone}
    />
  );
}

function SampleEditor({
  datasetId,
  image,
  definitions,
  start,
  startNote,
  replaces,
  colors,
  eye,
  side,
  onDone,
}: {
  datasetId: string;
  image: { id: string; width: number; height: number };
  definitions: LabelDefinition[];
  start: Annotation[];
  startNote: string;

  replaces: boolean;
  colors: Record<string, string>;
  eye?: ReactNode;
  side: (objects: ReactNode, note: ReactNode) => ReactNode;
  onDone: () => void;
}) {
  const [shapes, setShapes] = useState<EditShape[]>(() =>
    start.map((a) => ({
      id: a.id,
      label: a.label,
      geometry: a.geometry,
      attributes: a.attributes ?? {},
      parent: a.parent_id,
      changed: false,
      number: a.number ?? null,
    })),
  );
  const [history, setHistory] = useState<EditShape[][]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>("select");
  const [label, setLabel] = useState(definitions[0]?.name ?? "");
  const [note, setNote] = useState(startNote);
  const [saving, setSaving] = useState(false);

  const commit = useCallback(
    (next: EditShape[]) => {
      setHistory((past) => remember(past, shapes));
      setShapes(next);
    },
    [shapes],
  );
  const remove = useCallback(() => {
    if (!selected) return;
    commit(
      shapes
        .filter((s) => s.id !== selected)
        .map((s) => (s.parent === selected ? { ...s, parent: null } : s)),
    );
    setSelected(null);
  }, [selected, shapes, commit]);
  const undo = useCallback(() => {
    const last = history[history.length - 1];
    if (!last) return;
    setHistory(history.slice(0, -1));
    setShapes(last);
  }, [history]);
  useEditKeys(selected, tool, remove, undo);

  const add = (geometry: EditShape["geometry"]) => {
    const id = `new-${crypto.randomUUID()}`;
    commit([...shapes, { id, label, geometry, attributes: {}, parent: null, changed: true }]);
    setSelected(id);
  };

  const save = () => {
    setSaving(true);
    api(`/v1/datasets/${datasetId}/images/${image.id}/reference/drawn`, {
      method: "PUT",
      body: {
        objects: shapes.map((s) => ({
          ref: s.id,
          label: s.label,
          geometry: s.geometry,
          parent: s.parent,

          attributes: Object.fromEntries(
            Object.entries(s.attributes).filter(([, v]) => v !== "" && v !== null),
          ),
        })),
        note: note.trim(),
      },
    })
      .then(() => {
        invalidate(datasetId);
        toast.success(t("sample.draw.saved"));
        onDone();
      })
      .catch((reason) => toast.error(errorText(reason)))
      .finally(() => setSaving(false));
  };

  const names = Object.fromEntries(
    shapes.map((s) => [s.id, nameOf(s.label, s.number, t("object.new"))]),
  );
  const chosen = shapes.find((s) => s.id === selected);
  const objects = (
    <section className="flex flex-col gap-2 border-b border-line px-4.5 py-3">
      <h2 className="m-0 text-heading">{t("sample.draw.title")}</h2>
      <p className="m-0 text-body text-muted-foreground">
        {t(replaces ? "sample.draw.replaces" : "sample.draw.adds")}
      </p>
      {chosen && (
        <section className="flex flex-col gap-2 rounded-md border border-line bg-surface p-2.5">
          <strong className="text-body">{names[chosen.id]}</strong>
          <ObjectForm
            shape={chosen}
            shapes={shapes}
            definitions={definitions}
            names={names}
            onChange={(next) => commit(shapes.map((s) => (s.id === next.id ? next : s)))}
          />
        </section>
      )}
      <details open>
        <summary className="cursor-pointer font-semibold">
          {t("loupe.objects", { count: shapes.length })}
        </summary>
        <ol className="m-0 mt-1.5 flex flex-col gap-0.5 pl-5 text-body">
          {nested(shapes).map(({ shape: s, depth }) => (
            <li key={s.id} style={{ marginLeft: `${depth * 1.25}rem` }}>
              <button
                type="button"
                onClick={() => setSelected(s.id === selected ? null : s.id)}
                className={`cursor-pointer rounded-sm px-0.5 text-left ${s.id === selected ? "bg-selected font-semibold text-selected-ink" : ""}`}
              >
                <LabelDot color={colors[s.label]} />
                {names[s.id]}
              </button>
            </li>
          ))}
        </ol>
      </details>
    </section>
  );
  const finish = (
    <div className="flex flex-col gap-2">
      <label className="flex flex-col gap-1 text-body">
        {t("sample.draw.note")}
        <input
          className={FIELD}
          value={note}
          maxLength={1000}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <span className="flex flex-wrap gap-2">
        <Button variant="primary" disabled={saving} onClick={save}>
          {t("sample.draw.save")}
        </Button>
        <Button disabled={saving} onClick={onDone}>
          {t("sample.draw.stop")}
        </Button>
      </span>
    </div>
  );
  return (
    <div className="flex flex-1 flex-wrap">
      <main className="flex min-w-0 flex-[999_1_420px] flex-col">
        <EditTools
          eye={eye}
          definitions={definitions}
          label={label}
          onLabel={setLabel}
          tool={tool}
          onTool={setTool}
          canDelete={Boolean(selected)}
          onDelete={remove}
          canUndo={history.length > 0}
          onUndo={undo}
          onAddWhole={() => add({ type: "bbox", xywh: [0, 0, image.width, image.height] })}
        />
        <EditCanvas
          imageId={image.id}
          width={image.width}
          height={image.height}
          shapes={shapes}
          colors={colors}
          selected={selected}
          tool={tool}
          onSelect={setSelected}
          onCommit={(id, shape) => commit(shapes.map((s) => (s.id === id ? shape : s)))}
          onAdd={add}
          onToolDone={() => setTool("select")}
          names={names}
        />
      </main>
      {side(objects, finish)}
    </div>
  );
}
