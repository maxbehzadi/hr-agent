"""Thin FastAPI integration layer for the HR Interview Agent educational MVP."""

import os
from typing import Annotated

from fastapi import Depends, FastAPI, File, Form, Query, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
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
    PrepareInterviewRequest,
    PrepareInterviewResponse,
    SkipQuestionRequest,
    StartInterviewRequest,
    SubmitAnswerRequest,
)
from api.service import WorkflowService, sanitize_error_message

MAX_UPLOAD_BYTES = 10 * 1024 * 1024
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
    return [origin.strip() for origin in raw.split(",") if origin.strip()]


def _error_response(status_code: int, code: str, message: str) -> JSONResponse:
    payload = ErrorResponse(code=code, message=sanitize_error_message(message))
    return JSONResponse(status_code=status_code, content=payload.model_dump())


async def _read_upload_bytes(upload: UploadFile | None) -> tuple[bytes | None, str | None]:
    if upload is None:
        return None, None
    if not upload.filename:
        raise ValueError("Uploaded file must include a filename.")
    content = await upload.read(MAX_UPLOAD_BYTES + 1)
    if len(content) > MAX_UPLOAD_BYTES:
        raise ValueError("File exceeds the 10 MB size limit.")
    return content, upload.filename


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
        allow_headers=["Content-Type", "Accept"],
    )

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
    async def handle_model_failure(_: Request, exc: ModelFailureError) -> JSONResponse:
        return _error_response(502, "model_output_error", str(exc))

    @app.exception_handler(BackendUnavailableError)
    async def handle_backend_unavailable(_: Request, exc: BackendUnavailableError) -> JSONResponse:
        return _error_response(503, "backend_unavailable", str(exc))

    @app.exception_handler(Exception)
    async def handle_unexpected(_: Request, exc: Exception) -> JSONResponse:
        return _error_response(
            500,
            "internal_error",
            f"Unexpected server error ({type(exc).__name__}). Please retry or check server configuration.",
        )

    # Health
    @app.get("/api/health", response_model=HealthResponse)
    def health(svc: ServiceDep) -> HealthResponse:
        return svc.health()

    # Job analysis
    @app.post("/api/jobs/analyze", response_model=JobProfileDTO)
    async def analyze_job(
        svc: ServiceDep,
        text: Annotated[str | None, Form()] = None,
        file: Annotated[UploadFile | None, File()] = None,
    ) -> JobProfileDTO:
        file_bytes, filename = await _read_upload_bytes(file)
        if text is not None and not text.strip() and file is None:
            raise ValueError("Job description text cannot be empty.")
        clean_text = text if (text is not None and text.strip()) else (text if file is None else None)
        return svc.analyze_job(text=clean_text, file_bytes=file_bytes, filename=filename)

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
        svc: ServiceDep,
        job_id: Annotated[str, Form()],
        profile_version: Annotated[int, Form(ge=1)],
        candidate_name: Annotated[str, Form()],
        synthetic: Annotated[bool, Form()] = True,
        text: Annotated[str | None, Form()] = None,
        file: Annotated[UploadFile | None, File()] = None,
    ) -> CandidateAssessmentDTO:
        file_bytes, filename = await _read_upload_bytes(file)
        if text is not None and not text.strip() and file is None:
            raise ValueError("Resume text cannot be empty.")
        clean_text = text if (text is not None and text.strip()) else (text if file is None else None)
        return svc.assess_resume(
            job_id=job_id,
            profile_version=profile_version,
            candidate_name=candidate_name,
            synthetic=synthetic,
            text=clean_text,
            file_bytes=file_bytes,
            filename=filename,
        )

    @app.get("/api/candidates/{candidate_id}", response_model=CandidateAssessmentDTO)
    def get_candidate(candidate_id: str, svc: ServiceDep) -> CandidateAssessmentDTO:
        return svc.get_candidate(candidate_id)

    # Interview
    @app.post("/api/interviews/prepare", response_model=PrepareInterviewResponse)
    def prepare_interview(
        payload: PrepareInterviewRequest,
        svc: ServiceDep,
    ) -> PrepareInterviewResponse:
        return svc.prepare_interview(
            candidate_id=payload.candidate_id,
            job_id=payload.job_id,
            profile_version=payload.profile_version,
            job_description=payload.job_description,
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
    def evaluate_interview(session_id: str, svc: ServiceDep) -> CandidateReportDTO:
        return svc.evaluate_interview(session_id)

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
