import { cn } from "@/lib/utils";

const HEALTH_TONE: Record<string, string> = {
  HEALTHY: "bg-status-ready",
  WARNING: "bg-status-warning",
  MAJOR: "bg-status-warning",
  CRITICAL: "bg-status-error",
};

/** A server's server-scan health, as a small dot that says it on hover and to a screen reader. */
export function HealthDot({ health }: { health: string }) {
  return (
    <span
      role="img"
      aria-label={`health ${health}`}
      className={cn("h-1.5 w-1.5 shrink-0 rounded-full", HEALTH_TONE[health] ?? "bg-muted-foreground/50")}
      title={health}
    />
  );
}
