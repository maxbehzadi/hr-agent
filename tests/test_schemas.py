import pytest
from pydantic import ValidationError

from src.schemas import RequirementAssessment, ResumeAssessment


def test_valid_requirement_assessment():
    assessment = RequirementAssessment(
        requirement="Python experience",
        required_years=3,
        candidate_years=4,
        status="matched",
        evidence="4 years of Python development",
        explanation="Candidate meets the requirement.",
    )

    assert assessment.status == "matched"
    assert assessment.required_years == 3
    assert assessment.candidate_years == 4


def test_invalid_requirement_status():
    with pytest.raises(ValidationError):
        RequirementAssessment.model_validate(
            {
                "requirement": "Python experience",
                "required_years": 3,
                "candidate_years": 4,
                "status": "unknown",
                "evidence": "4 years of Python development",
                "explanation": "Candidate meets the requirement.",
            }
        )


def test_valid_resume_assessment():
    data = {
        "job_title": "Python Developer",
        "requirements": [
            {
                "requirement": "Python experience",
                "required_years": 3,
                "candidate_years": 4,
                "status": "matched",
                "evidence": "4 years of Python development",
                "explanation": "Requirement is satisfied.",
            }
        ],
        "summary": "Python requirement is matched.",
    }

    report = ResumeAssessment.model_validate(data)

    assert report.job_title == "Python Developer"
    assert len(report.requirements) == 1
    assert report.requirements[0].status == "matched"
