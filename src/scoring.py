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


def score_weighted_resume(profile, assessments, *, candidate_name: str):
    from decimal import Decimal
    from src.schemas import JobProfile, CandidateAssessment, SkillAssessment

    profile = JobProfile.model_validate(profile.model_dump())
    assessments = [SkillAssessment.model_validate(a.model_dump()) for a in assessments]
    if profile.approval_status != 'approved':
        raise ValueError('Approved job profile required')
    expected = {r.requirement_id for r in profile.requirements}
    ids = [r.requirement_id for r in assessments]
    if len(ids) != len(set(ids)) or set(ids) != expected:
        raise ValueError('Assess every requirement ID exactly once; unknown IDs forbidden')
    by_id = {r.requirement_id: r for r in assessments}
    factors = {'matched': Decimal('1'), 'partial': Decimal('0.5'), 'no_evidence': Decimal('0')}
    score = float(sum(Decimal(str(r.proposed_weight)) * factors[by_id[r.requirement_id].status]
                      for r in profile.requirements))
    warnings = [f'{r.skill_name}: {by_id[r.requirement_id].status}; evidence incomplete'
                for r in profile.requirements
                if r.priority == 'mandatory' and by_id[r.requirement_id].status != 'matched']
    eligible = score > 60
    feedback = '; '.join(a.explanation for a in assessments if a.status != 'matched')
    return CandidateAssessment(candidate_name=candidate_name, job_id=profile.job_id,
        profile_version=profile.version, ats_score=score,
        status='interview_eligible' if eligible else 'resume_rejected',
        requirements=assessments, mandatory_warnings=warnings,
        feedback=('Proceed to simulated interview. ' if eligible else 'Resume Rejected (simulation). ')
                 + feedback + ' Missing evidence does not establish a lack of ability.')
