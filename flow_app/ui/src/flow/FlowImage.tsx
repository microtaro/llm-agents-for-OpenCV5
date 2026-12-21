import { useEffect, useState, type ComponentProps } from "react";
import { t } from "@/i18n";

type Props = Omit<ComponentProps<"img">, "src" | "onError"> & { src: string; optional?: boolean };

export function FlowImage(props: Props) {
  return <ImageAttempt key={props.src} {...props} />;
}

function ImageAttempt({ src, optional, ...props }: Props) {
  const [state, setState] = useState<"first" | "waiting" | "retry" | "failed">("first");
  useEffect(() => {
    if (state !== "waiting") return;
    const timer = window.setTimeout(() => setState("retry"), 240);
    return () => window.clearTimeout(timer);
  }, [state]);
  if (optional && (state === "failed" || state === "waiting")) return null;
  if (state === "failed" || state === "waiting") {
    return (
      <span
        role="status"
        className="absolute inset-0 grid place-items-center bg-[#192233] px-2 text-center text-small text-white"
      >
        {state === "failed" ? t("out.loadFailed") : t("flow.loading")}
      </span>
    );
  }
  const url = state === "first" ? src : src + (src.includes("?") ? "&" : "?") + "retry=1";
  return (
    <img {...props} src={url} onError={() => setState(state === "first" ? "waiting" : "failed")} />
  );
}
