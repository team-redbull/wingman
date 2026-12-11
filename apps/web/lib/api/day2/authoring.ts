/**
 * day2's authoring writes (ADR-0043, ADR-0053): a new add-on, Edit add-on, a
 * fleet default made or edited, one destination's or env's values file of
 * it, an OCP-version pin added, changed or removed (ADR-0043's 2026-11-25
 * amendment), and the add-on's installs on specific MCEs.
 *
 * Each is a write with a dry run: `preview` sends the body with
 * `?dry_run=true` (every check, nothing opened, the plan back), `open` the
 * same body for real, with what the reviewer confirmed. The review between
 * the two is components/addons/authoring-flow.tsx. Never retried (ADR-0006).
 */

import { api } from "@/lib/api-client";
import type {
  AddPinBody,
  AuthoringChange,
  AuthoringPlan,
  ChangePinBody,
  CreateAddonBody,
  DestinationValuesBody,
  FleetScope,
  MakeDefaultBody,
  MceInstalls,
  MceInstallsBody,
  RemovePinBody,
  UpdateFleetDefaultBody,
  UpdateTeamDefaultBody,
} from "@/types/day2";
import { DAY2, addonPath } from "./catalog";

/** A write previewed first: the dry run answers `Plan`, the write itself `Result`. */
export interface DryRunWrite<B, Plan, Result> {
  preview: (body: B) => Promise<Plan>;
  open: (body: B) => Promise<Result>;
}

/** An authoring write: its plan for review, then the merge request. */
export type AuthoringCall<B> = DryRunWrite<B, AuthoringPlan, AuthoringChange>;

type Method = "post" | "put" | "delete";

function send<T>(method: Method, path: string, body: unknown): Promise<T> {
  if (method === "post") return api.post<T>(path, body);
  if (method === "put") return api.put<T>(path, body);
  return api.del<T>(path, body);
}

function dryRunWrite<B, Plan, Result>(method: Method, path: string): DryRunWrite<B, Plan, Result> {
  return {
    preview: (body) => send<Plan>(method, `${path}?dry_run=true`, body),
    open: (body) => send<Result>(method, path, body),
  };
}

const authoring = <B>(method: Method, path: string): AuthoringCall<B> => dryRunWrite(method, path);

const defaultPath = (team: string, chart: string, scope: FleetScope) =>
  `${addonPath(team, chart)}/defaults/${encodeURIComponent(scope)}`;
const pinPath = (team: string, chart: string, version: string) =>
  `${addonPath(team, chart)}/ocp-versions/${encodeURIComponent(version)}`;

export const authoringApi = {
  /** A new add-on in the team's catalog. */
  createAddon: (team: string) => authoring<CreateAddonBody>("post", `${DAY2}/addons/${encodeURIComponent(team)}`),
  /** Edit add-on: its deploy config, Sig values and OCP-version pins (the API's team default). */
  editAddon: (team: string, chart: string) => authoring<UpdateTeamDefaultBody>("put", addonPath(team, chart)),
  makeDefault: (team: string, chart: string, scope: FleetScope) =>
    authoring<MakeDefaultBody>("post", defaultPath(team, chart, scope)),
  editDefault: (team: string, chart: string, scope: FleetScope) =>
    authoring<UpdateFleetDefaultBody>("put", defaultPath(team, chart, scope)),
  /** One destination's `values-<name>.yaml` of a fleet default. */
  destinationValues: (team: string, chart: string, scope: FleetScope, cluster: string) =>
    authoring<DestinationValuesBody>(
      "put",
      `${defaultPath(team, chart, scope)}/destinations/${encodeURIComponent(cluster)}/values`
    ),
  /** One env's `values-<env>.yaml` of a fleet default. */
  envValues: (team: string, chart: string, scope: FleetScope, env: string) =>
    authoring<DestinationValuesBody>("put", `${defaultPath(team, chart, scope)}/envs/${encodeURIComponent(env)}/values`),
  addPin: (team: string, chart: string) => authoring<AddPinBody>("post", `${addonPath(team, chart)}/ocp-versions`),
  changePin: (team: string, chart: string, version: string) =>
    authoring<ChangePinBody>("put", pinPath(team, chart, version)),
  /** A DELETE with a JSON body: every file of the pin goes. */
  removePin: (team: string, chart: string, version: string) =>
    authoring<RemovePinBody>("delete", pinPath(team, chart, version)),
  /** The add-on on specific MCEs, one install MR per MCE (ADR-0053's amendment). */
  mceInstalls: (team: string, chart: string): DryRunWrite<MceInstallsBody, MceInstalls, MceInstalls> =>
    dryRunWrite("post", `${addonPath(team, chart)}/mce-installs`),
};
