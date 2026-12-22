"use client";

/**
 * Where the new cluster goes (ADR-0050): the site, prod or prep and the
 * OpenShift version the person chooses, what a typed name says of the first
 * two, and an admin's other MCE than Wingman's pick, with the reason. The
 * first placement read, without a version, gives the versions the env's
 * candidates host, so the list offers only what some MCE there can run.
 */

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNetworkBoard } from "@/components/layout/use-networks";
import { day1Api, day1Keys } from "@/lib/api/day1";
import { REASON_MAX, cleanReason, usePlacement, type PlacementEnv } from "@/lib/placement";
import type { Mce, SpecEntry } from "@/types";
import { asOption, versionChoice } from "./model";
import { envFromName, siteFromName } from "./naming";

export type ClusterWhere = ReturnType<typeof useClusterWhere>;

export function useClusterWhere(on: boolean, selectedSpec: SpecEntry | null) {
  const [clusterName, setClusterName] = useState("");
  // Until the person types a name, the form shows day1's suggestion (ADR-0040)
  const [nameEdited, setNameEdited] = useState(false);
  // `null` = not chosen: the value is detected from the cluster name.
  const [siteChoice, setSiteChoice] = useState<string | null>(null);
  // `null` = not chosen: the env a typed name carries (ADR-0050)
  const [envChoice, setEnvChoice] = useState<PlacementEnv | null>(null);
  // An admin's other MCE than Wingman's pick, and why (decision 15); `null` = the pick
  const [mceOverride, setMceOverride] = useState<string | null>(null);
  const [overrideReason, setOverrideReason] = useState("");
  const [reasonMissing, setReasonMissing] = useState(false);
  // `null` = not chosen: the spec's preset, else the MCE's default mastertag, when the MCE offers it.
  const [ocpChoice, setOcpChoice] = useState<string | null>(null);

  const { data: sites = [], isLoading: sitesLoading, error: sitesError } = useQuery<string[]>({
    queryKey: day1Keys.fleet.sites,
    queryFn: day1Api.fleet.sites,
    staleTime: 60_000,
    enabled: on,
  });

  // What this network's names put before the site; none on almost every Wingman
  const sitePrefix = useNetworkBoard().data?.site_prefix ?? "";
  // The site and MCE a typed name follows; a suggested name follows the ones chosen
  const typedName = nameEdited ? clusterName.trim() : "";
  const detectedSite = typedName ? siteFromName(typedName, sites, sitePrefix) : null;
  const site = siteChoice ?? detectedSite ?? "";

  const { data: mces = [], isLoading: mcesLoading, error: mcesError } = useQuery<Mce[]>({
    queryKey: day1Keys.fleet.mcesAt(site),
    queryFn: () => day1Api.fleet.mcesAt(site),
    enabled: Boolean(site),
    staleTime: 60_000,
  });

  // MCE placement (ADR-0050): the person chooses the site, prod or prep and the version; Wingman picks
  // the MCE. The first read, without a version, gives the versions the env's candidates host, so the
  // list offers only what some MCE there can run. The owner and the nodepools only refine the pick.
  const detectedEnv = site && typedName ? envFromName(typedName, site, sitePrefix) : null;
  const env = envChoice ?? detectedEnv ?? "";
  const flavorName = selectedSpec?.metadata.name;
  const versionsRead = usePlacement(on && site && env ? { site, env, flavor: flavorName } : null);
  const versionsFresh = env !== "" && versionsRead.isSuccess && !versionsRead.isPlaceholderData;
  const offConventionMces = mces.filter((m) => m.kind !== "seed" && !m.follows_convention); // never a seed (ADR-0067)
  const ocpVersions = versionsFresh ? versionsRead.data.versions : [];
  const versionsLoading = env !== "" && (versionsRead.isLoading || versionsRead.isPlaceholderData);
  const versionsError = env !== "" ? versionsRead.error : null;

  const presetVersion = selectedSpec?.spec.day1.values?.openshift_release_version;
  const { versionDefault, presetNotOffered, chosenVersion, ocpVersion } =
    versionChoice(ocpVersions, versionsFresh, presetVersion, selectedSpec?.metadata.name, ocpChoice);
  const versionOptions = ocpVersions.map(asOption);
  const siteOptions = sites.map(asOption);
  const version = ocpVersion.trim();

  /** A flavor chosen again: the version and the MCE choice start over. */
  const reset = () => {
    setOcpChoice(null);
    setMceOverride(null);
    setOverrideReason("");
    setReasonMissing(false);
  };

  return {
    clusterName, setClusterName, nameEdited, setNameEdited,
    sitePrefix, siteChoice, detectedSite, site, sites, sitesLoading, sitesError, siteOptions,
    chooseSite: (value: string | null) => { setSiteChoice(value); setMceOverride(null); },
    mces, mcesLoading, mcesError, offConventionMces,
    envChoice, detectedEnv, env,
    chooseEnv: (value: PlacementEnv) => { setEnvChoice(value); setMceOverride(null); },
    versionsRead, versionsFresh, versionsLoading, versionsError, versionOptions,
    presetVersion, presetNotOffered, versionDefault, chosenVersion, ocpVersion, setOcpChoice, version,
    mceOverride, setMceOverride, overrideReason, reasonMissing, setReasonMissing,
    onReason: (value: string) => {
      setOverrideReason(value.slice(0, REASON_MAX));
      if (cleanReason(value)) setReasonMissing(false);
    },
    reset,
  };
}
