import { Pencil, Server, XCircle } from "lucide-react";
import { Callout, CodeBlock, InlineCode, SectionHeader, Step, TermCard } from "./docs-parts";

/** The docs page's "Clusters" section, `#clusters`. */
export function ClustersSection() {
  return (
    <section>
      <SectionHeader id="clusters" icon={Server} title="Clusters" subtitle="Create a hosted cluster from a flavor, then edit or delete it by MR" />
      <p className="text-sm text-muted-foreground leading-relaxed mb-5">
        Creating a cluster is a two-step form: choose a flavor, then fill in the values. The flavor sets the
        shape (how many nodepools it starts with), presets values and locks others.
      </p>

      <h3 className="text-base font-semibold mb-4">Worked example — ocp4-prod-herzi-site1</h3>
      <div className="space-y-4 mb-6">
        <Step n={1} title="Choose the flavor">
          Go to <strong>Clusters</strong> → <strong>New Cluster</strong> and pick{" "}
          <InlineCode>agent-standard</InlineCode>. A flavor is required; a flavor file that does not parse is
          shown but cannot be picked.
        </Step>
        <Step n={2} title="Cluster details">
          <ul className="mt-2 space-y-1 list-none">
            <li><InlineCode>Site</InlineCode> → <InlineCode>site1</InlineCode></li>
            <li><InlineCode>Environment</InlineCode> → <InlineCode>prod</InlineCode></li>
            <li><InlineCode>OpenShift Version</InlineCode> → <InlineCode>4.18.56</InlineCode></li>
            <li><InlineCode>MCE</InlineCode> → Wingman&apos;s pick, here <InlineCode>ocp4-prod-mce-site1-a</InlineCode></li>
            <li><InlineCode>Cluster Name</InlineCode> → <InlineCode>ocp4-prod-herzi-site1</InlineCode></li>
          </ul>
          <p className="mt-2">
            You choose the site, <InlineCode>prod</InlineCode> or <InlineCode>prep</InlineCode>, and the version;
            <strong> Wingman picks the MCE</strong>, which runs the cluster&apos;s control plane. The version list is
            what the site&apos;s MCEs of that environment can host (the releases of the day1 repo&apos;s upgrade
            ladder in each MCE&apos;s minors), so it offers only what some MCE there can run; it defaults to the
            flavor&apos;s preset when one of them hosts it. The release becomes the file&apos;s{" "}
            <InlineCode>mastertag</InlineCode>.
          </p>
          <p className="mt-2">
            As soon as those three are chosen, the MCE section lists every candidate, one row each with its
            numbers, and the pick&apos;s row is marked <strong>Wingman&apos;s pick</strong> and chosen. The details
            wait in tooltips, which open on hover, on keyboard focus or on a tap: the ⓘ beside MCE gives the rule,
            the pick&apos;s mark says why it won, each row&apos;s check mark (passes, fails, or passes with some
            checks not made) gives its reasons and numbers, and a dash says why a number is missing. A candidate
            must host the version, have enough free pods for a control plane on its workers, have the InfraEnv of
            each nodepool&apos;s node type in each zone, and answer Wingman; its free Agents are its{" "}
            <strong>available servers</strong>, shown and never deciding it, since a new cluster&apos;s nodes are
            servers herzi installs from server-scan. Among those, the pick
            has the fewest clusters of this owner, then the fewest clusters, then the most usable available servers.
            The owner&apos;s mador and the nodepools below refine the pick; they are not needed to see one. Where
            this deployment does not read the MCEs live, one line under the table says free pods and InfraEnvs were
            not checked, and the pick rests on the rest. An MCE that fails a check says why in a few words
            (<InlineCode>no 4.18.56</InlineCode>) and cannot be chosen. An admin may choose another MCE that
            passes, with a reason; day1&apos;s log records the numbers, the pick and the reason.
          </p>
          <p className="mt-2">
            Sites and MCEs are the day1 repo&apos;s folders and are read-only: Wingman never creates them, and an
            MCE whose name is off its convention is never a candidate. New names must follow{" "}
            <InlineCode>{"ocp4-<env>-<name>-<site>[-<seq>]"}</InlineCode>, with the environment and the site you
            chose (with your network&apos;s prefix before the site, where the operator sets one), and a sequence of one letter, <InlineCode>a</InlineCode> to <InlineCode>z</InlineCode>, never a
            number. Once Wingman picks the MCE, the form suggests{" "}
            <InlineCode>{"ocp4-<env>-<flavor>-<site>-<letter>"}</InlineCode> with the first letter no cluster has
            (marked <strong>Suggested</strong>); type over it to use your own. The form lists every problem with a
            name as you type, and fills in the site and the environment when it can read them from the name.
          </p>
        </Step>
        <Step n={3} title="Cluster configuration">
          The fields are the inputs of the shared template. With the default template: the owner numbers
          (merkaz, anaf, mador: digits only) and, per nodepool, its <strong>node type</strong> and zone, replicas,
          machine configs, node labels and tuning profiles (picked from <InlineCode>tuning/</InlineCode> in the day1
          repo, each with its kind and summary; read-only when the flavor locks them). A node type is the kind of
          server (<InlineCode>r760-mtl</InlineCode>), picked from the MCE&apos;s list when this deployment reads the
          MCE. A nodepool of a node type the MCE has in several zones is one <strong>NodePool per zone</strong>, every one
          with the nodepool&apos;s configuration (configs, node labels, tuning profiles, scale-down policy, name
          suffix), and you set <strong>each zone&apos;s nodes</strong> with its − and + (or type the number, or the
          arrow keys): they start at 2 (an older flavor&apos;s replicas, when it still has some). A zone at 0 writes
          no NodePool (raise it later in Edit cluster to add one), a nodepool may be at 0 in every zone, and the cluster
          needs one node at least. A flavor never sets them: how big a cluster is is yours. Each of the
          flavor&apos;s nodepools has a <strong>name</strong> (<InlineCode>primary</InlineCode>): its NodePools are{" "}
          <InlineCode>{"<node type>-<zone>-<name>"}</InlineCode>, and the name is the flavor&apos;s, never changed
          here. <strong>Add node type</strong> spreads the nodepool over another node type too, its zones starting at
          0: every NodePool of every node type has the nodepool&apos;s one configuration, so put node types that need
          another (a GPU profile, another network config) in another of the flavor&apos;s nodepools. When the flavor names
          every nodepool the form never adds one: a new one comes from the flavor (an older flavor with an
          unnamed nodepool leaves its Name suffix to you and lets you add nodepools, as before). Beside each zone are its <strong>available servers</strong>: the free Agents in that zone&apos;s
          InfraEnv on the MCE, herzi&apos;s buffer, never one herzi labelled used (a dash when the MCE is not read), and a dot saying whether they
          cover the zone&apos;s nodes: <strong>green</strong> when they do, <strong>red</strong> when they do not,{" "}
          <strong>grey</strong> when they were not read; hover or focus a dot for why. The line under the zones counts the nodepool&apos;s nodes and server-scan&apos;s servers of the node type
          at the site, zone by zone; those server-scan has no zone for are counted apart, since no zoned InfraEnv draws
          them until an admin sets their zone in server-scan. <strong>The NodePools Wingman
          writes</strong> opens the details: the NodePools are named{" "}
          <InlineCode>{"<node type>-<zone>[-<suffix>]"}</InlineCode>, and each labels its Nodes with its own zone
          (<InlineCode>topology.kubernetes.io/zone</InlineCode>, the naming convention&apos;s; Wingman writes it, so
          leave it out of the node labels). Where this deployment does not
          read the MCE (live status off, or the MCE could not be read), the list is the node types its clusters already
          use, and you may type another (<InlineCode>c200-mtl</InlineCode>): either way the nodepool gets a NodePool in
          every zone of the site (<InlineCode>az1</InlineCode> to <InlineCode>az3</InlineCode> unless your operator says
          otherwise), each on InfraEnv <InlineCode>{"<node type>-<zone>"}</InlineCode> and marked{" "}
          <strong>not checked on the MCE</strong>; the review lists those InfraEnvs, since a NodePool on one the MCE does
          not have waits for servers forever (set a zone it lacks to 0). A name off the naming convention
          (<InlineCode>dell-r660-…</InlineCode>, or a node type with its zone) is one NodePool on that InfraEnv, unless
          your operator splits such node types by zone and the MCE is read: then its zones are the ones its servers
          (Agents) are labelled with, one NodePool per zone on that same InfraEnv taking only that zone&apos;s servers,
          named <InlineCode>{"<InfraEnv>-<zone>[-<suffix>]"}</InlineCode>; its details say how many servers carry
          each zone, free and in use, and since herzi orders no server for such an InfraEnv its free Agents are all a
          zone gets (a zone with fewer than its nodes is red: its NodePool waits for them). Where your operator turns it on, a nodepool may also{" "}
          <strong>draw from</strong> other node types or zones: its own still names its NodePool, and a new node takes the first free server of any of them; Wingman
          shows its available servers over all of them. Where the specs project&apos;s
          template writes it, each nodepool has a <strong>Scale-down policy</strong>: which nodes leave first when it
          scales down (<InlineCode>fewest-pods</InlineCode>, <InlineCode>least-requested</InlineCode>,{" "}
          <InlineCode>least-utilized</InlineCode>, which needs the hosted cluster&apos;s metrics API), written as its{" "}
          <InlineCode>redbull.io/scale-down-policy</InlineCode> annotation; the <strong>platform default</strong> writes
          nothing, and CAPI picks at random. A field the flavor <strong>presets</strong> is filled in and can be changed;
          a field it <strong>locks</strong> is shown read-only with the flavor&apos;s value. Machine configs come
          from a picker of the day1 repo&apos;s <InlineCode>mc-files/</InlineCode>: a static config by name, or{" "}
          <InlineCode>nm-conf</InlineCode> with a hardware type, the cluster&apos;s own network config, written as{" "}
          <InlineCode>{"nm-conf-<clusterName>-<hardware>"}</InlineCode>, or <strong>generic</strong> (the
          default when the day1 repo has <InlineCode>nm-conf-template.bu</InlineCode>), written as plain{" "}
          <InlineCode>nm-conf</InlineCode>. A nodepool you add starts with the
          team&apos;s defaults (<InlineCode>nodepool-defaults.yaml</InlineCode> in the specs repo), unless the
          flavor locks its configs. Every refusal shows at its field.
        </Step>
        <Step n={4} title="Addon configuration">
          If the flavor lists add-ons, set the values it lets you set for each (or switch to{" "}
          <strong>Full Values</strong> for YAML). They are recorded in the cluster file&apos;s header and used
          when the addons are installed: installing them is a Day2 change, from the cluster&apos;s Drift tab.
        </Step>
        <Step n={5} title="Review and start provision-cluster">
          <strong>Review &amp; Create</strong> runs every check a create runs and opens{" "}
          <strong>Review: Create Cluster</strong>, which shows the exact file the platform&apos;s workflow receives.{" "}
          <strong>Confirm — Start provision-cluster</strong> starts it, and the page then shows the run: its phase,
          the merge request once the workflow opens one, and its error. See{" "}
          <a href="#cluster-workflows" className="text-primary hover:underline">Create through provision-cluster</a>.
        </Step>
      </div>

      <CodeBlock language="The file the workflow receives — ocp4-prod-herzi-site1.yaml">
{`# specName: "agent-standard"
# specVersion: "1.0.0"
# wingmanAddons: [{"name": "cluster-roles", "override_values": {}, "team": "redbull", "version": "main"}]
owner:
  merkaz: "1234"
  anaf: "56"
  mador: "7"

mastertag: 4.18.56

nodepool:
  - infraEnvName: dell-r660-site1-128c-1024gb-5tb
    replicas: 3
    labels:
      allowDeletion: false
    configs:
      - name: worker-kubeletconfig-reserved
  - infraEnvName: dell-r660-site1-64c-512gb
    replicas: 2
    labels:
      allowDeletion: false`}
      </CodeBlock>

      <h3 className="text-base font-semibold mt-6 mb-3">Who writes which key</h3>
      <p className="text-sm text-muted-foreground leading-relaxed mb-4">
        The cluster file is the values file of the hostedclusters-setup chart. People and automation own
        separate keys, and both commit to the MR branch before it is approved:
      </p>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-5">
        {[
          {
            who: "You, through Wingman",
            keys: "owner, mastertag, nodepool[] (infraEnvName, replicas, labels.allowDeletion, configs, name, nodeLabels, tuningConfig), and optional keys such as platform: kubevirt",
          },
          {
            who: "Automation, on the MR branch",
            keys: "vlanId and dhcp_values (the provision-cluster workflow, in the commit that pushes a new file); mcConfigMap, mcFiles and tuningConfigmap (the day1 CI, from mc-files/ and tuning/). Wingman never writes them, and an edit that changes or removes one is refused.",
          },
          {
            who: "The file's path",
            keys: "clusterName, site and mce come from where the file is. Wingman writes none of them; the comment header (# specName, …) is Wingman's own bookkeeping, which Helm ignores.",
          },
        ].map(({ who, keys }) => (
          <div key={who} className="rounded-xl border bg-card p-4">
            <p className="text-sm font-semibold mb-1">{who}</p>
            <p className="text-xs text-muted-foreground leading-relaxed">{keys}</p>
          </div>
        ))}
      </div>
      <Callout type="info" title="VLAN and DHCP show as pending">
        The cluster page shows <strong>VLAN</strong> and <strong>DHCP network</strong> as{" "}
        <strong>pending</strong> while the file has neither. The provision-cluster workflow writes both when it pushes a
        new file, so a cluster created through Wingman has them; a file pushed some other way may not. Merge the
        workflow&apos;s MR in GitLab once CI has committed to its branch.
      </Callout>

      <h3 className="text-base font-semibold mt-6 mb-3">The clusters list</h3>
      <p className="text-sm text-muted-foreground leading-relaxed mb-4">
        Search by name, site, MCE, flavor, mastertag or owner number, and narrow the list by <strong>Site</strong>,{" "}
        <strong>MCE</strong>, <strong>Drift</strong>, <strong>Upgrades</strong> (while upgrades are on) and the owner
        numbers, or group it by one. The MCE filter lists the MCEs the chosen site&apos;s clusters are on, each with
        its count, and every site&apos;s, grouped by site, under All; choosing a site that lacks the MCE drops it. The
        site, the MCE and the Upgrades filter are kept in the URL (
        <InlineCode>/clusters?site=site1&amp;mce=ocp4-prod-mce-site1-a</InlineCode>), so a reload or Back from a
        cluster keeps them and a link opens them: each Customer MCE&apos;s cluster count is such a link. A link to an
        MCE no cluster is on says so, with <strong>Show every MCE</strong>. A Viewer&apos;s list names no MCE, so it
        has no MCE filter.
      </p>

      <ClusterPageDocs />
    </section>
  );
}

