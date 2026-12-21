import { t } from "@/i18n";
import { useExampleText } from "@/i18n/exampleText";
import { numberedOutput } from "./outputRoles";

export function LogicPicker({
  choices,
  goals,
  selected,
  onChange,
}: {
  choices: string[];
  goals?: { output: string; title: string }[];
  selected: string;
  onChange: (value: string | undefined) => void;
}) {
  const word = useExampleText();
  if (!choices.length) return null;
  const label = (name: string) =>
    goals
      ? word(goals.find((g) => g.output === name)?.title ?? name)
      : numberedOutput(choices, name, word(name));
  const title = t(goals ? "logic.goals" : "logic.path");
  return (
    <div
      data-logic-path={selected}
      className="flex min-w-0 items-center gap-3 border-b border-line bg-sheet px-4 text-small"
    >
      <span className="shrink-0 text-muted-foreground">{title}</span>
      {choices.length > 3 || choices.some((x) => word(x).length > 24) ? (
        <select
          aria-label={title}
          value={selected}
          className="my-1 min-w-0 max-w-full truncate rounded border border-line bg-sheet px-2 py-1"
          onChange={(e) => onChange(e.target.value)}
        >
          {!selected && (
            <option value="" disabled>
              —
            </option>
          )}
          {choices.map((name) => (
            <option key={name} value={name}>
              {label(name)}
            </option>
          ))}
        </select>
      ) : (
        <div role="group" aria-label={title} className="flex min-w-0 gap-3 overflow-x-auto">
          {choices.map((name) => (
            <button
              type="button"
              key={name}
              aria-pressed={name === selected}
              onClick={() => {
                if (name !== selected) onChange(name);
              }}
              className="shrink-0 cursor-pointer border-b-2 border-transparent px-1 py-2 hover:text-action aria-pressed:border-action aria-pressed:font-semibold aria-pressed:text-action"
            >
              {label(name)}
            </button>
          ))}
        </div>
      )}
      <label className="ml-auto flex shrink-0 cursor-pointer items-center gap-1.5 text-muted-foreground hover:text-action">
        <input
          type="checkbox"
          checked={!selected}
          onChange={(e) => onChange(e.target.checked ? "" : undefined)}
        />
        {t("logic.allPaths")}
      </label>
    </div>
  );
}
