import { t } from "@/i18n";

export function refusalParts(text: string) {
  const [first, ...rest] = text.split(/\r?\n/);
  const message = first?.replace(/^[^:\r\n]+\.py:\w+: \w+: (.+)$/u, "$1");
  return {
    reason: message || first || text,
    details: message !== first ? text : rest.join("\n"),
  };
}

export function Refusal({ text, picture = false }: { text: string; picture?: boolean }) {
  const { reason, details } = refusalParts(text);
  return (
    <div className={picture ? "text-body text-slate-100" : "text-small text-failed"}>
      {!picture && <p className="m-0">{t("flow.side.stopped")}</p>}
      <p className="m-0 [overflow-wrap:anywhere]">{reason}</p>
      {details && (
        <details key={text} className="mt-2">
          <summary
            className={
              picture ? "cursor-pointer text-sky-200" : "cursor-pointer text-muted-foreground"
            }
          >
            {t("flow.side.trace")}
          </summary>
          <pre className="mt-2 text-left text-tiny break-all whitespace-pre-wrap">{details}</pre>
        </details>
      )}
    </div>
  );
}
