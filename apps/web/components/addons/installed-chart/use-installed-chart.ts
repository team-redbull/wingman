"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { day2Api } from "@/lib/api/day2";
import { isRevisionConflict, problemOf } from "@/lib/day2";
import { sameValues, type Values } from "@/lib/values";
import { inheritedRevision } from "@/components/addons/version-field";
import { useValuesPreview } from "@/components/addons/use-values-preview";
import type { OpenedChanges } from "@/components/addons/change-result";
import type { InstalledChart, UpdateBody } from "@/types/day2";
import type { DestinationRef } from "./installed-chart-card";
import { plannedFiles } from "./model";

/** The edit's starting point: the file's content and the commit it was read at (ADR-0006). */
interface EditSession {
  commitId: string | null;
  baseline: Values;
}

/**
 * An installed chart's card state: the values and revision being edited
 * against the commit the edit started from, the service's preview of them,
 * the files the update writes, and the update and removal MRs.
 */
export function useInstalledChart({
  chart,
  destination,
  onOpened,
  reloadChart,
}: {
  chart: InstalledChart;
  destination: DestinationRef;
  onOpened: (changes: OpenedChanges) => void;
  reloadChart: () => Promise<InstalledChart | undefined>;
}) {
  const fleetDefault = chart.source === "fleet-default";
  const [expanded, setExpanded] = useState(false);
  const [session, setSession] = useState<EditSession>({
    commitId: chart.last_commit_id,
    baseline: chart.override_values,
  });
  const [draft, setDraft] = useState<Values>(chart.override_values);
  const [version, setVersion] = useState<string | null>(null);
  const [emergencyPin, setEmergencyPin] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [writeError, setWriteError] = useState<unknown>(null);

  const valuesEdited = !sameValues(draft, session.baseline);
  // Follow the listing while nothing is edited; an edit keeps the commit it started from.
  if (chart.last_commit_id !== session.commitId && !valuesEdited && version === null) {
    setSession({ commitId: chart.last_commit_id, baseline: chart.override_values });
    setDraft(chart.override_values);
  }

  function restart(latest: InstalledChart | undefined) {
    const next = latest ?? chart;
    setSession({ commitId: next.last_commit_id, baseline: next.override_values });
    setDraft(next.override_values);
    setVersion(null);
    setEmergencyPin(false);
  }

  const preview = useValuesPreview({
    clusterId: destination.id,
    team: chart.team,
    chart: chart.name,
    version: version !== null && version !== chart.version ? version : undefined,
    draft,
    baseline: session.baseline,
    enabled: expanded,
  });
  const data = preview.data;
  const ownDeployLayer = data?.deploy.layers.find((l) => l.role === "cluster");
  const inherited = data ? inheritedRevision(data.deploy.layers) : chart.version;
  const chosenVersion = version ?? chart.version;
  const versionChanged = version !== null && version !== chart.version;
  const pinBlocked = versionChanged && version !== inherited && !emergencyPin;
  const canSubmit = (valuesEdited || versionChanged) && !pinBlocked;
  const overrideExists = data?.layers.find((l) => l.path === chart.override_path)?.exists ?? true;

  const planned = plannedFiles({
    overridePath: chart.override_path,
    fleetDefault,
    draft,
    baseline: session.baseline,
    valuesEdited,
    overrideExists,
    versionChanged,
    version,
    inherited,
    ownDeployLayer,
  });

  /**
   * A refused write. If the file moved on since the edit started (a 409, or
   * a newer commit in the listing), reload it: the guard did its job
   * (ADR-0006) and the edit has to be redone on the new content.
   */
  async function onWriteError(error: unknown) {
    const problem = problemOf(error);
    const latest = await reloadChart();
    const moved = latest !== undefined && latest.last_commit_id !== session.commitId;
    if (isRevisionConflict(problem) || moved) {
      toast.error(`${chart.override_path} changed since you opened it. Reloaded the latest version: redo your edit on it.`, {
        duration: 10_000,
      });
      restart(latest);
      setReviewOpen(false);
      setRemoveOpen(false);
      return;
    }
    setWriteError(error);
  }

  const update = useMutation({
    mutationFn: () => {
      const body: UpdateBody = {
        override_values: draft,
        last_commit_id: session.commitId,
        ...(versionChanged ? { version: chosenVersion, emergency_pin: version !== inherited } : {}),
        ...(message.trim() ? { message: message.trim() } : {}),
      };
      return day2Api.destinations.update(destination.id, chart.team, chart.name, body);
    },
    onMutate: () => setWriteError(null),
    onSuccess: (mr) => {
      onOpened({ verb: "Update", results: [mr], failed: [] });
      setReviewOpen(false);
      setMessage("");
      restart(chart);
    },
    onError: onWriteError,
  });

  const remove = useMutation({
    mutationFn: () =>
      day2Api.destinations.remove(destination.id, chart.team, chart.name, session.commitId),
    onMutate: () => setWriteError(null),
    onSuccess: (mr) => {
      onOpened({ verb: "Remove", results: [mr], failed: [] });
      setRemoveOpen(false);
    },
    onError: onWriteError,
  });

  return {
    fleetDefault, expanded, setExpanded, session, draft, setDraft, version, setVersion, emergencyPin, setEmergencyPin,
    reviewOpen, setReviewOpen, removeOpen, setRemoveOpen, message, setMessage, writeError, setWriteError,
    restart, preview, data, inherited, chosenVersion, versionChanged, valuesEdited, pinBlocked, canSubmit, planned, update, remove,
  };
}

export type InstalledChartState = ReturnType<typeof useInstalledChart>;
