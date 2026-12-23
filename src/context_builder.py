from src.prompts import SYSTEM_PROMPT


def build_context(job_description: str, resume: str) -> dict[str, str]:

    if not job_description.strip():
        raise ValueError("Job description cannot be empty.")

    if not resume.strip():
        raise ValueError("Resume cannot be empty.")

    return {
        "system_prompt": SYSTEM_PROMPT,
        "job_description": job_description,
        "resume": resume,
    }
