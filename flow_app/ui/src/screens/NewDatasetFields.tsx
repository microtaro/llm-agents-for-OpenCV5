import { t } from "@/i18n";

const FIELD = "min-w-0 flex-1 rounded-md border border-line bg-surface px-2 py-1.5";

export function NewDatasetFields({
  purpose,
  name,
  onPurpose,
  onName,
}: {
  purpose: string;
  name: string;
  onPurpose: (value: string) => void;
  onName: (value: string) => void;
}) {
  const over = Array.from(purpose.trim()).length - 200;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      { }
      <label className="flex min-w-0 flex-[1_1_16rem] items-center gap-1.5">
        {t("create.name")}
        <span className="text-xs text-muted-foreground">{t("common.required")}</span>
        <input
          required
          value={name}
          maxLength={100}
          onChange={(e) => onName(e.target.value)}
          className={FIELD}
        />
      </label>
      <label className="flex min-w-0 flex-[1_1_16rem] items-center gap-1.5">
        {t("task.optional")}
        <textarea
          rows={1}
          value={purpose}
          aria-invalid={over > 0}
          onChange={(e) => onPurpose(e.target.value)}
          className={FIELD}
        />
      </label>
      {over > 0 && (
        <span role="alert" className="basis-full text-small text-failed">
          {t("create.purpose.over", { n: over })}
        </span>
      )}
    </div>
  );
}

export function Missing({ items }: { items: string[] }) {
  if (!items.length) return null;
  return (
    <span className="mr-auto text-body text-muted-foreground">
      {t("create.missing", { items: items.join(t("box.plan.separator")) })}
    </span>
  );
}
