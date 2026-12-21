import { FlowChatButton } from "./AgentShell";
import { QuitButton } from "@/components/QuitButton";
import { SettingsButton } from "@/components/SettingsButton";
import { ThemeToggle } from "@/components/ThemeToggle";
import type { DatasetSummary } from "@/api/types";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import { formatBytes } from "@/lib/bytes";
import { useApi } from "@/lib/useApi";
import { arrange, calledName, type Order } from "@/lib/library";
import { errorText } from "@/lib/errorText";
import {
  type LibraryScreen,
  toggled,
  useLastDataset,
  useLibraryFind,
  useLibraryPicks,
  useLibraryScreen,
} from "@/lib/viewState";
import { DatasetCard, type LibraryFacts } from "./LibraryCard";
import { LibrarySelectionBar } from "./LibraryDecisions";
import { LibraryShell } from "./LibraryShell";
import { ListHead, OrderChoice } from "./ListHead";
import { JobsButton } from "./WorkJobs";
import { LibraryEye } from "@/components/LooksMenu";
import { LIBRARY_COMPACT, useDisplay } from "@/lib/display";

export function Library() {
  const list = useApi<{ datasets: DatasetSummary[]; stored: { images: number; bytes: number } }>(
    "/v1/datasets",
  );
  const flows = useApi<LibraryFacts>("/v1/library/flows");
  const datasets = list.data?.datasets ?? [];
  const display = useDisplay();

  const [screen, setScreen] = useLibraryScreen();
  const welcome = screen === "import" && !!list.data && !datasets.length;
  const [picks, setPicks] = useLibraryPicks(screen);
  const chosen = datasets.filter((d) => picks.includes(d.id));

  const choose = (id: string, on: boolean) => setPicks(toggled(picks, id, on));
  const [found, setFound] = useLibraryFind();
  const query = found.query;
  const order = found.order as Order;
  const setQuery = (next: string) => setFound({ query: next, order });
  const setOrder = (next: Order) => setFound({ query, order: next });
  const shown = arrange(datasets, query, order);

  const [now] = useLastDataset();

  return (
    <LibraryShell>
      <div className="min-h-screen">
        { }
        <header className="flex flex-wrap items-center gap-x-3.5 gap-y-2 border-b border-line bg-sheet px-5 py-2.5">
          { }
          <h1 className="m-0 text-title">{t("library.title")}</h1>
          <span aria-hidden className="text-title text-muted-foreground">
            {t("gallery.path.separator")}
          </span>
          <select
            aria-label={t("apply.screen")}
            className="rounded-md border border-line bg-surface px-2 py-0.5 text-title font-semibold"
            value={screen}
            onChange={(e) => setScreen(e.target.value as LibraryScreen)}
          >
            <option value="import">{t("library.screen.import")}</option>
            <option value="delete">{t("library.screen.delete")}</option>
            <option value="export">{t("library.screen.export")}</option>
          </select>
          <span className="flex-1" />
          <FlowChatButton />
          <JobsButton datasetId={null} />
          <SettingsButton />
          <ThemeToggle />
          <QuitButton />
        </header>

        <main className="mx-auto flex max-w-[1360px] flex-col gap-4 px-7 pb-10 pt-6 max-[720px]:px-3 max-[720px]:pt-3">
          {list.loading && (
            <span role="status" className="text-muted-foreground">
              {t("cards.loading")}
            </span>
          )}
          {flows.error && (
            <span role="alert" className="text-failed">
              {errorText(flows.error)}
            </span>
          )}
          {list.error && <p className="text-failed">{errorText(list.error)}</p>}
          {!welcome && list.data && datasets.length === 0 && (
            <p className="text-muted-foreground">{t("library.empty")}</p>
          )}
          { }
          {datasets.length > 0 && shown.length === 0 && (
            <p className="flex items-center gap-2 text-muted-foreground">
              {t("common.noneFound")}
              <Button size="small" onClick={() => setQuery("")}>
                {t("common.clearFind")}
              </Button>
            </p>
          )}
          {list.data && (
            <LibrarySelectionBar
              welcome={welcome}
              screen={screen}
              chosen={chosen}
              onClear={() => setPicks([])}
              shown={shown.map((d) => d.id)}
              found={Boolean(query)}
              onChosen={setPicks}
            />
          )}
          { }
          {!!datasets.length && (
            <ListHead
              title={
                query
                  ? t("library.found", { count: shown.length, total: datasets.length })
                  : t("library.count", { count: datasets.length })
              }
              note={
                list.data
                  ? t("library.stored", {
                      count: list.data.stored.images,
                      size: formatBytes(list.data.stored.bytes),
                    })
                  : undefined
              }
            >
              { }
              <input
                aria-label={t("library.search")}
                placeholder={t("library.search")}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="w-64 max-w-full rounded-md border border-line bg-surface px-2 py-0.5 text-body"
              />
              <OrderChoice<Order>
                value={order}
                options={(["new", "old", "name", "worked"] as const).map((o) => ({
                  value: o,
                  label: t(`library.order.${o}`),
                }))}
                onChange={setOrder}
              />
              <LibraryEye />
            </ListHead>
          )}
          <div
            className="grid gap-4"
            style={{
              gridTemplateColumns: `repeat(auto-fill, minmax(min(${display.libraryCardSize}px, 100%), 1fr))`,
            }}
          >
            {shown.map((dataset) => (
              <DatasetCard
                key={dataset.id}
                dataset={dataset}
                library={flows.data ?? undefined}
                last={now}
                facts={flows.data?.datasets[dataset.id] ?? (flows.loading ? undefined : null)}
                alerts={flows.data?.turns?.[dataset.id] ?? []}
                chosen={dataset.id === now || !!dataset.tasks?.some((task) => task.id === now)}
                ring={{
                  chosen: picks.includes(dataset.id),
                  label: t("lib.choose", { name: calledName(dataset) }),
                  onChoose: (on) => choose(dataset.id, on),
                }}
                tidying={screen === "delete"}
                compact={display.libraryCardSize < LIBRARY_COMPACT}
              />
            ))}
          </div>
        </main>
      </div>
    </LibraryShell>
  );
}
