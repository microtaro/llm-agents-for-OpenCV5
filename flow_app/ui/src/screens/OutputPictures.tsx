import { ZoomBox } from "@/components/ZoomBox";
import { useExampleText } from "@/i18n/exampleText";
import { resultFile } from "@/flow/outcomes";
import { signedQuery } from "@/flow/SignedScale";
import { colorQuery } from "@/flow/ChannelChoice";
import { flowPictureUrl } from "@/api/client";
import type { FlowOutput } from "@/api/types";
import { t } from "@/i18n";

export function outputFrame(
  dataset: string,
  run: string | null | undefined,
  image: string,
  output: FlowOutput | null,
  index: number | null,
  limit?: number,
) {
  if (!output || !run || output.preview || index == null) return;
  const shape = output.pictures[index]?.shape;
  if (!shape || shape.length < 2 || Math.min(shape[0], shape[1]) < 3) return;
  const signedLimit = output.signed ? limit : undefined;
  return {
    width: shape[1],
    height: shape[0],
    name: output.name + (output.list ? " #" + (index + 1) : ""),
    src:
      resultFile(dataset, run, image, output.name, index, "preview") +
      colorQuery(output.color_space) +
      signedQuery(signedLimit),
    space: output.color_space,
    signedLimit,
  };
}

export function OutputPictures({
  datasetId,
  output,
  alone,
  setAlone,
  limit,
}: {
  datasetId: string;
  output: FlowOutput;
  alone: number | null;
  setAlone: (index: number | null) => void;
  limit?: number;
}) {
  const word = useExampleText();
  const query = output.signed ? signedQuery(limit) : colorQuery(output.color_space);
  if (!output.pictures.length)
    return (
      <p className="m-6 text-body">
        {word(output.name)}　{t("out.emptyPicture")}
      </p>
    );
  const shown = alone === null ? output.pictures.map((p, i) => [p, i] as const) : [];
  const one = alone === null ? null : output.pictures[alone];
  return (
    <section className="flex flex-col gap-2 px-5 py-3">
      <p className="m-0 text-small text-muted-foreground">
        {output.list && alone !== null
          ? t("picture.apart.item", { name: word(output.name), n: alone + 1 })
          : output.frame && output.frame !== "camera" && !output.list
            ? t("picture.otherFrame", { name: word(output.name) })
            : t(output.list ? "picture.apart.list" : "picture.apart.one", {
                name: word(output.name),
                count: output.pictures.length,
              })}
      </p>
      {one && alone !== null ? (
        <figure className="m-0 flex flex-col items-start gap-1">
          <button
            type="button"
            onClick={() => output.pictures.length > 1 && setAlone(null)}
            className={output.pictures.length > 1 ? "cursor-zoom-out" : "cursor-default"}
            title={output.pictures.length > 1 ? t("picture.apart.all") : undefined}
          >
            <ZoomBox key={one.sha256}>
              <img
                src={flowPictureUrl(datasetId, one, 2048) + query}
                alt={`${word(output.name)} ${alone + 1}`}
                className="block max-h-[70vh] max-w-full rounded-sm bg-backdrop object-contain"
                style={{ imageRendering: "pixelated" }}
              />
            </ZoomBox>
          </button>
          <figcaption className="text-small">{caption(alone, one.shape, false)}</figcaption>
        </figure>
      ) : (
        <div className="flex flex-wrap items-start gap-3">
          {shown.map(([picture, index]) => (
            <figure key={`${index}:${picture.sha256}`} className="m-0 flex flex-col gap-1">
              <button
                type="button"
                onClick={() => setAlone(index)}
                className="cursor-zoom-in"
                title={t("picture.apart.larger")}
              >
                <ZoomBox>
                  <img
                    src={flowPictureUrl(datasetId, picture, 512) + query}
                    alt={`${word(output.name)} ${index + 1}`}
                    loading="lazy"
                    className="block h-[200px] max-w-[360px] rounded-sm bg-backdrop object-contain"
                    style={{ imageRendering: "pixelated" }}
                  />
                </ZoomBox>
              </button>
              <figcaption className="text-small">{caption(index, picture.shape, true)}</figcaption>
            </figure>
          ))}
        </div>
      )}
    </section>
  );
}

function caption(index: number, shape: number[] | null, numbered: boolean): string {
  const size = shape ? t("picture.apart.size", { width: shape[1], height: shape[0] }) : "";
  return [numbered ? String(index + 1) : "", size].filter(Boolean).join(" · ");
}
