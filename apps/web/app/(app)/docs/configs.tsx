import { FileCog } from "lucide-react";
import { Callout, InlineCode, SectionHeader } from "./docs-parts";

/** The docs page's "Configs" section, `#configs` (ADR-0077). */
export function ConfigsSection() {
  return (
    <section>
      <SectionHeader id="configs" icon={FileCog} title="Configs" subtitle="Every machine config and tuning profile, and what uses each" badge="Admins" />
      <p className="text-sm text-muted-foreground leading-relaxed mb-4">
        <strong>Configs</strong>, in the Infrastructure workspace&apos;s sidebar after Policies, lists every file Wingman
        reads as a config in the day1 repo: the machine configs of <InlineCode>mc-files/</InlineCode> (never{" "}
        <InlineCode>legacy/</InlineCode>), its network templates, and the tuning profiles of{" "}
        <InlineCode>tuning/</InlineCode>, shared ones and each cluster&apos;s own (<InlineCode>tuning/&lt;cluster&gt;/</InlineCode>).
        A cluster&apos;s own network config is no file there: the CI renders it from its hardware type&apos;s template.
      </p>
      <p className="text-sm text-muted-foreground leading-relaxed mb-4">
        Each row says who uses it (<InlineCode>3 clusters · 1 flavor · defaults</InlineCode>; open the row for each,
        linked) and when its file last changed (who and why on hover), so a config added last week that nothing uses yet
        is not taken for a dead one. One nothing uses is tagged <strong>Unused</strong>, or{" "}
        <strong>Left by a deleted cluster</strong> for a cluster&apos;s own profile whose cluster has no file any more.{" "}
        <strong>Unused</strong>, beside All, shows only those (<InlineCode>/configs?show=unused</InlineCode>).
      </p>
      <h3 className="text-base font-semibold mt-6 mb-3">What counts as used</h3>
      <p className="text-sm text-muted-foreground leading-relaxed mb-4">
        Wingman keeps a file whenever something might name it: a cluster file on main in any site and MCE (its
        NodePools&apos; <InlineCode>configs</InlineCode> and <InlineCode>tuningConfig</InlineCode>, its{" "}
        <InlineCode>mcFiles</InlineCode>; a network config name counts for the template the CI renders it from, a
        profile for the shared file and the cluster&apos;s own); a flavor, its latest version and every older version a
        cluster is still on; a line an open merge request adds in the day1 or specs project; a replacement
        policy&apos;s new config; and the nodepool defaults. A file that does not parse counts by every word in it.
      </p>
      <div className="space-y-3 mt-4">
        <Callout type="info" title="Delete opens a merge request">
          <strong>Delete</strong>, on a row nothing uses, opens a merge request that removes the file
          (<InlineCode>[Wingman/Day1] Delete config &lt;path&gt;</InlineCode>); another admin approves it in Approvals, and
          nothing is deleted until it merges. Wingman checks again as it opens it: if something names the file by then
          (an MR opened meanwhile), it is refused (<InlineCode>409 CONFIG_IN_USE</InlineCode>) and says what. While the MR
          is open, the row links it instead of offering Delete.
        </Callout>
        <Callout type="info" title="New machine config">
          <strong>New machine config</strong> is a name and its Butane, saved as{" "}
          <InlineCode>mc-files/&lt;name&gt;.bu</InlineCode> by a merge request another admin approves. The Butane starts
          as a worker MachineConfig; its <InlineCode>version</InlineCode> must stay exactly{" "}
          <InlineCode>{"{OPENSHIFT_VERSION}"}</InlineCode>, which the platform CI fills with each cluster&apos;s OpenShift
          version, so the config follows every cluster that names it. Its <InlineCode>variant</InlineCode> is{" "}
          <InlineCode>openshift</InlineCode> and it has a <InlineCode>metadata.name</InlineCode>; each rule is marked as you
          type, and Wingman checks them again when it opens the merge request. A name{" "}
          <InlineCode>mc-files/</InlineCode> or an open merge request already has is refused.
        </Callout>
        <Callout type="info" title="A replacement that is done">
          When nothing uses what a replacement policy replaces, the Policies page marks it <strong>done</strong> and offers{" "}
          <strong>Retire</strong>: one merge request that deletes the old config and the policy together. The
          Infrastructure overview&apos;s <strong>Attention</strong> card counts the unused configs, what is over a limit,
          and the replacements done or overdue, each linking where it is fixed; the sidebar&apos;s Configs entry carries
          the unused count.
        </Callout>
      </div>
    </section>
  );
}
