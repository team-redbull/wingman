import { Building2 } from "lucide-react";
import { Callout, InlineCode, SectionHeader, TermCard } from "./docs-parts";
import { McePageSection } from "./mce-page";

/** The two workspaces and what each holds, in the sidebar's order (ADR-0067). */
const WORKSPACES = [
  {
    title: "Customers",
    desc: "The tenants' side, and all a Viewer ever has: the Dashboard, Clusters (the tenants' hosted clusters), Flavors, Addons, Approvals, Audit and Lints, then Documentation and Settings.",
  },
  {
    title: "Infrastructure (admins)",
    desc: "What serves the customers: its Overview, Customer MCEs by site (each opens its page, with its nodes, clusters and configuration, and its cluster count its hosted clusters on the Clusters list), Seeds & KV Clusters, Inventory Management, Policies (the platform's limits and replacements), Configs (every machine config and tuning profile, what uses each, and Delete for one nothing uses), Quick Links, and links to Segments Manager's and Server Scan's own UIs.",
  },
] as const;

/** The kinds of cluster, as the platform's naming convention tells them apart. */
const KINDS = [
  { title: "Customer MCE", desc: "ocp4-<lc>-mce-<site>-<id>: a hub whose hosted clusters are the tenants'. Placement picks among them for a new cluster." },
  { title: "Seed", desc: "ocp4-<lc>-seed-<site>-<zone>-<id>: an MCE-level folder of the day1 repo that hosts one zone's KV clusters, never a tenant's." },
  { title: "KV cluster", desc: "ocp4-<lc>-kv-<site>-<zone>-<id>: a hosted cluster in a seed's folder, whose workers host the tenants' VM workers." },
  { title: "Tenant hosted cluster", desc: "Every other cluster file: a customer's, named by its flavor." },
] as const;

