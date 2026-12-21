import type { ReactNode } from "react";
import { ReferenceChoice } from "@/components/ReferenceChoice";
import { t } from "@/i18n";

export function LoupeActions({
  reference,
  children = null,
}: {

  reference?: { datasetId: string; imageId: string; resultId: string };

  children?: ReactNode;
}) {

  if (!reference && !children) return null;
  return (
    <section className="flex flex-col gap-2 border-b border-line px-4.5 py-3">
      <h2 className="m-0 text-heading">{t("loupe.actions")}</h2>
      {children}
      {reference && (
        <div className="flex flex-wrap gap-2">
          <ReferenceChoice {...reference} />
        </div>
      )}
    </section>
  );
}
