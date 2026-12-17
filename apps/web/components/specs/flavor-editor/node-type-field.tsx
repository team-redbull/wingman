"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { day1Api, day1Keys } from "@/lib/api/day1";
import { describeChoice, fleetChoices, serversUnread, typedChoice } from "@/lib/fleet-node-types";
import { isNodeTypeName, nodeTypeOf, placedLabel } from "@/lib/node-types";
import { ValueField } from "./controls";
import { nodepoolPath, nodepoolValues, setNodepoolValue, type FlavorDraft } from "./model";

type Update = (change: (draft: FlavorDraft) => FlavorDraft) => void;

const NODE_TYPE = "node_type";
const LABEL = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;

/** Why a saved node type cannot be preset; `null` when it can (or is none). Day1 checks it again at save. */
function nodeTypeProblem(value: string): string | null {
  if (!value) return null;
  if (!LABEL.test(value) || value.length > 63) return "Lowercase letters, digits and '-', like c200-mtl";
  const own = nodeTypeOf(value);
  return own !== value ? `${value} is an InfraEnv, node type ${own} in one zone: preset ${own}` : null;
}

/**
 * The fleet's node types (`GET /node-types` and `GET /node-types/servers`),
 * each as an option saying where it exists; the reads are shared by every
 * nodepool's field.
 */
function useFleetNodeTypes() {
  const fleet = useQuery({
    queryKey: day1Keys.fleet.fleetNodeTypes,
    queryFn: () => day1Api.fleet.fleetNodeTypes(),
    staleTime: 60_000,
    retry: false,
  });
  const servers = useQuery({
    queryKey: day1Keys.fleet.serverSupply(undefined),
    queryFn: () => day1Api.fleet.serverSupply(),
    staleTime: 60_000,
    retry: false,
  });
  const options = useMemo<ComboboxOption[]>(() => {
    const read = { fleet: fleet.isSuccess, servers: servers.data?.read === true };
    return fleetChoices(fleet.data, servers.data).map((c) => ({ value: c.name, label: c.name, description: describeChoice(c, read) }));
  }, [fleet.isSuccess, fleet.data, servers.data]);
  return {
    options,
    loaded: !fleet.isLoading && !servers.isLoading,
    unread: serversUnread(servers.data, servers.isError),
  };
}

/** A refused typed name's option value: choosing it changes nothing (the list shows no disabled or grouped typed option). */
const REFUSED = "refused:";

/**
 * What a typed name the list lacks offers: one of the convention to choose;
 * any other says it cannot be preset and why, and choosing it changes nothing.
 */
function typedOption(query: string, listed: readonly ComboboxOption[]): ComboboxOption | null {
  const typed = listed.some((o) => o.value === query) ? null : typedChoice(query);
  if (!typed) return null;
  if (typed.allowed) return { value: query, label: query, description: typed.description };
  return { value: `${REFUSED}${query}`, label: query, description: `Cannot be preset. ${typed.description}` };
}

/** What a create does with the preset: a NodePool per zone (one on an MCE's unzoned InfraEnv of that name), or one on that InfraEnv off the convention. */
function AtCreate({ index, value }: { index: number; value: string }) {
  const off = value !== "" && !isNodeTypeName(value);
  return (
    <p className="text-xs text-muted-foreground" data-testid={`nodepool-${index}-node-type-zones`}>
      {off ? (
        <>
          Off the naming convention (<span className="font-mono">&lt;flavor&gt;-&lt;mtl|kv&lt;cpu&gt;&gt;</span>): at create, one
          NodePool on InfraEnv <span className="font-mono">{value}</span>.
        </>
      ) : (
        "At create, one NodePool per zone of the chosen MCE, or one with no zone where it has an unzoned InfraEnv of this name."
      )}
    </p>
  );
}

/** A saved node type the fleet's list lacks: kept as it is, and said so. */
function Unlisted({ index, value }: { index: number; value: string }) {
  return (
    <p className="text-xs text-muted-foreground/90" data-testid={`nodepool-${index}-node-type-unlisted`}>
      {isNodeTypeName(value)
        ? "Not in the fleet yet: no MCE and no server in server-scan has it."
        : "Not in the fleet's list: kept as saved. Pick a node type of the convention to replace it."}
    </p>
  );
}

