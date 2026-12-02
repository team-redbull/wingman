// ── Sites and MCEs (read-only, ADR-0018; admins only, ADR-0067) ─────────────

/** A Customer MCE hosts tenants' clusters; a seed, one zone's KV clusters (ADR-0067). */
export type MceKind = "mce" | "seed";

/** An MCE-level folder of the day1 repo: `GET /api/day1/mces`, an admin's read. */
export interface Mce {
  name: string;
  site: string;
  /** day1 always sends it; a row without one is read as a Customer MCE. */
  kind?: MceKind;
  env: string | null;
  letter: string | null;
  /** A seed's availability zone; `null` for a Customer MCE. */
  zone?: string | null;
  follows_convention: boolean;
  naming_problems: string[];
  /** The MCE's values.yaml mastertag: the create form's OCP version default, when the MCE offers it. */
  default_mastertag: string | null;
  hub_version: string | null;
  /** The cluster files in its `hostedClusters/`: a seed's are its KV clusters. */
  cluster_count: number;
  /** Files in hostedClusters/ that break the MCE's ApplicationSet. */
  stray_files: string[];
  problems: string[];
}

/** `GET /api/day1/mces/{mce}/openshift-versions` (ADR-0034). */
export interface OpenShiftVersions {
  mce: string;
  /** The upgrade ladder's releases in the minors the MCE can host, newest first, bare (`4.20.44`). */
  versions: string[];
  /** Why `versions` is short or empty: a missing or broken file under the day1 repo's `upgrade/`. */
  problems: string[];
}

/** Where day1 read a node type: the MCE's InfraEnvs live, or inferred from the day1 repo (ADR-0072, 2026-12-02). */
export type NodeTypeSource = "hub" | "day1";

/** One zone of a node type on an MCE: the InfraEnv that serves it (ADR-0072). */
export interface NodeTypeZone {
  /** The InfraEnv's `topology.kubernetes.io/zone` label, else its name's zone; `null`: unnamed. */
  zone: string | null;
  infra_env: string;
  /** Seen on the MCE's hub; `false` when inferred from the day1 repo (`<node type>-<zone>`). */
  confirmed: boolean;
}

/** `GET /api/day1/mces/{mce}/node-types`: a node type (`r760-mtl`), InfraEnvs that differ only by zone. */
export interface NodeType {
  name: string;
  /** In zone order. */
  zones: NodeTypeZone[];
  source: NodeTypeSource;
}

/** A zone of an MCE's site: whether its hub serves it, and what shows it (`seed …`, `DAY1_DEFAULT_ZONES`, …). */
export interface MceZone {
  zone: string;
  confirmed: boolean;
  seen_in: string[];
}

/** `GET /api/day1/mces/{mce}/zones`: the zones a node type is spread over on the MCE, and why the hub was not read. */
export interface MceZones {
  mce: string;
  site: string | null;
  source: NodeTypeSource;
  /** Why the MCE was not read: live status is off, or its hub failed; `null` when it was. */
  unread: "status-off" | "hub-unreadable" | null;
  detail: string | null;
  zones: MceZone[];
}

/** `GET /api/day1/node-types`: a node type some Customer MCE has, and which (the flavor editor's suggestions). */
export interface FleetNodeType {
  name: string;
  mces: string[];
  /** Seen on an MCE's hub; `false` when only the day1 repo's cluster files name it. */
  confirmed: boolean;
}
