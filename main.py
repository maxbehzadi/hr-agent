from openai import OpenAIError
from pydantic import ValidationError

from src.client import OpenAIClient
from src.document_reader import read_document
from src.resume_assessment import assess_resume
from src.scoring import calculate_resume_score


def main():
    try:
        job_description = read_document("data/job_description.txt")
        resume = read_document("data/resume.txt")

        client = OpenAIClient()

        print("\n--- RESUME ASSESSMENT ---\n")

        report = assess_resume(client, job_description, resume)

        print("\n\n--- ASSESSMENT SUMMARY ---\n")
        print(f"Job title: {report.job_title}")
        print(f"Requirements: {len(report.requirements)}")
        print(f"Summary: {report.summary}")

        result = calculate_resume_score(report)

        print("\n--- RESUME SCORE (SIMULATION) ---")
        print(f"Score: {result.score:.2f}%")

        if result.interview_eligible:
            print("Eligible for simulated interview.")
        else:
            print("Interview threshold not reached.")

        return 0

    except ValidationError:
        print("Invalid model output.")
        return 1

    except OpenAIError as e:
        print(f"OpenAI API error: {type(e).__name__}")
        return 1

    except (OSError, ValueError, RuntimeError) as e:
        print(f"Application error: {e}")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
