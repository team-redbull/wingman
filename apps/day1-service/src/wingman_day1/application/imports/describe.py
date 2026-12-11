"""An import's words: each cluster's merge request description, and its day2 message."""

from __future__ import annotations

from wingman_day1.application.clusters import ClusterFile
from wingman_day1.application.drift import ClusterDrift
from wingman_day1.application.imports.plan import ImportedCluster
from wingman_day1.domain.value_drift import show_value


def import_summary(flavor: str, version: str, cluster: ClusterFile, drift: ClusterDrift) -> str:
    """One cluster's MR description: the link it gains, and what will show as its drift."""
    ref = cluster.ref
    before = cluster.provenance.spec_name
    relinked = (
        f" (it followed flavor `{before}` v{cluster.provenance.spec_version or '?'}; "
        "re-linked on request)"
        if before
        else ""
    )
    values = len(drift.value_drift)
    addons = len(drift.addon_drift)
    facts = [f"{values} locked value{'s differ' if values != 1 else ' differs'}"]
    decide = sum(1 for d in drift.value_drift if d.needs_decision)
    if decide:
        facts.append(f"{decide} need{'s' if decide == 1 else ''} a person to decide")
    facts.append(
        f"{addons} add-on{'s' if addons != 1 else ''} missing"
        if drift.error is None
        else "missing add-ons unknown"
    )
    lines = [
        f"Linking hosted cluster **{ref.name}** to flavor `{flavor}` v{version}{relinked}.",
        "",
        f"Site `{ref.site}`, MCE `{ref.mce}`.",
        "",
        "The file gains only the flavor header (`# specName`, `# specVersion`); nothing else "
        "in it changes. Nothing on the cluster changes when this merges: from then on it "
        "follows the flavor, and what differs from it shows as drift, which a sync fixes.",
        "",
        f"Once linked: {', '.join(facts)}.",
    ]
    for item in drift.value_drift:
        where = f"`{item.file_key}`"
        if item.nodepool is not None:
            where += f" (nodepool `{item.nodepool.name}`)"
        if item.needs_decision:
            lines.append(f"- {where}: needs a person: {item.needs_decision}")
        elif item.added or item.removed:
            parts = [f"adds {', '.join(f'`{n}`' for n in item.added)}"] if item.added else []
            if item.removed:
                parts.append(f"removes {', '.join(f'`{n}`' for n in item.removed)}")
            lines.append(f"- {where}: a sync {'; '.join(parts)}")
        else:
            lines.append(
                f"- {where}: the file has {show_value(item.cluster_value)}, "
                f"the flavor locks {show_value(item.flavor_value)}"
            )
    lines += [
        f"- add-on `{a.team}/{a.name}`: missing; Wingman asks day2 for its install MR right "
        "after opening this one"
        for a in drift.addon_drift
    ]
    if drift.error is not None:
        lines.append(f"- add-ons: {drift.error}")
    return "\n".join(lines)


def day2_message(flavor: str, version: str, imported: ImportedCluster) -> str:
    """What each day2 install MR says it came with: the cluster's import MR in day1."""
    mr = imported.merge_request
    return (
        f"Flavor {flavor} v{version} lists these add-ons, which {imported.cluster.name} lacks. "
        f"Opened with its import into the flavor in day1, !{mr.ref.iid} ({mr.web_url}): merge "
        "them with it, or close them if it is closed."
    )
