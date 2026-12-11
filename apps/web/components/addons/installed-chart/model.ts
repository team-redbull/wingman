/** The pure logic of an installed chart's card: the files its update writes. */

import { toYaml, type Values } from "@/lib/values";
import type { PlannedFile } from "@/components/addons/file-preview";
import type { ValueLayer } from "@/types/day2";

/** What an update changes: the edited values file, and the revision in the cluster's own deploy layer. */
export interface ChartEdit {
  /** The file Wingman writes for the chart (`override_path`). */
  overridePath: string;
  /** A fleet default's per-cluster file: emptied, it is deleted. */
  fleetDefault: boolean;
  draft: Values;
  baseline: Values;
  valuesEdited: boolean;
  /** The values file exists today (assumed until the preview says). */
  overrideExists: boolean;
  versionChanged: boolean;
  /** The revision chosen, or `null` for the chart's own. */
  version: string | null;
  /** The revision the layers below give. */
  inherited: string;
  /** The cluster's own deploy layer, from the preview. */
  ownDeployLayer: ValueLayer | undefined;
}

/**
 * The files an update writes, as the review shows them: the values file
 * (created, deleted when a fleet default's is emptied, else updated), and the
 * deploy layer with `targetRevision` set, or dropped when the revision is the
 * inherited one (the layer itself goes when nothing else is left in it).
 */
export function plannedFiles(edit: ChartEdit): PlannedFile[] {
  const planned: PlannedFile[] = [];
  if (edit.valuesEdited) {
    const after = toYaml(edit.draft);
    planned.push(
      !edit.overrideExists
        ? { action: "create", path: edit.overridePath, after }
        : edit.fleetDefault && after === ""
          ? { action: "delete", path: edit.overridePath }
          : { action: "update", path: edit.overridePath, before: toYaml(edit.baseline), after },
    );
  }
  const ownDeployLayer = edit.ownDeployLayer;
  if (edit.versionChanged && ownDeployLayer) {
    const doc: Values = { ...ownDeployLayer.values };
    if (edit.version === edit.inherited) delete doc.targetRevision;
    else doc.targetRevision = edit.version;
    planned.push(
      !ownDeployLayer.exists
        ? { action: "create", path: ownDeployLayer.path, after: toYaml(doc) }
        : Object.keys(doc).length === 0
          ? { action: "delete", path: ownDeployLayer.path }
          : { action: "update", path: ownDeployLayer.path, before: toYaml(ownDeployLayer.values), after: toYaml(doc) },
    );
  }
  return planned;
}
