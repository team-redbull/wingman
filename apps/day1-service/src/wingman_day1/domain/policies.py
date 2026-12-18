"""Platform policies: ``policies/<name>.yaml`` in the day1 repo (ADR-0076).

A policy is a rule no single flavor owns, one file each, changed only by
merge request. Two kinds:

- **a limit**: a measure and its maximum. The measures are a fixed list
  (:class:`Measure`): a new measure is code, a new limit of a known measure
  is a file. A limit blocks growth and keeps what is already over
  (``policy_effects``).
- **a replacement**: a machine config deprecated for another
  (``machineConfig: {from, to}``), or the cluster's own network config moved
  from some hardware types' templates to another's (``networkConfig:
  {fromHardware: [...], toHardware}``, ADR-0027), with an optional
  ``deadline``.

The document is checked strictly: an unknown key, measure or kind is
refused, so a typo never becomes a policy that silently does nothing. That
``to`` exists in ``mc-files/`` and that the hardware types are templates
there is a second check (:func:`catalog_problems`), made at save and shown
as a warning on a stored policy, since the catalogue may change after it.
"""

from __future__ import annotations

import datetime as dt
import re
from enum import StrEnum
from typing import Final, Literal

import yaml
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictInt,
    ValidationError,
    field_validator,
    model_validator,
)

from wingman_core.domain.freezes import is_freeze_name
from wingman_day1.domain.errors import InvalidPolicyError
from wingman_day1.domain.freeze_policy import FreezeSpec
from wingman_day1.domain.machine_configs import (
    LEGACY_DIR,
    NETWORK_CONFIG,
    MachineConfigCatalog,
    is_config_name,
)

MAX_NAME: Final = 63
MAX_DESCRIPTION: Final = 500
MAX_LIMIT: Final = 100_000
MAX_HARDWARE: Final = 32
"""The most hardware types one network replacement names."""

_NAME = re.compile(r"[a-z0-9]([-a-z0-9]*[a-z0-9])?")
_HARDWARE = re.compile(r"[a-z0-9]([-a-z0-9]*[a-z0-9])?")


class Measure(StrEnum):
    """What a limit counts; a fixed list in Wingman (ADR-0076)."""

    CLUSTER_NODES = "cluster-nodes"
    """A cluster file's NodePools' ``replicas``, summed."""
    MCE_SERVERS = "mce-servers"
    """The servers server-scan registers to the MCE."""

    @property
    def unit(self) -> str:
        """What one of it is, in a message."""
        return "nodes" if self is Measure.CLUSTER_NODES else "servers"

    @property
    def subject(self) -> str:
        """What it measures, in a message."""
        return "cluster" if self is Measure.CLUSTER_NODES else "MCE"


class PolicyKind(StrEnum):
    """A policy's kind: the one key under ``spec``."""

    LIMIT = "limit"
    REPLACE = "replace"
    FREEZE = "freeze"
    """A change freeze (ADR-0079): its name starts with ``freeze-``, and only a freeze's does."""


class _Strict(BaseModel):
    """Every part refuses keys it does not know; fields read by their file names."""

    model_config = ConfigDict(extra="forbid", frozen=True, populate_by_name=True)


class Limit(_Strict):
    """``spec.limit``: a measure and its maximum."""

    measure: Measure
    maximum: StrictInt = Field(alias="max", ge=1, le=MAX_LIMIT)


def _config_name(value: str, *, what: str) -> str:
    if not is_config_name(value):
        raise ValueError(
            f"{what} {value!r} is not a config name (lowercase letters, digits, '-' and '.')"
        )
    if value == NETWORK_CONFIG:
        raise ValueError(
            f"{what} {NETWORK_CONFIG!r} is the cluster's network config: "
            "replace it with networkConfig, by hardware type"
        )
    return value


