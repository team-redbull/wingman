"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { ProblemList } from "@/components/common/problem-list";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useMachineConfigs } from "@/lib/machine-configs";
import { documentOf, EMPTY_FORM, formOf, formProblems, type PolicyForm } from "@/lib/policies";
import { writeErrorTitle } from "@/lib/write-errors";
import type { PolicyStatus } from "@/types";
import { PolicyFields } from "./policy-fields";
import { PolicyPreview } from "./policy-preview";
import { usePolicyPreview, usePolicyWrite } from "./use-policies";

/**
 * New policy, or Edit of one (ADR-0076): a short form per kind and a live
 * preview of what it finds today. Saving opens the merge request another
 * admin approves; nothing changes until it merges. Mount it while open: its
 * state is one edit's.
 */
export function PolicyDialog({ editing, onClose }: { editing: PolicyStatus | null; onClose: () => void }) {
  const [form, setForm] = useState<PolicyForm>(() => (editing?.policy ? formOf(editing.policy) : EMPTY_FORM));
  const catalog = useMachineConfigs();
  const document = documentOf(form);
  const preview = usePolicyPreview(document);
  const write = usePolicyWrite(onClose);
  const problems = formProblems(form);
  const refused = (preview.data?.problems.length ?? 0) > 0 || (!editing && preview.data?.exists === true);
  const canSave = document !== null && !refused && !write.isPending;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave || !document) return;
    write.mutate(
      editing
        ? { action: "update", name: editing.name, lastCommitId: editing.last_commit_id, document }
        : { action: "create", document }
    );
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !write.isPending) onClose(); }}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto" showCloseButton={false} data-testid="policy-dialog">
        <form onSubmit={submit} className="grid gap-5">
          <DialogHeader>
            <DialogTitle>{editing ? `Edit ${editing.name}` : "New policy"}</DialogTitle>
            <DialogDescription>Saving opens a merge request in the day1 repo; another admin approves it.</DialogDescription>
          </DialogHeader>
          <PolicyFields form={form} onChange={setForm} catalog={catalog.data} editing={editing !== null} />
          <PolicyPreview form={form} preview={document ? preview.data : undefined} loading={preview.isFetching} error={document ? preview.error : null} editing={editing !== null} />
          {write.error != null && <ProblemList error={write.error} title={writeErrorTitle(write.error, "The policy was not saved")} />}
          <DialogFooter>
            {problems.length > 0 && form.name && (
              <p className="mr-auto self-center text-xs text-muted-foreground" data-testid="policy-form-problem">{problems[0]}</p>
            )}
            <Button type="button" variant="outline" onClick={onClose} disabled={write.isPending}>Cancel</Button>
            <Button type="submit" disabled={!canSave} data-testid="policy-save">
              {write.isPending && <Loader2 className="animate-spin" aria-hidden />}
              Open MR
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
