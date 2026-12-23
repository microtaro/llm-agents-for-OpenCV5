import { ThemeToggle } from "@/components/ThemeToggle";
import { useEffect, useState } from "react";
import { BackButton } from "@/components/BackButton";
import { go } from "@/lib/route";
import { toast } from "sonner";
import { api, type ApiError } from "@/api/client";
import { Button } from "@/components/ui/button";
import { has, setLang, t, useLang, when } from "@/i18n";
import { errorText } from "@/lib/errorText";
import { type AgentModel, effortFor, problemOf } from "@/lib/settingsForm";
import { useApi } from "@/lib/useApi";
import { setTextSize, SIZES, STANDARD, useTextSize } from "@/lib/textSize";
import { setFlowZoomMax, STANDARD_ZOOM, useFlowZoomMax, ZOOMS } from "@/lib/flowZoom";
import { formatBytes } from "@/lib/bytes";
import { ApiIndex } from "./ApiIndex";
import { StorageSection } from "./SettingsStorage";

interface AppSettings {
  target_timeout_seconds: number;
  max_mcp_calls: number;
  worker_view_max_side: number;
  mcp_tool_timeout_seconds: number;
  usd_to_jpy: number;
  run_budget_per_image_usd: number;

  agent_model: string;
  agent_effort: string;

  ranges: Record<string, [number, number]>;

  groups: [string, string[]][];

  machine: { version: string; free_memory_mb: number | null };
}

function RuntimeInfo() {
  const info = useApi<{
    opencv: string;
    opencv_wheel: string;
    python: string;
    numpy: string;
    calls: number;
    kinds: number;
    apis?: { total: number; available: number; missing: number };
    passed: number;
    checks: number;
    opencv_commit: string;
    table_release: string;
    verification: {
      checked_at: string;
      programs: {
        total: number;
        compatible: number;
        previously_invalid: number;
        newly_valid: number;
      } | null;
      samples: Record<"python" | "cpp", { connected: number; total: number }>;
    } | null;
  }>("/v1/opencv/runtime");
  const current = info.data;
  if (info.error)
    return (
      <p role="alert" className="text-failed">
        {errorText(info.error)}
      </p>
    );
  if (!current) return null;
  const verified = current.verification;
  return (
    <details data-opencv-runtime className="rounded-md border border-line bg-sheet p-4">
      <summary className="cursor-pointer">
        <b className="text-base">OpenCV {current.opencv}</b>{" "}
        <span className="text-small text-muted-foreground">{t("runtime.about")}</span>
      </summary>
      <p className="mt-3 mb-1">
        {t("runtime.catalog", { calls: current.calls, kinds: current.kinds })}
        {" · "}
        {t("runtime.checks", { ok: current.passed, total: current.checks })}
      </p>
      {current.apis && (
        <p className="mb-2 text-small text-muted-foreground" data-opencv-apis>
          {t("runtime.apis", current.apis)}
        </p>
      )}
      {current.apis && <ApiIndex release={current.table_release} />}
      {verified && (
        <section
          data-opencv-verification
          className="my-3 rounded-md bg-surface p-3 text-small leading-relaxed tabular-nums"
        >
          <b>{t("runtime.verified", { when: when(verified.checked_at) })}</b>
          <p className="my-1">
            {verified.programs ? t("runtime.programs", verified.programs) : t("runtime.noPrograms")}
            {verified.programs?.newly_valid
              ? " " + t("runtime.recovered", { n: verified.programs.newly_valid })
              : null}
          </p>
          <span>
            {t("runtime.samples", {
              python: verified.samples.python.connected,
              pythonTotal: verified.samples.python.total,
              cpp: verified.samples.cpp.connected,
              cppTotal: verified.samples.cpp.total,
            })}
          </span>
        </section>
      )}
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-small break-all">
        <dt>{t("runtime.environment")}</dt>
        <dd className="ml-0">
          Python {current.python} · NumPy {current.numpy}
        </dd>
        <dt>{t("runtime.distribution")}</dt>
        <dd className="ml-0">opencv-python-headless {current.opencv_wheel}</dd>
        <dt>{t("runtime.origin")}</dt>
        <dd className="ml-0 font-mono select-all">{current.opencv_commit}</dd>
        <dt>{t("runtime.identity")}</dt>
        <dd className="ml-0 font-mono select-all">
          {current.table_release === "baseline" ? t("runtime.baseline") : current.table_release}
        </dd>
      </dl>
      <p className="m-0 text-xs text-muted-foreground">{t("runtime.note")}</p>
    </details>
  );
}

