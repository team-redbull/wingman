"""The composition root: the only package that builds adapters and wires the use cases.

``app.create_app`` builds the service from ``adapters.build_adapters`` (or the
tests' fakes) and ``context.build_context``; the other modules are one system's
or one feature's part of that wiring, as each integration's ``compose.py`` is
(ADR-0056 Python rule 4). ``wingman_day1.main`` is the app entry over it.
"""
