# Public repository security audit — 2026-12-30

## Assessment

**NOT READY — SECURITY BLOCKERS**

Non-destructive security fixes are present in the integration working tree and
regressions pass. Publication sign-off is withheld for historical private network
metadata and missing owner-selected project licensing/provenance decisions.
This does not mean all vulnerabilities have been found. Do not deploy the
unauthenticated MVP publicly, even after repository cleanup.

## Scope and evidence

Original workspace, current branch `features/hr-agent-api-ui`, base `40793f7`;
main `13be89f`. Pre-existing API/frontend edits were present and preserved.
No branches were deleted/switched, history rewritten, force push or remote
configuration change performed. Safe fetch refreshed remote-tracking refs/tags.
Local main/integration branches, remote-tracking branches, stash/checkpoint refs,
all accessible history/reflogs, configuration, tracked and nonignored untracked
files were inspected. Baseline inventory: 99 tracked files, 39 reachable commits,
158 unique historical blobs. Ignored untracked inventory: 35,317 files, largely
venv/node_modules/build/runtime content. Dependencies and browser artifacts were
reviewed separately; vendor/generated files were not treated as authored code.
Two unreachable blobs were checked for known key patterns; unreachable artifacts,
other clones, GitHub caches/forks/PR refs are not proven clean by local scans.

Tools: Gitleaks, redacted custom privacy/configured-key scans, Git object/history
inspection, pip-audit, npm audit, Bandit, Pytest/TestClient, Vitest/Testing Library,
TypeScript, ESLint, Next production build and Playwright mock browser workflow.
Audit raw outputs remain in local temporary files, not committed runtime logs.

## Findings and minimum fixes

| Severity | Finding | Action / residual state |
| --- | --- | --- |
| Critical | No confirmed critical credential finding | Scanners cannot prove absence |
| High | PDF parser lacked page/text/time/process resource bounds | Isolated parser child; 10 MiB input, PDF magic/header and parser validation, 100 pages, 100k chars, 8 sec wall time; CPU/data limits where supported; stderr discarded; no persistent uploaded files |
| High | Known vulnerable JS image/parser dependencies | Compatible Sharp update to 0.35.6; narrow PostCSS 8.5.23 override for Next's pinned vulnerable copy; npm audit now zero; build and browser smoke pass; no Next major upgrade |
| High if internet exposed | Unauthenticated candidate/session access | Localhost defaults, hostile Host/Origin checks, bounded request body buffering and upload deadlines; no public authentication added. Public deployment remains forbidden without auth and per-user authorization |
| Medium | Raw HTTP exception and validation details could reveal documents or paths | Fixed generic response messages, safe initialization errors, no raw provider errors; unexpected request errors are caught without emitting payload tracebacks |
| Medium | Model streamed output printed documents/feedback to stdout | Removed production client printing; synthetic-only evaluation recorder is explicit; new raw exports default to ignored evals/private/ with manual promotion required |
| Medium | Raw workflow documents persisted in browser sessionStorage | Memory-only default, clears prior persisted state; explicit synthetic-demo opt-in retained; theme-only localStorage unchanged |
| Low privacy | Terminal username/hostname in legacy evaluation artifacts | Current terminal identities redacted without changing model outputs; historical copies require owner review |
| Medium | Committed private LAN endpoint in historical client code | Owner remediation needed; source currently uses environment variables; historical value deliberately omitted here |
| Medium | Unbounded model input, answer and HTTP body sizes | Model input capped at 48k characters, 2k output tokens, maximum two invalid-output retries; answers 8k; total request bounded before form/JSON parsing, including chunked bodies |
| Medium | Cross-origin multipart requests could trigger local workflow despite CORS | Explicit Origin/Host checks complement CORS; no wildcard origins, credentialed CORS or private-address hardcoding |
| Medium | Cloud endpoint could transmit supplied text without explicit server authorization | External DNS/cloud endpoints require HR_AGENT_ALLOW_EXTERNAL_PROVIDER=true; existing trusted local/LAN configuration remains supported; real private documents still prohibited |
| Low | Mock sessions reused question IDs across candidates | Unique per-session question IDs; shared task text remains comparable; borrowed question IDs rejected |
| Low | Missing ignore coverage and safe sample configuration | Expanded env/runtime/upload/cache/database/IDE ignores; .env.example uses loopback/placeholders; existing .env untouched; no ignored files already tracked |
| Low | Missing local automation/remediation documentation | SECURITY.md, this report, third-party notices, synthetic fixture guidance, Dependabot config, pinned Python closure and compatible JS lockfile |
| Governance blocker | No project LICENSE found | Owner must select/authorize a license, e.g. MIT or Apache-2.0. No license was applied by the audit |

## Private information and Git history

`src/client.py` contains a private network endpoint in historical commits
`487aed6` and `2cf7f59`. Both are reachable from main and integration, including
origin tracking history. The historical value is not reproduced. Deleting it from
today's source does not remove exposure. Owner must authorize any history rewrite,
coordinate all branches/tags/clones, and request remote/cache cleanup as appropriate.
A private address is not itself a revocable API credential, and cleanup cannot
remove every fork/copy. Do not rewrite or force-push without explicit approval.

Legacy terminal identifiers also occurred in evals/reports/EVAL-001/before.txt
and after.txt (history includes ba59d6d, 7f2d206 and f396ed2). Current terminal
identities were redacted while retaining the actual model output. Historical
copies remain and require the same owner privacy review.

