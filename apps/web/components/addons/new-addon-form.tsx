"use client";

import { useState } from "react";
import { day2Api } from "@/lib/api/day2";
import { DEFAULT_SYNC } from "@/lib/day2";
import { parseIgnoreDifferences, type Values } from "@/lib/values";
import { buttonVariants } from "@/components/ui/button";
import { ProblemList } from "@/components/common/problem-list";
import { AuthoringReview } from "@/components/addons/authoring/authoring-review";
import { useAuthoringWrite } from "@/components/addons/authoring/use-authoring-write";
import {
  CHART_NAME,
  IgnoreDifferencesField,
  REPO_URL,
  ScopeChoice,
  TemplateSkeleton,
  TextField,
  useAddonTemplate,
} from "@/components/addons/authoring-fields";
import { WriteError } from "@/components/addons/file-preview";
import { SyncOptionsControl } from "@/components/addons/sync-options";
import { ReadOnlyNote } from "@/components/addons/team-access";
import { ValuesLevels } from "@/components/addons/values-levels";
import { YamlValuesField } from "@/components/addons/yaml-values-field";
import { NewAddonPins } from "@/components/addons/ocp-pins/new-addon-pins";
import { draftsProblem, pinBody, type PinRow } from "@/components/addons/ocp-pins/model";
import type { AuthoringChange, CreateAddonBody, FleetScope, SyncSettings } from "@/types/day2";

function Section({ title, description, children }: { title: string; description?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-xl border bg-card p-4 shadow-sm sm:p-5" aria-label={title}>
      <div>
        <h2 className="text-sm font-semibold">{title}</h2>
        {description && <div className="mt-0.5 text-xs text-muted-foreground">{description}</div>}
      </div>
      {children}
    </section>
  );
}

/** Where the chart address comes from: only a suggestion (ADR-0060). */
function ChartAddressHint({ team }: { team: string }) {
  return (
    <>
      A team&apos;s charts sit in <code>&lt;team&gt;/helm-charts</code> on Wingman&apos;s GitLab, here <code>{team}/helm-charts</code>, so the
      address follows the name until you edit it. It can be changed to any chart repo.
    </>
  );
}

/**
 * A new add-on in a team's catalog (ADR-0043, ADR-0053):
 * `operators/<name>/<name>.yaml` and its Sig values, `values.yaml`, in one MR, optionally a
 * fleet default and OCP-version pins in the same MR. It starts from the team's own files
 * (`GET /teams/{team}/addon-template`). The preview lists every cluster that
 * already has a chart of that name in its own folder and changes; they are
 * confirmed before the MR opens, against the previewed plan's digest.
 */
