/**
 * A team's add-ons (ADR-0053): its catalog and the fleet defaults built from
 * it, one add-on with its files, OCP-version pins and a panel per fleet
 * scope, what the team's New add-on form starts from, and the fleet defaults.
 * Their writes are authoring.ts.
 */

import { api } from "@/lib/api-client";
import { searchString } from "@/lib/day2";
import type { AddonDetail, AddonSummary, AddonTemplate, FleetDefault } from "@/types/day2";
import { DAY2 } from "./catalog";

const teamPath = (team: string) => `${DAY2}/teams/${encodeURIComponent(team)}`;

export const addonsApi = {
  ofTeam: (team: string) => api.get<AddonSummary[]>(`${teamPath(team)}/addons`),
  detail: (team: string, chart: string) => api.get<AddonDetail>(`${teamPath(team)}/addons/${encodeURIComponent(chart)}`),
  /** What the New add-on form of a team starts from. */
  template: (team: string) => api.get<AddonTemplate>(`${teamPath(team)}/addon-template`),
  /** Every `defaults/<scope>/<chart>/` folder, or one team's. */
  fleetDefaults: (team?: string) => api.get<FleetDefault[]>(`${DAY2}/fleet-defaults${searchString({ team })}`),
};
