import { Layers } from "lucide-react";
import { Callout, CodeBlock, InlineCode, SectionHeader, Step, TermCard } from "./docs-parts";

/** "Adding existing clusters to a flavor": the import, step by step (ADR-0037, ADR-0044). */
function AddingExistingClusters() {
  return (
    <>
      <h3 className="text-base font-semibold mt-6 mb-3">Adding existing clusters to a flavor</h3>
      <p className="text-sm text-muted-foreground leading-relaxed mb-4">
        Clusters written before Wingman, or created from another flavor, can join one from the flavor&apos;s
        page: <strong>Add existing clusters</strong> (admins).
      </p>
      <div className="space-y-3 mb-5">
        <Step n={1} title="Pick">
          Search by name and filter by site, MCE and owner numbers; pick up to 50.
        </Step>
        <Step n={2} title="Preview">
          Each cluster shows whether it can join (<strong>Ready</strong>; on another flavor, which needs{" "}
          <strong>Move to this flavor</strong>; already on it; or can&apos;t be imported, and why) and what will
          show as drift once it has: the configs a sync would add and remove per nodepool, and the missing add-ons.
        </Step>
        <Step n={3} title="Import">
          One Day1 MR per cluster writes only the flavor link (<InlineCode># specName</InlineCode>,{" "}
          <InlineCode># specVersion</InlineCode>) into its file&apos;s header, so each cluster is approved, merged
          or rejected on its own. Every pick is checked first: if one can&apos;t be imported, none opens. Nothing
          changes on the clusters. The last step lists each MR, and each cluster whose MR did not open and why.
          Once a cluster&apos;s MR merges it shows its differences as drift, and <strong>Sync to flavor</strong> on
          its page fixes them (see Drift Detection).
        </Step>
        <Step n={4} title="Its add-ons, in the same click">
          Once a cluster&apos;s import MR is open, Wingman asks Day2 for the add-ons the flavor lists and the
          cluster lacks: one install MR per team, in your name, with the values its file records, each naming the
          import MR (merge them together). The last step shows them under the cluster&apos;s MR, with what Day2
          did not open in its words; a cluster whose MR did not open has nothing asked. Day2 is asked four
          clusters at a time, and no more once it stops answering or the import has run 30 seconds: each of those
          says so, and its add-ons are installed from the cluster&apos;s add-ons page.
        </Step>
      </div>
    </>
  );
}

/** The docs page's "Flavors" section, `#specs`. */
/** Step 2 of a new flavor: its nodepools, each a named logical nodepool (ADR-0075). */
function NodepoolsStep() {
  return (
    <Step n={2} title="Nodepools">
      Add nodepools: each starts with the team&apos;s defaults (<InlineCode>nodepool-defaults.yaml</InlineCode>{" "}
      in the specs repo). Then choose how machine configs and tuning profiles work:{" "}
      <strong>Each nodepool its own</strong> (configs per nodepool, preset or locked by position, and tuning
      profiles per nodepool), or <strong>The same on every nodepool</strong>: one panel,{" "}
      <strong>On every nodepool</strong>, with one list of configs locked as a rule, so every nodepool of every
      cluster has exactly these configs, whatever its number or order, and, while its tuning switch is on, the
      tuning profiles every nodepool gets, locked the same way. Configs come from the picker: a file of{" "}
      <InlineCode>mc-files/</InlineCode> by name, or{" "}
      <InlineCode>nm-conf</InlineCode>, the cluster&apos;s own network config, with a hardware type (under
      the rule, each nodepool picks its own). The type starts at <strong>generic</strong> when the day1 repo has
      the generic template (<InlineCode>nm-conf-template.bu</InlineCode>, for any hardware, written as plain{" "}
      <InlineCode>nm-conf</InlineCode>). Each nodepool has a <strong>Name</strong>, required and unique in the
      flavor (<InlineCode>primary</InlineCode>, <InlineCode>replicas</InlineCode>): it is a logical nodepool, and on
      every cluster its NodePools are <InlineCode>{"<node type>-<zone>-<name>"}</InlineCode>, whatever node types
      the cluster picks; a cluster never adds a nodepool of its own, so a new one is a flavor change. A flavor
      saved before names were required still works (its nodepool&apos;s NodePools keep{" "}
      <InlineCode>{"<node type>-<zone>"}</InlineCode>), and its next save asks for one. Each nodepool presets its{" "}
      <strong>Node type</strong>{" "}
      (<InlineCode>r760-mtl</InlineCode>, never a zone): a cluster gets one NodePool of it in every zone its MCE has,
      each with the nodepool&apos;s configuration and its own zone label. The picker lists the fleet&apos;s node
      types, <InlineCode>&lt;flavor&gt;-&lt;mtl|kv&lt;cpu&gt;&gt;</InlineCode> and never a site: those the MCEs&apos;
      InfraEnvs make and those server-scan has servers of (every server is named{" "}
      <InlineCode>ocp-&lt;flavor&gt;-&lt;size&gt;-&lt;site&gt;-&lt;serial&gt;</InlineCode>), each saying bare metal or a
      VM&apos;s vCPUs, the sites with how many servers and how many herzi could install, and the MCEs that have it.
      One the fleet does not have yet may be typed when it follows the convention (<InlineCode>c220-kv4</InlineCode>);
      an older name off it (<InlineCode>hp-gen11-site1-64c</InlineCode>) only from the list, and it is one NodePool on
      that InfraEnv; the node type is only where a cluster starts, and a cluster may add others to the nodepool.
      A collapsed nodepool&apos;s line starts with its name, then its node type. Its
      node labels never set <InlineCode>topology.kubernetes.io/zone</InlineCode>: that one is each zone&apos;s. A nodepool saved with an
      InfraEnv instead is one NodePool in that zone; <strong>Preset node type</strong> turns it into its node type.
      Node labels are preset or locked per nodepool, a lock holding in every zone. A flavor never sets replicas:
      what a cluster is belongs to the flavor, how big it is to each cluster, which sets its replicas per zone at
      create and changes them over its life. A flavor saved before 3.75.0 may still set them (a preset, a lock, a
      ratio): the editor says so, a create takes them only as each zone&apos;s starting number (never a lock, never
      drift), and the next save drops them.
      <strong> Tuning profiles</strong> come from <InlineCode>tuning/</InlineCode> in the day1 repo (see Tuning
      profiles below); locking them locks the same profiles on every nodepool. Where your operator turns it
      on, <strong>Other inputs</strong> has <strong>Also draws from</strong>: node types and zones a nodepool
      may take nodes from beside its own, as a preset each cluster may change. Where the specs project&apos;s template
      writes it, a nodepool&apos;s <strong>Scale-down policy</strong> (which nodes leave first when it scales
      down) is a preset or locked; a lock fixes a policy, never the platform default. Each nodepool&apos;s card
      collapses to its name, its node type, InfraEnv or hardware and its number of machine configs; a new one opens.
    </Step>
  );
}

export function FlavorsSection() {
  return (
    <section>
      <SectionHeader id="specs" icon={Layers} title="Flavors" subtitle="What every cluster of a kind gets, and what it may change" />
      <p className="text-sm text-muted-foreground leading-relaxed mb-5">
        A flavor is a reusable class of cluster (the API and the specs repo call it a spec). It sets how many
        nodepools a cluster starts with, gives each value it sets either as a <strong>preset</strong> or{" "}
        <strong>locked</strong>, and lists the Day2 add-ons its clusters should have. Every flavor fills the same
        shared template, <InlineCode>cluster-template.j2</InlineCode> in the specs repo, so flavors differ in
        values, not in templates.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-6">
        {[
          { title: "Preset", desc: "Prefilled in the create form; a cluster may change it. A preset never drifts." },
          { title: "Locked", desc: "Fixed: every cluster gets exactly this value, the create form shows it read-only and day1 refuses another, and a later edit of the file shows as drift. Lockable: the owner numbers, the platform, the image mirrors and whether the MCE's default mirrors are kept, per nodepool its machine configs and node labels, and the tuning profiles of every nodepool." },
        ].map(({ title, desc }) => (
          <TermCard key={title} title={title} desc={desc} />
        ))}
      </div>

      <h3 className="text-base font-semibold mb-4">Creating a flavor — worked example</h3>
      <p className="text-sm text-muted-foreground mb-4">
        We will walk through <InlineCode>agent-baseline</InlineCode>: every nodepool of its clusters gets the
        team&apos;s machine configs, and every cluster gets the redbull team&apos;s cluster-roles add-on. Go to{" "}
        <strong>Flavors</strong> → <strong>New Flavor</strong>; the editor has four parts, listed in the bar at
        the top, which also counts the problems in each. Basics, Nodepools and Add-ons collapse: click a
        part&apos;s header and it shrinks to one line (the name and version, the nodepools and their node types, the
        add-ons) with its problem count; <strong>Collapse all</strong> in the bar gives the whole flavor at a
        glance. Clicking a part in the bar, or a problem, opens what holds it. On an existing flavor, the parts
        you collapsed stay collapsed the next time you edit it in this browser.
      </p>
      <div className="space-y-4 mb-6">
        <Step n={1} title="Basics">
          The name <InlineCode>agent-baseline</InlineCode> (a lowercase DNS label; a flavor keeps its name), a
          version and a description. Under <strong>Owner and platform</strong>, the owner numbers (digits only)
          and the platform. Each has a <strong>Preset | Locked</strong> switch: leave a preset empty and each
          cluster fills it in. <strong>Image mirrors</strong>, optional, are the cluster&apos;s own registry mirrors
          (see Image mirrors below). Other template inputs can be preset too, in the collapsed group below.
        </Step>
        <NodepoolsStep />
        <Step n={3} title="Add-ons">
          Move charts from <strong>Available</strong> (the catalog, by team) to <strong>Selected</strong>, the arrow
          between them: <strong>Add</strong> takes a chart out of Available, and removing it from Selected puts it
          back in its place. Drag the selected charts into install order. The gear opens{" "}
          <strong>Configure overrideable fields</strong>: the values a cluster&apos;s creator may set for that
          add-on. Everything else comes from the chart&apos;s defaults.
        </Step>
        <Step n={4} title="Review">
          Lists what every cluster gets (<strong>Locked</strong>) and what it starts from (<strong>Presets</strong>),
          and shows the flavor file. On an existing flavor&apos;s edit page it also previews the cluster file the
          flavor produces, on an MCE and release you choose. <strong>Review &amp; Create</strong> runs day1&apos;s
          checks and <strong>Confirm — Create Flavor MR</strong> opens the MR in the specs repo; the flavor can be
          used once it is merged. Every refusal shows at its field.
        </Step>
      </div>

      <CodeBlock language="The flavor file — specs/agent-baseline.yaml">
{`apiVersion: wingman.io/v1
kind: ClusterSpec
metadata:
  name: agent-baseline
  description: Every nodepool gets the team's machine configs
  version: "1.0.0"
spec:
  day1:
    structure:                 # clusters start with one nodepool
      nodepools:
        - configs: [{}, {}, {}]
    locked_paths:              # fixed; every other value is a preset
      - nodepools[*].configs   # the rule: every nodepool, exactly these
    values:
      nodepools:
        - configs:
            - name: nm-conf    # the cluster's own network config,
              hardware: dell   #   written as nm-conf-<clusterName>-dell
            - name: workers-chrony-configuration
            - name: nic-ring-buffer
  day2:
    addons:
      - team: redbull
        name: cluster-roles
        version: main
        overrideable: []       # the values a creator may set`}
      </CodeBlock>

      <h3 className="text-base font-semibold mt-6 mb-3" id="tuning-profiles">Tuning profiles</h3>
      <p className="text-sm text-muted-foreground leading-relaxed mb-4">
        A nodepool can carry node tuning: OpenShift <InlineCode>Tuned</InlineCode> and{" "}
        <InlineCode>PerformanceProfile</InlineCode> manifests kept in <InlineCode>tuning/</InlineCode> at the day1
        repo&apos;s root, one file per profile (<InlineCode>tuning/&lt;name&gt;.yaml</InlineCode>), and a variant for one
        cluster in <InlineCode>tuning/&lt;cluster&gt;/&lt;name&gt;.yaml</InlineCode>. Wingman reads them and never writes
        there. A nodepool&apos;s <strong>Tuning profiles</strong> picker offers the shared profiles, each with its kind and
        summary; the cluster file gets only the names (<InlineCode>tuningConfig</InlineCode>), and the day1 CI injects
        the manifests (<InlineCode>tuningConfigmap</InlineCode>, which Wingman never writes). A nodepool takes any number
        of Tuned profiles but at most one PerformanceProfile (a NodePool references one): picking another replaces it.
        A Tuned that builds on a PerformanceProfile the nodepool lacks shows a warning with a button that adds it. Locked, every nodepool of
        every cluster has exactly these profiles, in any order; a cluster whose nodepools name others shows drift, and
        a sync writes the names. Changing a nodepool&apos;s tuning can reboot its nodes (a PerformanceProfile, kernel
        arguments), so the sync names those nodepools before it opens its MR. Files in{" "}
        <InlineCode>tuning/</InlineCode> that break the rules are listed for admins and never offered; without the
        folder the picker is empty and nothing else changes.
      </p>
      <p className="text-sm text-muted-foreground leading-relaxed mb-4">
        With the configs <strong>The same on every nodepool</strong>, the tuning profiles are part of the{" "}
        <strong>On every nodepool</strong> panel, behind its <strong>Same tuning profiles on every nodepool</strong>{" "}
        switch. Choosing that mode turns it on with Nodepool 1&apos;s profiles for every nodepool, unless the
        nodepools already name different ones (it then starts off and nothing is overwritten; turning it on gives
        every nodepool Nodepool 1&apos;s) or <InlineCode>tuning/</InlineCode> offers none. On, the panel&apos;s picker
        sets every nodepool&apos;s profiles, locked as the rule, and each nodepool names them; a rule with no profile
        is refused, so pick some or turn the switch off. Off, each nodepool keeps its own picker, as a preset. Going
        back to <strong>Each nodepool its own</strong> drops both rules: every nodepool keeps its configs and its
        profiles as presets.
      </p>

      <h3 className="text-base font-semibold mt-6 mb-3" id="image-mirrors">Image mirrors</h3>
      <p className="text-sm text-muted-foreground leading-relaxed mb-4">
        Some teams deploy operators of their own and pull them from their own registry. A flavor may give its
        clusters their own image mirrors, under <strong>Image mirrors</strong> in Basics: each entry is a{" "}
        <strong>source</strong> (a registry or repository, like <InlineCode>registry.example.com/team/operators</InlineCode>)
        and one or more <strong>mirrors</strong> it is pulled from. They are written to the cluster file&apos;s{" "}
        <InlineCode>imageContentSources</InlineCode> (the template input <InlineCode>image_content_sources</InlineCode>),
        and the hostedclusters-setup chart merges them with the MCE&apos;s default mirrors
        (<InlineCode>defaultImageContentSources</InlineCode>): one source&apos;s mirrors are joined. The switch{" "}
        <strong>Keep the MCE&apos;s default mirrors</strong>, on by default, can be turned off: the file then gets{" "}
        <InlineCode>disableIdmsMerge: true</InlineCode> (the input <InlineCode>disable_idms_merge</InlineCode>) and
        the cluster uses only its own mirrors. Turning it off with no mirrors of the cluster&apos;s own is refused: the
        cluster would have none.
      </p>
      <p className="text-sm text-muted-foreground leading-relaxed mb-4">
        Both are optional. Unset, nothing is written and every cluster gets the MCE&apos;s default mirrors, as
        before; existing flavors and clusters do not change. Each is a preset (the create form starts from it and a
        cluster may change it) or locked as a whole: the create form shows it read-only, a file that holds other
        mirrors, or another switch, shows as drift, and a sync or the per-cluster MR of a new version writes{" "}
        <InlineCode>imageContentSources</InlineCode> and <InlineCode>disableIdmsMerge</InlineCode>. The flavor&apos;s
        Overview lists them under Cluster inputs.
      </p>
      <Callout type="warning" title="The specs repo's template must render them">
        The shared <InlineCode>cluster-template.j2</InlineCode> writes the cluster file, so it must read{" "}
        <InlineCode>image_content_sources</InlineCode> and <InlineCode>disable_idms_merge</InlineCode>. Until it does,
        a flavor that sets them is refused at save and listed with a warning, and a create from it is refused, rather
        than writing a cluster without its mirrors. The upgrade guide <InlineCode>docs/upgrade/3.44-to-3.45.md</InlineCode>{" "}
        gives the lines to add.
      </Callout>

      <AddingExistingClusters />

      <div className="mt-5 space-y-4">
        <Callout type="tip" title="Example comments in the template">
          A <InlineCode># Example: value</InlineCode> or <InlineCode>{"{# Example: value #}"}</InlineCode> comment
          on a line just before an input in <InlineCode>cluster-template.j2</InlineCode> becomes that field&apos;s
          hint in the create form.
          <div className="mt-2">
            <CodeBlock language="cluster-template.j2 snippet">
{`  {# Example: dell-r660-site1-128c-1024gb-5tb #}
  - infraEnvName: {{ np.infra_env }}`}
            </CodeBlock>
          </div>
        </Callout>
        <Callout type="warning" title="An edit is a new version, and reaches each cluster through its own MR">
          Saving an edit needs a new version: a version, once saved, never changes, because each cluster is
          compared with the version it is on. Merging the flavor&apos;s MR rewrites no cluster file. Instead Wingman
          opens one Day1 MR per cluster that follows the flavor on an older version, and each customer merges
          theirs when ready (see Rolling out a new version, under Drift Detection). Until then the cluster shows{" "}
          <strong>Update MR open</strong>, not drift. A flavor that clusters follow cannot be deleted; delete or
          move them first.
        </Callout>
      </div>
    </section>
  );
}
