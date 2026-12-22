# Other networks: setting up the export and the import

How an operator connects one network's Wingman to the main one's (ADR-0081).
Off by default: a values file without `networkHandoff` renders as before. The
main network (network1) shows another network (network2) read-only behind the
top bar's network switch; network2's Wingman keeps working on its own.

```
network2 day1 ── GET /export/metrics ──▶ the operator's metrics bridge ──▶ network1's Thanos
network1 day1 ── every 5 min: last_over_time(wingman_export_*{network="network2"}[15m]) ──▶ memory
```

With no bridge and no route between the networks, the same page is carried
over as a file: [No routing between the networks](#no-routing-between-the-networks).

The names follow server-scan's and segments-manager's (redbull-platform's
`networkHandoff`), so one bridge object per network can carry all three.

## On network2: the export

1. If the bridge can send a bearer token, make one (never in values):

   ```bash
   oc create secret generic network-export-token -n wingman --from-literal=token=<random>
   ```

2. Values:

   ```yaml
   networkHandoff:
     networkName: network2
     export:
       enabled: true
       tokenSecret: {name: network-export-token}   # leave out when the bridge sends none
   ```

   day1 serves `GET /export/metrics` and the chart's nginx routes it, so the
   bridge's target is `https://<wingman route host>/export/metrics`. The
   token Secret is not optional: a missing one stops day1 instead of opening
   the export.

   When this network's names put a prefix before the site that its folders do
   not have (`ocp4-prod-web-fsite1-a` under `sites/site1/`), also set
   `networkHandoff.sitePrefix: f`. Its own Wingman then reads such names as
   following the convention and names new clusters so, and the export tells
   network1, which needs no setting (ADR-0014's 2026-12-22 amendment).

3. Check it: `curl -H "Authorization: Bearer <token>" https://<host>/export/metrics | head`
   shows `wingman_export_info{format="1",clusters="…",…}`.

4. Each cluster's live status travels too when this install reads its MCEs
   (`clusterStatus.enabled`): every scrape reads each cluster's HostedCluster
   and NodePools, and an MCE that does not answer in 5 seconds leaves its own
   clusters `unread`, never the export. Give the scrape 10 seconds or more.
   Without it, network1 says network2 sends no live status.

## On network1: the import

1. A reader for the in-cluster Thanos querier:

   ```bash
   oc create serviceaccount wingman-thanos-reader -n wingman
   oc adm policy add-cluster-role-to-user cluster-monitoring-view -z wingman-thanos-reader -n wingman
   oc apply -n wingman -f - <<'YAML'
   apiVersion: v1
   kind: Secret
   metadata:
     name: wingman-thanos-reader
     annotations:
       kubernetes.io/service-account.name: wingman-thanos-reader
   type: kubernetes.io/service-account-token
   YAML
   ```

   The CA is the `service-ca.crt` key of the `openshift-service-ca.crt`
   ConfigMap every namespace has.

2. Values:

   ```yaml
   networkHandoff:
     networkName: network1
     import:
       enabled: true
       networks:
         - network: network2
           url: https://thanos-querier.openshift-monitoring.svc:9091
           tokenSecret: {name: wingman-thanos-reader, key: token}
           caConfigMap: {name: openshift-service-ca.crt, key: service-ca.crt}
   ```

   `networkLabel` (default `network`) is the label the bridge adds;
   `maxAgeSeconds` (default 900, three bridge cycles) the window the query
   looks back and how long one generation may stay unchanged before it is
   refused as stuck; `mode: direct` reads another export page itself
   (testing, or a network day1 can reach), and `mode: file` one carried over
   by hand (below). The chart refuses a repeated name,
   this install's own name, or `import.enabled` with no network.

3. Check it: `GET /api/day1/networks` as an admin lists network2 with
   `imported: true`, `ok: true` and its counts; the top bar shows the switch.
   With `monitoring.prometheusRule` on, `WingmanNetworkImportStale` fires when
   an import has not succeeded for 30 minutes (`docs/ops/runbook.md`).

## No routing between the networks

Where nothing on network1 can reach network2 and no bridge carries its
metrics, the export page itself crosses as a file (`mode: file`): fetch it on
network2, carry it, put it in a ConfigMap on network1. day1 reads it from
disk; there is no URL, token or proxy to run.

1. Once, network1's values:

   ```yaml
   networkHandoff:
     networkName: network1
     import:
       enabled: true
       networks:
         - network: network2
           mode: file
           configMap: network2-export   # any one key, plain or gzipped
           maxAgeSeconds: 86400         # how old the file may get; a day by default
   ```

   The ConfigMap may come later: day1 starts without it and says "No file has
   been carried over yet".

2. **Fetch fresh**, on network2 (the export must be on there, as above). The
   file is built when you ask, so ask right before you carry it:

   ```bash
   curl -fsS -H "Authorization: Bearer <token>" https://<network2 host>/export/metrics \
     | gzip -9 > network2.prom.gz
   gunzip -c network2.prom.gz | grep '^wingman_export_info'   # not empty: it is the page
   ```

3. **Cross**: carry `network2.prom.gz` the way files cross between your networks.

4. **Ingest**, on network1:

   ```bash
   oc create configmap network2-export -n wingman --from-file=export=network2.prom.gz \
     --dry-run=client -o yaml | oc apply --server-side --force-conflicts -f -
   ```

   Not a plain `oc apply`: it copies the whole object into an annotation, which
   may hold 256 KiB. Always the same key (`export`), so a newer file replaces
   the older one; two keys are refused, since either could be the one meant.

What to expect:

- **When it shows.** A mounted ConfigMap reaches the running pod about one to
  two minutes after it changes (the kubelet syncs it), and day1 reads the file
  every `import.intervalSeconds` (300). A read that comes before the kubelet's
  sync finds the older file, which is fine; the next one finds the new one. So
  a file shows within about seven minutes, with no restart. The kubelet swaps
  the whole directory at once, so day1 never reads half a file. To see it
  now: `oc rollout restart deployment/wingman-day1 -n wingman`.
- **How old it may be.** A carried file is as old as its own build time,
  written inside it, not as old as its last read: the top bar says `exported
  3 h ago`. Past `maxAgeSeconds` it still shows, in amber with "carry a newer
  one", and `WingmanNetworkImportStale` fires; also after a restart. Set
  `maxAgeSeconds` to how often you carry a file, plus some slack.
- **An older file is refused** while a newer copy is held, and every other
  check is the bridge's (complete, not empty).
- **Size.** A ConfigMap holds 1 MiB. Gzip the page, as above.

## Live status in Grafana

The importing Wingman shows each cluster's status with its reasons; the same
is in plain labels for a dashboard or an alert, with no Wingman in between.
Every series' value is the export's generation, and a series of an older
export can still be there for a few minutes, so keep the newest:

```promql
# Every cluster of network2: status, version, nodes ready of nodes wanted
wingman_export_cluster{network="network2"}
  == on() group_left() max(wingman_export_info{network="network2"})

# What is wrong, one row per reason (node_pool empty: the HostedCluster)
wingman_export_cluster_problem{network="network2"}
  == on() group_left() max(wingman_export_info{network="network2"})

# How many clusters are in each status
count by (status) (
  wingman_export_cluster{network="network2"}
    == on() group_left() max(wingman_export_info{network="network2"})
)
```

In a Grafana table, set the query to *Instant* and *Table* and hide the value.
`status` is `ready`, `provisioning` (a NodePool is short of nodes, `2 of 3
nodes ready`, or has a problem), `error` (the HostedCluster has a problem),
`unread` (its MCE could not be read; the reason says why) or `unknown` (no
NodePool yet).

## What to know

- The copy lives in day1's memory: after a restart the first import (within
  `import.intervalSeconds`, 300) fills it, and until then the network answers
  "not imported yet". Each replica imports on its own.
- A refused import keeps the last good copy: an incomplete scrape, an older
  or stuck generation, an empty export over a copy with clusters, or a read
  error. Its reason is in `GET /api/day1/networks` (an admin's) and day1's log.
- Without a token the export is readable by whoever reaches the route: it
  holds what the day1 and specs repos hold.
- network1 never writes to network2. Asking network2's Wingman to act
  (DataPower) is the next stage, not built.
