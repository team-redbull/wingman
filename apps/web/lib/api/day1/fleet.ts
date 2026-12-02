/**
 * What the platform has, as day1 reads it: sites and MCEs (read-only in
 * Wingman), an MCE's InfraEnvs, node types (ADR-0072) and OpenShift versions (ADR-0034), MCE
 * placement for a new cluster (ADR-0050), the machine configs a nodepool can
 * name (ADR-0027), its tuning profiles (ADR-0061), Quick Links (ADR-0052) and
 * the systems beside Wingman that Infrastructure's sidebar links to (ADR-0066).
 */

import { api } from "@/lib/api-client";
import type { PlacementQuery } from "@/lib/placement";
import type {
  FleetNodeType, MachineConfigs, Mce, MceZones, NodeType, OpenShiftVersions, Placement, Platforms, QuickLinks, ServerSupply,
  TuningProfiles,
} from "@/types";

const mcePath = (mce: string) => `/api/day1/mces/${encodeURIComponent(mce)}`;

/**
 * `/api/day1/placement?...` for `query`; empty parameters are left out, each
 * need is one `need`. With no need, an empty `need=` tells day1 the nodepools
 * name no server pool yet, so it does not fall back to the flavor's presets.
 */
function placementPath(query: PlacementQuery): string {
  const params = new URLSearchParams();
  const { needs = [], ...single } = query;
  for (const [key, value] of Object.entries(single)) if (value) params.set(key, value);
  for (const need of needs.length > 0 ? needs : [""]) params.append("need", need);
  return `/api/day1/placement?${params.toString()}`;
}

export const fleetApi = {
  sites: () => api.get<string[]>("/api/day1/sites"),
  /** Every MCE, of every site. */
  allMces: () => api.get<Mce[]>("/api/day1/mces"),
  mcesAt: (site: string) => api.get<Mce[]>(`/api/day1/mces?site=${encodeURIComponent(site)}`),
  /** The InfraEnvs on the MCE hub (501 FEATURE_DISABLED when live status is off). */
  infraEnvs: (mce: string) => api.get<string[]>(`${mcePath(mce)}/infraenvs`),
  /** The MCE's node types, each with its zones' InfraEnvs (ADR-0072): from its hub, else inferred from the day1 repo. */
  nodeTypes: (mce: string) => api.get<NodeType[]>(`${mcePath(mce)}/node-types`),
  /** The zones a node type is spread over on the MCE, and why its hub was not read (ADR-0072, 2026-12-02). */
  zones: (mce: string) => api.get<MceZones>(`${mcePath(mce)}/zones`),
  /** Every Customer MCE's node types: the flavor editor's suggestions. */
  fleetNodeTypes: () => api.get<FleetNodeType[]>("/api/day1/node-types"),
  /** server-scan's servers by node type and site (`site` keeps one), per zone once server-scan records zones. */
  serverSupply: (site?: string) =>
    api.get<ServerSupply>(`/api/day1/node-types/servers${site ? `?site=${encodeURIComponent(site)}` : ""}`),
  /** The versions from the day1 repo's upgrade ladder for the MCE. */
  openshiftVersions: (mce: string) => api.get<OpenShiftVersions>(`${mcePath(mce)}/openshift-versions`),
  placement: (query: PlacementQuery) => api.get<Placement>(placementPath(query)),
  machineConfigs: () => api.get<MachineConfigs>("/api/day1/machine-configs"),
  tuningProfiles: () => api.get<TuningProfiles>("/api/day1/tuning-profiles"),
  quickLinks: () => api.get<QuickLinks>("/api/day1/quick-links"),
  /** The systems beside Wingman: each one's name and own UI (admins only). */
  platforms: () => api.get<Platforms>("/api/day1/platforms"),
};
