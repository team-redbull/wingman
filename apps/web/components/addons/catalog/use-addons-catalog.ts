"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import { day2Api, day2Keys, teamAccess } from "@/lib/day2";
import { useTeams } from "@/components/addons/team-access";
import type { OpenedChanges } from "@/components/addons/change-result";
import type { AuthoringChange, CatalogEntry, FleetDefault } from "@/types/day2";
import { byTeam, needleOf, teamFleetDefaults, visibleEntries, type Sort } from "./model";

/**
 * The catalog's reads (the charts, the teams, the fleet defaults), its
 * search and sort, the teams it shows, and what an add-on's create or edit
 * opened.
 */
export function useAddonsCatalog(only: string | null) {
  const [opened, setOpened] = useState<OpenedChanges | null>(null);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<Sort>("name-asc");
  const catalog = useQuery<CatalogEntry[]>({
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

  const needle = needleOf(search);
  const groups = byTeam(visibleEntries(catalog.data ?? [], only, needle, sort), teamList.data, only, needle);

  return {
    catalog, fleetError: fleet.error, search, setSearch, sort, setSort, opened,
    /** Each team shown, by name, with its visible charts. */
    teams: [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)),
    /** A team's fleet defaults that match the search. */
    fleetOf: (team: string) => teamFleetDefaults(fleet.data, team, needle),
    /** A read-only team, once the teams list has answered: no badge flashes while it loads. */
    readOnlyOf: (team: string) => {
      const access = teamAccess(teamList.data, team);
      return access.known && !access.writable;
    },
    onOpened: (change: AuthoringChange) =>
      setOpened({ verb: change.action === "create-addon" ? "Create" : "Update", results: [change], failed: [] }),
    dismissOpened: () => setOpened(null),
    refresh: () => {
      void catalog.refetch();
      void teamList.refetch();
      void fleet.refetch();
    },
  };
}
