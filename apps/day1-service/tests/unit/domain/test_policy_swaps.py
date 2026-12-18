"""The swaps an edit is offered, and how they are written in its text (ADR-0076, stage c)."""

from __future__ import annotations

from wingman_core.domain.git import RepoPath
from wingman_core.testing.fixtures import default_fixture_root
from wingman_day1.domain.cluster_file import ClusterValues, load_values, read_values
from wingman_day1.domain.machine_configs import MachineConfigCatalog
from wingman_day1.domain.policies import Policy, validate_policy
from wingman_day1.domain.policy_swaps import review

MC_FILES = default_fixture_root() / "gitops-day1" / "platform-config" / "mc-files"
CATALOG = MachineConfigCatalog.from_files(
    RepoPath(f"mc-files/{p.relative_to(MC_FILES).as_posix()}")
    for p in MC_FILES.rglob("*")
    if p.is_file()
)


def policy(name: str, replace: object) -> Policy:
    return validate_policy(
        {
            "apiVersion": "wingman.io/v1",
            "kind": "Policy",
            "metadata": {"name": name},
            "spec": {"replace": replace},
        }
    )


POLICIES = [
    policy("chrony", {"machineConfig": {"from": "workers-chrony-configuration", "to": "ntp"}}),
    policy("generic", {"networkConfig": {"fromHardware": ["dell"], "toHardware": "generic"}}),
]

FILE = """\
# Hand-written: comments stay.
nodepool:
- infraEnvName: a
  replicas: 2
  configs:
  - name: nm-conf-c-dell  # the dell template
  - name: workers-chrony-configuration
"""


def values(text: str) -> ClusterValues:
    return read_values(load_values(text))


def test_two_replacements_on_one_nodepool_are_written_as_one_change_keeping_comments() -> None:
    edited = FILE.replace("replicas: 2\n", "replicas: 2\n  tuningConfig: t\n")
    found = review(edited, values(FILE), POLICIES, chosen=None, cluster_name="c", catalog=CATALOG)
    assert [(o.policy, o.index) for o in found.offers] == [("chrony", 0), ("generic", 0)]
    assert found.uneditable == ()
    assert found.content.startswith("# Hand-written: comments stay.\n")
    assert values(found.content).nodepools[0].configs == ("nm-conf", "ntp")


def test_a_layout_the_editor_cannot_handle_is_left_as_sent_and_says_why() -> None:
    flow = (
        "nodepool: [{infraEnvName: a, replicas: 2, "
        "configs: [{name: workers-chrony-configuration}]}]\n"
    )
    found = review(flow, None, POLICIES, chosen=None, cluster_name="c", catalog=CATALOG)
    assert [o.policy for o in found.offers] == ["chrony"], "a new file's NodePools are all new"
    assert found.content == flow
    assert found.uneditable, "the reason is said"
