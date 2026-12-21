import type { PlanRequest } from "@/api/types";
import { FoldText, TEXT_LINES } from "@/components/FoldText";
import { t } from "@/i18n";
import { rightWords } from "@/lib/talk";
import { PointedImage } from "./PointedImage";

function Request({ request }: { request: PlanRequest }) {
  const looking = request.looking_at;
  const flow = looking?.flow;
  const regions = !!(looking?.pointed?.length || flow?.output_boxes?.length);
  const moves = flow?.preview_only ?? flow?.moved ?? [];
  const context =
    looking && (flow || looking.record_number || looking.image_name) ? rightWords(looking) : "";
  return (
    <div className="flex flex-wrap items-start gap-x-3 gap-y-1" data-plan-request>
      {looking && (regions || flow?.array_part) && <PointedImage looking={looking} preview />}
      <div className="min-w-0 flex-[1_1_14rem] [overflow-wrap:anywhere]">
        <FoldText lines={TEXT_LINES}>
          <p className="m-0 whitespace-pre-wrap">{request.text}</p>
        </FoldText>
        {context && <div className="text-small text-muted-foreground">{context}</div>}
        {!!looking?.picked?.length && (
          <div className="text-small">
            {t("plan.pickedImages")}　{looking.picked.join(", ")}
          </div>
        )}
        {!!moves.length && (
          <div className="text-small tabular-nums">
            {t("plan.previewValues")}　
            {moves.map((m) => m.at + " " + m.arg + " = " + m.value).join(" · ")}
          </div>
        )}
        {regions && (
          <div className="text-small tabular-nums text-muted-foreground">
            {looking?.pointed?.map(({ xywh }, i) => (
              <div key={i}>
                {looking.picture ?? t("logic.input")} {i + 1}　{boxText(xywh)}
              </div>
            ))}
            {flow?.output_boxes?.map((xywh, i) => (
              <div key={i}>
                {flow.output} {i + 1}　{boxText(xywh)}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function boxText([x, y, width, height]: number[]) {
  return t("point.box", { x, y, width, height });
}

export function PlanRequests({ requests }: { requests: PlanRequest[] }) {
  const recent = requests.slice(-2);
  const earlier = requests.slice(0, -2);
  const hasBox = (r: PlanRequest) =>
    !!(r.looking_at?.pointed?.length || r.looking_at?.flow?.output_boxes?.length);
  const marked = earlier.map(hasBox).lastIndexOf(true);
  if (marked >= 0 && !recent.some(hasBox)) {
    recent.unshift(...earlier.splice(marked, 1));
  }
  return (
    <div className="grid min-w-0 gap-2">
      {!!earlier.length && (
        <details>
          <summary className="cursor-pointer text-small text-action">
            {t("plan.earlierRequests", { count: earlier.length })}
          </summary>
          <div className="grid gap-2 pt-2">
            {earlier.map((r, i) => (
              <Request key={i} request={r} />
            ))}
          </div>
        </details>
      )}
      {recent.map((r, i) => (
        <Request key={i} request={r} />
      ))}
    </div>
  );
}
