# Backend integration contract

All operations are Python calls; no HTTP routes exist. Inputs are synthetic educational data.
Instantiate `Backend(client, root='data/backend', clock=None)` from `src.backend`.
The client implements `generate(context: dict, task: str) -> str`.

## Documents and job operations

`extract_document(*, text: str | None=None, file_bytes: bytes | None=None,
filename: str | None=None) -> str` accepts exactly one input. Files require `.txt`
or `.pdf`; limit 10 MB. Filenames select format only and are never opened.
Invalid, empty, encrypted, or image-only PDFs raise ValueError. UTF-8 decode
errors are ValueError subclasses. No OCR. `read_document(path)` remains a trusted
local CLI helper and must never receive paths from a UI.

`Backend.analyze_job(**document) -> JobProfile` returns draft, with Python IDs
and deterministically normalized `proposed_weight` values summing to exactly
`100` (two-decimal `Decimal` precision preserving relative importance).
`POST /api/jobs/normalize-weights` exposes the same deterministic Python
normalizer for optional manual weight redistribution before approval.
`Backend.approve_job(profile, *, reviewed_weights: dict[str,float],
reviewed_priorities: dict[str,str]) -> JobProfile` explicitly approves and saves.
`Backend.get_job(job_id: str, version: int | None=None) -> JobProfile` requires approved.
Repository versions are immutable: use JobRepository.create_draft_version for changes.

## Resume operations

`Backend.assess_resume(profile: JobProfile, *, candidate_name: str,
synthetic: bool, **document) -> CandidateAssessment` requires synthetic=True.
Response fields: candidate_id, candidate_name, synthetic, job_id, profile_version,
ats_score, status, requirements, mandatory_warnings, feedback.
Each requirement has requirement_id, status (matched/partial/no_evidence), evidence,
explanation. Every profile ID occurs exactly once. Evidence is an exact resume
excerpt or null. Python calculates weights times factors 1/0.5/0.
A score >60 gives interview_eligible, otherwise resume_rejected. Mandatory
warnings do not override the threshold. Invalid output is an error, never rejection.

## Interview operations

`Backend.prepare_interview(candidate_id, profile, job_description: str) -> dict`
returns `{session_id, status: 'interview_ready'}`. Shared role tasks are cached
by job ID/version; every candidate uses five questions with the same task structure.

`backend.interviews.start(session_id) -> dict`
`backend.interviews.state(session_id) -> dict`
`backend.interviews.submit(session_id, question_id, *, answer=None, skip=False) -> dict`

State JSON: `{session_id, status, current_question: {question_id,text} | null,
question_number: int | null, remaining_seconds: float}`. No future questions or
answer keys are exposed. A start establishes one 300-second deadline. Unused time
carries forward. Submit must reference the current question and include a nonempty
answer or skip=True. Expired and repeated submissions raise ValueError.

`backend.interviews.evaluate(session_id) -> CandidateReport` requires completion.
The transcript is written before any model evaluation. Unanswered questions score
zero; model failures raise errors and leave the session completed for retry.
Rubric: 0 irrelevant/incorrect, 1 concept only, 2 partial with important gaps,
3 practical justified solution, 4 deeper reasoning/tradeoffs/validation.
Each AnswerEvaluation has question_id, integer score 0–4, justification, strengths,
missing_elements. Interview percentage is sum(scores)/20*100.

`Backend.final_report(candidate_id) -> CandidateReport`
returns assessment, session_id, transcript, answer_evaluations, interview_score,
technical_strengths, technical_weaknesses, status. Rejected resume reports have
no interview score. ATS and interview scores remain separate.

`Backend.compare(candidate_ids: list[str]) -> list[CandidateReport]` requires
unique evaluated synthetic candidates for the same profile ID/version. No combined
score or ranking is calculated.

## States and errors

Job: draft -> approved. Candidate: interview_eligible or resume_rejected.
Session: interview_ready -> interview_in_progress -> interview_completed -> evaluated.
`error` describes a failed operation, not a stored candidate rejection status.
Pydantic ValidationError/ValueError denote invalid inputs; ModelOutputError denotes
invalid model output after at most two retries. Provider exceptions propagate.
Unknown IDs raise KeyError; missing files raise FileNotFoundError; an existing
repository version raises FileExistsError. Adapters should translate exceptions
into `{status: 'error', message: ...}` without exposing credentials.

Sessions and candidates live in memory for the process lifetime. Shared role tasks
are cached by profile and saved to JSON for reuse across process restarts.
Completed transcripts and job profiles use JSON files. Restart recovery for active
sessions and concurrent multi-worker access are outside this MVP.

## Minimal verification

`.venv/bin/python -m pytest -q tests/test_backend_mvp.py` runs the mocked complete
workflow, including two candidates and comparison. Full suite: `python -m pytest`.
Live synthetic smoke: `python -m evals.run_backend_evals`; semantic failures and
new raw output is saved under ignored evals/private/; curated historical fixtures remain under evals/reports. Current manual review and calibration
limitations are recorded in evals/EVAL_LOG.md.

## Adapter example and response structure

Instantiate one Backend for the adapter's lifetime, not one per request. Pass
trusted server configuration for root; request filenames select a format only.
This MVP assumes serialized service calls in a single process. An adapter must
serialize access; multiple workers or simultaneous mutation are unsupported.
Clock is an injectable no-argument function returning monotonic seconds.

