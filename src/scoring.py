from src.schemas import ResumeAssessment, ResumeScore


def calculate_resume_score(report: ResumeAssessment) -> ResumeScore:

    total = len(report.requirements)

    if total == 0:
        raise ValueError("No requirements to score")

    matched = sum(item.status == "matched" for item in report.requirements)

    partial = sum(item.status == "partial" for item in report.requirements)

    no_evidence = total - matched - partial

    score = round((matched + partial * 0.5) / total * 100, 2)

    return ResumeScore(
        score=score,
        total_requirements=total,
        matched=matched,
        partial=partial,
        no_evidence=no_evidence,
        interview_eligible=score > 60,
    )
