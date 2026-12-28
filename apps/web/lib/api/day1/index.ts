/**
 * The day1 service as the web calls it (ADR-0056, web rule 2): `day1Api`,
 * typed calls by area, and `day1Keys`, the query keys. Pages, components and
 * hooks name no `/api/day1` path and spell no key themselves.
 *
 * One file per area, each under the size limit: clusters.ts (a cluster's file
 * and its reads), cluster-workflows.ts (the workflows day1 starts on it) and
 * scale.ts (its NodePools through update-nodepool) are all `day1Api.clusters`;
 * seeds.ts is a seed's next KV cluster (ADR-0069); policies.ts the platform's
 * policies (ADR-0076); configs.ts the configs and what uses each (ADR-0077);
 * networks.ts the other networks imported over the metrics bridge (ADR-0081);
 * mces.ts the workflows that create an MCE and add a node to one (ADR-0082).
 * The review and audit routes cover day2's MRs too (approvals.ts says why).
 * The calls answer what day1 answers: a page keeps its own handling of a 501
 * FEATURE_DISABLED or a 404.
 */

import { approvalsApi } from "./approvals";
import { auditApi } from "./audit";
import { authApi, serviceBuild } from "./auth";
import { clusterWorkflowsApi } from "./cluster-workflows";
import { clustersApi } from "./clusters";
import { configsApi } from "./configs";
import { fleetApi } from "./fleet";
import { mcesApi } from "./mces";
import { networksApi } from "./networks";
import { policiesApi } from "./policies";
import { scaleApi } from "./scale";
import { seedsApi } from "./seeds";
import { specsApi } from "./specs";

export const day1Api = {
  auth: authApi,
  build: serviceBuild,
  clusters: { ...clustersApi, ...clusterWorkflowsApi, ...scaleApi },
  specs: specsApi,
  approvals: approvalsApi,
  audit: auditApi,
  fleet: fleetApi,
  seeds: seedsApi,
  policies: policiesApi,
  configs: configsApi,
  networks: networksApi,
  mces: mcesApi,
};

export { day1Keys } from "./keys";
