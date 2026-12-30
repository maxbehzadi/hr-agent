# HR Agent

A homework project for the **AI Agents Course**.

HR Agent automates the initial screening and interviewing workflow for hiring. It analyzes a job description, evaluates a candidate's resume against it, interviews qualified candidates, and generates structured educational reports with separate ATS and interview scores.

## Workflow

1. **Job Description Analysis** — Reads and analyzes the target job description to extract key requirements and skills.
2. **Resume Analysis & Scoring** — Evaluates and scores the candidate's resume against the job description.
3. **Screening Threshold** — Candidates whose resume scores **over 60%** advance to the interview stage.
4. **Agent Interview** — The agent conducts an interview with the candidate by asking **five questions within five minutes**.
5. **Answer Analysis & Report** — The agent analyzes the candidate's answers and produces a final report with separate ATS and interview scores (**0–100%**).

### Example ATS report (illustrative)

```text
85% ATS simulation score
Match skills:
- Skill A
- Skill B
Partial matched:
- Skill C
- Skill D
Not Match:
- Skill E
- Skill F
```

## Tech Stack

- **Language:** Python 3.14
- **LLM Client:** OpenAI Python SDK (`openai`) configured with a custom `OPENAI_BASE_URL`
- **Testing:** `pytest`
- **Configuration:** Environment variables (`.env` / `.env.example`)
- **Input Format:** UTF-8 text, pasted text, and PDFs with extractable text

## Project Structure

```text
hr-agent/
├── data/                    # Sample job description, resume, and edge-case test files
│   ├── job_description.txt
│   ├── resume.txt
│   ├── empty.txt
│   └── whitespace.txt
├── evals/                   # Synthetic live evaluations and saved results
├── src/
│   ├── client.py            # OpenAI client initialization
│   ├── context_builder.py   # Prompt/context assembly
│   ├── document_reader.py   # UTF-8 text document loader
│   └── prompts.py           # Agent prompt templates
├── tests/
│   ├── test_client.py
│   ├── test_context_builder.py
│   └── test_document_reader.py
├── main.py                  # Entry point
├── requirements.txt         # Python dependencies
├── .env.example             # Environment variable template
└── README.md
```

## Current Status

The educational backend supports approved versioned job profiles, weighted ATS,
text/PDF input, five-question timed interviews, rubric evaluation, reports, and
synthetic candidate comparison. `src.backend.Backend` is the integration service;
`main.py` retains the earlier resume-assessment CLI for compatibility. No combined
ATS/interview formula is used.

## Getting Started

Use Python 3.14 and install backend dependencies:

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
```

Keep the existing `.env` with `OPENAI_BASE_URL`, `OPENAI_MODEL`, and an optional
`OPENAI_API_KEY` (LM Studio accepts a placeholder without authentication).
`GEMINI_*` names remain supported as fallbacks. Do not commit `.env`.

Run the legacy entry point:

```bash
python main.py
```

Run tests:

```bash
pytest
```

## Job Profiles (Task 01)

`analyze_job(client, job_description)` creates a validated draft profile with
model-proposed requirements and weights. The application generates requirement
IDs and profile metadata. A reviewer can approve a complete set of priorities
and weights with `approve_job_profile(...)`; approval requires positive weights
that sum to 100. `JobRepository` stores immutable JSON versions under
`data/jobs/<job_id>/vN.json`.

Example:

```python
from src.client import OpenAIClient
from src.job_analyzer import analyze_job, approve_job_profile
from src.job_repository import JobRepository

draft = analyze_job(OpenAIClient(), "Backend Engineer: Python required.")
weights = {item.requirement_id: 100 for item in draft.requirements}
priorities = {item.requirement_id: item.priority for item in draft.requirements}
approved = approve_job_profile(
    draft, reviewed_weights=weights, reviewed_priorities=priorities
)
JobRepository().save(approved)
```

Live synthetic job-analysis evaluations are separate from unit tests. Run them
with `.venv/bin/python -m evals.run_job_analysis_evals` after setting the
`OPENAI_BASE_URL` and `OPENAI_MODEL` variables used by the existing
OpenAI-compatible client (with `GEMINI_*` fallback).

## Backend MVP

The callable integration boundary is `src.backend.Backend`; see
[docs/API_CONTRACT.md](docs/API_CONTRACT.md) for all operations and schemas.
The backend uses the existing `.env` configuration, preferring `OPENAI_*` and
falling back to `GEMINI_*`. Missing API keys use the LM Studio placeholder.

```python
from src.backend import Backend
from src.client import OpenAIClient

backend = Backend(OpenAIClient())
draft = backend.analyze_job(text='Python is required.')
# A human explicitly reviews every weight and priority before approving.
rid = draft.requirements[0].requirement_id
job = backend.approve_job(draft, reviewed_weights={rid: 100},
                         reviewed_priorities={rid: 'mandatory'})
candidate = backend.assess_resume(job, candidate_name='Synthetic Demo',
    synthetic=True, text='I built Python services with automated tests.')
