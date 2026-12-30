import pytest

from src.schemas import RequirementAssessment, ResumeAssessment
from src.scoring import calculate_resume_score


@pytest.mark.parametrize(
    "statuses, expected",
    [
        (["matched", "matched", "matched"], 100.0),
        (["matched", "partial", "no_evidence"], 50.0),
        (["no_evidence", "no_evidence"], 0.0),
    ],
)
def test_calculate_resume_score(statuses, expected):

    requirements = [
        RequirementAssessment.model_validate(
            {
                "requirement": f"Skill {i}",
                "required_years": None,
                "candidate_years": None,
                "status": status,
                "evidence": None,
                "explanation": "Synthetic test data",
            }
        )
        for i, status in enumerate(statuses)
    ]

    report = ResumeAssessment(
        job_title="Python Developer",
        requirements=requirements,
        summary="Test assessment",
    )

    assert calculate_resume_score(report).score == expected
