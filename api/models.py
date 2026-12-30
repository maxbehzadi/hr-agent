"""Pydantic DTOs aligned with docs/API_CONTRACT.md and shared workflow states."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

WorkflowStatus = Literal[
    "draft",
    "approved",
    "interview_eligible",
    "resume_rejected",
    "interview_ready",
    "interview_in_progress",
    "interview_completed",
    "evaluated",
    "error",
]

RequirementPriority = Literal["mandatory", "preferred", "unspecified"]
EvidenceStatus = Literal["matched", "partial", "no_evidence"]


class HealthResponse(BaseModel):
    status: Literal["ok"] = "ok"
    mode: Literal["mock", "real"]
    backend_available: bool
    detail: str | None = None


class ErrorResponse(BaseModel):
    status: Literal["error"] = "error"
    code: str
    message: str


class JobRequirementDTO(BaseModel):
    requirement_id: str = Field(min_length=1)
    original_text: str = Field(min_length=1)
    skill_name: str = Field(min_length=1)
    required_experience_years: float | None = Field(default=None, ge=0)
    priority: RequirementPriority = "unspecified"
    proposed_weight: float = Field(gt=0)
    supporting_evidence: str = Field(min_length=1)


class JobProfileDTO(BaseModel):
    job_id: str = Field(min_length=1)
    version: int = Field(default=1, ge=1)
    job_title: str = Field(min_length=1)
    requirements: list[JobRequirementDTO] = Field(min_length=1)
    approval_status: Literal["draft", "approved"] = "draft"
    created_at: datetime
    approved_at: datetime | None = None


class ApproveJobRequest(BaseModel):
    reviewed_weights: dict[str, float]
    reviewed_priorities: dict[str, RequirementPriority]
    requirements: list[JobRequirementDTO] | None = None


class NormalizeWeightsRequest(BaseModel):
    weights: dict[str, float]


class NormalizeWeightsResponse(BaseModel):
    normalized_weights: dict[str, float]
    total: float = 100.0


class CandidateRequirementResultDTO(BaseModel):
    requirement_id: str = Field(min_length=1)
    status: EvidenceStatus
    evidence: str | None = None
    explanation: str


class CandidateAssessmentDTO(BaseModel):
    candidate_id: str = Field(min_length=1)
    candidate_name: str = Field(min_length=1, max_length=200)
    synthetic: bool
    job_id: str = Field(min_length=1)
    profile_version: int = Field(ge=1)
    ats_score: float = Field(ge=0, le=100)
    status: Literal["interview_eligible", "resume_rejected"]
    requirements: list[CandidateRequirementResultDTO]
    mandatory_warnings: list[str]
    feedback: str


class PrepareInterviewRequest(BaseModel):
    candidate_id: str = Field(min_length=1)
    job_id: str | None = None
    profile_version: int | None = Field(default=None, ge=1)
    job_description: str | None = None


class PrepareInterviewResponse(BaseModel):
    session_id: str = Field(min_length=1)
    candidate_id: str = Field(min_length=1)
    status: Literal["interview_ready"] = "interview_ready"


class StartInterviewRequest(BaseModel):
    session_id: str = Field(min_length=1)


class InterviewQuestionDTO(BaseModel):
    question_id: str = Field(min_length=1)
    text: str = Field(min_length=1)


class InterviewStateDTO(BaseModel):
    session_id: str = Field(min_length=1)
    candidate_id: str | None = None
    status: WorkflowStatus
    current_question: InterviewQuestionDTO | None = None
    question_number: int | None = None
    total_questions: int = 5
    remaining_seconds: float = Field(ge=0)
    deadline_at: datetime | None = None


class SubmitAnswerRequest(BaseModel):
    question_id: str = Field(min_length=1)
    answer: str = Field(max_length=8000)


class SkipQuestionRequest(BaseModel):
    question_id: str = Field(min_length=1)


class TranscriptEntryDTO(BaseModel):
    question_id: str
    question: str
    answer: str | None = None
    skipped: bool = False


class AnswerEvaluationDTO(BaseModel):
    question_id: str
    score: int = Field(ge=0, le=4)
    justification: str
    strengths: list[str]
    missing_elements: list[str]


class CandidateReportDTO(BaseModel):
    assessment: CandidateAssessmentDTO
    session_id: str | None = None
    transcript: list[TranscriptEntryDTO]
    answer_evaluations: list[AnswerEvaluationDTO]
    interview_score: float | None = Field(default=None, ge=0, le=100)
    technical_strengths: list[str]
    technical_weaknesses: list[str]
    status: WorkflowStatus


class CompareReportsRequest(BaseModel):
    candidate_ids: list[str] = Field(min_length=1)


class CompareReportsResponse(BaseModel):
    job_id: str
    profile_version: int
    reports: list[CandidateReportDTO]
