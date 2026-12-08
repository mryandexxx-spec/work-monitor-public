# Work Monitor

An iPhone-first, read-only development monitoring PWA. The initial foundation defines independent evidence channels for a registered work session, its last explicit checkpoint, and a specific GitHub Actions run. A green CI result never proves an agent is currently active or stalled.

## WM-01 foundation
- `schema/observation.schema.json`: draft snapshot contract.
- `fixtures/synthetic-observation.json`: fictional example only.
- `docs/status-contract.md`: identity, freshness and uncertainty rules.

Planned runtime: static HTML/CSS/ES modules, local registry, documented GitHub REST API, GitHub Pages. No secrets or real session registry may be committed here. Private synchronization, autonomous cloud checks and Web Push require independent qualification. No PWA release or live monitor exists yet.