```python
from src.backend import Backend
from src.client import OpenAIClient
backend = Backend(OpenAIClient())
draft = backend.analyze_job(text='Python is required.')
# Explicit review supplies every requirement ID with its approved values.
job = backend.approve_job(draft,
    reviewed_weights={draft.requirements[0].requirement_id: 100},
    reviewed_priorities={draft.requirements[0].requirement_id: 'mandatory'})
result = backend.assess_resume(job, candidate_name='Synthetic Demo',
    synthetic=True, file_bytes=b'I built Python services.', filename='resume.txt')
json_ready = result.model_dump(mode='json')
```

The same `text` / `file_bytes` / `filename` keywords apply to job and resume input.
Do not pass local filesystem paths from requests. All generated IDs and timestamps
are application-owned. CandidateReport nests CandidateAssessment in `assessment`;
this contains candidate ID/name and job ID/version, ATS score, warnings, feedback,
and evidence. The report's top-level `status` is `evaluated` or `resume_rejected`.
Its `assessment.status` retains the original ATS result. A report contains all five
questions only after completion/evaluation; running state exposes only the current
question. `technical_strengths` and `technical_weaknesses` aggregate the validated
answer evaluations. Reports with rejected resumes have an empty transcript and
`interview_score: null`.

All schema definitions are in src/schemas.py; question/task generation contracts
FiveTexts and Evaluations are in src/interview.py. These internal model response
schemas are not user approval operations. No expected answers are returned.

## FastAPI HTTP layer (`api/app.py`)

The thin FastAPI layer exposes the Python backend over HTTP with CORS restricted
to local development origins (`HR_AGENT_CORS_ORIGINS`, default
`localhost:3000`, `127.0.0.1:3000`, `localhost:3001`, `127.0.0.1:3001`).

- **Real mode (default):** Wraps a single process-wide `src.backend.Backend`
  instance behind `threading.RLock()` so concurrent HTTP requests are serialized.
  Never silently falls back to mock mode when the backend fails or is unavailable.
- **Explicit mock mode:** Enabled only when `HR_AGENT_MOCK_MODE=true`. Uses
  `api/mock_backend.py` for deterministic API/UI tests without LLM calls.

### Shared workflow status values

`draft`, `approved`, `interview_eligible`, `resume_rejected`, `interview_ready`,
`interview_in_progress`, `interview_completed`, `evaluated`, `error`.

### HTTP endpoints

| Method | Path | Input | Response |
| --- | --- | --- | --- |
| `GET` | `/api/health` | — | `HealthResponse` (`status`, `mode`, `backend_available`, `detail`) |
| `POST` | `/api/jobs/analyze` | multipart `text` or `file` (`.txt`/`.pdf`, max 10 MB) | `JobProfileDTO` (`draft`, normalized weights totaling `100`) |
| `POST` | `/api/jobs/normalize-weights` | JSON `NormalizeWeightsRequest` (`weights`) | `NormalizeWeightsResponse` (`normalized_weights`, `total`) |
| `POST` | `/api/jobs/{job_id}/approve` | JSON `ApproveJobRequest` (`reviewed_weights`, `reviewed_priorities`, optional edited `requirements`) | `JobProfileDTO` (`approved`) |
| `GET` | `/api/jobs/{job_id}` | optional query `?version=` | `JobProfileDTO` |
| `POST` | `/api/candidates/assess` | multipart `job_id`, `profile_version`, `candidate_name`, `synthetic`, `text` or `file` | `CandidateAssessmentDTO` |
| `GET` | `/api/candidates/{candidate_id}` | — | `CandidateAssessmentDTO` |
| `POST` | `/api/interviews/prepare` | JSON `PrepareInterviewRequest` | `PrepareInterviewResponse` (`interview_ready`) |
| `POST` | `/api/interviews/start` | JSON `StartInterviewRequest` | `InterviewStateDTO` |
| `GET` | `/api/interviews/{session_id}` | — | `InterviewStateDTO` |
| `POST` | `/api/interviews/{session_id}/answer` | JSON `SubmitAnswerRequest` | `InterviewStateDTO` |
| `POST` | `/api/interviews/{session_id}/skip` | JSON `SkipQuestionRequest` | `InterviewStateDTO` |
| `POST` | `/api/interviews/{session_id}/evaluate` | — | `CandidateReportDTO` |
| `GET` | `/api/candidates/{candidate_id}/report` | — | `CandidateReportDTO` |
| `POST` | `/api/reports/compare` | JSON `CompareReportsRequest` | `CompareReportsResponse` |

### Error response format and status mapping

All HTTP errors return `{"status": "error", "code": "...", "message": "..."}`
with configured API key values redacted and never converted into `resume_rejected`:

- `400` (`invalid_input`) — invalid/empty/oversized/encrypted/unsupported document, bad weights, non-synthetic flag, mismatched compare profiles.
- `404` (`not_found`) — unknown job, candidate, or session ID.
- `409` (`interview_expired` / `invalid_state` / `already_exists`) — expired interview, invalid state transition, duplicate job version, report requested before evaluation.
- `422` (`validation_error`) — Pydantic/FastAPI request schema error.
- `502` (`model_output_error`) — invalid model output after bounded retries (`ModelOutputError` / retry exhaustion).
- `503` (`backend_unavailable`) — missing/unreachable backend or model provider failure.

