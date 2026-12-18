import { Scale } from "lucide-react";
import { Callout, CodeBlock, InlineCode, SectionHeader } from "./docs-parts";

/** The docs page's "Policies" section, `#policies` (ADR-0076). */
export function PoliciesSection() {
  return (
    <section>
      <SectionHeader id="policies" icon={Scale} title="Policies" subtitle="The platform's rules no flavor owns: limits and replacements" badge="Admins" />
      <p className="text-sm text-muted-foreground leading-relaxed mb-4">
        <strong>Policies</strong>, in the Infrastructure workspace&apos;s sidebar, lists the platform&apos;s policies. Each is a
        file in the day1 repo, <InlineCode>policies/&lt;name&gt;.yaml</InlineCode>, of one of two kinds. A{" "}
        <strong>limit</strong> counts <InlineCode>cluster-nodes</InlineCode> (a cluster file&apos;s replicas, summed) or{" "}
        <InlineCode>mce-servers</InlineCode> (the servers server-scan registers to the MCE) against a maximum. A{" "}
        <strong>replacement</strong> names a machine config deprecated for another, or the cluster&apos;s own network config
        moved from some hardware types&apos; templates to another&apos;s, with an optional deadline.
      </p>
      <p className="text-sm text-muted-foreground leading-relaxed mb-4">
        Each row says what the policy finds today, measured on every read: how many clusters or MCEs are over a limit, or
        how many clusters still list what a replacement replaces. Open a row to see who, linked; a replacement also names
        the flavors that still list it (their next version swaps it).
      </p>
      <CodeBlock language="policies/chrony-to-ntp.yaml">
{`apiVersion: wingman.io/v1
kind: Policy
metadata:
  name: chrony-to-ntp
  description: worker-ntp-configuration replaces workers-chrony-configuration.
spec:
  replace:
    machineConfig:
      from: workers-chrony-configuration
      to: worker-ntp-configuration
    deadline: 2027-03-31        # optional`}
      </CodeBlock>
      <h3 className="text-base font-semibold mt-6 mb-3">A limit blocks growth and keeps what is over</h3>
      <p className="text-sm text-muted-foreground leading-relaxed mb-4">
        A change that takes a cluster or an MCE over a limit, or further over it, is refused, naming the policy: a create,
        Edit cluster, the edit of a pending merge request, a Scale and a KV cluster&apos;s create for{" "}
        <InlineCode>cluster-nodes</InlineCode>; Install servers for <InlineCode>mce-servers</InlineCode> (server-scan
        must answer). A cluster or an MCE already over is kept: it may shrink, and take any change that does not grow
        it. A cluster over a limit says so under its header (<InlineCode>46 / 40 nodes</InlineCode>), and Customer MCEs
        marks an MCE over its server limit (<InlineCode>23 / 20 servers</InlineCode>).
      </p>
      <h3 className="text-base font-semibold mt-6 mb-3">A replacement reaches new things at once, existing clusters with a change that rolls them</h3>
      <p className="text-sm text-muted-foreground leading-relaxed mb-4">
        The create form, the flavor editor and a new nodepool offer the new config and start with it where the nodepool
        defaults name the old one; the old one is not offered, and where it is still listed it says{" "}
        <InlineCode>replaced by …</InlineCode> (a flavor that lists it swaps it in its next version). In{" "}
        <strong>Edit cluster</strong>, when the edit already changes a NodePool&apos;s machine configs or tuning (or adds
        one), Review &amp; Submit offers each pending replacement for it as a ticked checkbox you may untick; the diff and
        the merge request hold the ticked ones. A change of replicas, owners or labels alone is offered none, since a
        machine-config change rolls every node of the NodePool. A flavor cluster takes a replacement only through its
        flavor&apos;s next version, so an edit never breaks the flavor&apos;s lock.
      </p>
      <p className="text-sm text-muted-foreground leading-relaxed mb-4">
        A cluster&apos;s page lists each replacement still pending on it under its header{" "}
        (<InlineCode>workers-chrony-configuration → worker-ntp-configuration pending · Apply</InlineCode>,{" "}
        <strong>overdue</strong> after the deadline). <strong>Apply</strong> opens that cluster&apos;s own merge request,
        swapping it on every NodePool that lists it, for a cluster no other change will reach before the deadline; a
        flavor cluster names its flavor instead. Upgrades carry no replacement: the upgrade-cluster workflow writes the
        file itself.
      </p>
      <p className="text-sm text-muted-foreground leading-relaxed mb-4">
        When nothing uses what a replacement replaces any more (no cluster, flavor, open merge request or default, the
        rule of the Configs page), its row says <strong>done</strong> and offers <strong>Retire</strong>: one merge
        request that deletes the old config&apos;s files still in <InlineCode>mc-files/</InlineCode> and the policy
        together, approved by another admin.
      </p>
      <div className="space-y-3 mt-4">
        <Callout type="info" title="New policy, Edit and Remove open merge requests">
          <strong>New policy</strong> is a short form per kind with a live preview of its effect (&quot;3 clusters are over
          40 today: kept, and they cannot grow.&quot;). A replacement&apos;s <InlineCode>to</InlineCode> must be in{" "}
          <InlineCode>mc-files/</InlineCode>, and its hardware types templates there. Saving, editing or removing opens a
          merge request in the day1 repo, which another admin approves in Approvals; nothing changes until it merges.
        </Callout>
        <Callout type="warning" title="A network-config replacement is riskier">
          If the new template does not fit a server&apos;s NICs, its nodes come back without network, and Wingman cannot
          check that. Apply it on one cluster per hardware type first.
        </Callout>
      </div>
    </section>
  );
}
