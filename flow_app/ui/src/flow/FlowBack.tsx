import { useEffect } from "react";
import { ArrowLeft } from "lucide-react";
import { t } from "@/i18n";

export function ownsFlowKeys(event: KeyboardEvent) {
  return (
    !event.defaultPrevented &&
    !event.isComposing &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !(event.target as HTMLElement | null)?.closest(
      "input, textarea, select, [contenteditable='true'], [role='separator']",
    ) &&
    !document.querySelector("[role='menu'],[role='dialog'],[data-image-picker]")
  );
}

export function FlowBack({
  onClose,
  label,
  onEscape = onClose,
}: {
  onClose: () => void;
  label?: string;

  onEscape?: () => void;
}) {
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.repeat || !ownsFlowKeys(event)) return;
      event.preventDefault();
      onEscape();
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, [onEscape]);
  return (
    <button
      type="button"
      data-flow-back
      aria-keyshortcuts="Escape"
      onClick={onClose}
      title={t("flow.below.backTitle")}
      className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border border-line bg-sheet px-2.5 py-1 text-small font-medium text-action hover:border-action"
    >
      <ArrowLeft size={15} />
      {label ?? t("flow.below.back")}
    </button>
  );
}
