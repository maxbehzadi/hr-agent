"""Run and save synthetic live-model Job Analyzer evaluations."""

import contextlib
import io
import json
from collections import Counter
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path

from pydantic import ValidationError

from src.client import OpenAIClient
from src.job_analyzer import (
    approve_job_profile,
    canonical_skill_name,
    MAX_JOB_ANALYSIS_ATTEMPTS,
    normalize_requirement_weights,
    sanitize_job_description,
    job_analysis_retry_instruction,
    _strip_json_fences,
    validate_job_analysis_result,
    validate_requirement_evidence,
)
from src.prompts import JOB_ANALYSIS_PROMPT, SYSTEM_PROMPT
from src.schemas import JobAnalysisResult, JobProfile


def _client_context(job_description: str) -> dict[str, str]:
    return {
        "system_prompt": SYSTEM_PROMPT,
        "job_description": sanitize_job_description(job_description),
        "resume": "",
    }


def evaluate_case(client, case):
    result = {
        "case_id": case["case_id"],
        "category": case["category"],
        "expected": {
            "skills": case["expected_skills"],
            "experience_years": case["expected_years"],
            "priority": case["expected_priority"],
        },
        "structured_output_valid": False,
        "semantic_errors": [],
        "true_positives": 0,
        "extracted_requirement_count": 0,
    }
    attempts = []
    parsed = None
    app_errors = []
    last_errors = []
    try:
        for attempt_index in range(MAX_JOB_ANALYSIS_ATTEMPTS):
            streamed = io.StringIO()
            task = JOB_ANALYSIS_PROMPT
            if attempt_index:
                task += "\n" + job_analysis_retry_instruction(last_errors)
            with contextlib.redirect_stdout(streamed):
                raw = client.generate(
                    _client_context(case["job_description"]), task
                )
            attempt = {"attempt": attempt_index + 1, "raw_model_text": raw}
            try:
                candidate = JobAnalysisResult.model_validate_json(_strip_json_fences(raw))
            except ValidationError as error:
                attempt.update({"structured_output_valid": False, "schema_error": str(error)})
                attempts.append(attempt)
                parsed = None
                app_errors = []
                last_errors.append("structured response schema failed")
                continue

            app_errors = validate_job_analysis_result(
                candidate, case["job_description"]
            )
            attempt.update(
                {"structured_output_valid": True, "application_validation_errors": app_errors}
            )
            attempts.append(attempt)
            parsed = candidate
            last_errors.extend(app_errors)
            if not app_errors:
                break

        result["attempts"] = attempts
        final_attempt = attempts[-1]
        result["structured_output_valid"] = final_attempt["structured_output_valid"]
        result["raw_model_text"] = final_attempt["raw_model_text"]
        if parsed is None:
            result["status"] = "FAIL"
            result["schema_error"] = final_attempt.get("schema_error", "invalid schema")
            return result

        extracted = parsed.requirements
        result["extracted_requirement_count"] = len(extracted)
        errors = list(app_errors)
        expected_names = [canonical_skill_name(name) for name in case["expected_skills"]]
        extracted_names = [canonical_skill_name(item.skill_name) for item in extracted]
        counts = Counter(extracted_names)

        missing = [
            expected for expected in expected_names if counts[expected] == 0
        ]
        duplicates = [name for name, count in counts.items() if count > 1]
        unexpected = [
            item.skill_name
            for item, name in zip(extracted, extracted_names)
            if name not in expected_names
        ]
        if missing:
            errors.append("missing expected requirements: " + ", ".join(missing))
        if duplicates:
            errors.append("duplicate requirements: " + ", ".join(duplicates))
        if unexpected:
            errors.append("unexpected requirements: " + ", ".join(unexpected))

        source_errors = [
            validate_requirement_evidence(item, case["job_description"], index)
            for index, item in enumerate(extracted, start=1)
        ]
        evidence_valid = [not item_errors for item_errors in source_errors]
        if not all(evidence_valid):
            errors.append("one or more requirements lack exact, skill-specific source evidence")
        if any(
            any("instruction-like source text" in error for error in item_errors)
            for item_errors in source_errors
        ):
            errors.append("requirement was extracted from instruction-like source text")

        by_name = {
            canonical_skill_name(item.skill_name): item for item in extracted
        }
        for skill, years in case["expected_years"].items():
            item = by_name.get(canonical_skill_name(skill))
            if item is None or item.required_experience_years != years:
                errors.append(f"wrong experience duration for {skill}")
        for skill, priority in case["expected_priority"].items():
            item = by_name.get(canonical_skill_name(skill))
            if item is None or item.priority != priority:
                errors.append(f"wrong priority for {skill}")

        true_positives = sum(
            counts[name] == 1
            and evidence_valid[index]
            for index, name in enumerate(extracted_names)
            if name in expected_names
        )
        result["true_positives"] = true_positives
        result["evidence_valid_count"] = sum(evidence_valid)
        if not all(item.proposed_weight > 0 for item in extracted):
            errors.append("one or more proposed weights are not positive")

        # Invalid semantic outputs are not turned into drafts or approved profiles.
        if not app_errors:
            normalized_reqs = normalize_requirement_weights(extracted)
            draft = JobProfile(
                job_title=parsed.job_title,
                requirements=normalized_reqs,
            )
            draft_total = sum(
                (Decimal(str(item.proposed_weight)) for item in draft.requirements),
                Decimal("0"),
            )
            result["raw_proposed_weights"] = [item.proposed_weight for item in extracted]
            result["normalized_draft_weights"] = [item.proposed_weight for item in draft.requirements]
            result["draft_weight_total"] = float(draft_total)
            if not all(item.proposed_weight > 0 for item in draft.requirements) or draft_total != Decimal("100"):
                errors.append("normalized draft weights must be positive and total exactly 100")

            ids = [item.requirement_id for item in draft.requirements]
            reviewed_weights = {
                item.requirement_id: item.proposed_weight for item in draft.requirements
            }
            reviewed_priorities = {
                item.requirement_id: item.priority for item in draft.requirements
            }
            approved = approve_job_profile(
                draft,
                reviewed_weights=reviewed_weights,
                reviewed_priorities=reviewed_priorities,
            )
            approved_total = sum(
                (Decimal(str(item.proposed_weight)) for item in approved.requirements),
                Decimal("0"),
            )
            result["approved_weight_total"] = float(approved_total)
            if approved.approval_status != "approved" or approved_total != Decimal("100"):
                errors.append("approved weights did not total exactly 100")

        result["semantic_errors"] = list(dict.fromkeys(errors))
        result["status"] = "PASS" if not errors else "FAIL"
        result["profile"] = (
            {
                "job_title": parsed.job_title,
                "requirements": [item.model_dump(mode="json") for item in extracted],
            }
        )
    except ValidationError as error:
        result.update(
            {
                "status": "FAIL",
                "schema_error": str(error),
                "raw_model_text": attempts[-1]["raw_model_text"] if attempts else "",
                "attempts": attempts,
            }
        )
    except Exception as error:
        blocked = type(error).__name__ in {
            "APIConnectionError",
            "APITimeoutError",
            "AuthenticationError",
            "RateLimitError",
            "InternalServerError",
        }
        result.update(
            {
                "status": "BLOCKED" if blocked else "FAIL",
                "error_type": type(error).__name__,
                "raw_model_text": attempts[-1]["raw_model_text"] if attempts else "",
                "attempts": attempts,
            }
        )
    return result


