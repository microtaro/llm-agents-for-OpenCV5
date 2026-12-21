import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";

export function BackButton({ fallback }: { fallback: () => void }) {
  return (
    <Button
      size="small"
      onClick={() => (window.history.length > 1 ? window.history.back() : fallback())}
    >
      <ArrowLeft className="size-4" aria-hidden />
      {t("common.back")}
    </Button>
  );
}
