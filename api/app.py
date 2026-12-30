"""Thin FastAPI integration layer for the HR Interview Agent educational MVP."""

import asyncio
from collections.abc import AsyncIterable
import logging
import os
from typing import Annotated

import anyio
from fastapi import Depends, FastAPI, File, Form, Query, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.sse import EventSourceResponse, ServerSentEvent
from pydantic import ValidationError

from api.errors import (
    BackendUnavailableError,
    InterviewExpiredError,
    InvalidStateError,
    ModelFailureError,
)
from api.models import (
    ApproveJobRequest,
    CandidateAssessmentDTO,
    CandidateReportDTO,
    CompareReportsRequest,
    CompareReportsResponse,
    ErrorResponse,
    HealthResponse,
    InterviewStateDTO,
    JobProfileDTO,
    NormalizeWeightsRequest,
    NormalizeWeightsResponse,
    PrepareInterviewRequest,
    PrepareInterviewResponse,
    SkipQuestionRequest,
    StartInterviewRequest,
    SubmitAnswerRequest,
)
from api.service import WorkflowService, sanitize_error_message

MAX_UPLOAD_BYTES = 10 * 1024 * 1024
_logger = logging.getLogger("api.app")
_SAFE_ERROR_CATEGORIES = (
    "structured response schema failed",
    "duplicate requirement",
    "original_text is not an exact source excerpt",
    "supporting_evidence is not an exact source excerpt",
    "supporting_evidence does not mention the skill",
    "mandatory priority is not explicit",
    "preferred priority is not explicit",
    "explicit source priority was not preserved",
    "instruction-like source text",
    "skill_name is empty after normalization",
    "Invalid model output after two retries",
    "Invalid model output after retries",
    "json_invalid",
    "missing required fields",
    "invalid field types or bounds",
    "Evaluate each answered question exactly once",
    "Answer evaluation must match the supplied question_id",
    "Unsupported resume evidence",
    "Positive assessment needs source evidence",
    "Five distinct nonempty items required",
)


def _safe_error_categories(message: str) -> str:
    lowered = str(message).casefold()
    matched = [cat for cat in _SAFE_ERROR_CATEGORIES if cat.casefold() in lowered]
    return ", ".join(matched) if matched else "unspecified validation/provider failure"
_DEFAULT_CORS_ORIGINS = [
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:3001",
    "http://127.0.0.1:3001",
]


def _get_cors_origins() -> list[str]:
    raw = os.getenv("HR_AGENT_CORS_ORIGINS", "").strip()
    if not raw:
        return _DEFAULT_CORS_ORIGINS
    origins = [origin.strip() for origin in raw.split(",") if origin.strip()]
    if any(origin not in _DEFAULT_CORS_ORIGINS for origin in origins):
        raise ValueError("CORS origins must be explicit localhost development origins")
    return origins


def _error_response(status_code: int, code: str, message: str) -> JSONResponse:
    safe_messages = {
        'validation_error': 'Invalid request fields or structured data.',
        'invalid_input': 'Invalid input. Check document format, limits and workflow fields.',
        'not_found': 'Requested resource was not found.',
        'already_exists': 'This resource version already exists.',
        'invalid_state': 'Operation is not allowed in the current workflow state.',
        'interview_expired': 'The interview deadline has expired.',
        'model_output_error': 'The model returned invalid output. No assessment was recorded.',
        'backend_unavailable': 'The model backend is unavailable. Check local configuration.',
        'internal_error': 'An internal error occurred.',
    }
    payload = ErrorResponse(code=code, message=safe_messages.get(code, 'Request failed.'))
    return JSONResponse(status_code=status_code, content=payload.model_dump())


async def _read_upload_bytes(upload: UploadFile | None) -> tuple[bytes | None, str | None]:
    if upload is None:
        return None, None
    if not upload.filename:
        await upload.close()
        raise ValueError("Uploaded file must include a filename.")
    try:
        content = await upload.read(MAX_UPLOAD_BYTES + 1)
        if len(content) > MAX_UPLOAD_BYTES:
            raise ValueError("File exceeds the 10 MB size limit.")
        return content, upload.filename
    finally:
        await upload.close()


