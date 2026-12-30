"""Thin orchestration service bridging FastAPI to real src.backend or explicit MockBackend."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import os
import threading
from typing import Any, Callable, Literal

from pydantic import ValidationError

from api.errors import (
    BackendUnavailableError,
    InterviewExpiredError,
    InvalidStateError,
    ModelFailureError,
)
from api.mock_backend import MockBackend, extract_document as mock_extract_document
from api.models import (
    AnswerEvaluationDTO,
    CandidateAssessmentDTO,
    CandidateReportDTO,
    CompareReportsResponse,
    HealthResponse,
    InterviewQuestionDTO,
    InterviewStateDTO,
    JobProfileDTO,
    JobRequirementDTO,
    NormalizeWeightsResponse,
    PrepareInterviewResponse,
    TranscriptEntryDTO,
)
from src.execution_events import (
    ExecutionEventBus,
    INTERVIEW_EVALUATION_PIPELINE,
    INTERVIEW_PREPARATION_PIPELINE,
    JOB_ANALYSIS_PIPELINE,
    RESUME_ASSESSMENT_PIPELINE,
    sanitize_error_category,
    start_run,
)

try:
    import openai
except ImportError:  # pragma: no cover - openai is in requirements.txt
    openai = None  # type: ignore[assignment]


def is_mock_mode_enabled() -> bool:
    return os.getenv("HR_AGENT_MOCK_MODE", "").strip().lower() in {"1", "true", "yes"}


def sanitize_error_message(message: str) -> str:
    """Redact configured API key values from any error string returned over HTTP."""
    sanitized = str(message)
    for env_name in ("GEMINI_API_KEY", "OPENAI_API_KEY"):
        secret = os.getenv(env_name, "").strip()
        if secret and secret in sanitized:
            sanitized = sanitized.replace(secret, "[REDACTED]")
    return sanitized


def _dump(obj: Any) -> dict[str, Any]:
    if hasattr(obj, "model_dump"):
        return obj.model_dump(mode="python")
    if isinstance(obj, dict):
        return obj
    raise TypeError(f"Unsupported backend payload type: {type(obj).__name__}")


def _to_job_profile_dto(obj: Any) -> JobProfileDTO:
    if isinstance(obj, JobProfileDTO):
        return obj
    return JobProfileDTO.model_validate(_dump(obj))


def _to_assessment_dto(obj: Any) -> CandidateAssessmentDTO:
    if isinstance(obj, CandidateAssessmentDTO):
        return obj
    return CandidateAssessmentDTO.model_validate(_dump(obj))


def _to_report_dto(obj: Any) -> CandidateReportDTO:
    if isinstance(obj, CandidateReportDTO):
        return obj
    data = _dump(obj)
    return CandidateReportDTO(
        assessment=_to_assessment_dto(data["assessment"]),
        session_id=data.get("session_id"),
        transcript=[TranscriptEntryDTO.model_validate(_dump(item)) for item in data.get("transcript", [])],
        answer_evaluations=[
            AnswerEvaluationDTO.model_validate(_dump(item)) for item in data.get("answer_evaluations", [])
        ],
        interview_score=data.get("interview_score"),
        technical_strengths=list(data.get("technical_strengths", [])),
        technical_weaknesses=list(data.get("technical_weaknesses", [])),
        status=data["status"],
    )


class WorkflowService:
    """Thin FastAPI adapter around either the real src.backend.Backend or explicit MockBackend."""

    def __init__(
        self,
        *,
        mode: Literal["mock", "real"] | None = None,
        backend: Any | None = None,
        clock: Callable[[], float] | None = None,
        event_bus: ExecutionEventBus | None = None,
    ):
        self.mode: Literal["mock", "real"] = mode or ("mock" if is_mock_mode_enabled() else "real")
        self.backend: Any | None = backend
        self.event_bus: ExecutionEventBus = event_bus or ExecutionEventBus()
        self.unavailable_reason: str | None = None
        self._extract_fn: Callable[..., str] = mock_extract_document

        # Lightweight HTTP adapter lookup caches (no business logic or scoring)
        self._lock = threading.RLock()
        self._draft_jobs: dict[str, Any] = {}
        self._job_descriptions: dict[str, str] = {}
        self._candidates: dict[str, Any] = {}
        self._session_to_candidate: dict[str, str] = {}
        self._candidate_to_session: dict[str, str] = {}

        if self.backend is None:
            if self.mode == "mock":
                self.backend = MockBackend(clock=clock)
            else:
                self._init_real_backend(clock=clock)

    def _init_real_backend(self, *, clock: Callable[[], float] | None = None) -> None:
        try:
            from src.backend import Backend  # type: ignore[import-not-found]
            from src.client import OpenAIClient
            from src.document_reader import extract_document as real_extract  # type: ignore[attr-defined]
        except Exception as exc:
            self.unavailable_reason = sanitize_error_message(
                f"Real backend module src.backend is not available yet: {type(exc).__name__}. "
                "Set HR_AGENT_MOCK_MODE=true for explicit mock development mode."
            )
            return

        self._extract_fn = real_extract
        try:
            client = OpenAIClient()
            self.backend = Backend(client, root="data/backend", clock=clock)
        except Exception as exc:
            self.unavailable_reason = sanitize_error_message(
                "Real backend initialization failed; check local server configuration."
            )

    def _require_backend(self) -> Any:
        if self.backend is None:
            raise BackendUnavailableError(
                self.unavailable_reason
                or "Real backend is unavailable. Set HR_AGENT_MOCK_MODE=true to use explicit mock mode."
            )
        return self.backend

    def _translate_exception(self, exc: Exception) -> Exception:
        if isinstance(
            exc,
            (
                BackendUnavailableError,
                InterviewExpiredError,
                InvalidStateError,
                ModelFailureError,
                ValidationError,
                KeyError,
                FileNotFoundError,
                FileExistsError,
            ),
        ):
            return exc
        if type(exc).__name__ == "ModelOutputError":
            return ModelFailureError(sanitize_error_message(str(exc) or "Invalid model output after retries."))
        if openai is not None and isinstance(exc, openai.OpenAIError):
            return BackendUnavailableError(
                sanitize_error_message(f"Model provider request failed: {type(exc).__name__}.")
            )
        if isinstance(exc, (ConnectionError, TimeoutError)):
            return BackendUnavailableError(
                sanitize_error_message(f"Model provider connection error: {type(exc).__name__}.")
            )
        if isinstance(exc, ValueError):
            msg = str(exc).casefold()
            if "after two retries" in msg or "invalid job analysis response" in msg:
                return ModelFailureError(sanitize_error_message(str(exc)))
            if "expired" in msg:
                return InterviewExpiredError(sanitize_error_message(str(exc)))
            if any(
                phrase in msg
                for phrase in (
                    "only draft",
                    "not approved",
                    "approved profile required",
                    "must be completed",
                    "completed interview required",
                    "already",
                    "cannot start",
                    "can only be started once",
                    "cannot submit",
                    "not accepting answers",
                    "must be evaluated",
                    "has not been evaluated",
                    "only evaluated",
                    "not evaluated",
                    "mismatch",
                )
            ):
                return InvalidStateError(sanitize_error_message(str(exc)))
            return ValueError(sanitize_error_message(str(exc)))
        return exc

    def _wrap_state(self, raw_state: dict[str, Any], candidate_id: str | None = None) -> InterviewStateDTO:
        session_id = raw_state["session_id"]
        resolved_candidate_id = candidate_id or self._session_to_candidate.get(session_id)
        remaining = max(0.0, float(raw_state.get("remaining_seconds", 0.0)))
        status = raw_state["status"]
        deadline_at = (
            datetime.now(timezone.utc) + timedelta(seconds=remaining)
            if status == "interview_in_progress"
            else None
        )
        raw_q = raw_state.get("current_question")
        current_q = InterviewQuestionDTO.model_validate(raw_q) if raw_q else None
        return InterviewStateDTO(
            session_id=session_id,
            candidate_id=resolved_candidate_id,
            status=status,
            current_question=current_q,
            question_number=raw_state.get("question_number"),
            total_questions=5,
            remaining_seconds=remaining,
            deadline_at=deadline_at,
        )

    def health(self) -> HealthResponse:
        return HealthResponse(
            status="ok",
            mode=self.mode,
            backend_available=self.backend is not None,
            detail=self.unavailable_reason if self.backend is None else None,
        )

    def _emit_mock_stages(
        self,
        tracker: Any,
        stages: list[tuple[str, str, str, str]],
    ) -> None:
        for step_id, label, operation, kind in stages:
            if kind == "llm":
                with tracker.track_llm(step_id, label, operation, model="mock-deterministic"):
                    pass
            else:
                with tracker.track_function(step_id, label, operation):
                    pass

    def analyze_job(
        self,
        *,
        text: str | None = None,
        file_bytes: bytes | None = None,
        filename: str | None = None,
        run_id: str | None = None,
    ) -> JobProfileDTO:
        with self._lock:
            with start_run(
                self.event_bus,
                "job_analysis",
                JOB_ANALYSIS_PIPELINE,
                run_id=run_id,
            ) as tracker:
                try:
                    backend = self._require_backend()
                    profile = backend.analyze_job(text=text, file_bytes=file_bytes, filename=filename)
                    dto = _to_job_profile_dto(profile)
                    extracted_text = self._extract_fn(text=text, file_bytes=file_bytes, filename=filename)
                    self._draft_jobs[dto.job_id] = profile
                    self._job_descriptions[dto.job_id] = extracted_text
                    if self.mode == "mock":
                        self._emit_mock_stages(
                            tracker,
                            [
                                ("document_reading", "Document Reading", "mock_extract_document", "fn"),
                                ("context", "Context", "mock_prepare_context", "fn"),
                                ("prompt_preparation", "Prompt Preparation", "mock_build_prompt", "fn"),
                                ("llm_call", "LLM Call", "MockBackend.analyze_job", "llm"),
                                ("validation", "Validation", "mock_validate_profile", "fn"),
                                ("weight_normalization", "Weight Normalization", "normalize_requirement_weights", "fn"),
                                ("draft_profile", "Draft Profile", "JobProfile.build", "fn"),
                            ],
                        )
                    tracker.complete_workflow("draft_profile", "Draft Profile", "analyze_job")
                    return dto
                except Exception as exc:
                    translated = self._translate_exception(exc)
                    tracker.fail_workflow(sanitize_error_category(str(translated) or type(translated).__name__) or "execution_error")
                    raise translated from exc

    def normalize_weights(self, weights: dict[str, float]) -> NormalizeWeightsResponse:
        from src.job_analyzer import normalize_weights as py_normalize_weights

        try:
            normalized = py_normalize_weights(weights)
            return NormalizeWeightsResponse(normalized_weights=normalized, total=100.0)
        except Exception as exc:
            raise self._translate_exception(exc) from exc

    def approve_job(
        self,
        job_id: str,
        *,
        reviewed_weights: dict[str, float],
        reviewed_priorities: dict[str, str],
        reviewed_requirements: list[JobRequirementDTO] | None = None,
    ) -> JobProfileDTO:
        with self._lock:
            backend = self._require_backend()
            draft = self._draft_jobs.get(job_id)
            if draft is None:
                raise KeyError(f"Unknown or already-approved draft job: {job_id}")
            try:
                target_draft = draft
                if reviewed_requirements is not None:
                    if not reviewed_requirements:
                        raise ValueError("Approved job profiles must include at least one requirement.")
                    target_draft = type(draft).model_validate(
                        {
                            **_dump(draft),
                            "requirements": [req.model_dump(mode="python") for req in reviewed_requirements],
                            "approval_status": "draft",
                            "approved_at": None,
                        }
                    )
                approved = backend.approve_job(
                    target_draft,
                    reviewed_weights=reviewed_weights,
                    reviewed_priorities=reviewed_priorities,
                )
                dto = _to_job_profile_dto(approved)
                self._draft_jobs.pop(job_id, None)
                return dto
            except Exception as exc:
                raise self._translate_exception(exc) from exc

    def get_job(self, job_id: str, version: int | None = None) -> JobProfileDTO:
        with self._lock:
            backend = self._require_backend()
            try:
                profile = backend.get_job(job_id, version)
                return _to_job_profile_dto(profile)
            except Exception as exc:
                if isinstance(exc, (FileNotFoundError, KeyError)) and job_id in self._draft_jobs and version in (None, 1):
                    return _to_job_profile_dto(self._draft_jobs[job_id])
                raise self._translate_exception(exc) from exc

    def assess_resume(
        self,
        *,
        job_id: str,
        profile_version: int,
        candidate_name: str,
        synthetic: bool,
        text: str | None = None,
        file_bytes: bytes | None = None,
        filename: str | None = None,
        run_id: str | None = None,
    ) -> CandidateAssessmentDTO:
        with self._lock:
            with start_run(
                self.event_bus,
                "resume_assessment",
                RESUME_ASSESSMENT_PIPELINE,
                run_id=run_id,
            ) as tracker:
                try:
                    backend = self._require_backend()
                    if not synthetic:
                        raise ValueError("Only synthetic candidate data (synthetic=true) is accepted.")
                    profile = backend.get_job(job_id, profile_version)
                    assessment = backend.assess_resume(
                        profile,
                        candidate_name=candidate_name,
                        synthetic=synthetic,
                        text=text,
                        file_bytes=file_bytes,
                        filename=filename,
                    )
                    dto = _to_assessment_dto(assessment)
                    self._candidates[dto.candidate_id] = assessment
                    if self.mode == "mock":
                        self._emit_mock_stages(
                            tracker,
                            [
                                ("document_reading", "Document Reading", "mock_extract_document", "fn"),
                                ("context", "Context", "mock_prepare_resume_context", "fn"),
                                ("prompt_preparation", "Prompt Preparation", "mock_build_prompt", "fn"),
                                ("llm_call", "LLM Call", "MockBackend.assess_resume", "llm"),
                                ("evidence_validation", "Evidence Validation", "mock_validate_evidence", "fn"),
                                ("weighted_scoring", "Weighted Scoring", "score_weighted_resume", "fn"),
                                ("assessment_report", "Assessment Report", "record_candidate_assessment", "fn"),
                            ],
                        )
                    tracker.complete_workflow("assessment_report", "Assessment Report", "assess_resume")
                    return dto
                except Exception as exc:
                    translated = self._translate_exception(exc)
                    tracker.fail_workflow(sanitize_error_category(str(translated) or type(translated).__name__) or "execution_error")
                    raise translated from exc

    def get_candidate(self, candidate_id: str) -> CandidateAssessmentDTO:
        with self._lock:
            self._require_backend()
            candidate = self._candidates.get(candidate_id)
            if candidate is None:
                raise KeyError(f"Unknown candidate: {candidate_id}")
            return _to_assessment_dto(candidate)

    def prepare_interview(
        self,
        *,
        candidate_id: str,
        job_id: str | None = None,
        profile_version: int | None = None,
        job_description: str | None = None,
        run_id: str | None = None,
    ) -> PrepareInterviewResponse:
        with self._lock:
            with start_run(
                self.event_bus,
                "interview_preparation",
                INTERVIEW_PREPARATION_PIPELINE,
                run_id=run_id,
            ) as tracker:
                try:
                    backend = self._require_backend()
                    candidate = self._candidates.get(candidate_id)
                    if candidate is None:
                        raise KeyError(f"Unknown candidate: {candidate_id}")
                    candidate_dto = _to_assessment_dto(candidate)
                    target_job_id = job_id or candidate_dto.job_id
                    target_version = profile_version or candidate_dto.profile_version
                    profile = backend.get_job(target_job_id, target_version)
                    jd_text = (
                        job_description.strip()
                        if job_description and job_description.strip()
                        else self._job_descriptions.get(target_job_id)
                    )
                    if not jd_text:
                        profile_dto = _to_job_profile_dto(profile)
                        jd_text = "\n".join(
                            [f"Position: {profile_dto.job_title}"]
                            + [f"- {req.original_text}" for req in profile_dto.requirements]
                        )
                    ready = backend.prepare_interview(candidate_id, profile, jd_text)
                    session_id = ready["session_id"]
                    self._session_to_candidate[session_id] = candidate_id
                    self._candidate_to_session[candidate_id] = session_id
                    if self.mode == "mock":
                        self._emit_mock_stages(
                            tracker,
                            [
                                ("job_profile", "Job Profile", "mock_validate_profile", "fn"),
                                ("role_tasks", "Role Tasks", "mock_role_tasks", "fn"),
                                ("context", "Context", "mock_prepare_question_context", "fn"),
                                ("llm_call", "LLM Call", "MockBackend.prepare_interview", "llm"),
                                ("question_validation", "Question Validation", "mock_validate_questions", "fn"),
                                ("interview_ready", "Interview Ready", "create_interview_session", "fn"),
                            ],
                        )
                    tracker.complete_workflow("interview_ready", "Interview Ready", "prepare_interview")
                    return PrepareInterviewResponse(
                        session_id=session_id,
                        candidate_id=candidate_id,
                        status="interview_ready",
                    )
                except Exception as exc:
                    translated = self._translate_exception(exc)
                    tracker.fail_workflow(sanitize_error_category(str(translated) or type(translated).__name__) or "execution_error")
                    raise translated from exc

    def _is_expired_session(self, backend: Any, session_id: str) -> bool:
        try:
            interviews = backend.interviews
            sessions = getattr(interviews, "sessions", None)
            if isinstance(sessions, dict) and session_id in sessions:
                session = sessions[session_id]
                deadline = getattr(session, "deadline", None)
                clock = getattr(interviews, "clock", None) or getattr(interviews, "_clock", None)
                if deadline is not None and callable(clock) and clock() >= deadline:
                    return True
        except Exception:
            return False
        return False

    def start_interview(self, session_id: str) -> InterviewStateDTO:
        with self._lock:
            backend = self._require_backend()
            try:
                state = backend.interviews.start(session_id)
                return self._wrap_state(state)
            except Exception as exc:
                raise self._translate_exception(exc) from exc

    def get_interview_state(self, session_id: str) -> InterviewStateDTO:
        with self._lock:
            backend = self._require_backend()
            try:
                state = backend.interviews.state(session_id)
                return self._wrap_state(state)
            except Exception as exc:
                raise self._translate_exception(exc) from exc

    def submit_answer(self, session_id: str, question_id: str, answer: str) -> InterviewStateDTO:
        with self._lock:
            backend = self._require_backend()
            try:
                state = backend.interviews.submit(session_id, question_id, answer=answer, skip=False)
                return self._wrap_state(state)
            except Exception as exc:
                if (
                    isinstance(exc, ValueError)
                    and "not accepting answers" in str(exc).casefold()
                    and self._is_expired_session(backend, session_id)
                ):
                    raise InterviewExpiredError("Interview time has expired.") from exc
                raise self._translate_exception(exc) from exc

    def skip_question(self, session_id: str, question_id: str) -> InterviewStateDTO:
        with self._lock:
            backend = self._require_backend()
            try:
                state = backend.interviews.submit(session_id, question_id, answer=None, skip=True)
                return self._wrap_state(state)
            except Exception as exc:
                if (
                    isinstance(exc, ValueError)
                    and "not accepting answers" in str(exc).casefold()
                    and self._is_expired_session(backend, session_id)
                ):
                    raise InterviewExpiredError("Interview time has expired.") from exc
                raise self._translate_exception(exc) from exc

    def evaluate_interview(self, session_id: str, *, run_id: str | None = None) -> CandidateReportDTO:
        with self._lock:
            with start_run(
                self.event_bus,
                "interview_evaluation",
                INTERVIEW_EVALUATION_PIPELINE,
                run_id=run_id,
            ) as tracker:
                try:
                    backend = self._require_backend()
                    report = backend.interviews.evaluate(session_id)
                    if self.mode == "mock":
                        self._emit_mock_stages(
                            tracker,
                            [
                                ("transcript_reading", "Transcript Reading", "mock_load_transcript", "fn"),
                                ("rubric_preparation", "Rubric Preparation", "mock_build_rubric", "fn"),
                                ("llm_call", "LLM Call", "MockBackend.evaluate", "llm"),
                                ("validation", "Validation", "mock_validate_evaluations", "fn"),
                                ("score_calculation", "Score Calculation", "calculate_interview_score", "fn"),
                                ("final_report", "Final Report", "save_final_report", "fn"),
                            ],
                        )
                    tracker.complete_workflow("final_report", "Final Report", "evaluate_interview")
                    return _to_report_dto(report)
                except Exception as exc:
                    translated = self._translate_exception(exc)
                    tracker.fail_workflow(sanitize_error_category(str(translated) or type(translated).__name__) or "execution_error")
                    raise translated from exc

    def final_report(self, candidate_id: str) -> CandidateReportDTO:
        with self._lock:
            backend = self._require_backend()
            try:
                report = backend.final_report(candidate_id)
                return _to_report_dto(report)
            except KeyError as exc:
                if candidate_id in self._candidates:
                    raise InvalidStateError("Interview has not been prepared or evaluated yet.") from exc
                raise exc
            except Exception as exc:
                raise self._translate_exception(exc) from exc

    def compare_reports(self, candidate_ids: list[str]) -> CompareReportsResponse:
        with self._lock:
            backend = self._require_backend()
            try:
                raw_reports = backend.compare(candidate_ids)
                reports = [_to_report_dto(item) for item in raw_reports]
                if not reports:
                    raise ValueError("No reports returned for comparison.")
                first = reports[0].assessment
                return CompareReportsResponse(
                    job_id=first.job_id,
                    profile_version=first.profile_version,
                    reports=reports,
                )
            except Exception as exc:
                raise self._translate_exception(exc) from exc
