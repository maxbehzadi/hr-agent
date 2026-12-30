# Interview Studio frontend

Next.js App Router educational recruitment simulation connected to the FastAPI
integration layer (`api/app.py`).

## Setup & configuration

```bash
npm install
NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:8000 npm run dev
```

`NEXT_PUBLIC_API_BASE_URL` defaults to `http://127.0.0.1:8000`. Keep all LLM
credentials strictly on the Python server; never expose API keys through
`NEXT_PUBLIC_*` variables.

## Backend modes

- **Real mode (default):** Starts FastAPI without `HR_AGENT_MOCK_MODE`. Never
  silently falls back to mock data when the real backend fails or is unavailable.
- **Explicit mock mode:** Start FastAPI with `HR_AGENT_MOCK_MODE=true`. The UI
  header displays a `Mock mode` badge whenever `/api/health` reports `mode: "mock"`.

## Workflow pages

- `/`: Overview, API health/mode badge, and active session stats.
- `/job-description`: Text or PDF/TXT upload, requirement extraction, editable
  weights/priorities, exact `100` total weight validation, explicit approval.
- `/candidates`: Sequential synthetic resume assessments (text or PDF/TXT),
  ATS breakdown with weights/evidence/mandatory warnings, auto-preparation for
  `interview_eligible`, and `Resume Rejected` simulation label.
- `/interview`: Timed 5-question interview (one question at a time), backend-synced
  5-minute countdown starting on explicit click, skip/submit guards, auto-evaluation
  on completion with retry on error.
- `/results`: Separate ATS and interview scores, question-level rubric results,
  strengths/gaps, and an accessible comparison table (same approved job profile &
  version only; no combined score or ranking).
- `/evaluations`: Preserved manual `EVAL-001` record.

## Checks & tests

```bash
npm run lint
npm run typecheck
npm test        # Vitest + React Testing Library unit tests (mocked API)
npm run build
npm run test:e2e # Playwright browser smoke test (explicit mock mode only)
```

## Local privacy defaults

`npm run dev` and `npm start` bind to loopback. Workflow documents and reports stay
in React memory by default; use the in-app links to preserve the workspace.
A hard refresh resets that UI state. Old tab storage is cleared automatically.
Only explicit `NEXT_PUBLIC_PERSIST_SYNTHETIC_STATE=true` builds persist full
synthetic demo state to sessionStorage. Never enable this for real documents.
Theme preference in localStorage is independent of candidate data. The API URL
is public configuration, never a provider secret. See ../SECURITY.md for limits,
storage removal and required authentication before any public deployment.
