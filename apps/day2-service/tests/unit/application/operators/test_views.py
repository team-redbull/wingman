"""How a chart stands on each destination of its scope: ``destination_state``, every branch."""

from __future__ import annotations

import pytest

from wingman_day2.application.operators.views import DestinationState, destination_state
from wingman_day2.domain.clusters import ClusterRef
from wingman_day2.domain.platform import Destination

MCE = "ocp4-prod-mce-site1-a"
HERZI = Destination(ClusterRef.hosted("site1", "prod", MCE, "ocp4-prod-herzi-site1"), "4.16.27")
HUB = Destination(ClusterRef.hub(), None)


@pytest.mark.parametrize(
    ("is_default", "own", "excluded", "expected"),
    [
        (True, False, set(), DestinationState.DEFAULT),
        (True, False, {"ocp4-prod-herzi-site1"}, DestinationState.EXCLUDED),
        (True, True, {"ocp4-prod-herzi-site1"}, DestinationState.OWN_DEPLOY),
        (True, True, set(), DestinationState.DUPLICATE),
        (False, True, set(), DestinationState.OWN_FOLDER),
        (False, False, set(), DestinationState.NONE),
        (False, False, {"ocp4-prod-herzi-site1"}, DestinationState.NONE),
    ],
)
def test_a_hosted_cluster_by_default_folder_and_exclusions(
    is_default: bool, own: bool, excluded: set[str], expected: DestinationState
) -> None:
    state = destination_state(HERZI, is_default=is_default, own=own, excluded=excluded)
    assert state is expected


def test_another_clusters_exclusion_leaves_the_default() -> None:
    state = destination_state(HERZI, is_default=True, own=False, excluded={"ocp4-prod-lark-site1"})
    assert state is DestinationState.DEFAULT


@pytest.mark.parametrize(
    ("is_default", "expected"), [(True, DestinationState.DEFAULT), (False, DestinationState.NONE)]
)
def test_the_hub_is_a_default_or_nothing(is_default: bool, expected: DestinationState) -> None:
    state = destination_state(HUB, is_default=is_default, own=False, excluded=set())
    assert state is expected


@pytest.mark.parametrize(("is_default", "own"), [(True, True), (True, False), (False, True)])
def test_a_destination_that_renders_nothing_is_not_rendered(is_default: bool, own: bool) -> None:
    unrendered = Destination(HERZI.ref, None, renders=False)
    state = destination_state(unrendered, is_default=is_default, own=own, excluded=set())
    assert state is DestinationState.NOT_RENDERED
