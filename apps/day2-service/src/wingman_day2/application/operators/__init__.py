"""A team's operators, read for the Operators pages (ADR-0053).

An operator is a chart in the team's catalog (``operators/<chart>/``) and the
fleet defaults built from it (``defaults/<scope>/<chart>/``). One operator's
page shows its two files, its OCP-version pins, and per scope: whether it is a
default there, and for each destination of that scope the team registers
whether the default deploys it (``DestinationState``), its value override and
its own deploy config, if any.

Each name is imported from the module that defines it: ``service.OperatorService``
is what the API calls (a team's list, one operator's page), and ``views`` holds
what it answers.
"""
