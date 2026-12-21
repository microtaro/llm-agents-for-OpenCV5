import type { Annotation, GalleryItem } from "@/api/types";
import { imageUrl, thumbnailUrl } from "@/api/client";
import { Shapes } from "@/components/Shapes";
import { useMagnification } from "@/components/ZoomBox";

export type Image = GalleryItem["image"];

export function Drawn({
  image,
  objects,
  colors,
  width,
  large = false,
}: {
  image: Pick<Image, "id" | "name" | "width" | "height">;
  objects: Annotation[];
  colors: Record<string, string>;
  width: number;
  large?: boolean;
}) {
  const height = Math.round((width * image.height) / image.width);
  const { scale } = useMagnification();
  return (
    <span
      className="relative block max-w-full shrink"
      style={{
        width: large ? `min(100cqw, ${(100 * image.width) / image.height}cqh)` : width,
        aspectRatio: `${image.width} / ${image.height}`,
      }}
    >
      <img
        src={large ? imageUrl(image.id) : thumbnailUrl(image.id, width * 2)}
        alt={image.name}
        className="block h-full w-full object-contain"
      />
      <span className="absolute inset-0">
        <Shapes
          width={image.width}
          height={image.height}
          annotations={objects.filter((o) => o.geometry)}
          colors={colors}
          shownHeight={height}
          zoom={scale}
        />
      </span>
    </span>
  );
}
