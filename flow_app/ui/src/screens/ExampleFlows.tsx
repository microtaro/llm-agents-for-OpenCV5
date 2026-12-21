import { ArrowRight, Layers, LoaderCircle } from "lucide-react";
import { useState } from "react";
import { api } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { t } from "@/i18n";
import { errorText } from "@/lib/errorText";
import { go } from "@/lib/route";
import { queryClient, useApi } from "@/lib/useApi";
import { enterToTalk } from "@/lib/viewState";

const base = "/v1/library/examples";
type Example = string;
type Opened = {
  dataset: string;
  before: string;
  after: string;
  image: string;
  output?: string;
  plane?: number;
};

export function ExampleFlows({ inline = false }: { inline?: boolean }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<Example>();
  const [problem, setProblem] = useState("");
  const catalog = useApi<Record<Example, Opened | null>>(open || inline ? base : null);
  async function show(key: Example) {
    if (busy) return;
    setBusy(key);
    setProblem("");
    try {
      const target = await api<Opened>(base + "/" + key, { body: {} });
      void queryClient.invalidateQueries({ queryKey: ["v1", "datasets"], exact: true });
      void queryClient.invalidateQueries({ queryKey: ["v1", "library"] });
      setOpen(false);
      enterToTalk(target.dataset);
      go({
        screen: "flow",
        datasetId: target.dataset,
        shown: null,
        imageId: target.image,
        result: target.after,
        against: target.before,
        output: target.output,
        plane: target.plane,
      });
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setBusy(undefined);
    }
  }
  const choices = (
    <div className={"space-y-3 text-body " + (inline ? "pt-2" : "p-4")}>
      <p className="text-muted-foreground">{t("examples.hint")}</p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {(open || inline) &&
          Object.keys(catalog.data ?? {}).map((key) => (
            <button
              key={key}
              type="button"
              disabled={!!busy}
              data-example={key}
              onClick={() => void show(key)}
              className="group flex items-center overflow-hidden rounded-lg border border-line bg-sheet text-left enabled:hover:border-action disabled:cursor-wait sm:flex-col sm:items-stretch"
            >
              <img
                src={base + "/" + key + "/preview"}
                className="h-24 w-1/3 bg-[#192233] object-contain sm:h-36 sm:w-full"
                alt=""
              />
              <div className="flex flex-1 flex-col items-start gap-1.5 p-3">
                <b>{t(`examples.${key}`)}</b>
                <p className="mb-1 flex-1 text-small text-muted-foreground">
                  {t(`examples.${key}Info`)}
                </p>
                <span className="mt-auto inline-flex items-center gap-1 font-semibold text-action">
                  {key === busy ? (
                    <>
                      <LoaderCircle size={16} className="animate-spin" />
                      {t("examples.working")}
                    </>
                  ) : (
                    <>
                      {t(catalog.data?.[key] ? "examples.again" : "examples.run")}
                      <ArrowRight size={15} />
                    </>
                  )}
                </span>
              </div>
            </button>
          ))}
      </div>
      {problem && (
        <p role="alert" className="text-failed">
          {problem}
        </p>
      )}
      <p className="text-small text-muted-foreground">{t("examples.next")}</p>
    </div>
  );
  if (inline) return choices;
  return (
    <>
      <Button
        size="small"
        onClick={() => {
          setOpen(true);
          setProblem("");
        }}
      >
        <Layers size={16} />
        {t("examples.open")}
      </Button>
      <Dialog
        open={open}
        title={t("examples.title")}
        wide
        onOpenChange={(next) => {
          if (!busy) setOpen(next);
        }}
      >
        {choices}
      </Dialog>
    </>
  );
}
