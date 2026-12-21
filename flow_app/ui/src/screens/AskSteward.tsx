import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import { focusAsk } from "@/lib/talk";
import { useSideLayout } from "@/lib/viewState";

export function AskSteward() {
  const [layout, setLayout] = useSideLayout();
  return (
    <Button
      size="small"
      onClick={() => {
        if (layout.folded) setLayout({ folded: false });
        setTimeout(focusAsk, 0);
      }}
    >
      {t("decide.noPlan.ask")}
    </Button>
  );
}
