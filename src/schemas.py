from datetime import datetime, timezone
from decimal import Decimal
from typing import Literal
from uuid import uuid4

from pydantic import BaseModel, Field, model_validator


class RequirementAssessment(BaseModel):
    requirement: str
    required_years: int | None
    candidate_years: int | None
    status: Literal["matched", "partial", "no_evidence"]
    evidence: str | None
    explanation: str


class ResumeAssessment(BaseModel):
    job_title: str
    requirements: list[RequirementAssessment]
    summary: str


class ResumeScore(BaseModel):
    score: float = Field(ge=0, le=100)
    total_requirements: int
    matched: int
    partial: int
    no_evidence: int
    interview_eligible: bool


class JobRequirement(BaseModel):
    requirement_id: str = Field(default_factory=lambda: str(uuid4()), min_length=1)
    original_text: str = Field(min_length=1)
    skill_name: str = Field(min_length=1)
    required_experience_years: float | None = Field(default=None, ge=0)
    priority: Literal["mandatory", "preferred", "unspecified"] = "unspecified"
    proposed_weight: float = Field(gt=0)
    supporting_evidence: str = Field(min_length=1)


class JobProfile(BaseModel):
    job_id: str = Field(default_factory=lambda: str(uuid4()), min_length=1)
    version: int = Field(default=1, ge=1)
    job_title: str = Field(min_length=1)
    requirements: list[JobRequirement] = Field(min_length=1)
    approval_status: Literal["draft", "approved"] = "draft"
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    approved_at: datetime | None = None

    @model_validator(mode="after")
    def validate_profile(self):
        ids = [item.requirement_id for item in self.requirements]
        if len(ids) != len(set(ids)):
            raise ValueError("Requirement IDs must be unique")
        if self.approval_status == "approved":
            if self.approved_at is None:
                raise ValueError("Approved profiles require approved_at")
            total = sum(
                (Decimal(str(item.proposed_weight)) for item in self.requirements),
                Decimal("0"),
            )
            if total != Decimal("100"):
                raise ValueError("Approved requirement weights must sum to 100")
        elif self.approved_at is not None:
            raise ValueError("Draft profiles cannot have approved_at")
        return self


class JobAnalysisRequirement(BaseModel):
    """Model-authored requirement fields, without application metadata."""

    original_text: str = Field(min_length=1)
    skill_name: str = Field(min_length=1)
    required_experience_years: float | None = Field(default=None, ge=0)
    priority: Literal["mandatory", "preferred", "unspecified"] = "unspecified"
    proposed_weight: float = Field(gt=0)
    supporting_evidence: str = Field(min_length=1)


class JobAnalysisResult(BaseModel):
    """Only model-authored fields; identifiers and lifecycle metadata are app-owned."""

    job_title: str = Field(min_length=1)
    requirements: list[JobAnalysisRequirement] = Field(min_length=1)


class SkillAssessment(BaseModel):
    requirement_id: str
    status: Literal['matched', 'partial', 'no_evidence']
    evidence: str | None
    explanation: str = Field(min_length=1)

    @model_validator(mode="after")
    def validate_evidence(self):
        if self.evidence is not None and not self.evidence.strip():
            raise ValueError('Evidence must be nonempty or null')
        if self.status != 'no_evidence' and self.evidence is None:
            raise ValueError('Matched or partial assessments require evidence')
        return self


class CandidateAssessment(BaseModel):
    candidate_id: str = Field(default_factory=lambda: str(uuid4()))
    candidate_name: str = Field(min_length=1)
    synthetic: Literal[True] = True
    job_id: str
    profile_version: int
    ats_score: float = Field(ge=0, le=100)
    status: Literal['interview_eligible', 'resume_rejected']
    requirements: list[SkillAssessment]
    mandatory_warnings: list[str]
    feedback: str


class InterviewQuestion(BaseModel):
    question_id: str = Field(default_factory=lambda: str(uuid4()))
    text: str = Field(min_length=1)


class AnswerEvaluation(BaseModel):
    question_id: str
    score: int = Field(strict=True, ge=0, le=4)
    justification: str = Field(min_length=1)
    strengths: list[str]
    missing_elements: list[str]


class CandidateReport(BaseModel):
    assessment: CandidateAssessment
    session_id: str | None = None
    transcript: list[dict] = Field(default_factory=list)
    answer_evaluations: list[AnswerEvaluation] = Field(default_factory=list)
    interview_score: float | None = Field(default=None, ge=0, le=100)
    technical_strengths: list[str] = Field(default_factory=list)
    technical_weaknesses: list[str] = Field(default_factory=list)
    status: Literal['resume_rejected', 'evaluated']
