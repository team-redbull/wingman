"""Authoring operators: a new one, its team default, and fleet defaults; one MR each (ADR-0043).

An *operator* is a chart in a team's catalog (``operators/<chart>/``) and the
fleet defaults built from it; the API keeps calling it an add-on. What
Wingman writes, on the team's own repo only:

- **create**: ``operators/<chart>/<chart>.yaml`` (the deploy config: lowercase
  ``repourl``, and ``targetRevision``, ``path``, ``projectNamespace``,
  ``syncPolicy``, ``ignoreDifferences`` only when set) and
  ``operators/<chart>/values.yaml``; optionally pins and a fleet default too.
- **update the team default** (Edit add-on): ``application.team_default``.
- **make default**: ``defaults/<scope>/<chart>/values.yaml`` (always: the file
  is what makes the folder exist) and ``<chart>.yaml`` only for a sync
  override. A cluster that already has the chart in its own folder would get
  the same app twice (the XOR rule); its folder moves into the default in the
  same commit. Both folders generate the same Application names, so ArgoCD
  keeps those Applications: nothing is deleted, re-created or orphaned. An
  old entry of the scope's ``exclusions.yaml`` naming such a cluster would
  delete its app once the default exists: it goes in the same commit
  (ADR-0053).
- **update a fleet default**: its values file and its sync override.

Every change is refused first for a team that has not given Wingman write
access (``AccessService``), then checked as the platform would render it, and
measured on every app of the chart (``PlanWriter.validate``): whatever it
deletes or changes must be confirmed against the preview's digest. A dry run
plans everything and opens nothing.

One module per use case, each name imported from the module that defines it:
``service.AuthoringService`` is what the API calls; ``reads`` (a new add-on's
template, a fleet default read), ``create`` and ``fleet_default`` (with
``adoption``) hold their use case's rules. ``plan`` is what every authoring MR
records and ``writer.PlanWriter`` reads, checks and opens it, with its
description from ``describe``: Edit add-on (``application.team_default``), the
OCP-version pins (``application.ocp_pins``, ``application.pin_plans``) and a
destination's values (``application.fleet_targets``) write through it too.
"""
