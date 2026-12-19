"use client";

import { useCallback, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, AlertTriangle, ArrowLeft, X } from "lucide-react";
import jsYaml from "js-yaml";
import { isApiError } from "@/lib/api-client";
import { day1Api, day1Keys } from "@/lib/api/day1";
import { buttonVariants } from "@/components/ui/button";
import { ReviewDialog } from "@/components/common/review-dialog";
import { ProblemList } from "@/components/common/problem-list";
import { useFrozen } from "@/components/freezes/use-freezes";
import { frozenHint, PLATFORM as WHOLE_PLATFORM } from "@/lib/freezes";
import { configProblems } from "@/components/machine-configs/config-list-editor";
import { asNewFile, computeLineDiff } from "@/lib/diff";
import { defaultConfigs, useMachineConfigs } from "@/lib/machine-configs";
import { useTuningProfiles } from "@/lib/tuning-profiles";
import { MIRROR_INPUTS, mirrorIssues } from "@/lib/image-mirrors";
import { toastMrOpened } from "@/lib/mr-toast";
import { editVersionProblem, specNameProblem, specVersionProblem } from "@/lib/specs";
import type { ClusterSpec, SpecDetail, TemplateField } from "@/types";
import { AddonsSection } from "./addons-section";
import { BasicsSection } from "./basics-section";
import { fieldId } from "./controls";
import { EditorNav } from "./editor-nav";
import { EditorSection } from "./editor-section";
import {
  CONFIGS_RULE,
  OWNERS,
  PLATFORM,
  buildDocument,
  configsMode,
  draftFromSpec,
  draftIssues,
  legacyReplicas,
  lockNotEnforced,
  nodepoolCount,
  nodepoolPath,
  nodepoolValues,
  otherPoolInputs,
  otherTopInputs,
  pathLabel,
  removeLock,
  setLocked,
  setTopValue,
  storedForm,
  strayLocks,
  valueLines,
  type FlavorDraft,
} from "./model";
import { NodepoolDisclosureContext } from "./nodepool-frame";
import { NodepoolsSection } from "./nodepools-section";
import { isCollapsible, problemCounts, SECTIONS, SUMMARIES, type SectionId } from "./parts";
import { routeProblems } from "./problem-routing";
import { reveal, useActiveSection } from "./reveal";
import { ReviewSection } from "./review-section";
import { SaveProblems } from "./save-problems";
import { tuningFields, tuningIssues } from "./tuning-model";
import { nameIssues } from "./pool-names";
import { SUFFIX_INPUT } from "@/lib/nodepool-names";
import { useDisclosure } from "./use-disclosure";

const dump = (spec: ClusterSpec) => jsYaml.dump(storedForm(spec), { lineWidth: 120, quotingType: '"', noRefs: true });

/**
 * The flavor editor (`docs/ideas/flavors-v2.md`, "The flavor page"): one
 * page in four parts, basics, nodepools, add-ons and review. Every value is
 * a preset or locked; machine configs come from the catalogue, prefilled
 * from the nodepool defaults; the review shows the flavor file a save
 * proposes and, for a saved flavor, the cluster file day1 renders from it.
 * A save opens an MR; day1's problems are shown at their fields.
 */
