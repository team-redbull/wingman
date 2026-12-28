import { Callout, InlineCode } from "./docs-parts";

/** The Workspaces section's "An MCE's page" part: its own nodes, Add nodes, its clusters and its configuration (ADR-0082). */
export function McePageSection() {
  return (
    <>
      <h3 className="text-base font-semibold mt-6 mb-3" id="mce-page">An MCE&apos;s page</h3>
      <p className="text-sm text-muted-foreground leading-relaxed mb-4">
        A Customer MCE&apos;s row, a seed&apos;s name and Search open its page: its own <strong>Nodes</strong>, the{" "}
        <strong>Clusters</strong> it hosts, and its <strong>Configuration</strong>, read-only, as the day1 repo has it.{" "}
        <strong>Inventory</strong>, at the top, opens the servers free for its hosted clusters.
      </p>
      <p className="text-sm text-muted-foreground leading-relaxed mb-4">
        With live status on, the nodes are the MCE&apos;s own list: role, Ready or cordoned, and pods against the most each
        takes. Without it they are the servers server-scan has installed in that cluster: its physical workers only, with no
        state, and the count says so. When neither can be read the page says <strong>Unknown</strong> and why.
      </p>
      <p className="text-sm text-muted-foreground leading-relaxed mb-4" id="add-node">
        <strong>Add nodes</strong>, beside them, adds servers to <strong>that cluster itself</strong> through the
        platform&apos;s <InlineCode>add-server-to-upi</InlineCode> workflow, one run per server, up to 20 at once.
        Inventory Management&apos;s Install servers does something else: it makes a server an Agent, which a hosted cluster
        then takes.
      </p>
      <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted-foreground leading-relaxed mb-4">
        <li>
          <strong>Let the pool pick</strong>: a server type (<InlineCode>r760</InlineCode>, from the servers&apos; names), a
          zone or any, and how many. The workflow picks them among the free servers of that type at the MCE&apos;s site. A
          server with no zone in server-scan is picked only from any zone.
        </li>
        <li>
          <strong>Choose servers</strong>: the free servers at the site, found by the words of their name, zone or hardware.
          One that cannot be a node is listed with why and cannot be chosen; one whose name gives no site is offered at
          every site and says so, since only you know where it is. One whose name puts it at another site is not listed.
        </li>
        <li>
          <strong>Install disk</strong>: required, with no default, since everything on it is wiped. All the servers of one
          request are installed on the same path, so add servers whose disk is elsewhere apart. It is{" "}
          <InlineCode>/dev/&lt;name&gt;</InlineCode> or, better, <InlineCode>/dev/disk/by-path/&lt;path&gt;</InlineCode>: a
          name such as <InlineCode>/dev/sda</InlineCode> can move to another disk between boots. On the server,{" "}
          <InlineCode>udevadm info -q property -n /dev/sda</InlineCode> prints that path.
        </li>
        <li>
          <strong>Bond mode</strong>, folded away: how its two network cards are joined, <InlineCode>802.3ad</InlineCode> unless
          you choose <InlineCode>active-backup</InlineCode>.
        </li>
      </ul>
      <p className="text-sm text-muted-foreground leading-relaxed mb-5">
        A server on its way in shows above the nodes: its step, who asked and how long. Until the workflow has picked one,
        what it picks from (<InlineCode>r760-mtl-az1</InlineCode>) stands in for its name. It stays there a day after its run
        ends, or until it is listed as a node.
      </p>
      <Callout type="info" title="When Add nodes is greyed out">
        It needs <InlineCode>DAY1_ADD_MCE_NODES</InlineCode> on (off by default) and the workflows orchestrator; the reason is in
        its tooltip. It also needs the platform&apos;s worker for that cluster: without one a run is accepted and waits, which
        Wingman cannot see beforehand. A start is never retried here either: with no answer, look at the nodes first.
      </Callout>
    </>
  );
}