def create_app(service: WorkflowService | None = None) -> FastAPI:
    app = FastAPI(
        title="HR Interview Agent API",
        version="0.1.0",
        description="Thin FastAPI integration layer for an educational recruitment simulation.",
    )
    app.state.workflow_service = service or WorkflowService()

    app.add_middleware(
        CORSMiddleware,
        allow_origins=_get_cors_origins(),
        allow_credentials=False,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Content-Type", "Accept", "Last-Event-ID", "X-Execution-Run-Id"],
    )

    from api.security import RequestBoundary
    app.add_middleware(RequestBoundary)

    def get_service(request: Request) -> WorkflowService:
        return request.app.state.workflow_service

    ServiceDep = Annotated[WorkflowService, Depends(get_service)]

    @app.exception_handler(RequestValidationError)
    async def handle_request_validation(_: Request, exc: RequestValidationError) -> JSONResponse:
        messages = [
            f"{'.'.join(str(part) for part in err.get('loc', []))}: {err.get('msg', 'invalid')}"
            for err in exc.errors()
        ]
        return _error_response(422, "validation_error", "; ".join(messages) or "Invalid request payload.")

    @app.exception_handler(ValidationError)
    async def handle_pydantic_validation(_: Request, exc: ValidationError) -> JSONResponse:
        return _error_response(422, "validation_error", str(exc))

    @app.exception_handler(InterviewExpiredError)
    async def handle_interview_expired(_: Request, exc: InterviewExpiredError) -> JSONResponse:
        return _error_response(409, "interview_expired", str(exc))

    @app.exception_handler(InvalidStateError)
    async def handle_invalid_state(_: Request, exc: InvalidStateError) -> JSONResponse:
        return _error_response(409, "invalid_state", str(exc))

    @app.exception_handler(FileExistsError)
    async def handle_file_exists(_: Request, exc: FileExistsError) -> JSONResponse:
        return _error_response(409, "already_exists", str(exc))

    @app.exception_handler(KeyError)
    async def handle_key_error(_: Request, exc: KeyError) -> JSONResponse:
        return _error_response(404, "not_found", str(exc).strip("'\""))

    @app.exception_handler(FileNotFoundError)
    async def handle_file_not_found(_: Request, exc: FileNotFoundError) -> JSONResponse:
        return _error_response(404, "not_found", str(exc))

    @app.exception_handler(ValueError)
    async def handle_value_error(_: Request, exc: ValueError) -> JSONResponse:
        return _error_response(400, "invalid_input", str(exc))

    @app.exception_handler(ModelFailureError)
    async def handle_model_failure(request: Request, exc: ModelFailureError) -> JSONResponse:
        _logger.warning(
            "502 model_output_error on %s %s categories=[%s]",
            request.method,
            request.url.path,
            _safe_error_categories(str(exc)),
        )
        return _error_response(502, "model_output_error", str(exc))

    @app.exception_handler(BackendUnavailableError)
    async def handle_backend_unavailable(request: Request, exc: BackendUnavailableError) -> JSONResponse:
        _logger.warning(
            "503 backend_unavailable on %s %s reason=%s",
            request.method,
            request.url.path,
            type(exc).__name__,
        )
        return _error_response(503, "backend_unavailable", str(exc))

    @app.exception_handler(Exception)
    async def handle_unexpected(_: Request, exc: Exception) -> JSONResponse:
        return _error_response(
            500,
            "internal_error",
            f"Unexpected server error ({type(exc).__name__}). Please retry or check server configuration.",
        )

    @app.middleware("http")
    async def local_boundary(request: Request, call_next):
        # CORS alone does not stop cross-origin multipart form submissions.
        if request.headers.get('origin') and request.headers['origin'] not in _get_cors_origins():
            return JSONResponse(status_code=403, content={'status': 'error', 'code': 'origin_denied', 'message': 'Origin not allowed.'})
        host = request.url.hostname
        if host not in {'localhost', '127.0.0.1', '::1', 'testserver'}:
            return JSONResponse(status_code=403, content={'status': 'error', 'code': 'host_denied', 'message': 'Local host required.'})
        length = request.headers.get('content-length')
        if length:
            try:
                if int(length) < 0 or int(length) > MAX_UPLOAD_BYTES + 65536:
                    return JSONResponse(status_code=413, content={'status': 'error', 'code': 'too_large', 'message': 'Request too large.'})
            except ValueError:
                return JSONResponse(status_code=400, content={'status': 'error', 'code': 'invalid_input', 'message': 'Invalid request length.'})
        return await call_next(request)

    # Health
    @app.get("/api/health", response_model=HealthResponse)
    def health(svc: ServiceDep) -> HealthResponse:
        return svc.health()

    # Real-time execution events (SSE)
    @app.get("/api/execution/events", response_class=EventSourceResponse)
    async def stream_execution_events(
        request: Request,
        svc: ServiceDep,
        run_id: Annotated[str | None, Query()] = None,
        since: Annotated[str | None, Query()] = None,
    ) -> AsyncIterable[ServerSentEvent]:
        since_id = request.headers.get("last-event-id") or since
        loop = asyncio.get_running_loop()
        replay, subscriber = svc.event_bus.subscribe(
            loop,
            run_id=run_id,
            since_event_id=since_id,
        )
        try:
            yield ServerSentEvent(comment="connected", retry=2000)
            for event in replay:
                yield ServerSentEvent(
                    data=event.model_dump(mode="json"),
                    event=event.event_type,
                    id=event.event_id,
                )
            while True:
                if await request.is_disconnected():
                    break
                try:
                    event = await asyncio.wait_for(subscriber.queue.get(), timeout=15.0)
                    yield ServerSentEvent(
                        data=event.model_dump(mode="json"),
                        event=event.event_type,
                        id=event.event_id,
                    )
                except TimeoutError:
                    yield ServerSentEvent(comment="keepalive")
        except asyncio.CancelledError:
            return
        finally:
            svc.event_bus.unsubscribe(subscriber)

    @app.get("/api/execution/latest")
    def get_latest_execution(
        svc: ServiceDep,
        run_id: Annotated[str | None, Query()] = None,
    ) -> dict:
        return svc.event_bus.snapshot(run_id=run_id)

    # Job analysis
    @app.post("/api/jobs/analyze", response_model=JobProfileDTO)
    async def analyze_job(
        request: Request,
        svc: ServiceDep,
        text: Annotated[str | None, Form(max_length=100000)] = None,
        file: Annotated[UploadFile | None, File()] = None,
    ) -> JobProfileDTO:
        file_bytes, filename = await _read_upload_bytes(file)
        if text is not None and not text.strip() and file is None:
            raise ValueError("Job description text cannot be empty.")
        clean_text = text if (text is not None and text.strip()) else (text if file is None else None)
        run_id = request.headers.get("x-execution-run-id")
        return await anyio.to_thread.run_sync(
            lambda: svc.analyze_job(
                text=clean_text,
                file_bytes=file_bytes,
                filename=filename,
                run_id=run_id,
            )
        )

    @app.post("/api/jobs/normalize-weights", response_model=NormalizeWeightsResponse)
    def normalize_job_weights(
        payload: NormalizeWeightsRequest,
        svc: ServiceDep,
    ) -> NormalizeWeightsResponse:
        return svc.normalize_weights(payload.weights)

    @app.post("/api/jobs/{job_id}/approve", response_model=JobProfileDTO)
    def approve_job(
        job_id: str,
        payload: ApproveJobRequest,
        svc: ServiceDep,
    ) -> JobProfileDTO:
        return svc.approve_job(
            job_id,
            reviewed_weights=payload.reviewed_weights,
            reviewed_priorities=payload.reviewed_priorities,
            reviewed_requirements=payload.requirements,
        )

    @app.get("/api/jobs/{job_id}", response_model=JobProfileDTO)
    def get_job(
        job_id: str,
        svc: ServiceDep,
        version: Annotated[int | None, Query(ge=1)] = None,
    ) -> JobProfileDTO:
        return svc.get_job(job_id, version=version)

    # Resume assessment
    @app.post("/api/candidates/assess", response_model=CandidateAssessmentDTO)
    async def assess_candidate(
        request: Request,
        svc: ServiceDep,
        job_id: Annotated[str, Form()],
        profile_version: Annotated[int, Form(ge=1)],
        candidate_name: Annotated[str, Form(min_length=1, max_length=200)],
        synthetic: Annotated[bool, Form()],
        text: Annotated[str | None, Form(max_length=100000)] = None,
        file: Annotated[UploadFile | None, File()] = None,
    ) -> CandidateAssessmentDTO:
        file_bytes, filename = await _read_upload_bytes(file)
        if text is not None and not text.strip() and file is None:
            raise ValueError("Resume text cannot be empty.")
        clean_text = text if (text is not None and text.strip()) else (text if file is None else None)
        run_id = request.headers.get("x-execution-run-id")
        return await anyio.to_thread.run_sync(
            lambda: svc.assess_resume(
                job_id=job_id,
                profile_version=profile_version,
                candidate_name=candidate_name,
                synthetic=synthetic,
                text=clean_text,
                file_bytes=file_bytes,
                filename=filename,
                run_id=run_id,
            )
        )

    @app.get("/api/candidates/{candidate_id}", response_model=CandidateAssessmentDTO)
    def get_candidate(candidate_id: str, svc: ServiceDep) -> CandidateAssessmentDTO:
        return svc.get_candidate(candidate_id)

    # Interview
    @app.post("/api/interviews/prepare", response_model=PrepareInterviewResponse)
    def prepare_interview(
        request: Request,
        payload: PrepareInterviewRequest,
        svc: ServiceDep,
    ) -> PrepareInterviewResponse:
        return svc.prepare_interview(
            candidate_id=payload.candidate_id,
            job_id=payload.job_id,
            profile_version=payload.profile_version,
            job_description=payload.job_description,
            run_id=request.headers.get("x-execution-run-id"),
        )

    @app.post("/api/interviews/start", response_model=InterviewStateDTO)
    def start_interview(
        payload: StartInterviewRequest,
        svc: ServiceDep,
    ) -> InterviewStateDTO:
        return svc.start_interview(payload.session_id)

    @app.get("/api/interviews/{session_id}", response_model=InterviewStateDTO)
    def get_interview_state(session_id: str, svc: ServiceDep) -> InterviewStateDTO:
        return svc.get_interview_state(session_id)

    @app.post("/api/interviews/{session_id}/answer", response_model=InterviewStateDTO)
    def submit_answer(
        session_id: str,
        payload: SubmitAnswerRequest,
        svc: ServiceDep,
    ) -> InterviewStateDTO:
        return svc.submit_answer(session_id, payload.question_id, payload.answer)

    @app.post("/api/interviews/{session_id}/skip", response_model=InterviewStateDTO)
    def skip_question(
        session_id: str,
        payload: SkipQuestionRequest,
        svc: ServiceDep,
    ) -> InterviewStateDTO:
        return svc.skip_question(session_id, payload.question_id)

    @app.post("/api/interviews/{session_id}/evaluate", response_model=CandidateReportDTO)
    def evaluate_interview(request: Request, session_id: str, svc: ServiceDep) -> CandidateReportDTO:
        return svc.evaluate_interview(session_id, run_id=request.headers.get("x-execution-run-id"))

    # Reports
    @app.get("/api/candidates/{candidate_id}/report", response_model=CandidateReportDTO)
    def get_candidate_report(candidate_id: str, svc: ServiceDep) -> CandidateReportDTO:
        return svc.final_report(candidate_id)

    @app.post("/api/reports/compare", response_model=CompareReportsResponse)
    def compare_reports(
        payload: CompareReportsRequest,
        svc: ServiceDep,
    ) -> CompareReportsResponse:
        return svc.compare_reports(payload.candidate_ids)

    return app


app = create_app()
