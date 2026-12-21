import { useState } from "react";
import type { Dataset } from "@/api/types";
import { t } from "@/i18n";
import { useApi } from "@/lib/useApi";
import type { KeptSweep } from "./flowSweep";
import { PictureZoom } from "@/components/PictureZoom";

interface Differences {
  name?: string;
  reason?: string;
  output?: string;
  trial_id: string;
  image_ids: string[];
  image_id?: string;
  available?: string[];
  baseline: number;
  reference: number;
  groups?: number[][];
  unavailable?: number[];
  varying_pixels?: number;
  outside_pixels?: number;
  common_pixels?: number;
  values?: {
    value: number;
    available: boolean;
    baseline_pixels?: number | null;
    reference_pixels?: number | null;
    adjacent_pixels?: number | null;
  }[];
  regions?: { box: number[]; groups: number[][]; varying_pixels: number }[];
  detail_sheet?: string;
}

const select = "min-w-0 max-w-full rounded border border-line bg-sheet px-2 py-1 text-small";
function counted(n?: number | null) {
  return n == null ? "—" : n.toLocaleString();
}

function EquivalentValues({ groups }: { groups: number[][] }) {
  return (
    <span className="inline-flex flex-wrap gap-1">
      {groups.map((g, i) => (
        <span
          key={i}
          className="inline-flex flex-wrap gap-1 rounded border border-line bg-sheet px-1.5"
        >
          <b className="text-muted-foreground">{t("diff.group", { n: i + 1 })}</b> {g.join(", ")}
        </span>
      ))}
    </span>
  );
}

export function TrialDifferences({ dataset, sweep }: { dataset: string; sweep: KeptSweep }) {
  const [image, setImage] = useState("");
  const [output, setOutput] = useState("");
  const [table, setTable] = useState(false);
  const [reference, setReference] = useState("");
  const base = "/v1/datasets/" + dataset;
  const params = new URLSearchParams();
  if (image) params.set("image_id", image);
  if (output) params.set("output", output);
  if (reference) params.set("reference", reference);
  const read = useApi<Differences>(
    sweep.variants?.some((v) => v.run) && !sweep.survey
      ? base + "/flow/sweeps/" + encodeURIComponent(sweep.id) + "/differences?" + params.toString()
      : null,
  );
  const data = read.data;
  const info = useApi<Dataset>(data?.image_ids.length && data.image_ids.length > 1 ? base : null);
  if (read.error)
    return (
      <p role="alert" className="text-small text-failed">
        {read.error.message}
      </p>
    );
  if (!data) return read.loading ? <div role="status">{t("flow.loading")}</div> : null;
  const count = data.groups?.length ?? 0;
  const names = new Map(info.data?.images.map((i) => [i.image_id, i.name]));
  return (
    <section
      className="space-y-2 rounded-lg border border-line bg-surface p-3 text-small"
      aria-label={t("diff.title")}
    >
      <div className="flex flex-wrap items-center gap-2">
        <b className="text-body">{t("diff.title")}</b>
        {data.image_ids.length > 1 ? (
          <select
            value={image || data.image_id}
            aria-label={t("diff.input")}
            className={select}
            onChange={(e) => {
              setImage(e.target.value);
              setOutput("");
            }}
          >
            {data.image_ids.map((key, i) => (
              <option key={key} value={key}>
                {i + 1} · {names.get(key) ?? key}
              </option>
            ))}
          </select>
        ) : (
          <span className="break-all text-muted-foreground">{data.name}</span>
        )}
        {(data.available?.length ?? 0) > 1 ? (
          <select
            value={output || data.output}
            aria-label={t("diff.output")}
            className={select}
            onChange={(e) => setOutput(e.target.value)}
          >
            {data.available?.map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        ) : (
          <span>{data.output}</span>
        )}
      </div>
      {read.previous ? (
        <p role="status">{t("flow.loading")}</p>
      ) : (
        <>
          {data.reason && <p>{t(`diff.reason.${data.reason}`)}</p>}
          {!!data.unavailable?.length && (
            <p className="text-processing-ink">
              {t("diff.unavailable")} {data.unavailable.join(", ")}
            </p>
          )}
          {data.groups && (
            <div className="flex flex-wrap items-baseline gap-2">
              <span>{t("diff.identical", { count })}</span>
              <EquivalentValues groups={data.groups} />
            </div>
          )}
          {data.varying_pixels != null && (
            <>
              <p>
                {t("diff.total", {
                  changed: counted(data.varying_pixels),
                  common: counted(data.common_pixels),
                })}
              </p>
              {!!data.varying_pixels && data.detail_sheet && (
                <>
                  <p className="text-muted-foreground">{t("diff.legend")}</p>
                  <PictureZoom
                    title={[t("diff.details"), data.output, data.name].filter(Boolean).join(" · ")}
                  >
                    <img
                      className="max-h-96 max-w-full rounded border border-line"
                      src={data.detail_sheet}
                      alt={t("diff.details")}
                    />
                  </PictureZoom>
                  {data.regions?.map((r, i) => (
                    <div key={i} className="flex flex-wrap items-baseline gap-1">
                      <b>{t("diff.patch", { n: i + 1 })}</b>
                      <span title={t("diff.coordinates")} className="text-muted-foreground">
                        ({r.box.join(", ")})
                      </span>
                      <span>{t("diff.pixels", { n: counted(r.varying_pixels) })}</span>
                      <EquivalentValues groups={r.groups} />
                    </div>
                  ))}
                  {!!data.outside_pixels && (
                    <p className="text-processing-ink">
                      {t("diff.outside", { n: counted(data.outside_pixels) })}
                    </p>
                  )}
                </>
              )}
              <details open={table} onToggle={(e) => setTable(e.currentTarget.open)}>
                <summary className="cursor-pointer font-medium text-action">
                  {t("diff.table")}
                </summary>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <label>
                    {t("diff.reference")}{" "}
                    <select
                      className={select}
                      value={reference}
                      onChange={(e) => setReference(e.target.value)}
                    >
                      <option value="">{t("diff.off")}</option>
                      {data.values
                        ?.filter((v) => v.available && v.value !== data.baseline)
                        .map((v) => (
                          <option key={v.value}>{v.value}</option>
                        ))}
                    </select>
                  </label>
                  <span className="text-muted-foreground">{t("diff.info")}</span>
                </div>
                <div className="mt-2 overflow-auto">
                  <table className="w-full text-right tabular-nums">
                    <thead>
                      <tr>
                        <th>{t("diff.value")}</th>
                        <th>{t("diff.vs", { n: data.baseline })}</th>
                        <th>{t("diff.neighbor")}</th>
                        {reference && <th>{t("diff.vsRef", { n: reference })}</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {data.values?.map((v) => (
                        <tr className="border-t border-line" key={v.value}>
                          <td>{v.value}</td>
                          <td>{counted(v.baseline_pixels)}</td>
                          <td>{counted(v.adjacent_pixels)}</td>
                          {reference && <td>{counted(v.reference_pixels)}</td>}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            </>
          )}
        </>
      )}
    </section>
  );
}
