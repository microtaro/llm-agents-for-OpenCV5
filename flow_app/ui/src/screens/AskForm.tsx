import { MAX_REQUEST } from "@/flow/requestText";
import { ChatAttachments, PinSummary, useChatPins } from "@/flow/FlowPins";

import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";

const MAX_LINES = 6;

export function AskForm({
  name,
  right,
  text,
  onText,
  onSend,
  correct,
  setCorrect,
  blockedAttachment,
  removeAttachment,
  disabled,
  flow,
}: {

  name: string;

  right: string;
  text: string;
  onText: (next: string) => void;
  onSend: (words: string, correct?: boolean) => void;
  flow?: boolean;
  disabled: boolean;
  correct: boolean;
  setCorrect: (on: boolean) => void;
  blockedAttachment: boolean;
  removeAttachment: () => void;
}) {
  const pins = useChatPins();
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = field.current;
    if (!el) return;

    let lastWidth = 0;
    const resize = () => {
      if (!el.clientWidth || el.clientWidth === lastWidth) return;
      lastWidth = el.clientWidth;
      el.style.height = "auto";
      const cs = getComputedStyle(el);
      const line = parseFloat(cs.lineHeight) || 21;
      const border = parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth);
      const padding = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
      const lines = Math.min(line * MAX_LINES, Math.max(line * 2, el.scrollHeight - padding));
      el.style.height = lines + padding + border + "px";
    };
    resize();

    let frame = 0;
    const observer = new ResizeObserver(() => {
      if (!frame && el.clientWidth !== lastWidth) {
        frame = requestAnimationFrame(() => {
          frame = 0;
          resize();
        });
      }
    });
    observer.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [text]);
  const over = Array.from(text.trim()).length - MAX_REQUEST;
  const send = () => {
    if (!disabled && !blockedAttachment && text.trim() && over <= 0) {
      onSend(text.trim(), !!flow && !pins?.study && correct);
    }
  };
  const scope = right ? t("side.scope", { agent: name, right }) : name;
  return (
    <form
      className="flex flex-col gap-1 border-t border-line px-3 py-2 max-[999px]:sticky max-[999px]:bottom-0 max-[999px]:bg-surface"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <p className="m-0 flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
        <span className="truncate" title={scope}>
          {scope}
        </span>
      </p>
      {blockedAttachment && (
        <p role="alert" className="m-0 text-small text-processing-ink">
          {t("pin.otherScreen")}{" "}
          <button type="button" className="text-action underline" onClick={removeAttachment}>
            {t("pin.discardDraft")}
          </button>
        </p>
      )}
      <ChatAttachments />
      <PinSummary
        write={(words) => {
          onText(text.trim() ? text.trim() + "\n" + words : words);
          field.current?.focus();
        }}
      />
      {flow && !pins?.study && (
        <label
          className="flex cursor-pointer items-center gap-1.5 text-small"
          title={t("out.correctHint")}
        >
          <input
            type="checkbox"
            className="accent-action"
            checked={correct}
            onChange={(e) => {
              setCorrect(e.target.checked);
              field.current?.focus();
            }}
          />
          {t("out.correct")}
        </label>
      )}
      {over > 0 && (
        <span role="alert" className="text-small text-failed">
          {t("quick.tooLong", { n: over })}
        </span>
      )}
      <div className="flex items-end gap-2">
        <textarea
          readOnly={disabled}
          ref={field}
          data-ask
          value={text}
          onChange={(e) => onText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
          rows={2}
          aria-label={t("work.ask", { agent: name })}
          placeholder={
            pins?.targets.length
              ? t("pin.here")
              : flow
                ? t(correct ? "out.correctPlaceholder" : "out.questionPlaceholder")
                : t("work.ask", { agent: name })
          }
          className="min-w-0 flex-1 resize-none overflow-y-auto rounded-md border border-line bg-sheet px-2.5 py-1.5 text-sm"
        />
        <Button
          type="submit"
          variant="primary"
          disabled={disabled || blockedAttachment || !text.trim() || over > 0}
        >
          {t("work.send")}
        </Button>
      </div>
    </form>
  );
}
