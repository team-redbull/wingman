import type { ReactNode } from "react";

/** One part of an MCE's page: its title, how many it holds, what it offers, then its rows. */
export function Section({ title, count, action, children, testId }: { title: string; count?: ReactNode; action?: ReactNode; children: ReactNode; testId: string }) {
  return (
    <section aria-label={title} data-testid={testId} className="min-w-0 overflow-hidden rounded-xl border bg-card shadow-sm">
      <header className="flex min-h-13 flex-wrap items-center gap-x-2 gap-y-1 border-b px-4 py-2">
        <h2 className="text-sm font-semibold">{title}</h2>
        {count !== undefined && <span className="text-xs tabular-nums text-muted-foreground">{count}</span>}
        {action && <div className="ml-auto">{action}</div>}
      </header>
      {children}
    </section>
  );
}
