# Evidence contract v1
The schema and fixture describe separate evidence channels, not a live implementation. The fixture is fictional and must never be treated as an actual session or run.

- Work: unknown until an official authorized live source is qualified. A historical message or checkpoint does not change it.
- CI: exact run identity and head must be verified by a documented read-only API. A verified snapshot requires matching expectedHead and actualHead (semantic check outside JSON Schema), matching repository/run identity, trustworthy GitHub evidence URL and an explicit observation time. Stale, inaccessible, absent and mismatched observations are distinct states. A completed run can fail, be skipped or be cancelled; completed does not mean success.
- Checkpoint: an explicit historical statement of the expected next action; it is not live agent telemetry. Alert rules are deferred. A completed CI plus an overdue checkpoint may justify a warning, not a confirmed hang.
- Timestamps: checkedAt is observation time; event timestamps are separate. Missing values are unknown, not zero. Freshness limits and status mapping are qualified in later tasks.
- No secrets, real private identifiers, conversation links, registry dumps or user data in this repository. No token handling, scheduled workflow, deployment or notifications in this initialization.