// eslint-disable-next-line complexity -- size baseline (ADR-0056)
export function NewAddonForm({
  team,
  existing,
  readOnlyReason,
  showReason = true,
  onCancel,
  onOpened,
}: {
  team: string;
  /** The team's add-on names, which a new one cannot take. */
  existing: readonly string[];
  /** Why the team's writes are off: the form cannot be previewed. */
  readOnlyReason: string | null;
  /** Show the reason (false while the teams list loads). */
  showReason?: boolean;
  onCancel: () => void;
  onOpened: (change: AuthoringChange) => void;
}) {
  const template = useAddonTemplate(team);
  const data = template.data;
  const [name, setName] = useState("");
  const [repourl, setRepourl] = useState<string | null>(null);
  const [revision, setRevision] = useState("");
  const [path, setPath] = useState("");
  const [namespace, setNamespace] = useState<string | null>(null);
  const [sync, setSync] = useState<SyncSettings | null>(null);
  const [ignoreText, setIgnoreText] = useState("");
  const [values, setValues] = useState<Values | null>({});
  const [scope, setScope] = useState<FleetScope | null>(null);
  const [defaultValues, setDefaultValues] = useState<Values | null>({});
  const [pins, setPins] = useState<PinRow[]>([]);
  const write = useAuthoringWrite<CreateAddonBody>({
    call: day2Api.authoring.createAddon(team),
    onOpened,
  });

  const chart = name.trim();
  // Pre-filled while untouched: the chart in the team's charts group (ADR-0060) and the name as namespace.
  const repo = repourl ?? (data && chart ? `${data.repourl_prefix}${chart}.git` : "");
  const ns = namespace ?? chart;
  const syncValue = sync ?? data?.sync ?? DEFAULT_SYNC;
  const ignore = parseIgnoreDifferences(ignoreText);

  const blocker = readOnlyReason
    ? showReason
      ? "This team is read-only in Wingman"
      : "Reading the team's write access"
    : !data
      ? "Loading what the team's add-ons use"
      : !chart
        ? "Give the add-on a name"
        : !CHART_NAME.test(chart)
          ? "The name must be lowercase letters, digits and '-' (it becomes part of Application names)"
          : existing.includes(chart)
            ? `${team} has ${chart} already`
            : !REPO_URL.test(repo.trim())
              ? "Give the chart repo URL (http or https)"
              : !ignore.ok
                ? "Fix the ignoreDifferences YAML"
                : values === null || (scope !== null && defaultValues === null)
                  ? "Fix the values YAML"
                  : draftsProblem(pins);

  function body(): CreateAddonBody {
    const trimmedPath = path.trim();
    return {
      name: chart,
      repourl: repo.trim(),
      target_revision: revision.trim() || null,
      path: trimmedPath && trimmedPath !== "." ? trimmedPath : null,
      project_namespace: ns.trim() || null,
      sync: syncValue,
      ignore_differences: ignore.ok ? ignore.value : null,
      values: values ?? {},
      default_scope: scope,
      default_values: scope ? (defaultValues ?? {}) : {},
      // Sent only when there are pins: a create without them is the same body as before.
      ...(pins.length > 0 && { ocp_versions: pins.map(pinBody) }),
      confirm_changes: [],
      message: null,
    };
  }

  if (template.error && !data) {
    return <ProblemList error={template.error} title={`What a new add-on in ${team} starts from could not be loaded`} />;
  }
  if (!data) return <TemplateSkeleton />;

  return (
    <div className="space-y-5" data-testid="new-addon-form">
      {readOnlyReason && showReason && <ReadOnlyNote reason={readOnlyReason} />}
      <Section
        title="Deploy config"
        description={
          <>
            <code>operators/{chart || "<name>"}/{chart || "<name>"}.yaml</code>: where the chart comes from and how ArgoCD syncs it.
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField
            label="Name"
            value={name}
            onChange={setName}
            placeholder="podinfo"
            help="The chart folder, operators/<name>/: lowercase letters, digits and '-'."
          />
          <TextField
            label="Project namespace"
            value={ns}
            onChange={setNamespace}
            placeholder="namespace"
            help="Where the chart is deployed on each cluster. Empty: none is set."
          />
        </div>
        <TextField
          label="Chart repo URL (repourl)"
          type="url"
          value={repo}
          onChange={setRepourl}
          placeholder={`${data.repourl_prefix}<name>.git`}
          hint={<ChartAddressHint team={team} />}
          help={
            <>
              Written as lowercase <code>repourl</code>, the only spelling the platform reads.
            </>
          }
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField
            label="Revision (targetRevision)"
            value={revision}
            onChange={setRevision}
            placeholder="HEAD"
            help="A branch of the chart repo. Empty: HEAD, the repo's default branch."
          />
          <TextField label="Path" value={path} onChange={setPath} placeholder="." help="The chart's folder in its repo. Empty: the root." />
        </div>
        <SyncOptionsControl value={syncValue} onChange={setSync} known={data.known_sync_options} hint={data.sync_source} />
        <IgnoreDifferencesField path={`operators/${chart || "<name>"}/${chart || "<name>"}.yaml`} text={ignoreText} onTextChange={setIgnoreText} />
      </Section>

      <Section title="Sig values" description={<ValuesLevels current="Sig values" />}>
        <YamlValuesField label="Sig values" path={`operators/${chart || "<name>"}/values.yaml`} initial={{}} onChange={setValues} />
      </Section>

      <Section
        title="OCP-version pins"
        description="Optional: a chart revision and values for every destination at exactly one OpenShift version, in the same merge request. Edit them later from the add-on's page."
      >
        <NewAddonPins team={team} chart={chart} rows={pins} onChange={setPins} />
      </Section>

      <Section
        title="Fleet default"
        description="Also deploy it to every destination of one kind the team's repo has a folder for, in the same merge request. Manage it later from the add-on's page."
      >
        <ScopeChoice scopes={data.scopes} value={scope} onChange={setScope} allowNone name="Also make it a default for" />
        {scope && (
          <YamlValuesField
            label="Fleet default values"
            path={`defaults/${scope}/${chart || "<name>"}/values.yaml`}
            initial={{}}
            onChange={setDefaultValues}
            placeholder="# Empty: the Sig values apply on every destination."
          />
        )}
      </Section>

      <WriteError error={write.previewError} />
      <div className="flex flex-wrap items-center justify-end gap-2">
        <button type="button" onClick={onCancel} className={buttonVariants({ variant: "outline" })}>
          Cancel
        </button>
        <button
          type="button"
          onClick={() => write.preview(body())}
          disabled={Boolean(blocker) || write.previewing}
          title={blocker ?? undefined}
          className={buttonVariants()}
        >
          {write.previewing ? "Checking…" : "Preview changes"}
        </button>
      </div>
      <AuthoringReview write={write} title={`New add-on ${chart} in ${team}`} />
    </div>
  );
}
