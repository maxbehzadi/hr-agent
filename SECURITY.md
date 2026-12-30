# Security policy

This is a local educational simulation for synthetic candidates, not an
authenticated recruitment service. Do not expose it directly to the internet.
Do not upload real resumes, private job descriptions or real interview answers.

## Reporting

Use GitHub's private vulnerability reporting if enabled by the repository owner.
If unavailable, contact the owner through an existing private channel; public
issues should contain only a request for a private reporting channel. Never
post credentials, personal documents or exploit payloads containing private data.
There is no promised response SLA. Until releases/support policies are established,
only the latest reviewed source is maintained.

## Local privacy and configuration

Keep `.env` local. `.env.example` contains placeholders. LM Studio may accept a
placeholder key when authentication is disabled. Local/LAN endpoints remain
supported. Cloud/DNS model endpoints require explicit
`HR_AGENT_ALLOW_EXTERNAL_PROVIDER=true`; this authorizes transmission of the
supplied synthetic documents. Never put LLM keys in `NEXT_PUBLIC_*` variables.
Use trusted local configuration; a model cannot choose its endpoint or read env.

Backend state lives in memory and ignored `data/backend/` (profiles, shared tasks,
completed transcripts and reports). Legacy evaluation state may be in ignored
`data/backend-eval/`. Default repository storage `data/jobs/` is also ignored.
Uploads are parsed from bytes, not retained permanently. The HTTP multipart
parser may transiently spool larger files to the OS temporary directory; upload
handles are closed after reading and on errors, allowing temporary cleanup. PDF processing uses a short
lived child process with an eight-second wall limit, six-second CPU limit where
supported, a 512 MiB data-segment limit where supported, 100 pages and 100,000
extracted characters. Native library/system limits can vary by platform.
Model inputs are capped at 48,000 characters, output at 2,000 tokens and invalid
output retries at two. Interview answers are capped at 8,000 characters.

Model output is not printed by the client. HTTP error messages are generic.
Do not enable request-body logging or debug tracebacks. Disable HTTP access logs
for private sessions as request paths contain resource identifiers. New live evaluation exports go to ignored `evals/private/`. Deliberate synthetic
reports manually promoted to `evals/reports/` are reproducibility fixtures; review every
report before committing it. Do not run these evaluation exporters on real data.

The browser keeps workflow state in memory by default. In-app navigation works;
a hard refresh resets that UI workspace. Old sessionStorage contents are cleared.
Only opt into `NEXT_PUBLIC_PERSIST_SYNTHETIC_STATE=true` for synthetic demos; that
stores full synthetic workflow data in tab sessionStorage. Theme preference in
localStorage contains no documents. Close tabs/reset workspace to remove state.

Stop the app before deleting its configured runtime directory. The default local
runtime directories listed above can be removed to erase persisted application
copies; restarting clears in-memory candidates/sessions. Review custom roots and
OS backups as well. This does not erase provider logs, browser backups or clones.

## Boundaries and deployment

Use one process, serialized backend service calls and localhost binding. The API
has explicit localhost origins and rejects hostile Host/Origin headers, bounded
request buffering and no-store responses. CORS is not authentication. IDs are not
an authorization mechanism: any local client with an ID can access that session.
Authentication, user/tenant ownership checks, TLS, per-user rate limits, privacy
consent, and deployment-specific hard limits are mandatory before public hosting.
They are intentionally not implemented as an MVP authentication system.

React escapes content; no untrusted HTML/Markdown execution is required. Prompt
injection can still influence semantic judgments even with source evidence and
schema validation. Model scores are not trusted as final ATS/interview totals:
Python calculates percentages and enforces workflow. Only synthetic decisions
are supported. Human review remains necessary; no seven-case test establishes
universal model safety or unbiased hiring suitability.

## History and release blocker

A historical private network address exists in src/client.py in commits
487aed6 and 2cf7f59, reachable from public tracking history. Values are omitted.
Owner review/remediation is required before publication sign-off. Deleting a
current file does not remove history, forks or cached copies. No history cleanup,
credential rotation, remote setting change or force push is automatic.
If an actual credential is ever exposed, revoke/rotate it immediately, then plan
owner-approved cleanup of branches/tags, PR refs, release artifacts and clones.
No credential matching the audit's checks was found; this is not a guarantee.
