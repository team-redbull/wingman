import { Search } from "lucide-react";
import { Callout, InlineCode, SectionHeader, TermCard } from "./docs-parts";

/** The keys, by platform (ADR-0080). */
const KEYS = [
  { title: "Ctrl K", desc: "On Windows and Linux, from anywhere, even while typing in a field. On Chrome for Windows it opens Wingman's Search, not the browser's address bar." },
  { title: "⌘K", desc: "On a Mac, the same. Ctrl+K stays the field's (delete to the end of the line)." },
  { title: "/", desc: "Outside a field. On a page with its own search box (Quick Links), / goes to that box." },
  { title: "↑ ↓ · Enter · Esc", desc: "Move, open, close. Ctrl K (⌘K) again closes it too." },
] as const;

/** The docs page's "Search" section, `#search`: everyone's, so it names nothing a viewer never sees. */
export function SearchSection() {
  return (
    <section>
      <SectionHeader id="search" icon={Search} title="Search" subtitle="Find a cluster, a flavor, an add-on or a pending MR from any page" />
      <p className="text-sm text-muted-foreground leading-relaxed mb-4">
        The <strong>Search</strong> field in the top bar shows your platform&apos;s key. It finds clusters (by name, site
        or flavor), flavors, add-ons (by name or team), pending merge requests (by title, author or{" "}
        <InlineCode>!iid</InlineCode>) and pages, grouped; an admin also finds the actions <strong>New cluster</strong>,{" "}
        <strong>New flavor</strong> and <strong>Freeze changes</strong>. Before you type, the ones you opened last come
        first. It finds only what your role may open, from what the pages read anyway.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-5">
        {KEYS.map(({ title, desc }) => <TermCard key={title} title={title} desc={desc} />)}
      </div>
      <Callout type="info" title="During a change freeze">
        An action the freeze holds is listed greyed out, with the freeze&apos;s reason and end beside it, as its button is.
      </Callout>
    </section>
  );
}
