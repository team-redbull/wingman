import { Info } from "lucide-react";
import { legacyReplicasText, type LegacyReplicas } from "./model";

/**
 * A flavor saved before 3.75.0 that still sets its nodepools' replicas (a
 * preset, a lock, a ratio): a flavor no longer does (ADR-0040's 2026-12-03
 * amendment). Says what it sets, that a create takes it only as each zone's
 * starting number, and that the next save drops it.
 */
export function LegacyReplicasNote({ legacy }: { legacy: LegacyReplicas }) {
  return (
    <p
      role="note"
      className="flex items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2.5 text-xs text-muted-foreground"
      data-testid="legacy-replicas"
    >
      <Info className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
      <span>
        <span className="font-medium text-foreground">This flavor still sets replicas</span> from before 3.75.0:{" "}
        {legacyReplicasText(legacy)}. A flavor no longer does: each cluster sets its replicas per zone at create, starting
        from these. Saving drops them.
      </span>
    </p>
  );
}
