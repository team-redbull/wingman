"""The interfaces day1's use cases need from the outside world (ADR-0001), a module per area.

Each port has an adapter in ``wingman_day1.infrastructure`` and a fake used by
tests and by ``WINGMAN_GIT_BACKEND=fake``; an importer names the module that
defines it:

- ``repos``: ``RepoReads``, one GitLab project's cached reads. GitLab itself
  is ``wingman_core.ports.gitlab.GitLabPort``.
- ``changes``: ``ClusterProvisioner`` and ``SpecChanges``, a change as a
  merge request.
- ``rollouts``: a flavor rollout's merge requests and its metrics.
- ``hub``: ``HubApi``, an MCE hub's Kubernetes API.
- ``day2``: what the day2 service reports as installed, and its installs.
- ``workflows``: the orchestrator's workflows (provision, delete, uninstall,
  add-server, upgrade, update-nodepool).
- ``auth``: OpenShift OAuth and the session token.
- ``quick_links``: the Quick Links file.

server-scan's and segments-manager's ports are in their integrations'
``ports`` (ADR-0038, ADR-0039).
"""
