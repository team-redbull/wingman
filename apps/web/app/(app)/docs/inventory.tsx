import { Boxes } from "lucide-react";
import { Callout, InlineCode, SectionHeader, Step, TermCard } from "./docs-parts";
import { AddNodeSection } from "./inventory-add-node";

/** A pool row's four numbers, as the column headers' tooltips say them. */
const COLUMNS = [
  {
    title: "Available",
    desc: "Agents already in this MCE's inventory and in no cluster. A NodePool on this InfraEnv that is short of nodes takes one.",
  },
  {
    title: "Ready",
    desc: "Free servers in server-scan named for this pool that a pool draw could pick today: healthy and reachable, unlocked, out of maintenance. The workflow still checks each one itself, so a run may still refuse one. A dash when the pool's servers' names are unknown.",
  },
  {
    title: "Needs fix",
    desc: "Free servers named for this pool that a pool draw never picks: server-scan does not call them healthy, or cannot reach their BMC.",
  },
  {
    title: "Total",
    desc: "Available + Ready + Needs fix: what the pool reaches once every free server named for it is fixed and installed. Locked, in-maintenance and contested servers are not counted.",
  },
] as const;

/** The docs page's "Inventory Management" section, `#inventory` (ADR-0057 and its amendments). */
export function InventorySection() {
  return (
    <section>
      <SectionHeader id="inventory" icon={Boxes} title="Inventory Management" subtitle="An MCE's server pools, every add-server run, installing servers, and adding a node to an MCE" badge="Admins" />
      <p className="text-sm text-muted-foreground leading-relaxed mb-4">
        A server reaches a hosted cluster in two steps. The platform&apos;s <InlineCode>add-server-to-mce</InlineCode>{" "}
        workflow makes it an Agent in one of an MCE&apos;s InfraEnv pools (the inventory); then any NodePool on that
        InfraEnv that is short of nodes takes a free Agent, whatever its cluster (never a used one, below). herzi, one per MCE hub, starts the same
        workflow by itself to keep the pools topped up, so the customers&apos; demand is filled without them.{" "}
        <strong>Inventory Management</strong>, in the Infrastructure workspace&apos;s sidebar, shows both, for admins
        only; a seed is an MCE like any other, since herzi fills its pools too.
      </p>

      <h3 className="text-base font-semibold mb-3">One MCE at a time</h3>
      <p className="text-sm text-muted-foreground leading-relaxed mb-4">
        The picker at the top shows one MCE: day1&apos;s MCEs by site, each with its available Agents. An MCE
        server-scan names no server on is still offered, marked <strong>not in server-scan</strong>. The page opens on
        the MCE you picked last in this browser, else the first with something to show. The MCE is in the address,{" "}
        <InlineCode>/inventory?mce=&lt;name&gt;</InlineCode>, so a link opens it (each Customer MCE and each MCE
        on the Infrastructure Overview&apos;s Free Servers does); an MCE the day1 repo does not have shows the
        first one, saying so. The header&apos;s total available is every MCE&apos;s, and its <strong>Install servers</strong> opens on the MCE
        shown.
      </p>
      <p className="text-sm text-muted-foreground leading-relaxed mb-4">
        <strong>InfraEnvs</strong>, beside the table, picks the pools shown, several at once: find them by the words
        of their name, in any order (<InlineCode>r650 az1</InlineCode> finds <InlineCode>r650-mtl-az1</InlineCode>),
        check each (Enter in the search checks the first one found), or <strong>Pick the n found</strong>; none
        picked shows every pool. A search this MCE has nothing for lists what it finds <strong>on other MCEs</strong>:
        one shows its MCE with it picked. The picked names
        are listed under it, each with its own remove button, and <strong>Unpick all</strong> empties them. They are
        names, not one MCE&apos;s: a pool is named <InlineCode>&lt;flavor&gt;-&lt;mtl|kv&lt;cpu&gt;&gt;-&lt;zone&gt;</InlineCode>,
        with no hub and no site, so the hubs of a site have the same ones. Changing the MCE keeps them: the new MCE
        shows those it has and lists those it lacks as <strong>kept for the other MCEs</strong>, still picked. They are
        in the address too (<InlineCode>&amp;infraEnv=&lt;a&gt;,&lt;b&gt;</InlineCode>) and this browser remembers them
        with the MCE.
      </p>
      <p className="text-sm text-muted-foreground leading-relaxed mb-5">
        The table&apos;s own filters narrow it further: a search on the words of the name; <strong>Zone</strong> and{" "}
        <strong>Size</strong>, from the names that follow the convention (an older name is found by the search
        only); and <strong>Only with servers</strong>. <strong>n of m InfraEnvs</strong> says how many show; when none
        does, <strong>Clear filters</strong> clears them and the InfraEnvs picked, and an InfraEnv the search finds on
        another MCE is offered beside it. Click <strong>InfraEnv</strong> or{" "}
        <strong>Available</strong> in the header to sort by name or by available, most first. A long table scrolls in
        its own frame with its header in view.
      </p>

      <h3 className="text-base font-semibold mb-3">The pools</h3>
      <p className="text-sm text-muted-foreground leading-relaxed mb-4">
        The MCE shown has its servers <strong>available</strong>, <strong>in clusters</strong> and its{" "}
        <strong>total</strong>, then a row per InfraEnv pool. The counts are server-scan&apos;s: an MCE it names no server on says{" "}
        <strong>not in server-scan</strong>, never zero. A pool&apos;s servers are named by its InfraEnv&apos;s
        agentLabels, as the workflow&apos;s pool draw names them: <InlineCode>ocp-&lt;flavor&gt;-&lt;size&gt;-&lt;site&gt;-…</InlineCode>{" "}
        from <InlineCode>redbull.io/flavor</InlineCode>, <InlineCode>redbull.io/size</InlineCode> and{" "}
        <InlineCode>redbull.io/site</InlineCode>. The zone is in no server&apos;s name: an InfraEnv labelled{" "}
        <InlineCode>topology.kubernetes.io/zone</InlineCode> draws only the servers server-scan has in that zone, so
        its Ready and Needs fix count only those, and a server server-scan has no zone for is never drawn into it: the
        row says how many (<strong>+2 no zone</strong>; an admin sets their zone in server-scan). An InfraEnv without the
        zone label draws from every zone. An available server that no one InfraEnv&apos;s labels name, or several do
        and its zone does not pick one (and no lock places it), is counted under <strong>No single InfraEnv</strong>,
        not guessed. An InfraEnv that lacks one of the labels, or whose zone label is not{" "}
        <InlineCode>az&lt;N&gt;</InlineCode> (<InlineCode>az1</InlineCode>), is marked: the workflow refuses a pool
        draw into it. Each number&apos;s header explains it in a tooltip:
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
        {COLUMNS.map(({ title, desc }) => (
          <TermCard key={title} title={title} desc={desc} />
        ))}
      </div>
      <p className="text-sm text-muted-foreground leading-relaxed mb-5">
        Where this deployment does not read the MCE&apos;s own InfraEnv list (live status off), the pools are the
        InfraEnvs its cluster files name, and the page says so in one quiet line. Without their labels a pool&apos;s
        servers&apos; names are unknown: it counts none ready, and its list is every free server.
      </p>
      <Callout type="info" title="Used Agents, waiting for herzi to remove">
        herzi labels every Agent installed in a cluster <InlineCode>redbull.io/claimed</InlineCode>. Once such
        an Agent is free again (a scale-down, an uninstall, a deleted cluster, or a <InlineCode>Replace</InlineCode>{" "}
        upgrade, which frees every machine it replaces, so it consumes fresh servers for good) it is{" "}
        <strong>used</strong>: herzi never counts it as supply again, no NodePool that excludes the label
        takes it, and herzi takes it out of the MCE once removal is turned on for its pool in herzi&apos;s config (by
        default herzi only logs what it would remove). It is never counted as available or in a total: the MCE and its
        pool say <strong>2 used</strong>, with the servers in the tooltip. herzi removes none of them while a NodePool
        that could take them lacks the exclusion, so the MCE then lists the NodePools of its cluster files that lack it
        by cluster, each linked to its page; each cluster takes the exclusion through its own merge request, and a{" "}
        <InlineCode>Replace</InlineCode> NodePool is left out of it. That list is what Wingman can see: herzi may also
        wait on NodePools no cluster file holds, on AgentMachineTemplates and on AgentMachines still waiting for an
        Agent. Used Agents are read from the MCE, so with live status off they are not shown.
      </Callout>
      <p className="text-sm text-muted-foreground leading-relaxed mt-4 mb-5">
        A pool also shows what herzi marked on its InfraEnv, as a small badge with the details in its tooltip:{" "}
        <strong>herzi ignores</strong> (it orders nothing there and counts none of its supply, but still labels and
        retires its used servers), <strong>herzi paused</strong> (it orders nothing there and removes none of its used
        servers), <strong>herzi ordering</strong> (an order in flight; it orders nothing more until the
        time shown) or <strong>no hardware</strong> (its last order found none, and it tries one server at a time).
        herzi&apos;s own settings and numbers are in its config and metrics, which Wingman does not read.
      </p>

      <h3 className="text-base font-semibold mb-3">The runs</h3>
      <p className="text-sm text-muted-foreground leading-relaxed mb-5">
        <strong>Runs</strong> lists the platform&apos;s add-server runs on every MCE and into every InfraEnv,
        herzi&apos;s and people&apos;s, whatever is picked above, newest first: when
        each started, who, its pool, its server, its status and its error, in the workflow&apos;s words. A run that named
        its server is a <strong>Person</strong>&apos;s; a pool draw is <strong>herzi or a person</strong>, since the
        orchestrator does not record who. A run that installed its server below HEALTHY on request says <strong>below HEALTHY</strong>, with the tier in a tooltip.
      </p>
      <p className="text-sm text-muted-foreground leading-relaxed mb-5">
        The runs come in two parts, each a table under its own heading, their columns lined up. <strong>Now</strong>
        shows every run still going and every run started in the last hour, all of them, with how many; when there is
        none it says so in one line. <strong>History</strong> shows the older runs,
        the newest 10 first, with how many there are (<strong>10 of 37</strong>); <strong>Show 10 more</strong> adds
        ten at a time. A run that has ended moves from Now to History on its own an hour after it started. Wingman
        reads the orchestrator&apos;s newest 50 runs, so older ones are not shown.
      </p>

      <h3 className="text-base font-semibold mb-3">Install servers</h3>
      <div className="space-y-4 mb-5">
        <Step n={1} title="Open the dialog">
          An admin&apos;s <strong>Install servers</strong> beside the title, which opens it on the MCE shown, or{" "}
          <strong>Install</strong> on a pool row, which opens it on that MCE and pool.
        </Step>
        <Step n={2} title="Choose the MCE and the pool">
          Pick the MCE and its InfraEnv, or type another InfraEnv name (in the search, when it finds none of the
          pools, the name you typed is offered as a choice): the workflow checks the MCE has it before it takes a
          server.
        </Step>
        <Step n={3} title="Let the pool pick, or choose servers">
          <strong>Max health</strong> (HEALTHY by default) is the worst server-scan health the install accepts:
          a pool pick takes the best server it finds down to it, and Choose servers lists only the servers within it
          (a line under the list counts those it hides). <strong>Let the pool pick</strong> takes a number (up to 20) and leaves the choice to the workflow.{" "}
          <strong>Choose servers</strong> lists the free servers named for the pool, or every free server when the
          pool&apos;s labels are unknown or lacking, saying so (up to 20 at once); click a server&apos;s row to
          choose it, and again to drop it. A locked,
          in-maintenance or contested server is listed with why and cannot be chosen; one whose BMC server-scan
          cannot reach or whose health is unknown is not listed, as no level installs it (the pool&apos;s Needs fix
          count shows it, <strong>fix first</strong>). A long list has a
          search (name, hardware or problem), <strong>Status</strong> and <strong>Hardware</strong> dropdowns (tick
          several values; none is all) and <strong>Chosen only</strong>;{" "}
          <strong>Pick the n shown</strong> chooses every server the filters show that can be chosen.
        </Step>
        <Step n={4} title="Install">
          Before anything is sent the dialog says what an install does: the server <strong>joins the MCE&apos;s pool,
          not one cluster</strong>; there is <strong>one run per server</strong>; and <strong>sending again installs
          more</strong>. The runs appear under Runs.
        </Step>
      </div>
      <div className="space-y-3">
        <Callout type="warning" title="Installing below HEALTHY">
          Set <strong>Max health</strong> to WARNING, MAJOR or CRITICAL (the workflow&apos;s{" "}
          <InlineCode>max_health</InlineCode>). With <strong>Let the pool pick</strong>, each run takes the best
          server it finds: HEALTHY first, then each worse tier down to the one chosen. With{" "}
          <strong>Choose servers</strong>, the <strong>Needs fix</strong> servers within it are listed and can be
          checked; lowering it hides and unchecks those it no longer takes. <strong>Install</strong> then asks first, in{" "}
          <strong>Install below HEALTHY?</strong>: it lists each chosen server that needs a fix with what server-scan
          shows wrong, says the level the request accepts, and that the workflow still refuses a network that is not
          HEALTHY, a BMC it cannot reach, and its safety refusals. Only <strong>Install, accepting</strong> the level
          sends it; Back and Cancel send nothing.
        </Callout>
        <Callout type="info" title="When Install servers is greyed out">
          Installing needs <InlineCode>DAY1_ADD_SERVERS</InlineCode> on (the chart&apos;s{" "}
          <InlineCode>day1.addServers.enabled</InlineCode>, off by default) and the workflows orchestrator. Without them
          an admin sees the button greyed out with the reason in its tooltip. The page itself
          needs server-scan (<InlineCode>SERVER_SCAN_URL</InlineCode>), or it says{" "}
          <strong>Inventory Management is not set up</strong>.
        </Callout>
        <Callout type="danger" title="A start is never retried">
          If Wingman sent a start and got no answer, some servers may have started: look at the runs before you send
          again, since sending again installs more.
        </Callout>
      </div>
      <AddNodeSection />
    </section>
  );
}
