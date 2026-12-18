"use client";

import { useState } from "react";
import { Plus, Scale } from "lucide-react";
import { EmptyState } from "@/components/common/empty-state";
import { ProblemList } from "@/components/common/problem-list";
import { ReviewDialog } from "@/components/common/review-dialog";
import { PageHeader } from "@/components/infrastructure/page-parts";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { PolicyStatus } from "@/types";
import { PolicyCard } from "./policy-card";
import { PolicyDialog } from "./policy-dialog";
import { usePolicies, usePolicyWrite } from "./use-policies";

/** One kind's policies under its heading; nothing when there are none. */
function Group({ title, policies, onEdit, onRemove }: {
  title: string;
  policies: PolicyStatus[];
  onEdit: (p: PolicyStatus) => void;
  onRemove: (p: PolicyStatus) => void;
}) {
  if (policies.length === 0) return null;
  return (
    <section className="grid gap-2" aria-label={title}>
      <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{title}</h2>
      <ul className="grid gap-2">
        {policies.map((p) => <PolicyCard key={p.name} status={p} onEdit={() => onEdit(p)} onRemove={() => onRemove(p)} />)}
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

function Body({ onEdit, onRemove }: { onEdit: (p: PolicyStatus) => void; onRemove: (p: PolicyStatus) => void }) {
  const policies = usePolicies();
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
      <Group title="Limits" policies={all.filter((p) => p.kind === "limit")} onEdit={onEdit} onRemove={onRemove} />
      <Group title="Replacements" policies={all.filter((p) => p.kind === "replace")} onEdit={onEdit} onRemove={onRemove} />
      <Group title="Not loaded" policies={all.filter((p) => p.kind === null)} onEdit={onEdit} onRemove={onRemove} />
    </div>
  );
}

/**
 * Policies (ADR-0076), in the Infrastructure workspace: the platform's rules
 * no flavor owns, each a file in the day1 repo. A limit blocks growth and
 * keeps what is already over; a replacement reaches new clusters at once and
 * existing ones with a change that rolls their nodes. New policy, Edit and
 * Remove each open a merge request another admin approves.
 */
export function PoliciesPage() {
  const [editing, setEditing] = useState<PolicyStatus | "new" | null>(null);
  const [removing, setRemoving] = useState<PolicyStatus | null>(null);
  return (
    <TooltipProvider delay={300}>
      <div className="p-4 sm:p-6 lg:p-8 max-w-5xl mx-auto space-y-6 animate-in fade-in duration-300">
        <PageHeader title="Policies" subtitle="Limits that block growth, and configs a cluster swaps with its next change that rolls its nodes.">
          <Button onClick={() => setEditing("new")} data-testid="policy-new">
            <Plus aria-hidden />
            New policy
          </Button>
        </PageHeader>
        <Body onEdit={setEditing} onRemove={setRemoving} />
        {editing !== null && <PolicyDialog editing={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
        {removing && <RemoveDialog policy={removing} onClose={() => setRemoving(null)} />}
      </div>
    </TooltipProvider>
  );
}
