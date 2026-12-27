import { Callout, InlineCode } from "./docs-parts";

/** The Inventory Management section's "Add node" part: a node of the MCE itself (ADR-0082). */
export function AddNodeSection() {
  return (
    <>
      <h3 className="text-base font-semibold mt-6 mb-3" id="add-node">Add node</h3>
      <p className="text-sm text-muted-foreground leading-relaxed mb-4">
        <strong>Add node</strong>, on the panel of the MCE or seed shown, adds a server to <strong>that cluster itself</strong>{" "}
        through the platform&apos;s <InlineCode>add-server-to-upi</InlineCode> workflow. Install servers does something else:
        it makes a server an Agent, which a hosted cluster then takes.
      </p>
      <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted-foreground leading-relaxed mb-4">
        <li>
          <strong>Server</strong>: the free servers at the MCE&apos;s site, found by the words of their name or hardware. One
          that cannot be a node is listed with why and cannot be picked; one whose name gives no site is offered at every
          site and says so, since only you know where it is. One whose name puts it at another site is not listed.
        </li>
        <li>
          <strong>Install disk</strong>: required, with no default, since everything on it is wiped. It is{" "}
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
        Its run joins Runs, with who asked for it and <strong>Own node</strong> as its pool. When one of the two
        workflows&apos; runs cannot be read, the other&apos;s are shown and a line says which are missing.
      </p>
      <Callout type="info" title="When Add node is greyed out">
        It needs <InlineCode>DAY1_ADD_MCE_NODES</InlineCode> on (off by default) and the workflows orchestrator; the reason is in
        its tooltip. It also needs the platform&apos;s worker for that cluster: without one a run is accepted and waits, which
        Wingman cannot see beforehand. A start is never retried here either: with no answer, look at the runs first.
      </Callout>
    </>
  );
}
