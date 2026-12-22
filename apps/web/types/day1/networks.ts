// ── Other networks (ADR-0081) ───────────────────────────────────────────────

/** One other network this Wingman imports, and how its last import went. */
export interface NetworkImport {
  network: string;
  /** How it arrives: over the bridge (`thanos`), from its page (`direct`), or a file carried over by hand (since 3.92.0). */
  mode?: "thanos" | "direct" | "file";
  /** A copy is held: the network can be shown. */
  imported: boolean;
  /** The last run succeeded. */
  ok: boolean;
  /** No success for longer than the stale setting, or never. */
  stale: boolean;
  /** The last run's failure; a viewer's names no detail. */
  error: string | null;
  last_run_at: string | null;
  last_success_at: string | null;
  /** When the other network built the copy held. */
  generated_at: string | null;
  /** What the copy holds that the caller may see. */
  clusters: number;
  flavors: number;
  policies: number;
}

/** `GET /api/day1/networks`: every signed-in user's read. */
export interface NetworkBoard {
  /** This install's `NETWORK_NAME`; `null` when it has none. */
  network: string | null;
  /** What this network's new names put before the site (`f`: `ocp4-prod-web-fsite1-a`); usually none. */
  site_prefix?: string;
  /** Each configured import, in the configured order; `[]` when none is. */
  imports: NetworkImport[];
}
