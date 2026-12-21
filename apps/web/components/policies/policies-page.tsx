"use client";

import { useState } from "react";
import { Plus, Scale } from "lucide-react";
import { EmptyState } from "@/components/common/empty-state";
import { FreezesSection } from "@/components/freezes/freezes-section";
import { FrozenHint } from "@/components/freezes/frozen-hint";
import { useFrozen } from "@/components/freezes/use-freezes";
import { ProblemList } from "@/components/common/problem-list";
import { ReviewDialog } from "@/components/common/review-dialog";
import { PageHeader } from "@/components/infrastructure/page-parts";
import { PLATFORM, readOnlyBlock, type WriteBlock } from "@/lib/freezes";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useShownNetwork } from "@/stores/network-store";
import type { PolicyStatus } from "@/types";
import { PolicyCard } from "./policy-card";
import { PolicyDialog } from "./policy-dialog";
import { usePolicies, usePolicyWrite } from "./use-policies";

/** One kind's policies under its heading; nothing when there are none. */
function Group({ title, policies, onEdit, onRemove, onRetire, held }: {
  title: string;
  policies: PolicyStatus[];
  onEdit: (p: PolicyStatus) => void;
  onRemove: (p: PolicyStatus) => void;
  onRetire: (p: PolicyStatus) => void;
  held: WriteBlock | null;
}) {
  if (policies.length === 0) return null;
  return (
    <section className="grid gap-2" aria-label={title}>
      <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{title}</h2>
      <ul className="grid gap-2">
        {policies.map((p) => (
          <PolicyCard key={p.name} status={p} onEdit={() => onEdit(p)} onRemove={() => onRemove(p)} onRetire={() => onRetire(p)} held={held} />
        ))}
      </ul>
    </section>
  );
}

/** Remove a policy: one merge request, confirmed first. */
function RemoveDialog({ policy, onClose }: { policy: PolicyStatus; onClose: () => void }) {
  const write = usePolicyWrite(onClose);
  return (
    <ReviewDialog
      open
      onOpenChange={(open) => { if (!open && !write.isPending) onClose(); }}
      title={`Remove ${policy.name}?`}
      description="Opens a merge request that deletes its file; once merged, what it limited or replaced is no longer checked."
      onConfirm={() => write.mutate({ action: "remove", name: policy.name, lastCommitId: policy.last_commit_id })}
      isPending={write.isPending}
      confirmLabel="Open MR"
      confirmVariant="destructive"
    >
      {write.error != null && <ProblemList error={write.error} title="The policy was not removed" />}
    </ReviewDialog>
  );
}

/** Retire a done replacement (ADR-0077): one merge request deleting its old config and the policy. */
function RetireDialog({ policy, onClose }: { policy: PolicyStatus; onClose: () => void }) {
  const write = usePolicyWrite(onClose);
  const files = [...(policy.retirement?.files ?? []), `policies/${policy.name}.yaml`];
  return (
    <ReviewDialog
      open
      onOpenChange={(open) => { if (!open && !write.isPending) onClose(); }}
      title={`Retire ${policy.name}?`}
      description="Nothing uses what it replaces any more. Opens one merge request that deletes these files; another admin approves it."
      onConfirm={() => write.mutate({ action: "retire", name: policy.name, lastCommitId: policy.last_commit_id })}
      isPending={write.isPending}
      confirmLabel="Open MR"
      confirmVariant="destructive"
    >
      <ul className="grid gap-1 rounded-lg border bg-muted/30 px-3.5 py-3 font-mono text-[12px]" data-testid="retire-files">
        {files.map((f) => <li key={f}>{f}</li>)}
      </ul>
      {write.error != null && <ProblemList error={write.error} title="The policy was not retired" className="mt-3" />}
    </ReviewDialog>
  );
}

function Body({ onEdit, onRemove, onRetire }: {
  onEdit: (p: PolicyStatus) => void;
  onRemove: (p: PolicyStatus) => void;
  onRetire: (p: PolicyStatus) => void;
}) {
  const policies = usePolicies();
  // Another network's policies are shown read-only (ADR-0081)
  const shown = useShownNetwork();
  if (policies.isLoading) {
    return (
      <div className="grid gap-2" aria-busy="true" data-testid="policies-loading">
        <Skeleton className="h-16 w-full rounded-xl" />
        <Skeleton className="h-16 w-full rounded-xl" />
      </div>
    );
  }
  if (policies.error) return <ProblemList error={policies.error} title="The policies could not be read from the day1 repo" />;
  const all = policies.data ?? [];
  const actions = { onEdit, onRemove, onRetire, held: shown ? readOnlyBlock(shown) : null };
  if (all.length === 0) {
    return (
      <EmptyState
        icon={Scale}
        bordered
        title="No policies"
        description="A policy is policies/<name>.yaml in the day1 repo: a limit that blocks growth, or a machine config replaced by another."
        data-testid="policies-empty"
      />
    );
  }
  return (
    <div className="grid gap-6">
      <FreezesSection />
      <Group title="Limits" policies={all.filter((p) => p.kind === "limit")} {...actions} />
      <Group title="Replacements" policies={all.filter((p) => p.kind === "replace")} {...actions} />
      <Group title="Not loaded" policies={all.filter((p) => p.kind === null)} {...actions} />
    </div>
  );
}

/**
 * Policies (ADR-0076), in the Infrastructure workspace: the platform's rules
 * no flavor owns, each a file in the day1 repo. A limit blocks growth and
 * keeps what is already over; a replacement reaches new clusters at once and
 * existing ones with a change that rolls their nodes. New policy, Edit and
 * Remove each open a merge request another admin approves. The change
 * freezes (ADR-0079) are listed first.
 */
export function PoliciesPage() {
  const [editing, setEditing] = useState<PolicyStatus | "new" | null>(null);
  const [removing, setRemoving] = useState<PolicyStatus | null>(null);
  const [retiring, setRetiring] = useState<PolicyStatus | null>(null);
  // A limit or a replacement is the platform's: only a whole-platform freeze holds it (ADR-0079)
  const frozen = useFrozen(PLATFORM);
  return (
    <TooltipProvider delay={300}>
      <div className="p-4 sm:p-6 lg:p-8 max-w-5xl mx-auto space-y-6 animate-in fade-in duration-300">
        <PageHeader title="Policies" subtitle="Limits that block growth, and configs a cluster swaps with its next change that rolls its nodes.">
          <FrozenHint freeze={frozen}>
            <Button onClick={() => setEditing("new")} disabled={frozen !== null} data-testid="policy-new">
              <Plus aria-hidden />
              New policy
            </Button>
          </FrozenHint>
        </PageHeader>
        <Body onEdit={setEditing} onRemove={setRemoving} onRetire={setRetiring} />
        {editing !== null && <PolicyDialog editing={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
        {removing && <RemoveDialog policy={removing} onClose={() => setRemoving(null)} />}
        {retiring && <RetireDialog policy={retiring} onClose={() => setRetiring(null)} />}
      </div>
    </TooltipProvider>
  );
}