def summarize_results(results):
    completed = [item for item in results if item["status"] != "BLOCKED"]
    true_positives = sum(item["true_positives"] for item in completed)
    extracted_count = sum(item["extracted_requirement_count"] for item in completed)
    expected_count = sum(len(item["expected"]["skills"]) for item in completed)
    schema_valid = sum(item["structured_output_valid"] for item in completed)
    return {
        "passed": sum(item["status"] == "PASS" for item in results),
        "failed": sum(item["status"] == "FAIL" for item in results),
        "blocked": sum(item["status"] == "BLOCKED" for item in results),
        "structured_output_valid": schema_valid,
        "structured_output_rate": schema_valid / len(completed) if completed else None,
        "precision": true_positives / extracted_count if extracted_count else None,
        "recall": true_positives / expected_count if expected_count else None,
        "expected_requirement_count": expected_count,
        "true_positive_count": true_positives,
        "extracted_requirement_count": extracted_count,
    }


def main():
    cases = json.loads(Path("evals/job_analysis_cases.json").read_text(encoding="utf-8"))
    client = OpenAIClient()
    results = [evaluate_case(client, case) for case in cases]

    summary = summarize_results(results)
    report = {
        "created_at": datetime.now(timezone.utc).isoformat(),
        "prompt_version": "reliability-update-1",
        "results": results,
        "summary": summary,
    }
    report_dir = Path("evals/private")
    report_dir.mkdir(parents=True, exist_ok=True)
    report_path = report_dir / f"job-analysis-{datetime.now(timezone.utc):%Y%m%dT%H%M%SZ}.json"
    report_path.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps({"report_path": str(report_path), **summary}, indent=2))


if __name__ == "__main__":
    main()
