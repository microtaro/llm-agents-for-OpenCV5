import { useState } from "react";
import { t, useLang } from "@/i18n";
import { errorText } from "@/lib/errorText";
import { useApi } from "@/lib/useApi";

interface Entry {
  name: string;
  group: string | null;
  brief: string | null;
  reason?: string;
  detail?: string;
  forms: {
    id: string;
    does: string;
    explicit_only: boolean;
    models: string[];
    required: { name: string; meaning: string }[];
  }[];
}

function Functions({ release }: { release: string }) {
  const lang = useLang();
  const result = useApi<{ table_release: string; items: Entry[] }>(
    "/v1/opencv/runtime/apis?lang=" + lang,
  );
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [reason, setReason] = useState("");
  const [limit, setLimit] = useState(30);
  if (result.error) return <p role="alert">{errorText(result.error)}</p>;
  if (!result.data || result.previous) return <p role="status">{t("runtime.index.loading")}</p>;
  if (result.data.table_release !== release)
    return <p role="alert">{t("runtime.index.changed")}</p>;
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const counts = new Map<string, number>();
  for (const item of result.data.items) {
    if (item.reason) counts.set(item.reason, 1 + (counts.get(item.reason) ?? 0));
  }
  const found = result.data.items.filter(({ name, group, brief, forms, detail, reason: why }) => {
    if (filter === "missing" && reason && why !== reason) return false;
    if (filter === "missing" && forms.length) return false;
    if (filter !== "all" && filter !== "missing" && !forms.length) return false;
    if (filter === "specified" && forms.some((f) => !f.explicit_only)) return false;
    if (filter === "candidates" && forms.every((f) => f.explicit_only)) return false;
    if (!words.length) return true;
    const text = [
      name,
      group,
      brief,
      why,
      detail,
      ...forms.flatMap((f) => [
        f.id,
        f.does,
        ...f.models,
        ...f.required.flatMap((arg) => [arg.name, arg.meaning]),
      ]),
    ]
      .join(" ")
      .toLowerCase();
    return words.every((w) => text.includes(w));
  });
  return (
    <div className="mt-2 min-w-0">
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          data-api-search
          className="min-w-0 flex-[1_1_16rem] rounded-md border border-line bg-sheet px-2 py-1.5"
          aria-label={t("runtime.index.query")}
          placeholder={t("runtime.index.query")}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setLimit(30);
          }}
        />
        <select
          data-api-filter
          aria-label={t("runtime.index.browse")}
          value={filter}
          className="rounded-md border border-line bg-sheet p-1.5"
          onChange={(e) => {
            setFilter(e.target.value);
            setReason("");
            setLimit(30);
          }}
        >
          <option value="all">{t("runtime.index.all")}</option>
          <option value="available">{t("runtime.index.available")}</option>
          <option value="candidates">{t("runtime.index.candidates")}</option>
          <option value="specified">{t("runtime.index.specified")}</option>
          <option value="missing">{t("runtime.index.missing")}</option>
        </select>
        {filter === "missing" && counts.size > 0 && (
          <select
            data-api-reason
            aria-label={t("runtime.index.reasons")}
            className="max-w-full rounded-md border border-line bg-sheet p-1.5"
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              setLimit(30);
            }}
          >
            <option value="">{t("runtime.index.reasons")}</option>
            {[...counts]
              .sort((a, b) => b[1] - a[1])
              .map(([label, n]) => (
                <option key={label} value={label}>
                  {label} ({n})
                </option>
              ))}
          </select>
        )}
        <span role="status" className="tabular-nums">
          {t("runtime.index.count", { n: found.length })}
        </span>
      </div>
      {found.length === 0 ? (
        <p>{t("runtime.index.none")}</p>
      ) : (
        <ul
          key={JSON.stringify([filter, reason, query])}
          className="my-2 max-h-80 list-none divide-y divide-line overflow-y-auto rounded-md border border-line px-3 [overflow-wrap:anywhere]"
        >
          {found.slice(0, limit).map((entry) => {
            const title = (
              <>
                <code className="font-semibold">{entry.name}</code>{" "}
                <span className="text-muted-foreground">{entry.group}</span>
              </>
            );
            return (
              <li key={entry.name} data-api-name={entry.name} className="py-2">
                {entry.forms.length ? (
                  <details>
                    <summary className="cursor-pointer">
                      {title}{" "}
                      <span className="text-action">
                        {t("runtime.index.available")} ({entry.forms.length})
                      </span>
                    </summary>
                    {entry.forms.map((f) => (
                      <div className="my-2 ms-4" key={f.id} data-api-form={f.id}>
                        <p>{f.does}</p>
                        <p className="text-muted-foreground">
                          {f.explicit_only
                            ? t("runtime.index.explicit")
                            : t("runtime.index.candidate")}{" "}
                          · <code>{f.id}</code>
                        </p>
                        {f.models.length > 0 && (
                          <p className="mt-1 text-muted-foreground" data-api-models>
                            {t("runtime.index.models")}　<code>{f.models.join(" + ")}</code>
                          </p>
                        )}
                        {f.required.length > 0 && (
                          <details className="mt-1">
                            <summary className="cursor-pointer text-action">
                              {t("runtime.index.required")} ({f.required.length})
                            </summary>
                            <ul className="ms-4 list-disc">
                              {f.required.map((arg) => (
                                <li key={arg.name}>
                                  <code>{arg.name}</code> {arg.meaning}
                                </li>
                              ))}
                            </ul>
                            <p className="text-muted-foreground">{t("runtime.index.source")}</p>
                          </details>
                        )}
                      </div>
                    ))}
                  </details>
                ) : (
                  <>
                    {title}{" "}
                    <span className="text-muted-foreground">{t("runtime.index.missing")}</span>
                    {entry.reason && (
                      <p className="mt-1">
                        <strong>{entry.reason}</strong>　{entry.detail}
                      </p>
                    )}
                    {entry.brief && <div className="text-muted-foreground">{entry.brief}</div>}
                  </>
                )}
              </li>
            );
          })}
          {limit < found.length && (
            <li>
              <button
                type="button"
                className="w-full py-2 text-action underline"
                onClick={() => setLimit(limit + 30)}
              >
                {t("runtime.index.more")}
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

export function ApiIndex({ release }: { release: string }) {
  const [opened, setOpened] = useState(false);
  return (
    <details
      data-api-index
      className="mb-3 min-w-0 text-small"
      onToggle={(e) => setOpened(e.currentTarget.open)}
    >
      <summary className="cursor-pointer text-action">{t("runtime.index.browse")}</summary>
      {opened && <Functions release={release} />}
    </details>
  );
}
