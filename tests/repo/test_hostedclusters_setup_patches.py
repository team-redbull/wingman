"""The hostedclusters-setup patches change no existing render, and patch 0003 selects a zone.

``docs/upgrade/patches/hostedclusters-setup/`` holds the chart changes Wingman's
newer nodepool keys need (ADR-0062, ADR-0065, ADR-0073). Applied in order on
the chart's ``main``, every fixture cluster file must render byte for byte as
on ``main`` (no file carries the keys), and a zone's NodePool on a shared
InfraEnv (``matchAgentLabels``) must select its InfraEnv and its zone.

The chart is not in this repo: set ``WINGMAN_TEST_CHART_DIR`` to a checkout of
team-redbull/helm-charts-hostedclusters-setup at the commit the patches are
made on (``1820ce0``, unpatched); ``helm`` and ``patch`` must be installed.
Skipped otherwise, as ``test_fixture_template_contract.py`` is.
"""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path
from typing import Any

import pytest
import yaml

REPO = Path(__file__).resolve().parents[2]
PATCHES = sorted((REPO / "docs/upgrade/patches/hostedclusters-setup").glob("0*.patch"))
DAY1 = REPO / "dev/gitlab-fixtures/gitops-day1/platform-config"
ZONE = "topology.kubernetes.io/zone"
INFRA_ENV_LABEL = "infraenvs.agent-install.openshift.io"


def _run(command: list[str], **kwargs: Any) -> subprocess.CompletedProcess[str]:
    return subprocess.run(  # noqa: S603 - a fixed argv, no shell
        command, capture_output=True, text=True, check=False, timeout=120, **kwargs
    )


@pytest.fixture(scope="module")
def charts(tmp_path_factory: pytest.TempPathFactory) -> tuple[Path, Path]:
    """The chart at ``main`` and a copy with every patch applied, in order."""
    found = os.environ.get("WINGMAN_TEST_CHART_DIR", "")
    if not found or not (Path(found) / "Chart.yaml").is_file():
        pytest.skip("set WINGMAN_TEST_CHART_DIR to a hostedclusters-setup chart at main")
    if shutil.which("helm") is None or shutil.which("patch") is None:
        pytest.skip("helm and patch must be installed")
    patched = tmp_path_factory.mktemp("chart") / "patched"
    shutil.copytree(found, patched, ignore=shutil.ignore_patterns(".git"))
    for patch in PATCHES:
        applied = _run(["patch", "-s", "-p1", "-d", str(patched), "-i", str(patch)])
        assert applied.returncode == 0, f"{patch.name}: {applied.stdout}{applied.stderr}"
    return Path(found), patched


def _layers(cluster_file: Path) -> list[str]:
    """The ApplicationSet's value files that exist, in its order, then the cluster file."""
    site, mce = cluster_file.parts[-5], cluster_file.parts[-3]
    layers: list[Path] = [
        DAY1 / "sites/configValues.yaml",
        DAY1 / "sites" / site / "values.yaml",
        DAY1 / "sites" / site / "mces" / mce / "values.yaml",
        cluster_file,
    ]
    return [arg for layer in layers if layer.is_file() for arg in ("-f", str(layer))]


def _render(chart: Path, cluster_file: Path, *extra: str) -> subprocess.CompletedProcess[str]:
    stem = cluster_file.stem
    name = stem.removeprefix("ocp4-")
    site, mce = cluster_file.parts[-5], cluster_file.parts[-3]
    command = ["helm", "template", stem, str(chart), *_layers(cluster_file)]
    command += ["--set-string", f"clusterName={name},site={site},mce={mce}"]
    return _run([*command, "--set", "hostedCluster.enabled=true", *extra])


def test_every_fixture_cluster_file_renders_as_on_main(charts: tuple[Path, Path]) -> None:
    main, patched = charts
    files = sorted(DAY1.glob("sites/*/mces/*/hostedClusters/*.yaml"))
    assert len(files) > 10
    nodepools = 0
    for cluster_file in files:
        before, after = _render(main, cluster_file), _render(patched, cluster_file)
        assert (before.returncode, before.stdout, before.stderr) == (
            after.returncode,
            after.stdout,
            after.stderr,
        ), cluster_file.name
        nodepools += before.stdout.count("\nkind: NodePool\n")
    assert nodepools >= 5, "the renders hold NodePools: the comparison is not empty"


def test_a_zones_nodepool_on_a_shared_infra_env_selects_its_zone(
    charts: tuple[Path, Path], tmp_path: Path
) -> None:
    _, patched = charts
    site = tmp_path / "sites/site1/mces/ocp4-prod-mce-site1-a/hostedClusters"
    site.mkdir(parents=True)
    pools = [
        {
            "infraEnvName": "hp-gen11-site1-64c",
            "name": f"hp-gen11-site1-64c-{zone}",
            "replicas": replicas,
            "labels": {"allowDeletion": False},
            "matchAgentLabels": {ZONE: zone},
            "nodeLabels": {ZONE: zone},
            **({"excludeAgentLabels": ["redbull.io/ever-installed"]} if zone == "az2" else {}),
        }
        for zone, replicas in (("az1", 2), ("az2", 0), ("az3", 1))
    ]
    cluster_file = site / "ocp4-prod-falcon-site1.yaml"
    cluster_file.write_text(yaml.safe_dump({"mastertag": "4.18.56-x86_64", "nodepool": pools}))
    rendered = _render(patched, cluster_file, "--show-only", "templates/nodepool.yaml")
    assert rendered.returncode == 0, rendered.stderr
    found = {
        o["metadata"]["name"]: o["spec"]["platform"]["agent"]["agentLabelSelector"]
        for o in yaml.safe_load_all(rendered.stdout)
        if isinstance(o, dict) and o.get("kind") == "NodePool"
    }
    want = {INFRA_ENV_LABEL: "hp-gen11-site1-64c"}
    assert found == {
        "hp-gen11-site1-64c-az1": {"matchLabels": {**want, ZONE: "az1"}},
        "hp-gen11-site1-64c-az2": {
            "matchLabels": {**want, ZONE: "az2"},
            "matchExpressions": [{"key": "redbull.io/ever-installed", "operator": "DoesNotExist"}],
        },
        "hp-gen11-site1-64c-az3": {"matchLabels": {**want, ZONE: "az3"}},
    }
