"""FakeSeriesReader: another network's series from memory, for tests (ADR-0081).

``serve`` sets what the next ``fetch`` answers, as the bridge would have
delivered it: a copy encoded whole, or any series a test builds by hand.
``fail`` makes the next fetches raise, as an unreachable querier does.
"""

from __future__ import annotations

import datetime as dt
from collections.abc import Mapping, Sequence
from dataclasses import replace

from wingman_core.domain.git import Commit
from wingman_day1.domain.handoff.content import (
    ClusterItem,
    FileDoc,
    FileItem,
    FlavorItem,
    NetworkCopy,
    PolicyItem,
)
from wingman_day1.domain.handoff.families import Sample, encode
from wingman_day1.domain.handoff.sources import ImportReadError

EXAMPLE_CHANGE = Commit(
    id="a" * 40,
    short_id="aaaaaaaa",
    title="Edit lark",
    message="Edit lark\n\nwhy",
    author_name="Alice",
    author_email="alice@example.com",
    authored_at=dt.datetime(2026, 12, 1, 10, 0, tzinfo=dt.UTC),
    web_url="",
)


def example_copy(generation: int = 1_766_300_000_000, **changes: object) -> NetworkCopy:
    """A small export: two clusters, a flavor with an older version, a freeze, the template."""
    lark = ClusterItem(
        site="site1",
        mce="ocp4-prod-mce-site1-a",
        name="ocp4-prod-lark-site1",
        file=FileDoc(
            "sites/site1/mces/ocp4-prod-mce-site1-a/hostedClusters/ocp4-prod-lark-site1.yaml",
            "mastertag: 4.18.56-x86_64\n",
            EXAMPLE_CHANGE,
        ),
        facts={"kind": "tenant", "env": "prod", "drift": "in_sync", "nodepools": "2", "nodes": "6"},
        drift={"cluster": "ocp4-prod-lark-site1", "state": "in_sync"},
        addons={"installed": [{"team": "redbull", "name": "roles"}]},
        status={"cluster_name": "ocp4-prod-lark-site1", "hc_problems": []},
    )
    kv = replace(
        lark,
        name="ocp4-prod-kv-site1-az1-a",
        drift=None,
        addons=None,
        addons_error="down",
        status=None,
    )
    copy = NetworkCopy(
        generation=generation,
        strip_prefix="ocp4-",
        clusters=(lark, kv),
        flavors=(
            FlavorItem(
                "agent-baseline", FileDoc("specs/agent-baseline.yaml", "v2"), {"1.0.0": "v1"}
            ),
        ),
        policies=(
            PolicyItem("freeze-x", FileDoc("policies/freeze-x.yaml", "spec: {}"), {"name": "x"}),
        ),
        files=(FileItem("specs", FileDoc("cluster-template.j2", "{{ x }}")),),
        sites=(("site1", "ocp4-prod-mce-site1-a"), ("site9", "")),
    )
    return replace(copy, **changes)


def samples_of(copy: NetworkCopy, *, chunk_chars: int = 2000) -> dict[str, list[Sample]]:
    """``copy``'s series as a reader returns them: by family, labels by name."""
    return {
        family.name: [
            Sample(dict(zip(family.labels, values, strict=True)), value)
            for values, value in family.series
        ]
        for family in encode(copy, chunk_chars=chunk_chars)
    }


class FakeSeriesReader:
    """A ``SeriesReader`` over series a test sets; it counts its closes."""

    def __init__(self, series: Mapping[str, Sequence[Sample]] | None = None) -> None:
        """Answer ``series`` until told otherwise."""
        self._series = {k: list(v) for k, v in (series or {}).items()}
        self._error: str | None = None
        self.closes = 0

    def serve(self, series: Mapping[str, Sequence[Sample]]) -> None:
        """Answer ``series`` from now on, and stop failing."""
        self._series = {k: list(v) for k, v in series.items()}
        self._error = None

    def fail(self, error: str) -> None:
        """Raise ``ImportReadError(error)`` from now on."""
        self._error = error

    async def fetch(
        self, families: Mapping[str, Sequence[str]], *, prefix: str, now: dt.datetime
    ) -> dict[str, list[Sample]]:
        """See SeriesReader.fetch."""
        if self._error is not None:
            raise ImportReadError(self._error)
        return {family: list(self._series.get(family, [])) for family in families}

    async def aclose(self) -> None:
        """See SeriesReader.aclose."""
        self.closes += 1