class MachineConfigSwap(_Strict):
    """``spec.replace.machineConfig``: a config in ``mc-files/`` deprecated for another."""

    from_: str = Field(alias="from", max_length=253)
    to: str = Field(max_length=253)

    @field_validator("from_")
    @classmethod
    def _from(cls, value: str) -> str:
        return _config_name(value, what="from")

    @field_validator("to")
    @classmethod
    def _to(cls, value: str) -> str:
        return _config_name(value, what="to")

    @model_validator(mode="after")
    def _differ(self) -> MachineConfigSwap:
        if self.from_ == self.to:
            raise ValueError("from and to are the same config")
        return self


def _hardware(value: str) -> str:
    if len(value) > MAX_NAME or not _HARDWARE.fullmatch(value):
        raise ValueError(f"{value!r} is not a hardware type (a DNS label, as in its template)")
    return value


class NetworkConfigSwap(_Strict):
    """``spec.replace.networkConfig``: the cluster's network config, by hardware type."""

    from_hardware: tuple[str, ...] = Field(
        alias="fromHardware", min_length=1, max_length=MAX_HARDWARE
    )
    to_hardware: str = Field(alias="toHardware")

    @field_validator("from_hardware")
    @classmethod
    def _from(cls, value: tuple[str, ...]) -> tuple[str, ...]:
        if len(set(value)) != len(value):
            raise ValueError("a hardware type is named twice")
        return tuple(_hardware(h) for h in value)

    @field_validator("to_hardware")
    @classmethod
    def _to(cls, value: str) -> str:
        return _hardware(value)

    @model_validator(mode="after")
    def _differ(self) -> NetworkConfigSwap:
        if self.to_hardware in self.from_hardware:
            raise ValueError(f"toHardware {self.to_hardware!r} is also in fromHardware")
        return self


class Replace(_Strict):
    """``spec.replace``: one swap, and when it should be done by."""

    machine_config: MachineConfigSwap | None = Field(default=None, alias="machineConfig")
    network_config: NetworkConfigSwap | None = Field(default=None, alias="networkConfig")
    deadline: dt.date | None = None

    @model_validator(mode="after")
    def _one(self) -> Replace:
        if (self.machine_config is None) == (self.network_config is None):
            raise ValueError("give exactly one of machineConfig and networkConfig")
        return self

    @property
    def source(self) -> str:
        """What is replaced, in a few words: ``workers-chrony-configuration``, ``dell, cisco``."""
        if self.machine_config is not None:
            return self.machine_config.from_
        return ", ".join(self.network_config.from_hardware) if self.network_config else ""

    @property
    def target(self) -> str:
        """What replaces it: ``worker-ntp-configuration``, ``generic``."""
        if self.machine_config is not None:
            return self.machine_config.to
        return self.network_config.to_hardware if self.network_config else ""

    def overdue(self, today: dt.date) -> bool:
        """Its deadline has passed."""
        return self.deadline is not None and today > self.deadline


class PolicySpec(_Strict):
    """``spec``: exactly one of ``limit``, ``replace`` and ``freeze`` (ADR-0079)."""

    limit: Limit | None = None
    replace: Replace | None = None
    freeze: FreezeSpec | None = None

    @model_validator(mode="after")
    def _one(self) -> PolicySpec:
        if sum(kind is not None for kind in (self.limit, self.replace, self.freeze)) != 1:
            raise ValueError("give exactly one of limit, replace and freeze")
        return self


class PolicyMetadata(_Strict):
    """``metadata``: the name (the file's) and what the policy is for."""

    name: str
    description: str = Field(default="", max_length=MAX_DESCRIPTION)

    @field_validator("name")
    @classmethod
    def _name(cls, value: str) -> str:
        if len(value) > MAX_NAME or not _NAME.fullmatch(value):
            raise ValueError(f"name {value!r} must be a DNS-1123 label (lowercase, digits, '-')")
        return value