Gitleaks history and current project scans: zero credential findings. Additional
configured non-placeholder credential comparisons against reachable historical
blobs: zero. No detected private keys, provider tokens, password URLs, personal
emails/phone numbers matching the audit patterns, or machine-user paths in
versioned text. Commit author contacts inspected were noreply identities.
Git remote URLs contained no HTTP userinfo and TLS verification was not disabled.
These are limited observations, not proof of consent or exhaustive PII detection.
Owner must confirm that fixture identities, resumes, job descriptions and all
synthetic evaluation reports are fictional and licensed for publication.
If any actual credential is subsequently discovered, immediately revoke/rotate
it, then plan owner-approved history cleanup. No actual credential rotation was
performed or identified as required by the current findings.

## Dependency and build results

- pip-audit installed environment: 62 packages, zero known vulnerabilities.
- pip-audit requirements.lock: 36 pinned application/test packages, zero known
  vulnerabilities; lock generated for Python 3.14 on macOS, with platform caveat.
- pip check: no broken requirements.
- npm audit baseline: 3 affected dependency entries (2 high, 1 moderate), including
  vulnerable PostCSS through Next and Sharp/native library advisories.
- npm audit after compatible fixes: zero vulnerabilities.
- Relevant advisories include PostCSS GHSA-fxqj-rqcc-2cmp (patched 8.5.23) and
  Sharp GHSA-wq5f-xc86-pv6w (patched 0.35.5). Exact versions in package-lock.json.
- Bandit final: two low findings, B404/B603 in document_reader.py. Reviewed as the
  intentional fixed Python subprocess invocation with shell disabled and no
  caller-controlled command/path. It provides parser isolation; it was not hidden
  with blanket suppressions. No other Bandit finding remains.
- No blind forced major dependency upgrades or dependency install scripts used.
- Production client artifacts: 23 files scanned, zero configured credential or
  private IP matches. Local server/build trace files can include build paths and
  must remain ignored, not published as arbitrary CI artifacts.

## AI, API and frontend boundaries

Untrusted text remains data. The model has no tools, shell/file execution or env
access, cannot approve profiles, cannot calculate authoritative totals, and cannot
bypass Python IDs, evidence checks, weights or workflow states. Malformed outputs
error after bounded retries. Provider failures never become candidate rejection or
zero answer scores. PDF/job injection and answer-score manipulation have focused
regressions. A valid in-range score or plausible semantic claim can still be
manipulated; lexical filtering/schema checks do not prove semantic injection
immunity, fairness or hiring validity. Human review remains mandatory.

API responses are validated and noncacheable; requests are bounded before multipart
parsing. Upload handles close on success/error. Local clients share one educational
workspace: guessed/obtained valid IDs are not an authorization boundary. Protected
public multi-user data access requires authentication and ownership checks.
React renders untrusted feedback as text; an HTML injection regression confirms
no event-handler element is created. No dangerous HTML/Markdown renderer was
found. Public env variables contain API URL/demo preference only, never provider
keys. In-app navigation retains memory state; refresh intentionally resets it.
The browser smoke now follows real in-app links rather than relying on private
documents persisted across full document reloads. Full persistence remains an
explicit synthetic-only option.

## Actual tests and smoke results

- Full Python backend/API suite: **91 passed**.
- Focused security tests: **9 passed** (subset of the full suite).
- Frontend tests: **7 passed**, including HTML escaping and privacy-default tests.
- TypeScript typecheck: passed. ESLint: passed. Production Next build: passed.
- Existing mock Playwright smoke: **6/6 scenarios passed**: job approval, eligible
  assessment, PDF input, simulated rejection, five-question interview/evaluation,
  reports/comparison. Data and model behavior are explicitly synthetic mocks.
- The first privacy-default browser run failed because the old smoke navigated by
  hard reload and expected sessionStorage data. This actual failure was investigated;
  the final smoke uses in-app navigation, matching the documented memory-only policy.
- A fresh live model security benchmark was not run: these regressions use mocked
  adversarial outputs and deterministic checks. Historical live semantic reports
  remain preserved; they are not claimed as new security test results.

## GitHub configuration inspected (read-only)

Repository visibility: public. Secret scanning: enabled. Push protection: enabled.
Non-provider pattern scanning and validity checks: disabled. Dependabot security
updates: disabled. Default Actions token permissions: read; approving PR reviews:
false. Tags: 0. Releases: 0. Workflow artifacts: 0. One GitHub-managed dynamic
Dependabot dependency-graph workflow exists; no tracked executable Actions workflow
was found. Platform-managed source was not exposed as repository YAML for pin review.
Dependabot alert details were not accessible to this session.

Owner checklist: enable Dependabot alerts/security updates and private vulnerability
reporting; review non-provider scanning; verify code-scanning availability/default
setup, branch protection and required checks; keep Actions permissions read-only,
review any future third-party actions by full SHA, avoid pull_request_target with
untrusted checkout/secrets, and never upload runtime directories or raw request logs.
The local Dependabot config will only take effect after owner-approved publication.
No remote security settings were modified.

## Finalization and required owner actions

1. Decide and approve remediation for historical private endpoint exposure. Coordinate
   rewrite/removal across affected refs if required; do not treat current-source
   deletion as sufficient and do not assume cached copies disappear.
2. Select a project license and verify fixture/third-party distribution rights.
3. Enable/review the GitHub settings listed above, using owner permissions.
4. Review the security patch alongside preserved pre-existing integration edits,
   then authorize local finalization and safe propagation to main/integration.

No local security commit was created: publication blockers remain and the working
tree includes pre-existing integration edits that must not be silently staged.
The index is empty, so there is no staged secret-bearing diff. No push, merge,
branch synchronization, destructive cleanup, credential rotation or remote setting
change occurred. Main remains at 13be89f; integration base remains 40793f7.
Security edits are preserved locally. Authentication, durable active-session recovery,
concurrent workers, stronger OS sandboxing on unsupported platforms, hashed Python
lock artifacts, broader semantic red-teaming and a complete transitive license
review remain limitations beyond this educational local MVP.
