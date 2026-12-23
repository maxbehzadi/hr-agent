from openai import OpenAIError

from src.client import OpenAIClient
from src.context_builder import build_context
from src.document_reader import read_document


def main():
    try:
        job_description = read_document("data/job_description.txt")

        resume = read_document("data/resume.txt")

        context = build_context(
            job_description=job_description,
            resume=resume,
        )

        client = OpenAIClient()

        task = """
        Analyze the supplied job description and synthetic resume.

        List all job requirements and identify supporting
        technical evidence from the resume.

        Explain which requirements have direct evidence,
        related evidence, or no evidence.

        Do not conduct an interview yet.
        Do not calculate a score.

        Return a concise, readable report.
        """

        print("\n--- AI ANALYSIS ---\n")

        result = client.generate(context, task)

        print()

        return 0

    except OpenAIError as e:
        print(f"OpenAI API error: {type(e).__name__}")
        return 1

    except (OSError, ValueError, RuntimeError) as e:
        print(f"Application error: {e}")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
