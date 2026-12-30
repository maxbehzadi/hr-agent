from src.client import OpenAIClient
from src.context_builder import build_context
from src.prompts import RESUME_ASSESSMENT_PROMPT
from src.schemas import ResumeAssessment


def assess_resume(
    client: OpenAIClient, job_description: str, resume: str
) -> ResumeAssessment:

    context = build_context(job_description, resume)

    result = client.generate(context, RESUME_ASSESSMENT_PROMPT)

    return ResumeAssessment.model_validate_json(result)
