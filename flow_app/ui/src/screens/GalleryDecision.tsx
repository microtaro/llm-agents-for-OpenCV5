import type { AgentKey, GalleryItem, Proposal } from "@/api/types";
import { type Band, DecidedBand, DecisionBand } from "./DecisionBand";

export function GalleryBands({
  datasetId,
  band,
  decided,
  talking,
  onTalk,
  items,
}: {
  datasetId: string;
  band: Band;

  decided: Proposal | null;
  talking: AgentKey;
  onTalk: (agent: AgentKey) => void;
  items: GalleryItem[];
}) {
  return (
    <>
      {decided && (
        <DecidedBand
          datasetId={datasetId}
          proposal={decided}
          talking={talking}
          onTalk={onTalk}
          className="mx-5 mt-3"
        />
      )}
      <DecisionBand
        datasetId={datasetId}
        band={band}
        talking={talking}
        onTalk={onTalk}
        nameOf={(id) => items.find((i) => i.image.id === id)?.image.name}
        className="mx-5 mt-3"
      />
    </>
  );
}
