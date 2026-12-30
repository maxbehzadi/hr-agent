from src.client import OpenAIClient
from src.context_builder import build_context
from src.document_reader import read_document
from src.prompts import RESUME_ASSESSMENT_PROMPT
from src.schemas import ResumeAssessment


def test_structured_resume_assessment():
    job_description = read_document("data/job_description.txt")
    resume = read_document("data/resume.txt")

    context = build_context(job_description, resume)
    client = OpenAIClient()

    result = client.generate(
        context,
        RESUME_ASSESSMENT_PROMPT,
    )

    report = ResumeAssessment.model_validate_json(result)

    assert len(report.requirements) == 6

    requirements = [item.requirement.strip().lower() for item in report.requirements]

    assert len(set(requirements)) == 6