/**
 * A flavor nodepool's node type (ADR-0072): a preset, the kind of server
 * (`c200-mtl`), never a zone and never a site, picked from the fleet's node
 * types (ADR-0072's 2026-12-03 amendment: the MCEs' InfraEnvs and
 * server-scan's servers, each with where it exists). One the fleet does not
 * have yet may be typed when it follows the convention; an old name off it
 * only from the list. A cluster of the flavor gets a NodePool of it in every
 * zone its MCE has it in, each with this nodepool's configuration, and sets
 * each zone's replicas at create. A flavor saved with an InfraEnv instead (one
 * zone) offers to preset that InfraEnv's node type.
 */
export function NodeTypeField({ index, draft, update, problems }: {
  index: number;
  draft: FlavorDraft;
  update: Update;
  problems: (path: string, options?: { deeper?: boolean }) => string[];
}) {
  const fleet = useFleetNodeTypes();
  const pool = nodepoolValues(draft, index);
  const path = nodepoolPath(index, NODE_TYPE);
  const value = typeof pool[NODE_TYPE] === "string" ? (pool[NODE_TYPE] as string).trim() : "";
  const older = typeof pool.infra_env === "string" && pool.infra_env ? pool.infra_env : null;
  const own = nodeTypeProblem(value);
  const listed = fleet.options.some((o) => o.value === value);
  const set = (next: string | undefined) => update((d) => setNodepoolValue(d, index, NODE_TYPE, next));
  const presetType = (name: string) => update((d) => setNodepoolValue(setNodepoolValue(d, index, "infra_env", undefined), index, NODE_TYPE, name));
  return (
    <ValueField
      path={path}
      label="Node type"
      empty={value === ""}
      problems={[...problems(path, { deeper: true }), ...(own ? [own] : [])]}
      hint="A preset: each cluster gets one NodePool of it in every zone its MCE has, all with this nodepool's configuration, and sets each zone's replicas at create. A cluster may pick another. The list is the fleet's: the MCEs' InfraEnvs and server-scan's servers; type one of the convention the fleet does not have yet."
      className="max-w-xl"
    >
      {({ inputId, describedBy, invalid }) => (
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5">
            <Combobox
              id={inputId}
              aria-describedby={describedBy}
              aria-invalid={invalid}
              className="w-full font-mono sm:w-80"
              options={fleet.options}
              value={value || null}
              onValueChange={(next) => {
                if (!next?.startsWith(REFUSED)) set(next ?? undefined);
              }}
              placeholder={older ? nodeTypeOf(older) : "Choose a node type, e.g. c200-mtl"}
              searchPlaceholder="Search or type a node type…"
              emptyMessage="No node type matches: type one like c200-mtl."
              typed={(query) => typedOption(query, fleet.options)}
              data-testid={`nodepool-${index}-node-type`}
            />
            {value && (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="shrink-0 text-muted-foreground"
                aria-label={`Clear nodepool ${index + 1}'s node type`}
                onClick={() => set(undefined)}
                data-testid={`nodepool-${index}-node-type-clear`}
              >
                <X aria-hidden />
              </Button>
            )}
          </div>
          {!own && (value || !older) && <AtCreate index={index} value={value} />}
          {value && !own && fleet.loaded && !listed && <Unlisted index={index} value={value} />}
          {fleet.unread && (
            <p className="text-xs text-muted-foreground/90" data-testid={`nodepool-${index}-server-scan-unread`}>
              {fleet.unread}
            </p>
          )}
          {older && !value && (
            <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground" data-testid={`nodepool-${index}-older-infra-env`}>
              <span>
                Presets one InfraEnv, <span className="font-mono">{placedLabel(older)}</span>: a cluster gets one NodePool, in that zone.
              </span>
              <Button type="button" variant="link" size="sm" className="h-auto px-0" onClick={() => presetType(nodeTypeOf(older))}>
                Preset node type {nodeTypeOf(older)} instead
              </Button>
            </p>
          )}
        </div>
      )}
    </ValueField>
  );
}
