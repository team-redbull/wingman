// ── RFC 9457 problems (ADR-0004) ─────────────────────────────────────────────
//
// Both services answer every error with `application/problem+json`. `code` is
// the stable member to match on; `title` and `detail` are for people and may
// change wording. The codes are append-only (wingman_core.web.errors): one
// goes only with the last route that answered it (ADR-0004's 2026-11-24
// amendment).

export type ErrorCode =
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "ALREADY_EXISTS"
  | "REVISION_CONFLICT"
  | "NOT_MERGEABLE"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "GIT_UNAVAILABLE"
  | "GIT_PERMISSION_DENIED"
  | "GIT_REJECTED"
  | "AMBIGUOUS_WRITE"
  | "INTERNAL_ERROR"
  | "SELF_APPROVAL"
  | "FEATURE_DISABLED"
  | "DEPENDENCY_UNAVAILABLE"
  /** 409: neither a Machine of the cluster nor server-scan places the server in it (an uninstall). */
  | "NODE_NOT_IN_CLUSTER"
  /** 409: the orchestrator already runs an uninstall of this server. */
  | "UNINSTALL_ALREADY_RUNNING"
  /** 403: a day2 team has not given Wingman's GitLab account write access to its project (ADR-0043). */
  | "TEAM_READ_ONLY"
  /** 409: the cluster already has an open upgrade run (ADR-0055). */
  | "UPGRADE_ALREADY_RUNNING"
  /** 409: the upgrade run was not waiting for that decision; the detail is the run's own words. */
  | "UPGRADE_DECISION_REFUSED"
  /** 409: the upgrade workflow cannot use the cluster file or its rules for targets. */
  | "UPGRADE_TARGETS_REFUSED"
  /** 409: a named server is already being added, or every slot of the pool is busy (ADR-0057). */
  | "ADD_SERVER_ALREADY_RUNNING"
  /** 409: an update-nodepool run, or an upgrade-cluster run, of the cluster is running (ADR-0062). */
  | "SCALE_ALREADY_RUNNING"
  /** 409: a config file to delete is named by something now; `details.problems` says what (ADR-0077). */
  | "CONFIG_IN_USE"
  /** 423: a change freeze covers the write; `details` name its `policy`, `reason` and `until` (ADR-0079). */
  | "CHANGES_FROZEN"
  /** 503: another network is configured, but its first import has not arrived since day1 started (ADR-0081). */
  | "NETWORK_NOT_IMPORTED";

/** One entry of FastAPI's own request validation (`details.errors`). */
export interface RequestFieldError {
  loc: (string | number)[];
  msg: string;
  type: string;
}

/** One item a day2 bulk install refused: the item and why. */
export interface ProblemItem {
  team?: string;
  chart?: string;
  detail?: string;
  [key: string]: unknown;
}

export interface ProblemDetails {
  /** Every rule a request broke: day1 sends sentences, day2's bulk install one item each. */
  problems?: (string | ProblemItem)[];
  /** FastAPI's request validation: a missing or malformed field. */
  errors?: RequestFieldError[];
  /** day2: the rule a refused write broke. */
  rule?: string;
  /** day2: the ids a bare cluster name matched. */
  candidates?: string[];
  [key: string]: unknown;
}

export interface Problem {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance: string;
  code: ErrorCode;
  request_id: string | null;
  details: ProblemDetails;
}
