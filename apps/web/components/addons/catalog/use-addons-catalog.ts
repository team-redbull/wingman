"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import { day2Api, day2Keys, teamAccess } from "@/lib/day2";
import { useTeams } from "@/components/addons/team-access";
import type { OpenedChanges } from "@/components/addons/change-result";
import type { AuthoringChange, CatalogEntry, FleetDefault } from "@/types/day2";
import type { Sort } from "./model";

/** The catalog's reads (the charts, the teams, the fleet defaults), its search and sort, and what an edit opened. */
export function useAddonsCatalog(only: string | null) {
  const [opened, setOpened] = useState<OpenedChanges | null>(null);
  const onOpened = (change: AuthoringChange) =>
    setOpened({ verb: change.action === "create-addon" ? "Create" : "Update", results: [change], failed: [] });
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<Sort>("name-asc");
  const { data, isLoading, isFetching, error, refetch } = useQuery<CatalogEntry[]>({
    queryKey: day2Keys.catalog,
    queryFn: () => api.get<CatalogEntry[]>(day2Api.catalog),
    staleTime: 120_000,
  });
  const teamList = useTeams();
  const fleet = useQuery<FleetDefault[]>({
    queryKey: day2Keys.fleetDefaults,
    queryFn: () => api.get<FleetDefault[]>(day2Api.fleetDefaults()),
    staleTime: 120_000,
  });

  // The badge only once the list has answered: no flash while it loads.
  const readOnlyOf = (team: string) => {
    const access = teamAccess(teamList.data, team);
    return access.known && !access.writable;
  };

  const needle = search.trim().toLowerCase();
  const filtered = (data ?? [])
    .filter((e) => !only || e.team === only)
    .filter((e) => !needle || e.name.toLowerCase().includes(needle) || e.team.toLowerCase().includes(needle))
    .sort((a, b) =>
      sort === "name-desc"
        ? b.name.localeCompare(a.name)
        : sort === "team-asc"
          ? a.team.localeCompare(b.team) || a.name.localeCompare(b.name)
          : a.name.localeCompare(b.name),
    );
  const byTeam = new Map<string, CatalogEntry[]>();
  for (const entry of filtered) byTeam.set(entry.team, [...(byTeam.get(entry.team) ?? []), entry]);
  // Without a search every team is listed, with or without charts.
  if (!needle)
    for (const team of teamList.data ?? []) if (!byTeam.has(team.name) && (!only || team.name === only)) byTeam.set(team.name, []);
  const fleetOf = (team: string) =>
    (fleet.data ?? []).filter(
      (fd) => fd.team === team && (!needle || fd.chart.toLowerCase().includes(needle) || team.toLowerCase().includes(needle)),
    );
  const total = data?.length ?? 0;
  const teams = new Set((data ?? []).map((e) => e.team)).size;
  const warned = (data ?? []).filter((e) => e.warnings.length > 0).length;

  const refresh = () => {
    void refetch();
    void teamList.refetch();
    void fleet.refetch();
  };

  return {
    opened, setOpened, onOpened, search, setSearch, sort, setSort,
    data, isLoading, isFetching, error, fleetError: fleet.error, refresh,
    readOnlyOf, byTeam, fleetOf, total, teams, warned,
  };
}
