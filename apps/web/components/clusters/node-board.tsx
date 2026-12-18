"use client";

import { useState, type ReactNode } from "react";
import type { NodeActions } from "@/components/clusters/node-pools";
import { UninstallNodeDialog, type UninstallTarget } from "@/components/clusters/uninstall-node-dialog";
import { useClusterNodes, type NodesRead } from "@/lib/nodes";
import type { ClusterNodes as Nodes, ServerRecord, WorkflowRun } from "@/types";

/** A run started here and the run the server showed then: until a read shows something else, the start is shown. */
interface Started {
  run: WorkflowRun;
  before: WorkflowRun | null;
}

const sameRun = (a: WorkflowRun | null, b: WorkflowRun | null) =>
  a === b ||
  (a !== null && b !== null && a.workflow_id === b.workflow_id && a.status === b.status && a.phase === b.phase && a.error === b.error);

/**
 * How long a start is shown over a read that does not list it yet: the
 * orchestrator's list may lag a workflow it just started, and a re-run has
 * the same workflow id as the run before it.
 */
const STARTED_GRACE_MS = 60_000;

/** The server's newest run as the page read it, wherever the server is. */
function fetchedRunOf(data: Nodes, serverId: string): WorkflowRun | null {
  for (const pool of data.node_pools) {
    for (const node of pool.nodes) if (node.server?.id === serverId) return node.uninstall;
  }
  return data.unassigned.find((s) => s.id === serverId)?.uninstall ?? null;
}

/** The cluster's nodes as the MCE reports them, and an admin's uninstall of one, shared by everything that lists them. */
export interface NodeBoard {
  read: NodesRead | undefined;
  error: unknown;
  isPending: boolean;
  /** The first read settled (it succeeded or failed once). */
  isFetched: boolean;
  isFetching: boolean;
  refetch: () => unknown;
  actions: NodeActions;
  /** The uninstall confirmation while one is open; mount it once. */
  dialog: ReactNode;
}

/**
 * The Nodepools tab's read of the cluster's nodes (ADR-0038, ADR-0078): an
 * admin's only, as day1 refuses a viewer's. A zone's nodes and the NodePool
 * cards share it, and an uninstall started from either shows on both until
 * a read lists it (the API note's §2). Mount it where the nodes are shown.
 */
export function useNodeBoard(name: string, where: string, { isAdmin, enabled = true }: { isAdmin: boolean; enabled?: boolean }): NodeBoard {
  const [started, setStarted] = useState<Record<string, Started>>({});
  const [uninstalling, setUninstalling] = useState<{ target: UninstallTarget; trigger: HTMLElement } | null>(null);
  const query = useClusterNodes(name, where, { enabled: enabled && isAdmin, watching: Object.keys(started).length > 0 });
  const read = query.data;

  const onStarted = (server: ServerRecord, run: WorkflowRun) => {
    const before = read && !read.off ? fetchedRunOf(read.data, server.id) : null;
    const entry: Started = { run, before };
    setStarted((prev) => ({ ...prev, [server.id]: entry }));
    setTimeout(
      () =>
        setStarted((prev) => {
          if (prev[server.id] !== entry) return prev;
          const next = { ...prev };
          delete next[server.id];
          return next;
        }),
      STARTED_GRACE_MS
    );
  };

  const closeDialog = () => {
    const trigger = uninstalling?.trigger;
    setUninstalling(null);
    // Back to the button that opened it; once a run is shown the button is gone
    requestAnimationFrame(() => {
      if (trigger?.isConnected) trigger.focus();
    });
  };

  const actions: NodeActions = {
    runOf: (serverId, fetched) => {
      const start = serverId ? started[serverId] : undefined;
      return start && sameRun(fetched, start.before) ? start.run : fetched;
    },
    canUninstall: isAdmin && Boolean(read && !read.off && read.data.uninstall.available),
    onUninstall: (target, trigger) => setUninstalling({ target, trigger }),
  };
  const dialog = uninstalling ? (
    <UninstallNodeDialog cluster={name} where={where} target={uninstalling.target} onClose={closeDialog} onStarted={onStarted} />
  ) : null;
  return {
    read,
    error: query.error,
    isPending: query.isPending,
    isFetched: query.isFetched,
    isFetching: query.isFetching,
    refetch: query.refetch,
    actions,
    dialog,
  };
}