export function Settings() {
  const lang = useLang();
  const loaded = useApi<AppSettings>("/v1/settings");
  const [form, setForm] = useState<AppSettings | null>(null);
  const textSize = useTextSize();
  const flowZoomMax = useFlowZoomMax();

  const [typed, setTyped] = useState<Record<string, string>>({});
  useEffect(() => {
    setForm(loaded.data);
    if (loaded.data)
      setTyped(
        Object.fromEntries(
          Object.keys(loaded.data.ranges).map((k) => [
            k,
            String((loaded.data?.[k as keyof AppSettings] as number | undefined) ?? ""),
          ]),
        ),
      );
  }, [loaded.data]);
  const problems = Object.fromEntries(
    Object.entries(form?.ranges ?? {}).map(([k, range]) => [
      k,
      problemOf(k, typed[k] ?? "", range),
    ]),
  );
  const ready = Object.values(problems).every((p) => p === null);

  async function save() {
    if (!form) return;
    try {
      const body = {
        agent_model: form.agent_model,
        agent_effort: form.agent_effort,
        ...Object.fromEntries(Object.keys(form.ranges).map((k) => [k, Number(typed[k])])),
      };
      const saved = await api<AppSettings>("/v1/settings", {
        method: "PUT",
        body,
      });
      setForm(saved);
      toast.success(t("settings.saved"));
    } catch (reason) {
      const error = reason as ApiError;
      const { key, minimum, maximum } = error.details as Record<string, number>;
      toast.error(
        error.code === "invalid_setting"
          ? t("settings.invalid", {
              name: t(`settings.${key}`),
              min: minimum,
              max: maximum,
            })
          : errorText(error),
      );
    }
  }

  return (
    <div className="min-h-screen">
      <header className="flex flex-wrap items-center gap-3.5 border-b border-line bg-sheet px-7 py-3.5">
        { }
        <BackButton fallback={() => go({ screen: "library" })} />
        <h1 className="m-0 text-lg">{t("settings.title")}</h1>
        { }
        {form && (
          <span className="text-xs text-muted-foreground">
            {t("settings.version", { version: form.machine.version })}
          </span>
        )}
        { }
        {form?.machine.free_memory_mb != null && (
          <span
            className="text-xs text-muted-foreground"
            title={t("objects.settings.free_memory_mb.tip")}
          >
            {t("settings.freeMemory", {
              size: formatBytes(form.machine.free_memory_mb * 1024 * 1024),
            })}
          </span>
        )}
        <span className="flex-1" />
        <ThemeToggle />
      </header>
      {form && (
        <main className="mx-auto flex max-w-[860px] flex-col gap-4 px-7 py-6">
          <section className="flex flex-col gap-2 rounded-md border border-line bg-sheet p-4">
            <h2 className="m-0 text-base">{t("settings.group.display")}</h2>
            <label className="flex items-center gap-3">
              {t("common.language")}
              <select
                className="rounded-md border border-line bg-surface px-2 py-1"
                value={lang}
                onChange={(event) => setLang(event.target.value as "ja" | "en")}
              >
                <option value="ja">{t("lang.ja")}</option>
                <option value="en">{t("lang.en")}</option>
              </select>
            </label>
            <p className="m-0 text-xs text-muted-foreground">{t("settings.language.note")}</p>
            { }
            <label className="flex items-center gap-3">
              {t("settings.text_size")}
              <select
                className="rounded-md border border-line bg-surface px-2 py-1"
                value={textSize}
                onChange={(event) => setTextSize(Number(event.target.value))}
              >
                {SIZES.map((size) => (
                  <option key={size} value={size}>
                    {t(
                      size === STANDARD ? "settings.text_size.standard" : "settings.text_size.px",
                      {
                        size,
                      },
                    )}
                  </option>
                ))}
              </select>
            </label>
            <p className="m-0 text-xs text-muted-foreground">{t("settings.text_size.note")}</p>
            { }
            <label className="flex items-center gap-3">
              {t("settings.flow_zoom")}
              <select
                className="rounded-md border border-line bg-surface px-2 py-1"
                value={flowZoomMax}
                onChange={(event) => setFlowZoomMax(Number(event.target.value))}
              >
                {ZOOMS.map((times) => (
                  <option key={times} value={times}>
                    {t(
                      times === STANDARD_ZOOM
                        ? "settings.flow_zoom.standard"
                        : "settings.flow_zoom.times",
                      { times },
                    )}
                  </option>
                ))}
              </select>
            </label>
            <p className="m-0 text-xs text-muted-foreground">{t("settings.flow_zoom.note")}</p>
          </section>
          <RuntimeInfo />
          { }
          <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-3 rounded-md border border-line bg-sheet p-4">
            {form.groups.map(([group, keys], index) => (
              <div key={group} className="contents">
                <h2 className={`col-span-2 m-0 text-base ${index > 0 ? "mt-3" : ""}`}>
                  {t(`settings.group.${group}`)}
                </h2>
                {keys.map((key) =>

                  key === "run_model" ? null : key === "agent_model" ? (
                    <ModelChoice
                      key={key}
                      name={t(`settings.${key}`)}
                      tip={t(`settings.${key}.tip`)}
                      model={form.agent_model}
                      effort={form.agent_effort}
                      onChange={(agent_model, agent_effort) =>
                        setForm({ ...form, agent_model, agent_effort })
                      }
                    />
                  ) : (
                    <NumberField
                      key={key}
                      name={key}
                      range={form.ranges[key]}
                      typed={typed[key] ?? ""}
                      problem={problems[key]}
                      onChange={(value) => setTyped({ ...typed, [key]: value })}
                    />
                  ),
                )}
              </div>
            ))}
          </div>
          <div className="flex justify-end">
            <Button variant="primary" disabled={!ready} onClick={save}>
              {t("common.save")}
            </Button>
          </div>
          <StorageSection />
        </main>
      )}
    </div>
  );
}

