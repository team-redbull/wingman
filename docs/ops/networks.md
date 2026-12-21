# Other networks: setting up the export and the import

How an operator connects one network's Wingman to the main one's (ADR-0081).
Off by default: a values file without `networkHandoff` renders as before. The
main network (network1) shows another network (network2) read-only behind the
top bar's network switch; network2's Wingman keeps working on its own.

```
network2 day1 ── GET /export/metrics ──▶ the operator's metrics bridge ──▶ network1's Thanos
network1 day1 ── every 5 min: last_over_time(wingman_export_*{network="network2"}[15m]) ──▶ memory
```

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

3. Check it: `curl -H "Authorization: Bearer <token>" https://<host>/export/metrics | head`
   shows `wingman_export_info{format="1",clusters="…",…}`.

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
   (testing, or a network day1 can reach). The chart refuses a repeated name,
   this install's own name, or `import.enabled` with no network.

3. Check it: `GET /api/day1/networks` as an admin lists network2 with
   `imported: true`, `ok: true` and its counts; the top bar shows the switch.
   With `monitoring.prometheusRule` on, `WingmanNetworkImportStale` fires when
   an import has not succeeded for 30 minutes (`docs/ops/runbook.md`).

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