class Policy(_Strict):
    """One ``policies/<name>.yaml``."""

    api_version: Literal["wingman.io/v1"] = Field(alias="apiVersion")
    kind: Literal["Policy"]
    metadata: PolicyMetadata
    spec: PolicySpec

    @property
    def name(self) -> str:
        """``metadata.name``, the file's stem."""
        return self.metadata.name

    @property
    def policy_kind(self) -> PolicyKind:
        """A limit, a replacement or a freeze."""
        if self.spec.freeze is not None:
            return PolicyKind.FREEZE
        return PolicyKind.LIMIT if self.spec.limit is not None else PolicyKind.REPLACE

    @model_validator(mode="after")
    def _freeze_named(self) -> Policy:
        if is_freeze_name(self.name) != (self.spec.freeze is not None):
            raise ValueError(
                "a freeze's name starts with 'freeze-', and only a freeze's does (ADR-0079)"
            )
        return self

    def summary(self) -> str:
        """The rule in a few words: ``cluster-nodes ≤ 40``, ``chrony → ntp by 2027-03-31``."""
        limit, replace = self.spec.limit, self.spec.replace
        if limit is not None:
            return f"{limit.measure} ≤ {limit.maximum}"
        if self.spec.freeze is not None:
            return self.spec.freeze.summary()
        if replace is None:  # never: PolicySpec holds exactly one
            return ""
        by = f" by {replace.deadline.isoformat()}" if replace.deadline else ""
        return f"{replace.source} → {replace.target}{by}"


def parse_policy(content: str, *, expected_name: str | None = None) -> Policy:
    """Parse a policy file. Raises ``InvalidPolicyError`` with every problem found."""
    try:
        document = yaml.safe_load(content)
    except yaml.YAMLError as exc:
        raise InvalidPolicyError("the policy is not valid YAML", [str(exc)]) from exc
    if not isinstance(document, dict):
        raise InvalidPolicyError("the policy is not a YAML mapping")
    policy = validate_policy(document)
    if expected_name is not None and policy.name != expected_name:
        raise InvalidPolicyError(
            "the policy's name does not match its file",
            [f"metadata.name is {policy.name!r}, the file is {expected_name}.yaml"],
        )
    return policy


def validate_policy(document: object) -> Policy:
    """Validate a policy document already parsed. Raises ``InvalidPolicyError``."""
    try:
        return Policy.model_validate(document)
    except ValidationError as exc:
        raise InvalidPolicyError("the policy is not a valid Policy", _problems(exc)) from exc


def dump_policy(policy: Policy) -> str:
    """The file content for a policy, keys as the file names them; a deadline as a YAML date."""
    document = policy.model_dump(mode="json", by_alias=True, exclude_none=True)
    replace = policy.spec.replace
    if replace is not None and replace.deadline is not None:
        document["spec"]["replace"]["deadline"] = replace.deadline
    text = yaml.safe_dump(document, sort_keys=False, allow_unicode=True)
    # PyYAML writes a NEL (U+0085) raw in a single-quoted scalar, which reads back as a
    # space: a document that would not read back the same has every non-ASCII escaped
    if yaml.safe_load(text) != document:
        text = yaml.safe_dump(document, sort_keys=False)
    return text


def catalog_problems(policy: Policy, catalog: MachineConfigCatalog) -> list[str]:
    """What ``mc-files/`` says against the policy: ``to`` must be offered, hardware types known.

    ``from`` may already be gone: the clusters that still list it are what
    the replacement is for.
    """
    replace = policy.spec.replace
    if replace is None:
        return []
    swap, network = replace.machine_config, replace.network_config
    if swap is not None:
        if swap.to in catalog.legacy:
            return [
                f"spec.replace.machineConfig.to: {swap.to!r} is in {LEGACY_DIR}/, never offered"
            ]
        if swap.to not in catalog.static:
            return [
                f"spec.replace.machineConfig.to: {swap.to!r} is not in mc-files/"
                f"{catalog.did_you_mean(swap.to)}"
            ]
        return []
    if network is None:  # never: Replace holds exactly one
        return []
    named = [("fromHardware", h) for h in network.from_hardware]
    return [
        f"spec.replace.networkConfig.{where}: {hardware!r} is not a hardware type "
        f"({catalog.hardware_choices()})"
        for where, hardware in [*named, ("toHardware", network.to_hardware)]
        if hardware not in catalog.hardware
    ]


def _problems(exc: ValidationError) -> list[str]:
    return [
        f"{'.'.join(str(p) for p in error['loc']) or '(document)'}: {error['msg']}"
        for error in exc.errors()
    ]
