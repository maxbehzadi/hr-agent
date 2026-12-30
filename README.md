# HR Agent

A homework project for the **AI Agents Course**.

HR Agent automates the initial screening and interviewing workflow for hiring. It analyzes a job description, evaluates a candidate's resume against it, interviews qualified candidates, and generates a structured fit report with a final score.

## Workflow

1. **Job Description Analysis** — Reads and analyzes the target job description to extract key requirements and skills.
2. **Resume Analysis & Scoring** — Evaluates and scores the candidate's resume against the job description.
3. **Screening Threshold** — Candidates whose resume scores **over 60%** advance to the interview stage.
4. **Agent Interview** — The agent conducts an interview with the candidate by asking **10 questions**.
5. **Answer Analysis & Report** — The agent analyzes the candidate's answers and produces a final report with an overall fit score (**0–100%**).

### Example Report

```text
85% Fit for the role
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
- **Input Format:** Plain text documents (`UTF-8`)

## Project Structure

```text
hr-agent/
├── data/                    # Sample job description, resume, and edge-case test files
│   ├── job_description.txt
│   ├── resume.txt
│   ├── empty.txt
│   └── whitespace.txt
├── evals/                   # Evaluation files (planned)
├── src/
│   ├── client.py            # OpenAI client initialization
│   ├── context_builder.py   # Prompt/context assembly (in progress)
│   ├── document_reader.py   # UTF-8 text document loader
│   └── prompts.py           # Agent prompt templates (in progress)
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

This project is under active development:

- **Implemented:** Document loading (`src/document_reader.py`) with unit tests (`tests/test_document_reader.py`) and initial OpenAI client setup (`src/client.py`).
- **In Progress:** Configuration module (`src/config.py`), prompt templates (`src/prompts.py`), context building (`src/context_builder.py`), scoring/interview agent logic, and evaluations (`evals/`).

## Getting Started

Run the entry point:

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
`GEMINI_BASE_URL`, `GEMINI_API_KEY`, and `GEMINI_MODEL` variables used by the
existing OpenAI-compatible client.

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
.venv/bin/python -m uvicorn api.app:app --reload --port 8000

# Explicit mock development mode (deterministic mock adapter, no LLM calls)
HR_AGENT_MOCK_MODE=true .venv/bin/python -m uvicorn api.app:app --reload --port 8000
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

### 4. Tests

```bash
# FastAPI integration layer tests
.venv/bin/python -m pytest tests/test_api.py -v

# Frontend lint, typecheck, unit tests, and build
cd web && npm run lint && npm run typecheck && npm test && npm run build

# Browser end-to-end smoke test (explicit mock mode only; uses local Chrome)
cd web && npm run test:e2e
```
