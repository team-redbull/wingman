"""What a flavor can lock, and the cluster-file key each is written to (ADR-0026, ADR-0029).

Only what day1 drift can compare with the cluster file. Each lockable input
and the file key the shared template writes it to:

====================================  =============================================================
template input                        cluster-file key
====================================  =============================================================
``owner_merkaz``                      ``owner.merkaz``
``owner_anaf``                        ``owner.anaf``
``owner_mador``                       ``owner.mador``
``platform``                          ``platform``
``image_content_sources``             ``imageContentSources``
``disable_idms_merge``                ``disableIdmsMerge``
``nodepools[<i>].replicas``           ``nodepool[<i>].replicas`` (never enforced since 3.75.0)
``nodepools[<i>].configs``            ``nodepool[<i>].configs``
``nodepools[<i>].node_labels``        ``nodepool[<i>].nodeLabels``
``nodepools[<i>].scale_down_policy``  ``nodepool[<i>].annotations["redbull.io/scale-down-policy"]``
``nodepools[*].configs``              ``nodepool[*].configs``
``nodepools[*].tuning_config``        ``nodepool[*].tuningConfig``
====================================  =============================================================

A value can differ in form between the two sides: a ``{name: nm-conf,
hardware: <hw>}`` entry is ``{name: nm-conf-<clusterName>-<hw>}`` in the
file (``machine_configs.expand_network_configs``), and ``platform`` is
written only as ``platform: kubevirt``; the image mirrors compare as the
chart reads them (``image_mirrors``, ADR-0063); a locked scale-down policy is
a policy, never none (``scale_down_policy``, ADR-0062). The inputs Wingman sets for
each cluster (name, site, MCE, OpenShift version) are never lockable.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Final

from wingman_day1.domain import scale_down_policy as policy
from wingman_day1.domain.image_mirrors import (
    DROP_FILE_KEY,
    DROP_MCE_MIRRORS,
    IMAGE_MIRRORS,
    MIRRORS_FILE_KEY,
)
from wingman_day1.domain.input_paths import EVERY, Every, InputPath, Segment
from wingman_day1.domain.tuning_profiles import TUNING_INPUT

_ANY_INDEX: Final = None

ShapeSegment = str | Every | None


@dataclass(frozen=True, slots=True)
class Lockable:
    """One lockable input shape and the file key it is written to.

    ``None`` is any one position (``[<i>]``); ``EVERY`` is the rule's ``[*]``.
    """

    input: tuple[ShapeSegment, ...]
    file_key: tuple[ShapeSegment, ...]

    def matches(self, path: InputPath) -> bool:
        """Whether ``path`` has this shape."""
        return len(path.segments) == len(self.input) and all(
            _segment_matches(s, want) for s, want in zip(path.segments, self.input, strict=True)
        )

    def file_path(self, path: InputPath) -> InputPath:
        """The file key for ``path`` (which must match), with its positions."""
        positions = iter(s for s in path.segments if s is EVERY or isinstance(s, int))
        return InputPath(
            tuple(next(positions) if k is _ANY_INDEX or k is EVERY else k for k in self.file_key)
        )

    def __str__(self) -> str:
        """The shape as the docs write it: ``nodepools[<i>].configs``, ``nodepools[*].configs``."""
        out = ""
        for k in self.input:
            if k is _ANY_INDEX:
                out += "[<i>]"
            elif k is EVERY:
                out += "[*]"
            else:
                out += f".{k}" if out else str(k)
        return out


def _segment_matches(segment: Segment, want: ShapeSegment) -> bool:
    if want is _ANY_INDEX:
        return isinstance(segment, int)
    if want is EVERY:
        return segment is EVERY
    return segment == want


CONFIGS_RULE: Final = InputPath(("nodepools", EVERY, "configs"))
"""``nodepools[*].configs``: every nodepool has exactly these configs (ADR-0029)."""
TUNING_RULE: Final = InputPath(("nodepools", EVERY, TUNING_INPUT))
"""``nodepools[*].tuning_config``: every nodepool has exactly these profiles (ADR-0061)."""
REPLICAS_LOCK: Final = Lockable(("nodepools", None, "replicas"), ("nodepool", None, "replicas"))
"""Loads and saves; never enforced, drift or synced: a flavor sets no replicas (ADR-0040)."""

LOCKABLE: Final = (
    Lockable(("owner_merkaz",), ("owner", "merkaz")),
    Lockable(("owner_anaf",), ("owner", "anaf")),
    Lockable(("owner_mador",), ("owner", "mador")),
    Lockable(("platform",), ("platform",)),
    Lockable((IMAGE_MIRRORS,), (MIRRORS_FILE_KEY,)),
    Lockable((DROP_MCE_MIRRORS,), (DROP_FILE_KEY,)),
    REPLICAS_LOCK,
    Lockable(("nodepools", _ANY_INDEX, "configs"), ("nodepool", _ANY_INDEX, "configs")),
    Lockable(("nodepools", _ANY_INDEX, "node_labels"), ("nodepool", _ANY_INDEX, "nodeLabels")),
    Lockable(("nodepools", _ANY_INDEX, policy.INPUT), ("nodepool", _ANY_INDEX, *policy.FILE_KEY)),
    Lockable(("nodepools", EVERY, "configs"), ("nodepool", EVERY, "configs")),
    Lockable(("nodepools", EVERY, TUNING_INPUT), ("nodepool", EVERY, "tuningConfig")),
)
"""Every input a flavor can lock, with the cluster-file key the shared template writes."""


def lockable(path: InputPath) -> Lockable | None:
    """The lockable shape ``path`` has, if any."""
    return next((shape for shape in LOCKABLE if shape.matches(path)), None)


def cluster_file_key(path: InputPath) -> InputPath | None:
    """The cluster-file key a lockable input is written to; ``None`` for any other input."""
    shape = lockable(path)
    return shape.file_path(path) if shape is not None else None


def is_configs_lock(path: InputPath) -> bool:
    """Whether ``path`` locks a nodepool's configs: by position or by the rule."""
    return (
        len(path.segments) == 3
        and path.segments[0] == "nodepools"
        and (path.segments[2] == "configs")
    )
