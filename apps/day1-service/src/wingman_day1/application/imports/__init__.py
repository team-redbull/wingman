"""Existing clusters joining a flavor (ADR-0037, ADR-0044).

A cluster Wingman did not create has no flavor link. Import writes the link
(the comment header Wingman writes at create, ADR-0012) into each picked
cluster file, one day1 merge request per cluster (ADR-0044), and changes
nothing else in it: the text edit keeps every other byte, the CI block
included (``wingman_day1.domain.cluster_text``). Each cluster's link is
reviewed, merged or rejected on its own; once merged the cluster follows the
flavor, and what differs shows as drift (ADR-0036); sync fixes it.

The preview compares each picked cluster with the flavor first. A cluster
already linked to another flavor is refused unless the request says to
re-link it; one already linked to this flavor has nothing to import. The
import checks every pick again before it opens anything: one refused or
moved pick, and no merge request opens.

Each cluster whose import MR opened has its missing add-ons asked of day2 in
the same action, one install MR per team, in the admin's name; a cluster
whose MR did not open has nothing asked (``addon_installs``; ADR-0037's
2026-11-25 amendment). Day2's answer is each opened cluster's ``addons``.

One module per part, each name imported from the module that defines it:
``service.ImportService`` is what the API calls; ``plan`` is what a pick is
(its status, the preview, the result) and its checks; ``describe`` writes
each cluster's merge request description and its day2 message.
"""
