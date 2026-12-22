"""When a decoded export may replace the copy held, and what the new copy holds (ADR-0081).

server-scan's rules (its ADR-0079): a gap or a glitch never replaces good
data. An export that has not fully arrived, is older than the copy held, has
not moved for ``max_age`` by this network's clock, or is empty while the
copy is not, is refused, and the copy stays. An item that did not read is
carried from the copy held, or skipped when there is none.
"""

from __future__ import annotations

import datetime as dt
from collections.abc import Callable, Iterable
from dataclasses import dataclass

from wingman_day1.domain.handoff.content import NetworkCopy
from wingman_day1.domain.handoff.decode import Decoded


class ImportRefusedError(Exception):
    """The series were read but must not replace the copy held; the next run retries."""


def judge(
    decoded: Decoded,
    held: NetworkCopy | None,
    *,
    held_since: dt.datetime | None,
    max_age: dt.timedelta | None,
    now: dt.datetime,
) -> bool:
    """Whether ``decoded`` is a new generation to hold (``False``: the one already held).

    ``held_since`` is when this network first saw the held generation, by its
    own clock: the generations are only ever compared with each other, so the
    two networks' clocks never have to agree. ``max_age`` ``None`` never finds a
    generation stuck (a carried file's age is :func:`overdue`'s). ``ImportRefusedError``
    says why an export is refused.
    """
    if decoded.declared.get("cluster") == 0 and held is not None and held.clusters:
        raise ImportRefusedError(
            f"the export lists no clusters while the copy held has {len(held.clusters)}; an "
            "empty export is refused so a sender pointed at an empty repo cannot erase it"
        )
    if not decoded.complete:
        raise ImportRefusedError(
            f"incomplete ({'; '.join(decoded.missing())}); the next run retries"
        )
    if held is None or decoded.generation > held.generation:
        return True
    generated = dt.datetime.fromtimestamp(decoded.generation / 1000, dt.UTC).isoformat()
    if decoded.generation < held.generation:
        raise ImportRefusedError(f"export {generated} is older than the copy held")
    if max_age is not None and held_since is not None and now - held_since > max_age:
        stuck = int((now - held_since).total_seconds())
        raise ImportRefusedError(
            f"the export has not changed since {generated} ({stuck}s by this network's clock)"
        )
    return False


def overdue(generation: int, *, max_age: dt.timedelta, now: dt.datetime) -> str | None:
    """Why a carried file is too old, by when the sender built it; ``None`` while it is not.

    Its age is the file's own, not how long it has been here: after a restart an
    old file must not look new. The two clocks may differ by minutes, which
    ``max_age`` (hours, for a file carried by hand) absorbs.
    """
    built = dt.datetime.fromtimestamp(generation / 1000, dt.UTC)
    if now - built <= max_age:
        return None
    return (
        f"the file carried over was built {built.isoformat(timespec='seconds')}, more than "
        f"{int(max_age.total_seconds())}s ago: carry a newer one"
    )


@dataclass(frozen=True, slots=True)
class Merged:
    """The copy to hold, and the items it carried from the last one or skipped."""

    copy: NetworkCopy
    carried: tuple[str, ...]
    skipped: tuple[str, ...]


def _keep[T, K](
    kind: str,
    read: Iterable[T],
    listed: Iterable[K],
    held: Iterable[T],
    key: Callable[[T], K],
    carried: list[str],
    skipped: list[str],
) -> tuple[T, ...]:
    """The items read, and for each listed one that did not read, the held one (else skipped)."""
    found = {key(item): item for item in read}
    before = {key(item): item for item in held}
    kept: list[T] = []
    for k in listed:
        if k in found:
            kept.append(found[k])
        elif k in before:
            kept.append(before[k])
            carried.append(f"{kind} {_name(k)}")
        else:
            skipped.append(f"{kind} {_name(k)}")
    return tuple(kept)


def _name(key: object) -> str:
    return "/".join(key) if isinstance(key, tuple) else str(key)


def merged(decoded: Decoded, held: NetworkCopy | None) -> Merged:
    """The new copy: ``decoded``'s items, each one that did not read carried from ``held``."""
    carried: list[str] = []
    skipped: list[str] = []
    before = held or NetworkCopy(generation=0)
    unread = decoded.unreadable
    flavor_names = sorted({f.name for f in decoded.flavors} | _names(unread.get("flavor")))
    policy_names = sorted({p.name for p in decoded.policies} | _names(unread.get("policy")))
    file_keys = sorted({f.key for f in decoded.files} | _pairs(unread.get("file")))
    copy = NetworkCopy(
        generation=decoded.generation,
        strip_prefix=decoded.strip_prefix,
        site_prefix=decoded.site_prefix,
        clusters=_keep(
            "cluster", decoded.clusters, decoded.listed, before.clusters,
            lambda c: c.key, carried, skipped,
        ),
        flavors=_keep(
            "flavor", decoded.flavors, flavor_names, before.flavors,
            lambda f: f.name, carried, skipped,
        ),
        policies=_keep(
            "policy", decoded.policies, policy_names, before.policies,
            lambda p: p.name, carried, skipped,
        ),
        files=_keep(
            "file", decoded.files, file_keys, before.files,
            lambda f: f.key, carried, skipped,
        ),
        sites=decoded.sites,
    )  # fmt: skip
    return Merged(copy, tuple(carried), tuple(skipped))


def _names(found: frozenset[str] | None) -> set[str]:
    return set(found or ())


def _pairs(found: frozenset[str] | None) -> set[tuple[str, str]]:
    pairs: set[tuple[str, str]] = set()
    for name in found or ():
        repo, _, path = name.partition("/")
        if repo and path:
            pairs.add((repo, path))
    return pairs