/** The cluster page: its tabs and header, and the Nodepools tab. */
function ClusterPageDocs() {
  return (
    <>
      <h3 className="text-base font-semibold mt-6 mb-3">The cluster page</h3>
      <p className="text-sm text-muted-foreground leading-relaxed mb-4">
        The tabs are <strong>Overview</strong> (the cluster, its HostedCluster and network, nodepools (each of the
        flavor&apos;s nodepools by name and node type, a row with each zone&apos;s replicas and its NodePools under
        it; one at 0 with no node marked <strong>empty</strong>, which Edit cluster may delete), flavor and,
        when it is on, live status), <strong>Nodepools</strong> (below), <strong>Drift</strong> and <strong>History</strong>{" "}
        (the cluster file&apos;s commits in the day1 repo, and its chart values&apos; commits in the team repos).
        The header has <strong>GitLab</strong> (the file), <strong>Addons</strong> (its charts) and, for admins,{" "}
        <strong>Edit</strong> and <strong>Delete</strong>. A name off the naming convention is flagged{" "}
        <strong>Off the naming convention</strong>, here and in the list, never hidden: existing clusters keep
        working, and only new names are refused.
      </p>
      <p className="text-sm text-muted-foreground leading-relaxed mb-4">
        <strong>Nodepools</strong> (since 3.85.0, in place of the Nodes and YAML tabs; an old link to either opens it)
        shows the file two ways, switched at its top: <strong>Nodepools</strong>, a card per logical nodepool as it
        is now, each zone a small block with its size and, with live status, its health (<InlineCode>2/2</InlineCode>
        and a dot; details on hover), and <strong>YAML</strong>, the raw file. For an admin, a zone&apos;s{" "}
        <strong>− / +</strong> scales that one NodePool now (Scale, below: the card shows the change, and{" "}
        <strong>Scale up</strong> or <strong>Scale down</strong> asks first), and its chevron opens it to its
        nodes. <strong>Edit nodepools</strong> (or the header&apos;s <strong>Edit</strong>) turns the tab into a{" "}
        <strong>Draft</strong>, framed dashed, for one merge request (below). A Viewer sees the same cards, read-only,
        without nodes. NodePools no logical nodepool holds (an older cluster&apos;s, or one only the MCE has) are
        shown below the cards as before: their sizes and a card per NodePool with its nodes.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="flex gap-4 rounded-xl border bg-card p-4">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10">
            <Pencil className="h-4 w-4 text-primary" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold mb-1">Edit nodepools</p>
            <p className="text-xs text-muted-foreground leading-relaxed">
              The Nodepools tab as a <strong>Draft</strong>: two views of one file, switched at the top:{" "}
              <strong>Nodepools</strong> (where the edit opens when the file has a logical nodepool) and{" "}
              <strong>YAML</strong>, the text. Both write the same text, so a
              switch keeps every change; then <strong>Review &amp; Submit</strong> shows the diff and opens a modify MR.
              Nodepools is a card per logical nodepool: its name and nodes (a dot once the edit changed it), its
              configuration in one line (configs, tuning profiles, node labels; a lock on what the flavor locks,
              the full value in a tooltip), its <strong>Scale-down</strong> policy, one for every NodePool of it
              (<strong>Mixed</strong> while they differ; where the template writes it or a NodePool has one; it rolls
              no node), and a row per node type with each zone in a small block of its own, its zone and its
              nodes, the blocks in columns. An existing NodePool&apos;s nodes are read-only: <strong>Scale</strong>{" "}
              sizes it, on the same tab outside the draft (replicas changed in YAML show in amber: the MR is
              refused). Only what the edit adds has a stepper. A zone at 0 has no NodePool (its block dashed) and raising it adds one with the nodepool&apos;s configuration, named{" "}
              <InlineCode>{"<InfraEnv>-<name>"}</InlineCode> and labelled with its zone; a zone&apos;s tooltip names its
              NodePool (an existing one keeps its name: renaming would replace every node) and what it was before
              the edit. <strong>Add node type</strong> gives the nodepool another node type&apos;s zones, at 0: one the
              MCE lists, or, where its hub did not list them (live status off), one typed by name like{" "}
              <InlineCode>c200-kv2</InlineCode>, spread over the MCE&apos;s zones. A nodepool the flavor does not declare
              is never added: the MR is refused. The trash on a zone deletes an empty NodePool, at 0 replicas with
              no node on the MCE (never without live status: its tooltip says so); a changed zone&apos;s block has an accent border, and the MR is refused for a
              NodePool that still has replicas: scale it to 0 first. A card says when a NodePool&apos;s configuration
              is no longer the others&apos;: the text edits each NodePool, so change every one alike. NodePools named
              before the rule are one line, <strong>other NodePools</strong>, that opens YAML.
              Above both views, a line for what the edit must still fix: a NodePool you add by hand labels its Nodes
              with its zone (<InlineCode>topology.kubernetes.io/zone</InlineCode> in its{" "}
              <InlineCode>nodeLabels</InlineCode>; <strong>Add its zone label</strong> writes it) and is named by the
              rule (<strong>Name it</strong>), or the MR is refused. An existing NodePool is never relabelled, which
              could roll its nodes: one made before Wingman labelled zones keeps its Nodes unlabelled, and a new
              NodePool is the way to Nodes labelled with their zone.
              A cluster that follows a flavor keeps what its version locks: the line above the editor names the
              flavor and version (the keys automation owns are in its lock&apos;s tooltip; keep them as they are), and
              an edit that changes a locked value (or the header&apos;s <InlineCode># specName</InlineCode> and{" "}
              <InlineCode># specVersion</InlineCode>) is refused, each lock listed with the flavor&apos;s value. Change
              the flavor instead; its new version reaches the cluster through its own MR. A value that already
              differs (changed outside Wingman) blocks no other edit, and replicas are never locked. If the file
              changed since you opened it (CI or the workflow committed), the MR is refused and nothing is
              overwritten: <strong>Reload</strong> and edit again. Where nodepools may draw from several node types
              or zones, <strong>Also draws from</strong> under the cards adds and removes the others; a
              NodePool&apos;s own names it and stays, and a <strong>Replace</strong> NodePool&apos;s stay as they are,
              since a change would replace every node.
            </p>
          </div>
        </div>
        <div className="flex gap-4 rounded-xl border bg-card p-4">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-red-500/10">
            <XCircle className="h-4 w-4 text-red-500" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold mb-1">Delete</p>
            <p className="text-xs text-muted-foreground leading-relaxed">
              <strong>Confirm — Delete Cluster MR</strong> opens an MR that removes the cluster file. Once it is
              merged, the file and with it the cluster&apos;s ArgoCD Application are gone.
            </p>
          </div>
        </div>
      </div>

      <h3 className="text-base font-semibold mt-6 mb-3">The network and its EPG</h3>
      <p className="text-sm text-muted-foreground leading-relaxed mb-3">
        The Overview tab&apos;s <strong>HostedCluster &amp; network</strong> card shows the HostedCluster&apos;s name and
        namespace, the <InlineCode>clusterName</InlineCode>, and the file&apos;s <strong>VLAN</strong> and{" "}
        <strong>Segment</strong>, which are pending while the file has none (the provision-cluster workflow writes them). When segments-manager
        is configured (<InlineCode>SEGMENTS_MANAGER_URL</InlineCode>), the card adds the segment&apos;s{" "}
        <strong>EPG</strong> from segments-manager and checks its record against the file. Each disagreement is a warning
        line under the rows: segments-manager has no such segment, or does not mark it Allocated, or gives it to
        another cluster, or has another VLAN for it. The file is what the cluster runs with, so the warnings are for
        you to look into; nothing is written to either side. The EPG shows a dash when there is none, and{" "}
        <strong>unknown</strong>, with why in its tooltip, when segments-manager did not answer.
      </p>
      <p className="text-sm text-muted-foreground leading-relaxed mb-3">
        Under the card, a link to segments-manager&apos;s own UI (<InlineCode>SEGMENTS_MANAGER_UI_URL</InlineCode>), which
        opens no single cluster: the card names the cluster to search for, with a copy button, and{" "}
        <strong>this cluster&apos;s segment (JSON)</strong>.
      </p>

      <h3 className="text-base font-semibold mt-6 mb-3">Nodes</h3>
      <p className="text-sm text-muted-foreground leading-relaxed mb-3">
        A NodePool&apos;s nodes, for admins only (a Viewer never sees a cluster&apos;s servers;
        see <a href="#roles" className="text-primary hover:underline">Roles &amp; Access</a>), open from its zone on the
        Nodepools tab (an older cluster&apos;s NodePools show them below the cards), as the cluster&apos;s MCE reports it.
        Its header sums it up: how many nodes are ready of how many it wants (or the range it autoscales in), the
        version it last finished updating to, whether an update reboots its nodes in place (<strong>InPlace</strong>)
        or replaces them (<strong>Replace</strong>), and which Agents it takes. Under it is one row per Machine: the
        server behind it, with its serial, hardware, Machine, Agent, state and health, and flags for a server in
        maintenance, stale, unreachable or contested (claimed by two clusters). The server&apos;s name opens its page in
        server-scan&apos;s own UI, in a new tab. On the Overview, each nodepool opens to the same nodes.
        Health server-scan could not determine shows as <strong>Unknown</strong>, never as healthy. Ready, healthy
        rows stay quiet, so what needs a look stands out.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
        {[
          {
            title: "An update in progress",
            desc: "A banner says what is being updated (the version or the config), how many nodes are done when an in-place update counts them, and the NodePool's own message. The node the update is working on now is marked, with what is happening to it: “Rebooting for the update”, “Draining”. A failed update is shown in red.",
          },
          {
            title: "The missing piece",
            desc: "A Machine that waits for a server, or a node the NodePool wants and has no Machine for, is a dashed placeholder that says why: usually that no free Agent matches the NodePool. The header then counts the matching Agents and how many are free.",
          },
          {
            title: "In no NodePool",
            desc: "Servers server-scan still places in the cluster that no Machine has are listed apart, under the NodePools. That is usual for a few minutes after an uninstall.",
          },
        ].map(({ title, desc }) => (
          <TermCard key={title} title={title} desc={desc} />
        ))}
      </div>
      <p className="text-sm text-muted-foreground leading-relaxed mb-3">
        The tab reads the MCE as live status does, so it needs <InlineCode>CLUSTER_STATUS_ENABLED</InlineCode>; without
        it, the tab says so (<InlineCode>501 FEATURE_DISABLED</InlineCode>). When server-scan does not answer, the
        Machines are still listed, without links or health. An admin&apos;s <strong>Uninstall</strong> beside a server,
        and <strong>Scale</strong> when it is on, are under{" "}
        <a href="#cluster-workflows" className="text-primary hover:underline">Cluster Workflows</a>. A KV
        cluster&apos;s tab also lists the VMs it runs for the tenants, and where each one is now (see{" "}
        <a href="#workspaces" className="text-primary hover:underline">Workspaces</a>).
      </p>
    </>
  );
}
