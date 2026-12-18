// ── Configs (ADR-0077): every machine config, network template and tuning profile, and what uses it ──

/** What a config file is: a static file of `mc-files/`, a network template, a shared tuning profile, a cluster's own. */
export type ConfigKind = "machine-config" | "network-template" | "tuning-profile" | "tuning-variant";

/** `orphaned`: a tuning variant whose cluster has no file, and that nothing names (left by a deleted cluster). */
export type ConfigState = "used" | "unused" | "orphaned";

/** An open merge request in the day1 or specs project. */
export interface ConfigMergeRequest {
  repo: "day1" | "specs";
  iid: number;
  title: string;
  web_url: string;
}

/** Everything that names a config: all empty, it is unused. */
export interface ConfigUsedBy {
  /** `nodepools` empty: the file names it as a whole (its `mcFiles`, or a file that does not parse). */
  clusters: { name: string; site: string; mce: string; nodepools: string[] }[];
  /** The latest version, then the older ones clusters are still on. */
  flavors: { name: string; versions: string[] }[];
  /** Open day1 and specs MRs that add a line naming it. */
  merge_requests: ConfigMergeRequest[];
  /** Replacement policies whose `to` it is. */
  policies: string[];
  /** The nodepool defaults name it: never unused. */
  defaults: boolean;
}

/** The commit that last changed a file. */
export interface ConfigLastChange {
  short_id: string;
  title: string;
  author: string;
  /** ISO 8601, UTC. */
  at: string;
  web_url: string;
}

/** `GET /api/day1/configs`: one config file. */
export interface ConfigItem {
  kind: ConfigKind;
  /** The config's name; a network template's hardware type; a profile's name. */
  name: string;
  /** A tuning variant's cluster. */
  cluster: string | null;
  path: string;
  state: ConfigState;
  used_by: ConfigUsedBy;
  /** Replacement policies whose `from` it is. */
  replaced_by: string[];
  /** An open MR that deletes it: Delete is not offered again. */
  deleting: ConfigMergeRequest | null;
  last_change: ConfigLastChange | null;
}

export interface ConfigList {
  configs: ConfigItem[];
  /** Sent back with a delete: it guards the file (ADR-0006). */
  last_commit_id: string | null;
}
