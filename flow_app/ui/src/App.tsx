import { useEffect } from "react";
import type { Progress, StageName } from "@/api/types";
import { Toaster } from "sonner";
import { t, useLang } from "@/i18n";
import { stageNow } from "@/lib/home";
import { datasetGallery, goReplacing, type PlanRef, useRoute } from "@/lib/route";
import { useApi } from "@/lib/useApi";
import { applyTheme, useTheme } from "@/lib/theme";
import { applyTextSize, useTextSize } from "@/lib/textSize";
import { useWorkWatch } from "@/lib/workWatch";
import { IN_APP_WINDOW } from "@/lib/appWindow";
import { ObjectsScreen } from "./screens/ObjectsScreen";
import { Gallery } from "@/screens/Gallery";
import type { About } from "@/lib/talk";
import { PlanInterview } from "@/screens/PlanInterview";
import { Library } from "@/screens/Library";
import { Loupe } from "@/screens/Loupe";
import { Settings } from "@/screens/Settings";
import { FlowScreen } from "@/flow/FlowScreen";
import { Stopped } from "@/components/Stopped";

function DatasetScreen({
  datasetId,
  stage: chosen,
  recordId,
  step,
  plan,
  about,
}: {
  datasetId: string;
  stage: StageName | null;
  recordId: string | null;
  step: string | null;

  plan: PlanRef | null;

  about: About | null;
}) {
  const progress = useApi<Progress>(chosen ? null : `/v1/datasets/${datasetId}/progress`);
  const stage = chosen ?? (progress.data ? stageNow(progress.data) : null);

  const openGallery = !chosen && stage === "production" && !recordId && !plan && !step && !about;
  useEffect(() => {
    if (openGallery) goReplacing(datasetGallery(datasetId));
  }, [datasetId, openGallery]);
  if (stage === null || openGallery) return null;
  return stage === "instruction" ? (
    <PlanInterview datasetId={datasetId} plan={plan} about={about} recordId={recordId} />
  ) : (
    <Gallery datasetId={datasetId} recordId={recordId} step={step} plan={plan} />
  );
}

export function App() {
  const route = useRoute();
  const lang = useLang();
  const theme = useTheme();
  useEffect(() => applyTheme(theme), [theme]);
  const textSize = useTextSize();
  useEffect(() => applyTextSize(textSize), [textSize]);
  const stopped = useWorkWatch();
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  return (
    <>
      { }
      {stopped && !IN_APP_WINDOW && <Stopped title={t("quit.stopped")} />}
      {route.screen === "library" && <Library />}
      {route.screen === "settings" && <Settings />}
      {route.screen === "flow" && <FlowScreen key={route.datasetId} route={route} />}
      {route.screen === "gallery" && (
        <DatasetScreen
          key={route.datasetId}
          datasetId={route.datasetId}
          stage={route.stage}
          recordId={route.recordId}
          step={route.step ?? null}
          plan={route.plan ?? null}
          about={route.about ?? null}
        />
      )}
      {route.screen === "objects" && (
        <ObjectsScreen
          key={`${route.datasetId}-${route.type}`}
          datasetId={route.datasetId}
          type={route.type}
          where={route.where}
          id={route.id}
          title={route.title}
        />
      )}
      {route.screen === "loupe" && (
        <Loupe
          datasetId={route.datasetId}
          imageId={route.imageId}
          stage={route.stage ?? "production"}
          recordId={route.recordId}
          objectId={route.objectId ?? null}
          plan={route.plan ?? null}
          among={route.among ?? false}
          sides={route.sides ?? null}
          finding={route.finding ?? null}
          xywh={route.xywh}
        />
      )}
      <Toaster position="bottom-right" richColors closeButton theme={theme} />
    </>
  );
}
