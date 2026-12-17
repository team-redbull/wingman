/**
 * Inventory Management: day1's typed view (docs/notes/2026-11-13-inventory-management-api.md,
 * ADR-0057). Everyone signed in reads; only admins add. `501 FEATURE_DISABLED`
 * without server-scan.
 */

// ── GET /api/day1/inventory ───────────────────────────────────────────────────

export interface Availability {
  available: boolean;
  /** Why not, when not. */
  detail: string | null;
}

export interface HardwareCount {
  vendor: string | null;
  model: string | null;
  available: number;
  usable: number;
}

/** How a pool's servers are known by name: its InfraEnv's agentLabels (ADR-0057's 3.54.0 amendment). */
export interface PoolNames {
  /** `ocp-<flavor>-<size>-<site>-`, what a pool draw's servers are named; `null` when unknown or the labels name none. */
  server_prefix: string | null;
  /** Why the InfraEnv's agentLabels name no servers, or its zone label is not `az<N>`: the workflow refuses a pool draw into it. */
  label_problems: string[];
}

/** Which zone a pool draws from (ADR-0057's 2026-12-17 amendment). */
export interface PoolZone {
  /** Its `topology.kubernetes.io/zone` agentLabel: a pool draw takes only servers server-scan has in it; `null`: any zone, or unknown. */
  zone: string | null;
  /** Offered free servers its labels name that server-scan has no zone for: a zoned draw never takes them; 0 with no zone. */
  no_zone: number;
}

export interface PoolCount extends PoolNames, PoolZone {
  /** `null`: available servers that no one InfraEnv's labels name, and no lock places. */
  infra_env: string | null;
  /** Agents in the MCE's inventory, in no cluster (server-scan's INSTALLED_TO_INVENTORY). */
  available: number;
  usable: number;
  hardware: HardwareCount[];
  /** Servers in no MCE that a pool draw could pick today (server-scan's view, in its zone when it has one); `null` when their names are unknown. */
  ready: number | null;
  /** Servers in no MCE, offered, that a pool draw never picks: unhealthy or unreachable; `null` when their names are unknown. */
  needs_fix: number | null;
  /** `available` + `ready` + `needs_fix`: what the pool reaches once every one is fixed and installed. */
  total: number;
  /** Its used Agents' servers, by name (ADR-0057's 3.55.0 amendment): herzi retires them; never available or in `total`. */
  used: string[];
  /** What herzi marked on its InfraEnv; all off when it said nothing (or the row has no InfraEnv). */
  herzi: HerziMarks;
}

/** herzi's marks on an InfraEnv (herzi v2.0.1): `herzi.redbull.io/ignore`, `/paused`, `/blocked-until`, `/state`. */
export interface HerziMarks {
  /** herzi orders nothing and counts no supply here; it still labels and retires the pool's used servers. */
  ignored: boolean;
  /** herzi orders nothing, and removes none of the pool's used Agents (it still labels them). */
  paused: boolean;
  /** An order in flight or unclear: herzi orders nothing more until then. */
  blocked_until: string | null;
  /** Its last order found no hardware, and it has not recovered since. */
  no_hardware_since: string | null;
}

/** An agent nodepool of the MCE's cluster files that does not exclude every used-Agent key (ADR-0065). */
export interface UnguardedNodepool {
  cluster: string;
  /** Its NodePool's name, as the MCE shows it. */
  nodepool: string;
  infra_envs: string[];
  /** The keys it does not exclude. */
  missing: string[];
  /** `upgradeType: Replace`: its cluster's merge request leaves it out (every node would be replaced). */
  replace: boolean;
}

/** The Agent label keys that mark a used Agent here: `DAY1_EXCLUDED_AGENT_LABELS`, else herzi's label. */
export interface UsedLabels {
  keys: string[];
  source: "setting" | "herzi";
}