/** The docs page's "Workspaces" section, `#workspaces` (ADR-0067). */
export function WorkspacesSection() {
  return (
    <section>
      <SectionHeader id="workspaces" icon={Building2} title="Workspaces" subtitle="Customers for the tenants' side, Infrastructure for what serves them" />
      <p className="text-sm text-muted-foreground leading-relaxed mb-4">
        An Admin&apos;s top bar switches between two workspaces, each with its own sidebar; Documentation and Settings are
        in both and keep the workspace you came from. A Viewer is always in Customers and sees no switch: the MCEs, the
        seeds, the KV clusters and the inventory are never shown to them, and Wingman&apos;s services refuse them too.
        An Admin&apos;s Search (Ctrl K, ⌘K on a Mac) finds both workspaces&apos; pages, the KV clusters (tagged KV), the
        Customer MCEs and the seeds (each opens its page); a Viewer&apos;s finds none of them. It finds no
        server: Inventory Management lists them by pool.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-5">
        {WORKSPACES.map(({ title, desc }) => <TermCard key={title} title={title} desc={desc} />)}
      </div>
      <h3 className="text-base font-semibold mb-3">The kinds of cluster</h3>
      <p className="text-sm text-muted-foreground leading-relaxed mb-4">
        The platform&apos;s naming convention reserves <InlineCode>mce</InlineCode>, <InlineCode>seed</InlineCode> and{" "}
        <InlineCode>kv</InlineCode> as cluster flavors, so Wingman tells each folder and file of the day1 repo apart by its
        name (<InlineCode>&lt;lc&gt;</InlineCode> is prod, prep, test or dev):
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-5">
        {KINDS.map(({ title, desc }) => <TermCard key={title} title={title} desc={desc} />)}
      </div>
      <div className="space-y-3">
        <Callout type="tip" title="Your start page">
          <strong>Settings → Start page</strong> picks the page Wingman opens after you log in, and when you open its address
          in a new tab: the Dashboard unless you choose another of the sidebar&apos;s pages. An Admin first picks the
          workspace, Customers or Infrastructure, which starts on its overview, then may pick another page in it. A link to a page still opens that page, and once you are in, the
          Dashboard stays the Dashboard. It is kept in this browser; a page you may no longer open starts you on the
          Dashboard.
        </Callout>
        <Callout type="info" title="A KV cluster is managed like any hosted cluster">
          It opens on the cluster page, from Seeds &amp; KV Clusters, with the same Edit, Scale, Uninstall and Upgrade.
          Only <strong>Delete</strong> differs: it says the tenants&apos; VMs it hosts go with it, and asks you to type the
          cluster&apos;s name before it opens the merge request.
        </Callout>
        <Callout type="info" title="The VMs a KV cluster runs">
          Its Nodepools tab lists, below its own NodePools, <strong>VMs it runs</strong>: the tenants&apos; worker VMs create-vm
          made on it, as server-scan&apos;s collector for that cluster lists them (manager{" "}
          <InlineCode>mgr_kubevirt_&lt;cluster&gt;</InlineCode>), by Customer MCE: each tenant cluster&apos;s nodes (the
          cluster opens its page here when the day1 repo has it), the ones <strong>available</strong> in the MCE&apos;s inventory,
          then those <strong>not installed yet</strong>. Each VM shows its size (<InlineCode>kv32 · 32 vCPU · 240 GiB</InlineCode>),
          health and flags, and opens in Server Scan; the KV node it runs on shows once server-scan&apos;s list carries it.
          It needs server-scan only, not live status, and is an Admin&apos;s read,{" "}
          <InlineCode>{"GET /api/day1/clusters/{name}/kv-vms"}</InlineCode> (ADR-0074).
        </Callout>
        <Callout type="info" title="Create MCE">
          Customer MCEs&apos; <strong>Create MCE</strong> starts the platform&apos;s <InlineCode>create-upi-cluster</InlineCode>{" "}
          workflow (ADR-0082). It asks for the site and the lifecycle, which make the name,{" "}
          <InlineCode>ocp4-&lt;lc&gt;-mce-&lt;site&gt;-&lt;id&gt;</InlineCode> with the site&apos;s next free letter (27 characters
          at most), and takes an optional <InlineCode>values.yaml</InlineCode>. The OpenShift version and the sizes come from
          the site&apos;s profile. The workflow installs the MCE on vSphere, then opens a merge request with its day1 folder and
          waits for a person to merge it. Its step, who asked, how long it has run and that merge request show above the
          list, and stay a day after it ends. It needs <InlineCode>DAY1_CREATE_MCES</InlineCode> on (off by default) and the
          workflows orchestrator; without them the dialog says why. A seed is not created here.
        </Callout>
        <Callout type="info" title="Each zone's fill order, and the next KV cluster">
          Seeds &amp; KV Clusters lists a seed&apos;s KV clusters oldest first by id letter, the order create-vm fills them,
          each with its workers against 40: <strong>Full</strong>, <strong>Filling</strong> (where the zone&apos;s next VMs
          go) or <strong>Next</strong> (next in line). One whose NodePools do not name its zone is listed apart: create-vm
          never places a VM on it. A zone with nothing next in line is warned, with a button that creates the next KV
          cluster at the standby size; <strong>Create KV cluster</strong> on each seed does the same through
          provision-cluster. Wingman never creates one by itself: growing a zone is the platform&apos;s KV capacity
          controller&apos;s, once it exists.
        </Callout>
        <Callout type="tip" title="Names the workflows read today">
          The platform&apos;s workflows still look for a seed named <InlineCode>ocp4-seed-&lt;site&gt;-&lt;zone&gt;</InlineCode>{" "}
          and KV clusters named <InlineCode>ocp4-kubevirt-&lt;site&gt;-&lt;zone&gt;</InlineCode>. Wingman recognises those
          too, and a seed named <InlineCode>ocp4-&lt;lc&gt;-mce-seed-&lt;site&gt;-&lt;id&gt;</InlineCode> (whose name gives
          no zone), and marks them off-convention; every file in a seed&apos;s folder is a KV cluster, as the workflows list
          them.
        </Callout>
        <Callout type="info" title="Another network, read-only">
          Where your operator imports another network&apos;s Wingman (network2, over the monitoring bridge), the top bar has a
          <strong>Network</strong> dropdown for everyone: this network and each imported one, with a dot that turns amber when its
          copy is stale. It shows the whole app for one network at a
          time, never both, and the link keeps it (<InlineCode>?network=network2</InlineCode>). While network2 is shown, a
          line beside the switch says <strong>network2 · read-only</strong>, with when it was last synced on hover (amber
          when the copy is stale or its last import failed), and every button that would change something is disabled with
          &quot;network2 is read-only here&quot;. Its Dashboard, Clusters (each cluster&apos;s Overview, Nodepools, YAML, Drift
          and add-ons), Flavors, Policies, Customer MCEs and Seeds &amp; KV Clusters are there, with each cluster&apos;s live status and its reasons as network2 last read
          them (<strong>as of 5 min ago</strong>); every other page says it is not available for network2. A Viewer
          sees network2&apos;s tenants&apos; clusters only, as here.
        </Callout>
        <Callout type="info" title="Segments Manager and Server Scan">
          The team keeps both apart from Wingman: Infrastructure&apos;s sidebar links to each one&apos;s own UI, in a new
          tab, once your operator has set it up. A node&apos;s server on the Nodepools tab still opens its page in Server Scan.
        </Callout>
      </div>
      <McePageSection />
    </section>
  );
}