if candidate.status == 'interview_eligible':
    ready = backend.prepare_interview(candidate.candidate_id, job,
                                     'Python is required.')
    state = backend.interviews.start(ready['session_id'])
    # Present state['current_question']; submit an answer or skip one at a time.
    while state['status'] == 'interview_in_progress':
        answer = input(state['current_question']['text'] + '\n')
        state = backend.interviews.submit(ready['session_id'],
            state['current_question']['question_id'],
            answer=answer if answer.strip() else None, skip=not answer.strip())
    backend.interviews.evaluate(ready['session_id'])
print(backend.final_report(candidate.candidate_id).model_dump_json(indent=2))
```

Run deterministic tests: `.venv/bin/python -m pytest`.
Run synthetic live semantic smoke: `.venv/bin/python -m evals.run_backend_evals`.
The existing Job Analyzer live evaluation remains separately runnable with
`.venv/bin/python -m evals.run_job_analysis_evals`.

## FastAPI & UI MVP (Steps 11–13)

The repository includes a thin FastAPI integration layer (`api/`) and an updated
Next.js App Router interface (`web/`) for the educational recruitment simulation.

### 1. Install dependencies

```bash
# Backend (from repository root)
.venv/bin/python -m pip install -r requirements.txt

# Frontend
cd web && npm install
```

### 2. Start FastAPI

```bash
# Real backend mode (uses src.backend.Backend and existing .env credentials;
# never silently falls back to mock mode on errors)
.venv/bin/python -m uvicorn api.app:app --reload --host 127.0.0.1 --port 8000 --no-access-log

# Explicit mock development mode (deterministic mock adapter, no LLM calls)
HR_AGENT_MOCK_MODE=true .venv/bin/python -m uvicorn api.app:app --reload --host 127.0.0.1 --port 8000 --no-access-log
```

CORS is restricted to local development origins by default
(`HR_AGENT_CORS_ORIGINS` env var overrides the comma-separated allowlist).

### 3. Configure and start the frontend

Set the API base URL if FastAPI runs on a non-default address (defaults to
`http://127.0.0.1:8000`):

```bash
cd web
NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:8000 npm run dev
```

Never place model API keys in `NEXT_PUBLIC_*` variables.

### 4. Tests and live evaluations

```bash
# Full backend, API, security, and deterministic BDD test suite
.venv/bin/python -m pytest -v

# Deterministic pytest-bdd business acceptance suite only (@live skipped by default)
.venv/bin/python -m pytest tests/bdd -v

# Live LM Studio pytest-bdd end-to-end communication scenario
HR_AGENT_RUN_LIVE_TESTS=true .venv/bin/python -m pytest tests/bdd -m live -v

# Frontend lint, typecheck, unit tests, and production build
cd web && npm run lint && npm run typecheck && npm test && npm run build

# Browser end-to-end smoke test (explicit mock mode; uses local Chrome)
cd web && npm run test:e2e

# Real browser end-to-end test against live LM Studio (slow; HR_AGENT_MOCK_MODE=false)
cd web && npm run test:e2e:live

# Live synthetic model evaluations (requires reachable LM Studio endpoint)
.venv/bin/python -m evals.run_backend_evals
.venv/bin/python -m evals.run_job_analysis_evals
```

### 5. Known limitations

- **Local 2B model variance:** Structured output validity is enforced with bounded
  retries (at most 2 regenerations). With smaller local models such as
  `gemma-4-e2b-it`, intermittent `502 model_output_error` responses can occur.
  Failed evaluations preserve the completed transcript and expose a UI retry
  button rather than fabricating zero scores or candidate rejections.
- **Single-process MVP state:** Interview sessions and candidate registries live
  in memory for the process lifetime and are serialized behind a thread lock.
  Job profiles, shared role tasks, completed transcripts, and reports persist as
  JSON files. Restart recovery for active sessions and multi-worker deployments
  are outside this educational MVP.
- **Browser workflow state:** Memory-only by default (a hard reload resets the
  active UI workspace); navigate using the in-app sidebar/links during a session.
- **No authentication or OCR:** Designed for local educational simulations with
  synthetic data and text-based PDFs (max 10 MB). Do not deploy publicly or use
  for real hiring decisions.

## Security and privacy before release

Read [SECURITY.md](SECURITY.md) and [docs/SECURITY_AUDIT.md](docs/SECURITY_AUDIT.md).
Use synthetic examples only. This local MVP has no authentication or tenant
isolation and must not be exposed as a public recruitment service. Keep both
servers on localhost. Model output is not printed, HTTP errors are generic,
and the browser uses memory-only workflow state by default (hard refresh resets
that UI workspace). Full sessionStorage persistence is an explicit synthetic-demo
opt-in, documented in SECURITY.md.

For the validated Python 3.14 environment, `pip install -r requirements.lock`
uses pinned application/test versions. The lock was resolved on macOS; other
platforms may need to resolve platform-specific optional packages from
requirements.txt and rerun pip-audit. Use `npm ci` in web/ for the JavaScript
lockfile. Do not use forced major upgrades merely to silence audit counts.
Cloud model endpoints require `HR_AGENT_ALLOW_EXTERNAL_PROVIDER=true` as explicit
transmission authorization; the existing local/LAN LM Studio configuration is
preserved. Never place provider keys in NEXT_PUBLIC_* variables.

The repository owner must choose a license; no license was selected by the audit.