// eslint-disable-next-line max-lines-per-function, complexity -- size baseline (ADR-0056)
export function FlavorEditor({
  spec: given,
  initial: start,
  onReload,
}: {
  /** The flavor being edited, as read; absent for a new one. */
  spec?: SpecDetail;
  initial: FlavorDraft;
  /** Read the flavor again and start over from it (after a 409). */
  onReload?: () => void;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  // The read this edit started from: its document is the base and its commit
  // the write's guard, whatever a later read of the flavor says.
  const [spec] = useState(given);
  const [initial] = useState(start);
  const isNew = !spec;
  const [draft, setDraft] = useState<FlavorDraft>(initial);
  const update = useCallback((change: (d: FlavorDraft) => FlavorDraft) => setDraft(change), []);
  const [attempted, setAttempted] = useState(false);
  // A flavor is the platform's: only a whole-platform change freeze holds its save (ADR-0079)
  const frozen = useFrozen(WHOLE_PLATFORM);
  const [reviewOpen, setReviewOpen] = useState(false);
  const active = useActiveSection();
  const disclosure = useDisclosure(spec?.metadata.name ?? null, draft.keys);

  const { data: catalog, isLoading: catalogLoading, error: catalogError } = useMachineConfigs();
  const defaults = useMemo(() => defaultConfigs(catalog), [catalog]);
  const { data: tuning } = useTuningProfiles();
  const { data: schema, error: schemaError } = useQuery<TemplateField[]>({
    queryKey: day1Keys.specs.templateSchema,
    queryFn: day1Api.specs.templateSchema,
    staleTime: 300_000,
  });
  const { data: sharedTemplate = "" } = useQuery<string>({
    queryKey: day1Keys.specs.sharedTemplate,
    queryFn: day1Api.specs.sharedTemplate,
    staleTime: 300_000,
    enabled: isNew,
  });
  const template = spec?.spec.day1.template ?? sharedTemplate;

  const document = useMemo(() => buildDocument(draft, spec ?? null), [draft, spec]);
  const yaml = useMemo(() => dump(document), [document]);
  // The saved side as stored, so the diff shows the replicas a save drops (ADR-0040's 2026-12-03 amendment)
  const savedYaml = useMemo(
    () => (spec ? dump(buildDocument(draftFromSpec(spec, { asStored: true }), spec, { asStored: true })) : ""),
    [spec]
  );
  const legacy = useMemo(() => legacyReplicas(spec), [spec]);
  const diff = useMemo(() => (spec ? computeLineDiff(savedYaml, yaml) : asNewFile(yaml)), [spec, savedYaml, yaml]);
  const lines = useMemo(() => valueLines(draft), [draft]);
  const otherTop = useMemo(() => otherTopInputs(schema ?? [], draft.values), [schema, draft.values]);

  const issues = useMemo(
    () => [
      ...draftIssues(draft, catalog, {
        name: isNew ? specNameProblem : undefined,
        // An edit needs a new version: each cluster is measured against the one it is on (ADR-0044)
        version: spec ? (v) => editVersionProblem(v, spec.metadata.version) : specVersionProblem,
      }),
      ...tuningIssues(draft, tuning),
      ...mirrorIssues(draft.values),
      ...nameIssues(draft),
    ],
    [draft, catalog, tuning, isNew, spec]
  );

  // Day1's 422 problems, each at its field (§1: every problem starts with its path)
  const fields = useMemo(() => {
    const list = ["metadata.version", "metadata.description", ...OWNERS.map((o) => o.path), PLATFORM, ...MIRROR_INPUTS, ...otherTop.map((i) => i.name)];
    if (isNew) list.push("metadata.name");
    list.push(...(configsMode(draft) === "rule" ? [CONFIGS_RULE] : []), ...tuningFields(draft));
    for (let i = 0; i < nodepoolCount(draft); i++) {
      list.push(nodepoolPath(i, "configs"), nodepoolPath(i, "node_labels"), nodepoolPath(i, "scale_down_policy"), nodepoolPath(i, SUFFIX_INPUT));
      for (const input of otherPoolInputs(schema ?? [], nodepoolValues(draft, i))) list.push(nodepoolPath(i, input.name));
    }
    return list;
  }, [draft, schema, otherTop, isNew]);

  const save = useMutation({
    // An update is guarded by the commit the flavor was read at; a stale one is a 409 (ADR-0006)
    mutationFn: () => (isNew ? day1Api.specs.create(document) : day1Api.specs.update(spec.metadata.name, spec.last_commit_id, document)),
    onSuccess: (mr) => {
      setReviewOpen(false);
      queryClient.invalidateQueries({ queryKey: day1Keys.specs.all });
      if (isNew) {
        toastMrOpened(mr, router.push, "Flavor MR");
        router.push("/specs");
      } else {
        toastMrOpened(mr, router.push, "Update MR");
        router.push(`/specs/${encodeURIComponent(spec.metadata.name)}`);
      }
    },
    onError: (error) => {
      setReviewOpen(false);
      // A refusal's problems are shown at their fields: open the parts and nodepools they are in
      if (isApiError(error, "VALIDATION_ERROR")) disclosure.openAt(routeProblems(error.messages(), fields).routed.map((r) => r.field));
      requestAnimationFrame(() => reveal("flavor-problems"));
    },
  });

  const refused = isApiError(save.error, "VALIDATION_ERROR") ? save.error : null;
  const server = useMemo(
    () => (refused ? routeProblems(refused.messages(), fields) : { routed: [], unmatched: [] }),
    [refused, fields]
  );
  const rawServer = useMemo(() => (refused ? refused.problems : []), [refused]);

  const problemsAt = useCallback(
    (path: string, { deeper = false }: { deeper?: boolean } = {}) => [
      ...issues.filter((i) => i.path === path && i.entry === undefined).map((i) => i.message),
      ...server.routed
        .filter((r) => r.field === path && (deeper || r.path === path))
        .map((r) => {
          if (r.path === path) return r.message;
          const rel = r.path.slice(path.length);
          const entry = /^\[(\d+)\]$/.exec(rel);
          return entry && path.endsWith(".configs") ? `Config ${Number(entry[1]) + 1}: ${r.message}` : `${rel}: ${r.message}`;
        }),
    ],
    [issues, server]
  );
  const configProblemsAt = useCallback((path: string) => configProblems(rawServer, path), [rawServer]);
  // A saved lock that breaks a rule is not enforced at create (`enforced_locks`); its field says so
  const notEnforced = useCallback((path: string) => lockNotEnforced(spec, path), [spec]);

  const counts = useMemo(() => {
    // The name and version rules show once something was typed or a save was tried
    const shown = issues.filter((i) => !i.path.startsWith("metadata.") || attempted || (i.path === "metadata.name" ? draft.name : draft.version));
    return problemCounts([...shown.map((i) => i.path), ...server.routed.map((r) => r.field)]);
  }, [issues, server, attempted, draft.name, draft.version]);

  /** Go to a problem's field, opening the part and the nodepool it is in. */
  const revealAt = (path: string) => {
    disclosure.openAt([path]);
    requestAnimationFrame(() => reveal(fieldId(path)));
  };
  const goToPart = (id: SectionId) => {
    if (isCollapsible(id)) disclosure.setOpen(id, true);
    requestAnimationFrame(() => reveal(id));
  };
  const setAll = (open: boolean) => {
    disclosure.setAll(open);
    // Collapsed, the parts are an overview: show it from the first
    if (!open) requestAnimationFrame(() => reveal(SECTIONS[0].id, false));
  };

  const handleReview = () => {
    setAttempted(true);
    if (issues.length > 0) {
      revealAt(issues[0].path);
      return;
    }
    save.reset();
    setReviewOpen(true);
  };

  /** A part of the page; Basics, Nodepools and Add-ons collapse to one line. */
  const part = (index: number, body: ReactNode) => {
    const section = SECTIONS[index];
    const id = section.id;
    const collapsible = isCollapsible(id)
      ? { open: disclosure.isOpen(id), onOpenChange: (open: boolean) => disclosure.setOpen(id, open), summary: SUMMARIES[id](draft) }
      : {};
    return (
      <EditorSection key={id} section={section} step={index + 1} count={counts.sections[id]} {...collapsible}>
        {body}
      </EditorSection>
    );
  };
  const pools = { isOpen: disclosure.isPoolOpen, setOpen: disclosure.setPoolOpen, problems: (i: number) => counts.pools[i] ?? 0 };

  const stray = strayLocks(draft);
  const warnings = spec?.warnings ?? [];
  const backHref = spec ? `/specs/${encodeURIComponent(spec.metadata.name)}` : "/specs";
  const title = isNew ? "New Flavor" : "Edit Flavor";

  return (
    <div className="mx-auto max-w-5xl px-4 pb-24 sm:px-6 lg:px-8">
      <div className="flex items-center gap-3 pb-5 pt-6">
        <Link href={backHref} className={buttonVariants({ variant: "ghost", size: "icon" })} aria-label={isNew ? "Back to flavors" : "Back to the flavor"}>
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold leading-tight tracking-[-0.02em]">{title}</h1>
          <p className="mt-0.5 truncate text-sm text-muted-foreground">
            {isNew ? (
              "A flavor presets or locks what a cluster is created with."
            ) : (
              <>
                Editing <span className="font-medium text-foreground">{spec.metadata.name}</span> · saved as v{spec.metadata.version}
              </>
            )}
          </p>
        </div>
      </div>

      <EditorNav
        active={active}
        counts={counts.sections}
        onPart={goToPart}
        anyCollapsed={disclosure.anyCollapsed}
        onAll={setAll}
        backHref={backHref}
        isNew={isNew}
        onReview={handleReview}
        pending={save.isPending}
      />

      <div className="space-y-12 pt-6">
        {(warnings.length > 0 || stray.length > 0 || save.error || (attempted && issues.length > 0) || catalogError || schemaError) && (
          <div id="flavor-problems" className="scroll-mt-28 space-y-3">
            {(warnings.length > 0 || stray.length > 0) && (
              <div role="status" data-testid="flavor-warnings" className="rounded-xl border border-status-warning/30 bg-status-warning/10 px-4 py-3 text-sm text-status-warning-fg">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                  <div className="min-w-0 space-y-2">
                    {warnings.length > 0 && (
                      <div>
                        <p className="font-medium">This flavor breaks rules a save checks. It still works, but saving it unchanged would be refused:</p>
                        <ul className="mt-1 list-disc space-y-0.5 pl-4">
                          {warnings.map((w) => (
                            <li key={w} className="break-words">{w}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {stray.length > 0 && (
                      <div>
                        <p className="font-medium">Locks this page cannot show (not lockable, or on a nodepool the flavor does not have):</p>
                        <ul className="mt-1 flex flex-wrap gap-1.5">
                          {stray.map((path) => (
                            <li key={path} className="inline-flex items-center gap-1 rounded-md border border-status-warning/30 bg-background/60 py-0.5 pl-2 pr-0.5 font-mono text-xs">
                              {path}
                              <button
                                type="button"
                                className="rounded p-0.5 hover:bg-status-warning/20"
                                aria-label={`Remove the lock on ${path}`}
                                onClick={() => update((d) => removeLock(d, path))}
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {save.error && <SaveProblems error={save.error} unmatched={server.unmatched} routed={server.routed.length} name={document.metadata.name} onReload={onReload} />}

            {attempted && issues.length > 0 && !save.error && (
              <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
                <div className="flex items-start gap-2">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                  <div className="min-w-0">
                    <p className="font-medium">
                      Fix {issues.length === 1 ? "this" : `these ${issues.length}`} before saving
                    </p>
                    <ul className="mt-1 space-y-0.5">
                      {issues.map((issue, i) => (
                        <li key={`${issue.path}-${i}`}>
                          <button type="button" className="text-left underline-offset-2 hover:underline" onClick={() => revealAt(issue.path)}>
                            <span className="font-medium">{issue.path.startsWith("metadata.") ? issue.path.slice(9).replace(/^\w/, (c) => c.toUpperCase()) : pathLabel(issue.path)}</span>
                            : {issue.message}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            )}

            {catalogError && <ProblemList error={catalogError} title="The machine-config catalogue could not be read: configs are not checked, and new nodepools start empty" />}
            {schemaError && <ProblemList error={schemaError} title="The cluster template's inputs could not be read: the other template inputs are not shown" />}
          </div>
        )}

        {part(
          0,
          <BasicsSection
            draft={draft}
            isNew={isNew}
            problems={problemsAt}
            showNameProblems={attempted}
            otherInputs={otherTop}
            notEnforced={notEnforced}
            onName={(name) => update((d) => ({ ...d, name }))}
            onVersion={(version) => update((d) => ({ ...d, version }))}
            onDescription={(description) => update((d) => ({ ...d, description }))}
            onValue={(key, value) => update((d) => setTopValue(d, key, value))}
            onLocked={(path, locked) => update((d) => setLocked(d, path, locked))}
          />
        )}
        {part(
          1,
          <NodepoolDisclosureContext value={pools}>
            <NodepoolsSection
              draft={draft}
              update={update}
              catalog={catalog}
              catalogLoading={catalogLoading}
              defaults={defaults}
              schema={schema ?? []}
              problems={problemsAt}
              configProblems={configProblemsAt}
              notEnforced={notEnforced}
              legacy={legacy}
            />
          </NodepoolDisclosureContext>
        )}
        {part(2, <AddonsSection addons={draft.addons} onChange={(addons) => update((d) => ({ ...d, addons }))} />)}
        {part(3, <ReviewSection draft={draft} name={document.metadata.name} yaml={yaml} saved={spec ?? null} schema={schema} template={template} lines={lines} />)}
      </div>

      <ReviewDialog
        open={reviewOpen}
        onOpenChange={setReviewOpen}
        size="lg"
        title={isNew ? `Review: create flavor "${document.metadata.name}"` : `Review: update flavor "${document.metadata.name}"`}
        description={
          isNew
            ? "The flavor below is proposed as a new file in the specs repo, in a merge request another admin approves."
            : diff
              ? "The changed lines are highlighted. The change is proposed in a merge request another admin approves."
              : "Nothing changed."
        }
        diff={diff || undefined}
        onConfirm={() => save.mutate()}
        isPending={save.isPending}
        confirmLabel={isNew ? "Confirm — Create Flavor MR" : "Confirm — Update Flavor MR"}
        confirmDisabled={!diff || frozen !== null}
      >
        {!diff && <p className="py-4 text-center text-sm italic text-muted-foreground">Nothing changed.</p>}
        {frozen && <p className="mt-3 rounded-lg bg-red-600/10 px-3 py-2 text-sm text-red-700 dark:text-red-300" data-testid="flavor-frozen">{frozenHint(frozen)}</p>}
      </ReviewDialog>
    </div>
  );
}
