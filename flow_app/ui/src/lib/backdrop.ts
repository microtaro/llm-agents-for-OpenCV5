import { previewScale } from "@/flow/OutputThumbnail";
import { colorQuery } from "@/flow/ChannelChoice";
import { signedQuery } from "@/flow/SignedScale";
import { flowPictureUrl } from "@/api/client";
import type { FlowOutput, GalleryItem } from "@/api/types";

export function sampleBackdrop(items: GalleryItem[]) {
  const item = items.find((i) => i.sample_values && i.badge.record_id);
  if (
    !item ||
    !item.badge.record_id ||
    !items.every((i) => i.badge.record_id === item.badge.record_id || !i.badge.record_id)
  )
    return;
  const output = item.outputs?.find((o) => overlays(item, o)) ?? item.outputs?.[0];
  if (output) return { record: item.badge.record_id, name: output.name };
}

export function outputOf(item: GalleryItem, name: string | null): FlowOutput | null {
  if (!name) return null;
  return (
    item.outputs?.find((o) => o.name === name && (o.list || o.pictures.length > 0 || o.preview)) ??
    null
  );
}

export function overlays(item: GalleryItem, output: FlowOutput): boolean {
  const [picture] = output.pictures;
  if (output.preview || (output.frame && output.frame !== "camera")) return false;
  if (output.list || output.pictures.length !== 1 || !picture?.shape) return false;
  const [height, width] = picture.shape;
  return height === item.image.height && width === item.image.width;
}

export function pictureNames(items: GalleryItem[]): string[] {
  const names: string[] = [];
  for (const item of items)
    for (const output of item.outputs ?? [])
      if (!names.includes(output.name) && (output.list || output.pictures.length || output.preview))
        names.push(output.name);
  return names;
}

export interface ShownPicture {
  empty: boolean;
  url?: string;
  preview?: FlowOutput["preview"];
  scale: ReturnType<typeof previewScale>;
  overlay: boolean;
  count: number;
  name: string;
}

export function galleryScale(items: GalleryItem[], name: string | null) {
  return previewScale(name ? items.map((i) => outputOf(i, name) ?? undefined) : []);
}

export function pictureShown(
  datasetId: string,
  item: GalleryItem,
  name: string | null,
  size?: number,
  scale = galleryScale([item], name),
): ShownPicture | undefined {
  const output = outputOf(item, name);
  if (!output) return undefined;
  return {
    empty: output.list && !output.pictures.length,
    url:
      output.preview || !output.pictures.length
        ? undefined
        :

          flowPictureUrl(datasetId, output.pictures[0], size ?? 2048) +
          (output.signed
            ? signedQuery(scale.limit)
            : size && output.binary_thumbnail
              ? "&binary_thumbnail=true"
              : colorQuery(output.color_space)),
    preview: output.preview,
    scale,
    overlay: overlays(item, output),
    count: output.pictures.length,
    name: output.name,
  };
}
