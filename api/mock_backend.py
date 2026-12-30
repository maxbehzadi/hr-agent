"""Explicit mock backend adapter matching docs/API_CONTRACT.md.

Used ONLY when HR_AGENT_MOCK_MODE=true or explicitly injected in tests.
Never imported or invoked as a silent fallback when real mode fails.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
from decimal import Decimal
import io
import re
import time
from typing import Callable
from uuid import uuid4

from pypdf import PdfReader

from api.errors import InterviewExpiredError, InvalidStateError
from api.models import (
    AnswerEvaluationDTO,
    CandidateAssessmentDTO,
    CandidateReportDTO,
    CandidateRequirementResultDTO,
    JobProfileDTO,
    JobRequirementDTO,
    RequirementPriority,
    TranscriptEntryDTO,
)

MAX_DOCUMENT_BYTES = 10 * 1024 * 1024
INTERVIEW_DURATION_SECONDS = 300.0
INTERVIEW_QUESTION_COUNT = 5

_ALLOWED_EXTENSIONS = {".txt", ".pdf"}
_VALID_PRIORITIES = {"mandatory", "preferred", "unspecified"}
_MANDATORY_RE = re.compile(
    r"\b(mandatory|required|requires|must(?:\s+have)?|needs?\s+to)\b", re.IGNORECASE
)
_PREFERRED_RE = re.compile(
    r"\b(preferred|preferably|nice to have|desirable|a plus|bonus)\b", re.IGNORECASE
)
_YEARS_RE = re.compile(r"(\d+(?:\.\d+)?)\+?\s*(?:years?|yrs?)", re.IGNORECASE)
_STOPWORDS = {
    "a",
    "an",
    "and",
    "at",
    "basic",
    "build",
    "building",
    "developer",
    "development",
    "experience",
    "familiarity",
    "for",
    "good",
    "have",
    "in",
    "is",
    "knowledge",
    "least",
    "mandatory",
    "must",
    "nice",
    "of",
    "on",
    "or",
    "plus",
    "preferred",
    "proficiency",
    "required",
    "skills",
    "strong",
    "the",
    "to",
    "understanding",
    "with",
    "working",
    "years",
    "year",
}
_RELATED_TERMS: dict[str, set[str]] = {
    "fastapi": {"flask", "django", "starlette", "web framework", "python api", "apis"},
    "postgresql": {"postgres", "sql", "sqlite", "mysql", "relational", "database"},
    "postgres": {"postgresql", "sql", "sqlite", "mysql", "relational", "database"},
    "docker": {"container", "containers", "containerized", "kubernetes", "devops"},
    "pytest": {"unit test", "unit testing", "testing", "unittest", "automated test"},
    "testing": {"pytest", "unittest", "tests", "test coverage", "qa"},
    "rest": {"http", "api", "apis", "endpoints", "json"},
    "python": {"django", "flask", "fastapi", "scripting", "backend"},
}


def extract_document(
    *,
    text: str | None = None,
    file_bytes: bytes | None = None,
    filename: str | None = None,
) -> str:
    """Extract UTF-8 text from exactly one input (text or .txt/.pdf file bytes)."""
    has_text = text is not None
    has_file = file_bytes is not None
    if has_text == has_file:
        raise ValueError("Provide exactly one input: either text or a file upload.")

    if has_text:
        assert text is not None
        if not text.strip():
            raise ValueError("Document text cannot be empty.")
        return text

    assert file_bytes is not None
    if not file_bytes:
        raise ValueError("Uploaded file is empty.")
    if len(file_bytes) > MAX_DOCUMENT_BYTES:
        raise ValueError("File exceeds the 10 MB size limit.")
    if not filename or not filename.strip():
        raise ValueError("Uploaded file must include a filename with .txt or .pdf extension.")

    lower_name = filename.strip().lower()
    ext = ""
    if "." in lower_name:
        ext = "." + lower_name.rsplit(".", 1)[1]
    if ext not in _ALLOWED_EXTENSIONS:
        raise ValueError("Unsupported file type. Only .txt and .pdf files are accepted.")

    if ext == ".txt":
        decoded = file_bytes.decode("utf-8")  # UnicodeDecodeError is a ValueError subclass
        if not decoded.strip():
            raise ValueError("Uploaded text file is empty.")
        return decoded

    # PDF extraction via pypdf (no OCR)
    try:
        reader = PdfReader(io.BytesIO(file_bytes))
    except Exception as exc:
        raise ValueError("Invalid or corrupted PDF file.") from exc

    if reader.is_encrypted:
        raise ValueError("Encrypted PDF files are not supported.")

    pages_text: list[str] = []
    try:
        for page in reader.pages:
            pages_text.append(page.extract_text() or "")
    except Exception as exc:
        raise ValueError("Failed to read text from PDF file.") from exc

    extracted = "\n".join(part for part in pages_text if part.strip()).strip()
    if not extracted:
        raise ValueError("PDF contains no extractable text (image-only PDFs are not supported).")
    return extracted


def _infer_priority(line: str) -> RequirementPriority:
    if _MANDATORY_RE.search(line):
        return "mandatory"
    if _PREFERRED_RE.search(line):
        return "preferred"
    return "unspecified"


def _extract_skill_name(line: str) -> str:
    cleaned = re.sub(r"^[\-\*\u2022\d\.\)\s]+", "", line).strip()
    cleaned = re.sub(
        r"\b(at least \d+\+?\s*(?:years?|yrs?)\s*(?:of)?|experience with|knowledge of|"
        r"basic knowledge of|proficiency in|familiarity with|strong understanding of|"
        r"must have|required|preferred|nice to have)\b",
        "",
        cleaned,
        flags=re.IGNORECASE,
    )
    cleaned = re.sub(r"\s*(?:experience|skills?|knowledge|is a plus)\s*$", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"[\:\;\,\.\(\)]+$", "", cleaned).strip()
    cleaned = re.sub(r"\s{2,}", " ", cleaned).strip()
    if not cleaned:
        return line.strip()[:48]
    return cleaned[:64]


def _distribute_weights(count: int) -> list[float]:
    if count <= 0:
        return []
    base = 100 // count
    remainder = 100 - base * count
    return [float(base + (1 if idx < remainder else 0)) for idx in range(count)]


def _meaningful_tokens(value: str) -> list[str]:
    tokens = re.findall(r"[a-z0-9+#.]+", value.casefold())
    return [tok for tok in tokens if len(tok) > 1 and tok not in _STOPWORDS]


@dataclass
class _MockSession:
    session_id: str
    candidate: CandidateAssessmentDTO
    profile: JobProfileDTO
    questions: list[dict[str, str]]
    status: str = "interview_ready"
    current_index: int = 0
    deadline: float | None = None
    transcript: list[TranscriptEntryDTO] = field(default_factory=list)
    evaluations: list[AnswerEvaluationDTO] = field(default_factory=list)
    report: CandidateReportDTO | None = None


class MockInterviewService:
    """Deterministic interview state machine mirroring docs/API_CONTRACT.md."""

    def __init__(self, backend: MockBackend, clock: Callable[[], float] | None = None):
        self._backend = backend
        self._clock = clock or time.monotonic
        self.sessions: dict[str, _MockSession] = {}
        self.by_candidate: dict[str, str] = {}
        self._question_cache: dict[tuple[str, int], list[dict[str, str]]] = {}

    def _build_shared_questions(self, profile: JobProfileDTO) -> list[dict[str, str]]:
        key = (profile.job_id, profile.version)
        if key in self._question_cache:
            return self._question_cache[key]

        skills = [req.skill_name for req in profile.requirements]
        primary = skills[0] if skills else profile.job_title
        secondary = skills[1] if len(skills) > 1 else primary
        tertiary = skills[2] if len(skills) > 2 else secondary
        quaternary = skills[3] if len(skills) > 3 else primary
        quinary = skills[4] if len(skills) > 4 else secondary

        prompts = [
            f"Walk through a service or project where you applied {primary}. What key technical decisions did you make?",
            f"How would you design and structure a component that integrates {secondary} with clear error handling?",
            f"Describe how you troubleshoot performance or correctness issues involving {tertiary}.",
            f"What practices or trade-offs do you follow when working with {quaternary} in a team codebase?",
            f"How would you test and validate a change relying on {quinary} before releasing it?",
        ]
        questions = [
            {"question_id": f"{profile.job_id}-v{profile.version}-q{idx + 1}", "text": text}
            for idx, text in enumerate(prompts[:INTERVIEW_QUESTION_COUNT])
        ]
        self._question_cache[key] = questions
        return questions

    def _require_session(self, session_id: str) -> _MockSession:
        session = self.sessions.get(session_id)
        if session is None:
            raise KeyError(f"Unknown interview session: {session_id}")
        return session

    def _remaining(self, session: _MockSession) -> float:
        if session.deadline is None or session.status != "interview_in_progress":
            if session.status == "interview_ready":
                return INTERVIEW_DURATION_SECONDS
            return 0.0
        return max(0.0, session.deadline - self._clock())

    def _expire_if_needed(self, session: _MockSession) -> bool:
        if session.status != "interview_in_progress":
            return False
        if self._remaining(session) > 0:
            return False
        while session.current_index < len(session.questions):
            q = session.questions[session.current_index]
            session.transcript.append(
                TranscriptEntryDTO(
                    question_id=q["question_id"],
                    question=q["text"],
                    answer=None,
                    skipped=False,
                )
            )
            session.current_index += 1
        session.status = "interview_completed"
        return True

    def _serialize_state(self, session: _MockSession) -> dict:
        if session.status == "interview_in_progress" and session.current_index < len(session.questions):
            q = session.questions[session.current_index]
            current_question = {"question_id": q["question_id"], "text": q["text"]}
            question_number = session.current_index + 1
        else:
            current_question = None
            question_number = None
        return {
            "session_id": session.session_id,
            "status": session.status,
            "current_question": current_question,
            "question_number": question_number,
            "remaining_seconds": round(self._remaining(session), 3),
        }

    def prepare(self, candidate_id: str, profile: JobProfileDTO, job_description: str) -> dict:
        del job_description
        candidate = self._backend._candidates.get(candidate_id)
        if candidate is None:
            raise KeyError(f"Unknown candidate: {candidate_id}")
        if candidate.status != "interview_eligible":
            raise InvalidStateError("Only interview_eligible candidates can start interview preparation.")
        if candidate.job_id != profile.job_id or candidate.profile_version != profile.version:
            raise InvalidStateError("Candidate assessment does not match the provided approved job profile.")

        existing_id = self.by_candidate.get(candidate_id)
        if existing_id and existing_id in self.sessions:
            existing = self.sessions[existing_id]
            return {"session_id": existing.session_id, "status": existing.status}

        questions = self._build_shared_questions(profile)
        session_id = str(uuid4())
        session = _MockSession(
            session_id=session_id,
            candidate=candidate,
            profile=profile,
            questions=questions,
        )
        self.sessions[session_id] = session
        self.by_candidate[candidate_id] = session_id
        return {"session_id": session_id, "status": "interview_ready"}

    def start(self, session_id: str) -> dict:
        session = self._require_session(session_id)
        if session.status != "interview_ready":
            raise InvalidStateError(f"Cannot start interview from status '{session.status}'.")
        session.deadline = self._clock() + INTERVIEW_DURATION_SECONDS
        session.status = "interview_in_progress"
        session.current_index = 0
        return self._serialize_state(session)

    def state(self, session_id: str) -> dict:
        session = self._require_session(session_id)
        self._expire_if_needed(session)
        return self._serialize_state(session)

    def submit(
        self,
        session_id: str,
        question_id: str,
        *,
        answer: str | None = None,
        skip: bool = False,
    ) -> dict:
        session = self._require_session(session_id)
        if self._expire_if_needed(session):
            raise InterviewExpiredError("Interview time has expired.")
        if session.status != "interview_in_progress":
            raise InvalidStateError(f"Cannot submit answer when interview status is '{session.status}'.")
        if session.current_index >= len(session.questions):
            session.status = "interview_completed"
            raise InvalidStateError("All interview questions have already been submitted.")

        current = session.questions[session.current_index]
        if question_id != current["question_id"]:
            raise ValueError("Submitted question_id does not match the current question.")

        if skip:
            cleaned_answer = None
        else:
            if answer is None or not answer.strip():
                raise ValueError("Answer cannot be empty unless skipping the question.")
            cleaned_answer = answer.strip()

        session.transcript.append(
            TranscriptEntryDTO(
                question_id=current["question_id"],
                question=current["text"],
                answer=cleaned_answer,
                skipped=skip,
            )
        )
        session.current_index += 1
        if session.current_index >= len(session.questions):
            session.status = "interview_completed"

        return self._serialize_state(session)

    def evaluate(self, session_id: str) -> CandidateReportDTO:
        session = self._require_session(session_id)
        self._expire_if_needed(session)
        if session.status != "interview_completed":
            raise InvalidStateError(
                f"Interview must be completed before evaluation (current status: '{session.status}')."
            )

        evaluations: list[AnswerEvaluationDTO] = []
        strengths_pool: list[str] = []
        weaknesses_pool: list[str] = []

        skill_tokens = {
            tok
            for req in session.profile.requirements
            for tok in _meaningful_tokens(req.skill_name)
        }
        depth_keywords = {
            "test",
            "tests",
            "pytest",
            "validate",
            "validation",
            "tradeoff",
            "trade-off",
            "error",
            "edge",
            "schema",
            "monitor",
            "logging",
            "performance",
            "security",
            "isolation",
            "rollback",
            "dependency",
        }

        for idx, entry in enumerate(session.transcript, start=1):
            if entry.skipped or not entry.answer:
                evaluations.append(
                    AnswerEvaluationDTO(
                        question_id=entry.question_id,
                        score=0,
                        justification=(
                            "Question was skipped by the candidate."
                            if entry.skipped
                            else "Question was left unanswered before the interview ended."
                        ),
                        strengths=[],
                        missing_elements=[f"No response provided for question {idx}."],
                    )
                )
                weaknesses_pool.append(f"Question {idx}: no technical answer submitted.")
                continue

            words = entry.answer.split()
            lower_tokens = set(re.findall(r"[a-z0-9+#-]+", entry.answer.casefold()))
            has_skill = bool(lower_tokens & skill_tokens)
            has_depth = bool(lower_tokens & depth_keywords)

            if len(words) < 6:
                score = 1
                justification = "Mock rubric: brief conceptual response without concrete implementation detail."
                strengths = ["Attempted to address the question topic."]
                missing = ["Add concrete implementation steps, validation, and trade-off reasoning."]
            elif len(words) >= 22 and has_depth:
                score = 4
                justification = "Mock rubric: detailed practical response covering reasoning, validation, or trade-offs."
                strengths = ["Clear technical explanation with practical validation/trade-off detail."]
                missing = []
            elif len(words) >= 12 and (has_skill or has_depth):
                score = 3
                justification = "Mock rubric: practical solution touching relevant technical considerations."
                strengths = ["Practical approach aligned with role requirements."]
                missing = ["Expand on edge cases, validation metrics, or alternative trade-offs."]
            else:
                score = 2
                justification = "Mock rubric: partial response with notable gaps in depth or justification."
                strengths = ["Identifies part of the intended engineering approach."]
                missing = ["Provide concrete examples, error handling, and testing strategy."]

            evaluations.append(
                AnswerEvaluationDTO(
                    question_id=entry.question_id,
                    score=score,
                    justification=justification,
                    strengths=strengths,
                    missing_elements=missing,
                )
            )
            strengths_pool.extend(strengths)
            weaknesses_pool.extend(missing)

        total_score = sum(ev.score for ev in evaluations)
        interview_score = round((total_score / 20.0) * 100.0, 2)

        dedup_strengths = list(dict.fromkeys(strengths_pool)) or [
            "Completed the simulated technical interview workflow."
        ]
        dedup_weaknesses = list(dict.fromkeys(weaknesses_pool))

        report = CandidateReportDTO(
            assessment=session.candidate,
            session_id=session.session_id,
            transcript=list(session.transcript),
            answer_evaluations=evaluations,
            interview_score=interview_score,
            technical_strengths=dedup_strengths,
            technical_weaknesses=dedup_weaknesses,
            status="evaluated",
        )
        session.evaluations = evaluations
        session.report = report
        session.status = "evaluated"
        return report


class MockBackend:
    """Explicit deterministic mock implementation of docs/API_CONTRACT.md."""

    def __init__(self, clock: Callable[[], float] | None = None):
        self._jobs: dict[tuple[str, int], JobProfileDTO] = {}
        self._latest_job_version: dict[str, int] = {}
        self._candidates: dict[str, CandidateAssessmentDTO] = {}
        self.interviews = MockInterviewService(self, clock=clock)

    def analyze_job(
        self,
        *,
        text: str | None = None,
        file_bytes: bytes | None = None,
        filename: str | None = None,
    ) -> JobProfileDTO:
        content = extract_document(text=text, file_bytes=file_bytes, filename=filename)
        lines = [line.strip() for line in content.splitlines() if line.strip()]

        job_title = "Software Engineer"
        requirement_lines: list[str] = []
        for line in lines:
            title_match = re.match(r"^(?:position|role|job\s*title|title)\s*:\s*(.+)$", line, re.IGNORECASE)
            if title_match:
                job_title = title_match.group(1).strip()
                continue
            if re.match(r"^(?:requirements?|qualifications?|must\s*have|skills?)\s*:\s*$", line, re.IGNORECASE):
                continue
            if re.match(r"^[\-\*\u2022]\s+", line) or re.match(r"^\d+[\.\)]\s+", line):
                cleaned = line.strip()
                if cleaned:
                    requirement_lines.append(cleaned)

        if not requirement_lines:
            # Fallback: pick informative non-title lines
            for line in lines:
                if re.match(r"^(?:position|role|job\s*title|title)\s*:", line, re.IGNORECASE):
                    continue
                if len(line) >= 5:
                    requirement_lines.append(line)
            requirement_lines = requirement_lines[:8]

        if not requirement_lines:
            requirement_lines = [lines[0]]

        requirement_lines = requirement_lines[:10]
        weights = _distribute_weights(len(requirement_lines))
        requirements: list[JobRequirementDTO] = []
        for line, weight in zip(requirement_lines, weights):
            years_match = _YEARS_RE.search(line)
            years = float(years_match.group(1)) if years_match else None
            excerpt = re.sub(r"^[\-\*\u2022]\s+", "", line).strip() or line
            requirements.append(
                JobRequirementDTO(
                    requirement_id=str(uuid4()),
                    original_text=excerpt,
                    skill_name=_extract_skill_name(line),
                    required_experience_years=years,
                    priority=_infer_priority(line),
                    proposed_weight=weight,
                    supporting_evidence=excerpt,
                )
            )

        return JobProfileDTO(
            job_id=str(uuid4()),
            version=1,
            job_title=job_title,
            requirements=requirements,
            approval_status="draft",
            created_at=datetime.now(timezone.utc),
            approved_at=None,
        )

    def approve_job(
        self,
        profile: JobProfileDTO,
        *,
        reviewed_weights: dict[str, float],
        reviewed_priorities: dict[str, str],
    ) -> JobProfileDTO:
        if profile.approval_status != "draft":
            raise InvalidStateError("Only draft profiles can be approved.")

        expected_ids = {req.requirement_id for req in profile.requirements}
        if set(reviewed_weights.keys()) != expected_ids:
            raise ValueError("reviewed_weights must cover every requirement_id exactly once.")
        if set(reviewed_priorities.keys()) != expected_ids:
            raise ValueError("reviewed_priorities must cover every requirement_id exactly once.")

        total = Decimal("0")
        for req_id, weight in reviewed_weights.items():
            if not isinstance(weight, (int, float)) or isinstance(weight, bool):
                raise ValueError(f"Weight for {req_id} must be a number.")
            dec = Decimal(str(weight))
            if dec <= 0:
                raise ValueError(f"Weight for {req_id} must be greater than 0.")
            total += dec
        if total != Decimal("100"):
            raise ValueError(f"Approved requirement weights must sum to exactly 100 (got {total}).")

        for req_id, priority in reviewed_priorities.items():
            if priority not in _VALID_PRIORITIES:
                raise ValueError(f"Invalid priority '{priority}' for requirement {req_id}.")

        key = (profile.job_id, profile.version)
        if key in self._jobs:
            raise FileExistsError(f"Job profile {profile.job_id} v{profile.version} already exists.")

        updated_reqs = [
            req.model_copy(
                update={
                    "proposed_weight": float(reviewed_weights[req.requirement_id]),
                    "priority": reviewed_priorities[req.requirement_id],
                }
            )
            for req in profile.requirements
        ]
        approved = profile.model_copy(
            update={
                "requirements": updated_reqs,
                "approval_status": "approved",
                "approved_at": datetime.now(timezone.utc),
            }
        )
        self._jobs[key] = approved
        current_latest = self._latest_job_version.get(profile.job_id, 0)
        if approved.version > current_latest:
            self._latest_job_version[profile.job_id] = approved.version
        return approved

    def get_job(self, job_id: str, version: int | None = None) -> JobProfileDTO:
        if version is None:
            latest = self._latest_job_version.get(job_id)
            if latest is None:
                raise FileNotFoundError(f"No approved profile found for job {job_id}.")
            version = latest
        profile = self._jobs.get((job_id, version))
        if profile is None:
            raise FileNotFoundError(f"Job profile {job_id} v{version} not found.")
        if profile.approval_status != "approved":
            raise InvalidStateError("Requested job profile is not approved.")
        return profile

    def assess_resume(
        self,
        profile: JobProfileDTO,
        *,
        candidate_name: str,
        synthetic: bool,
        text: str | None = None,
        file_bytes: bytes | None = None,
        filename: str | None = None,
    ) -> CandidateAssessmentDTO:
        if synthetic is not True:
            raise ValueError("Only synthetic candidate data (synthetic=True) is allowed.")
        cleaned_name = candidate_name.strip()
        if not cleaned_name:
            raise ValueError("candidate_name cannot be empty.")
        if profile.approval_status != "approved":
            raise InvalidStateError("Resume assessment requires an approved job profile.")

        resume_text = extract_document(text=text, file_bytes=file_bytes, filename=filename)
        resume_lines = [line.strip() for line in resume_text.splitlines() if line.strip()]
        resume_lower = resume_text.casefold()

        results: list[CandidateRequirementResultDTO] = []
        mandatory_warnings: list[str] = []
        weighted_score = Decimal("0")

        for req in profile.requirements:
            tokens = _meaningful_tokens(req.skill_name) or _meaningful_tokens(req.original_text)
            matched_line: str | None = None
            partial_line: str | None = None

            # Direct phrase/token check first
            skill_phrase = req.skill_name.casefold().strip()
            if skill_phrase and len(skill_phrase) >= 2 and skill_phrase in resume_lower:
                for line in resume_lines:
                    if skill_phrase in line.casefold():
                        matched_line = line
                        break
                if matched_line is None:
                    matched_line = resume_lines[0] if resume_lines else skill_phrase
            elif tokens:
                for line in resume_lines:
                    line_cf = line.casefold()
                    token_hits = sum(
                        1 for tok in tokens if re.search(rf"(?<!\w){re.escape(tok)}(?!\w)", line_cf)
                    )
                    if token_hits == len(tokens):
                        matched_line = line
                        break
                    if token_hits > 0 and partial_line is None:
                        partial_line = line

            # Check related terms if no exact match
            if matched_line is None and partial_line is None:
                related: set[str] = set()
                for tok in tokens:
                    related.update(_RELATED_TERMS.get(tok, set()))
                for line in resume_lines:
                    line_cf = line.casefold()
                    if any(term in line_cf for term in related):
                        partial_line = line
                        break

            # Experience year downgrade when explicitly shorter than required
            if matched_line is not None and req.required_experience_years:
                years_match = _YEARS_RE.search(matched_line)
                if years_match and float(years_match.group(1)) < req.required_experience_years:
                    partial_line = matched_line
                    matched_line = None

            weight_dec = Decimal(str(req.proposed_weight))
            if matched_line is not None:
                status = "matched"
                evidence = matched_line
                explanation = f"Direct synthetic resume evidence found for {req.skill_name}."
                weighted_score += weight_dec * Decimal("1")
            elif partial_line is not None:
                status = "partial"
                evidence = partial_line
                explanation = (
                    f"Partial or related evidence found for {req.skill_name}; "
                    "does not fully confirm the stated requirement."
                )
                weighted_score += weight_dec * Decimal("0.5")
            else:
                status = "no_evidence"
                evidence = None
                explanation = f"No evidence found for {req.skill_name} in the submitted resume."

            if req.priority == "mandatory" and status != "matched":
                mandatory_warnings.append(
                    f"Mandatory requirement not fully matched: {req.skill_name} ({status})."
                )

            results.append(
                CandidateRequirementResultDTO(
                    requirement_id=req.requirement_id,
                    status=status,
                    evidence=evidence,
                    explanation=explanation,
                )
            )

        ats_score = float(round(weighted_score, 2))
        status_value = "interview_eligible" if ats_score > 60.0 else "resume_rejected"
        if status_value == "interview_eligible":
            feedback = (
                f"Mock educational simulation: ATS score {ats_score}% exceeds the 60% threshold. "
                "Eligible for the simulated technical interview."
            )
        else:
            feedback = (
                f"Mock educational simulation: ATS score {ats_score}% did not exceed the 60% threshold. "
                "Missing or partial evidence prevented advancing to the interview stage."
            )

        assessment = CandidateAssessmentDTO(
            candidate_id=str(uuid4()),
            candidate_name=cleaned_name,
            synthetic=True,
            job_id=profile.job_id,
            profile_version=profile.version,
            ats_score=ats_score,
            status=status_value,
            requirements=results,
            mandatory_warnings=mandatory_warnings,
            feedback=feedback,
        )
        self._candidates[assessment.candidate_id] = assessment
        return assessment

    def prepare_interview(self, candidate_id: str, profile: JobProfileDTO, job_description: str) -> dict:
        return self.interviews.prepare(candidate_id, profile, job_description)

    def final_report(self, candidate_id: str) -> CandidateReportDTO:
        candidate = self._candidates.get(candidate_id)
        if candidate is None:
            raise KeyError(f"Unknown candidate: {candidate_id}")

        if candidate.status == "resume_rejected":
            weaknesses = list(candidate.mandatory_warnings) or [
                "ATS score did not exceed the 60% screening threshold."
            ]
            return CandidateReportDTO(
                assessment=candidate,
                session_id=None,
                transcript=[],
                answer_evaluations=[],
                interview_score=None,
                technical_strengths=[],
                technical_weaknesses=weaknesses,
                status="resume_rejected",
            )

        session_id = self.interviews.by_candidate.get(candidate_id)
        if session_id is None:
            raise InvalidStateError("Interview has not been prepared or evaluated for this candidate.")
        session = self.interviews.sessions[session_id]
        if session.status != "evaluated" or session.report is None:
            raise InvalidStateError(
                f"Interview must be evaluated before retrieving final report (current status: '{session.status}')."
            )
        return session.report

    def compare(self, candidate_ids: list[str]) -> list[CandidateReportDTO]:
        if not candidate_ids:
            raise ValueError("Provide at least one candidate_id to compare.")
        if len(set(candidate_ids)) != len(candidate_ids):
            raise ValueError("candidate_ids must be unique.")

        reports: list[CandidateReportDTO] = []
        expected_key: tuple[str, int] | None = None
        for cid in candidate_ids:
            report = self.final_report(cid)
            if report.status != "evaluated":
                raise InvalidStateError(f"Candidate {cid} is not evaluated and cannot be compared.")
            if not report.assessment.synthetic:
                raise ValueError("Only synthetic candidates may be compared.")
            key = (report.assessment.job_id, report.assessment.profile_version)
            if expected_key is None:
                expected_key = key
            elif key != expected_key:
                raise ValueError(
                    "Candidates can only be compared when assessed against the same approved job_id and profile_version."
                )
            reports.append(report)
        return reports
