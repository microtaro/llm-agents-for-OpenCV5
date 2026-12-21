import { Check, RotateCw } from "lucide-react";

export function ChooseRing({
  chosen,
  label,
  use,
  done,
  onChoose,
  inline = false,
}: {
  chosen: boolean;
  label: string;

  use: boolean;

  done: boolean;
  onChoose: (on: boolean) => void;

  inline?: boolean;
}) {
  const ring = (
    <button
      type="button"
      role="checkbox"
      aria-checked={chosen}
      aria-label={label}
      title={label}
      onPointerDown={(event) => event.stopPropagation()}
      onPointerUp={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        onChoose(!chosen);
      }}

      className={`grid size-6 shrink-0 cursor-pointer place-items-center rounded-full border-2 ${
        inline
          ? chosen
            ? use
              ? "border-annotated"
              : "border-action"
            : "border-ink"
          : "border-white shadow-[0_0_0_1px_rgb(0_0_0/0.55)]"
      } ${
        chosen
          ? `text-white ${use ? "bg-annotated" : "bg-action"}`
          : done
            ? `${inline ? "bg-transparent" : "bg-overlay"} text-ink`
            : "bg-transparent"
      }`}
    >
      {done ? (
        <RotateCw className="size-3.5" strokeWidth={2.5} aria-hidden />
      ) : (
        chosen && <Check className="size-4" strokeWidth={3} aria-hidden />
      )}
    </button>
  );

  return inline ? ring : <div className="absolute top-1.5 left-1.5 z-10">{ring}</div>;
}