export interface MceInventory {
  site: string;
  mce: string;
  /** `false`: server-scan names no server on it, so its counts are unknown, not 0. */
  known: boolean;
  servers: number;
  in_clusters: number;
  available: number;
  usable: number;
  pools: PoolCount[];
  infra_envs: string[];
  /** Why the MCE's own InfraEnv list is unknown (live status off, or its hub unreadable). */
  infra_envs_error: string | null;
  /** `mce`: the MCE's own list. `day1`: the InfraEnvs its day1 cluster files name. */
  infra_envs_from: "mce" | "day1";
  /** Its pools' ready and needs-fix servers, a server named for two pools counted once. */
  ready: number;
  needs_fix: number;
  total: number;
  /** Its used Agents, herzi's to retire; `null` when not read (live status off, or `used_error`). */
  used: number | null;
  used_error: string | null;
  /** Its cluster files' agent nodepools that do not exclude every used-Agent key. */
  unguarded: UnguardedNodepool[];
}

export interface InventoryOverview {
  mces: MceInventory[];
  add_servers: Availability;
  runs: Availability;
  used_labels: UsedLabels;
}

// ── GET .../infra-envs/{infra_env}/candidates ─────────────────────────────────

/** server-scan's lock (its reservation) while held. */
export interface ServerLock {
  holder: string;
  mce: string | null;
  infra_env: string | null;
  expires_at: string | null;
}

export interface Candidate {
  id: string;
  name: string;
  vendor: string | null;
  model: string | null;
  health: string;
  lock: ServerLock | null;
  offered: boolean;
  /** Why a named install would fail on it: locked, in maintenance, contested. */
  why_not: string | null;
  /** Offered and healthy: a pool draw could pick it. Offered and not ready: it needs a fix. */
  ready: boolean;
  /** Why a pool draw would not pick it, from server-scan's row (`health CRITICAL`, `BMC unreachable`). */
  health_problems: string[];
  /** The tier a named install of it asks (its own); `null`: none takes it (not offered, a BMC unreachable, a health unknown). */
  max_health: MaxHealth | null;
}

/** A pool's free servers: those its draw takes (named by its agentLabels, in its zone), or every free one (`server_prefix` `null`). */
export interface Candidates extends PoolNames, PoolZone {
  mce: string;
  infra_env: string;
  candidates: Candidate[];
}

// ── GET /api/day1/inventory/runs ──────────────────────────────────────────────

/** `named`: a person's. `pool`: herzi's or a person's; nothing tells which. */
export type RunOrigin = "named" | "pool";

export interface InventoryRun {
  workflow_id: string;
  status: string;
  started_at: string | null;
  closed_at: string | null;
  mce: string | null;
  infra_env: string | null;
  slot: number | null;
  server_name: string | null;
  origin: RunOrigin | null;
  /** The workflow's own word, passed through. */
  phase: string | null;
  error: string | null;
  /** The workflow's `allowed_unhealthy`, each `check: observed`: the tier below HEALTHY its `max_health` accepted (or what the retired `allow_unhealthy` waived). */
  health_checks_waived: string[];
}

export interface InventoryRuns {
  runs: InventoryRun[];
}

// ── POST .../add-servers ──────────────────────────────────────────────────────

/** server-scan's health tiers, best first: the workflow's `max_health` accepts its own and every better one. */
export const HEALTH_TIERS = ["HEALTHY", "WARNING", "MAJOR", "CRITICAL"] as const;
export type MaxHealth = (typeof HEALTH_TIERS)[number];

/** A `max_health` below `HEALTHY`: the only ones a start sends (`HEALTHY` is the default). */
export type BelowHealthy = Exclude<MaxHealth, "HEALTHY">;

/**
 * Let the pool pick `count`, or install these servers. `max_health` accepts
 * that server-scan tier for either: a pool draw's runs take the best tier
 * they find, named servers are taken when within it.
 */
export type AddServersRequest = { count: number; max_health?: BelowHealthy } | { server_names: string[]; max_health?: BelowHealthy };

export interface StartedRun {
  workflow_id: string;
  /** `started`, `already_running` or `failed`: the orchestrator's word. */
  status: string;
  server_name: string | null;
  slot: number | null;
  error: string | null;
}

export interface AddServersResult {
  started: number;
  already_running: number;
  failed: number;
  runs: StartedRun[];
}
