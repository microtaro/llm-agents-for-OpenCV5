import { useRef, useState, type ReactNode } from "react";
import { ZoomIn } from "lucide-react";
import { ZoomBox, ZoomGroup } from "@/components/ZoomBox";
import { Dialog } from "@/components/ui/dialog";
import { t } from "@/i18n";
import "./pictureZoom.css";

export function PictureZoom({
  title,
  children,
  record,
}: {
  title: string;
  children: ReactNode | ((large: boolean) => ReactNode);
  record?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const preview = useRef<HTMLButtonElement>(null);
  const label = t("review.enlarge", { name: title });
  return (
    <ZoomGroup>
      <Dialog
        full
        title={title}
        open={open}
        onOpenChange={setOpen}
        trigger={
          <button
            ref={preview}
            type="button"
            className="review-enlarge"
            aria-label={label}
            title={label + "\n" + t("picture.zoomHint")}
          >
            <ZoomBox>{typeof children === "function" ? children(false) : children}</ZoomBox>
            <ZoomIn aria-hidden className="review-lens" size={20} />
          </button>
        }
      >
        <div className="flex h-full flex-col" data-review-zoom>
          <ZoomBox enlargedFrom={preview} label={title} className="review-zoom min-h-0 flex-1">
            {typeof children === "function" ? children(true) : children}
          </ZoomBox>
          <div className="flex flex-wrap items-center gap-x-4 px-4 py-2 text-small text-muted-foreground">
            <span>{t("review.zoomHint")}</span>
            {record && (
              <button type="button" className="review-link ml-auto" onClick={record}>
                {t("review.record")} ›
              </button>
            )}
          </div>
        </div>
      </Dialog>
    </ZoomGroup>
  );
}
