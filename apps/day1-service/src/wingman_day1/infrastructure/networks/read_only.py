"""The writers the use cases over another network's copy get: each refuses (ADR-0081).

No route writes to another network; these make sure nothing could, should a
use case over a copy ever be asked to change something.
"""

from __future__ import annotations

from wingman_day1.domain.changes import ClusterChange, ProvisionResult, SpecChange
from wingman_day1.domain.errors import ReadOnlyNetworkError
from wingman_day1.domain.scale import ScaleRequest, ScaleRun
from wingman_day1.domain.workflows import ProvisionRun


class ReadOnlyNetwork:
    """A ``ClusterProvisioner``, ``SpecChanges`` and ``ProvisionWorkflow`` that refuse writes."""

    def __init__(self, network: str) -> None:
        """For the copy of ``network``."""
        self._network = network

    def _refuse(self) -> ReadOnlyNetworkError:
        return ReadOnlyNetworkError(f"{self._network} is read-only here")

    async def apply(self, change: ClusterChange | SpecChange) -> ProvisionResult:
        """See ClusterProvisioner.apply and SpecChanges.apply: refused."""
        raise self._refuse()

    async def start(self, *, cluster: str, mce: str, content: str) -> ProvisionRun:
        """See ProvisionWorkflow.start: refused."""
        raise self._refuse()

    async def run(self, workflow_id: str) -> ProvisionRun | None:
        """See ProvisionWorkflow.run: no run of another network is known here."""
        return None


class ReadOnlyScale:
    """A ``ScaleWorkflow`` that refuses a start and knows no run: the sizes are the file's."""

    def __init__(self, network: str) -> None:
        """For the copy of ``network``."""
        self._network = network

    async def start(self, request: ScaleRequest) -> ScaleRun:
        """See ScaleWorkflow.start: refused."""
        raise ReadOnlyNetworkError(f"{self._network} is read-only here")

    async def run(self, workflow_id: str) -> ScaleRun | None:
        """See ScaleWorkflow.run: its runs stay in its network."""
        return None