function NumberField({
  name,
  range: [min, max],
  typed,
  problem,
  onChange,
}: {
  name: string;
  range: [number, number];
  typed: string;
  problem: string | null;
  onChange: (value: string) => void;
}) {
  return (
    <label className="contents">
      <span title={has(`settings.${name}.tip`) ? t(`settings.${name}.tip`) : undefined}>
        {t(`settings.${name}`)}
      </span>
      <span className="flex items-center gap-2">
        <input
          type="number"
          min={min}
          max={max}
          value={typed}
          aria-invalid={problem !== null}
          onChange={(e) => onChange(e.target.value)}
          className="w-32 rounded-md border border-line bg-surface px-2 py-1"
        />
        <span className="text-xs text-muted-foreground">
          {t("settings.range", { min, max })}
          { }
          {has(`settings.${name}.note`) && ` · ${t(`settings.${name}.note`)}`}
        </span>
        {problem && <span className="text-xs text-failed">{t(`settings.problem.${problem}`)}</span>}
      </span>
    </label>
  );
}

function ModelChoice({
  name,
  tip,
  model,
  effort,
  onChange,
}: {
  name: string;
  tip: string;
  model: string;
  effort: string;
  onChange: (model: string, effort: string) => void;
}) {
  const catalog = useApi<{ models: AgentModel[]; claude_update: boolean }>(
    "/v1/settings/agent-models",
  );
  const models = catalog.data?.models ?? [];
  const selected = models.find((m) => m.model === model);
  const efforts = selected?.efforts ?? [];
  const selectClass = "max-w-full rounded-md border border-line bg-surface px-2 py-1";
  let warning = catalog.error ? errorText(catalog.error) : null;
  if (catalog.data) {
    if (!models.length) warning = t("error.no_ai_cli");
    else if (!selected) warning = t("error.invalid_model");
    else if (!efforts.includes(effort)) warning = t("error.invalid_effort");
  }
  return (
    <>
      <label title={tip} htmlFor="agent-model">
        {name}
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <select
          id="agent-model"
          value={model}
          disabled={!models.length}
          className={selectClass}
          onChange={(event) => {
            const next = models.find((m) => m.model === event.target.value);
            if (next) onChange(next.model, effortFor(next, effort));
          }}
        >
          {!selected && (
            <option value={model} disabled>
              {model}
            </option>
          )}
          {models.map((m) => (
            <option key={m.model} value={m.model}>
              {m.display_name}
            </option>
          ))}
        </select>
        <label className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">{t("settings.effort")}</span>
          <select
            id="agent-effort"
            value={effort}
            disabled={!efforts.length}
            onChange={(event) => onChange(model, event.target.value)}
            className={selectClass}
          >
            {!efforts.includes(effort) && (
              <option value={effort} disabled>
                {effort}
              </option>
            )}
            {efforts.map((level) => (
              <option key={level} value={level}>
                {level}
              </option>
            ))}
          </select>
        </label>
        <span className="basis-full text-xs text-muted-foreground">
          {t("settings.agent_model.note")}
          {catalog.data?.claude_update && " " + t("settings.claudeUpdate")}
        </span>
        {warning && (
          <span role="alert" className="text-xs text-failed">
            {warning}
          </span>
        )}
      </div>
    </>
  );
}
