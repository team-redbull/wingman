// ── Change freezes (ADR-0079) ───────────────────────────────────────────────

/** `spec.freeze` in a policy file: times in UTC; an empty scope is the whole platform. */
export interface FreezeSpec {
  reason: string;
  /** Absent: from when its merge request merges. */
  from?: string;
  until: string;
  scope?: { sites: string[]; mces: string[] };
}

export type FreezeState = "upcoming" | "active" | "ended";

/** One freeze, as `GET /api/day1/freezes` answers it. */
export interface Freeze {
  name: string;
  reason: string;
  state: FreezeState;
  /** `from` in its file; `null`: from when its merge request merged. */
  starts: string | null;
  /** `starts`, else when it merged; `null` when not known. */
  started_at: string | null;
  until: string;
  whole_platform: boolean;
  sites: string[];
  /** An admin's: a viewer's answer names no MCE (ADR-0068). */
  mces: string[] | null;
  opened_by: string | null;
  /** When a second admin's approval merged it. */
  approved_at: string | null;
  /** An admin's: a Lift sends it back. */
  last_commit_id: string | null;
}

/** A freeze's merge request waiting for a second admin: a new one, a Lift, or a removal. */
export interface PendingFreeze {
  name: string;
  action: "create" | "update" | "delete" | string;
  requested_by: string;
  iid: number;
  web_url: string;
}

/** `GET /api/day1/freezes`: every signed-in user's read. */
export interface FreezeBoard {
  now: string;
  /** Newest end first. */
  freezes: Freeze[];
  /** An admin's: `null` for a viewer. */
  pending: PendingFreeze[] | null;
}
