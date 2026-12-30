import { describe, expect, it } from "vitest";
import {
  computeInterviewPoints,
  extractImprovementAreas,
  extractSkillGaps,
  summarizeRejectionFeedback,
} from "@/lib/report-summary";
import type { CandidateAssessment, CandidateReport, JobProfile } from "@/lib/types";

const jobProfile: JobProfile = {
  job_id: "job-1",
  version: 1,
  job_title: "Frontend Developer",
  requirements: [
    {
      requirement_id: "r1",
      original_text: "React required",
      skill_name: "React",
      required_experience_years: 2,
      priority: "mandatory",
      proposed_weight: 40,
      supporting_evidence: "React required",
    },
    {
      requirement_id: "r2",
      original_text: "TypeScript required",
      skill_name: "TypeScript",
      required_experience_years: 2,
      priority: "mandatory",
      proposed_weight: 35,
      supporting_evidence: "TypeScript required",
    },
    {
      requirement_id: "r3",
      original_text: "Next.js preferred",
      skill_name: "Next.js",
      required_experience_years: null,
      priority: "preferred",
      proposed_weight: 25,
      supporting_evidence: "Next.js preferred",
    },
  ],
  approval_status: "approved",
  created_at: "2026-12-30T00:00:00Z",
  approved_at: "2026-12-30T00:01:00Z",
};

describe("report-summary helpers", () => {
  it("extracts only partial and missing skills, prioritizing mandatory requirements", () => {
    const assessment: CandidateAssessment = {
      candidate_id: "c1",
      candidate_name: "Synthetic A",
      synthetic: true,
      job_id: "job-1",
      profile_version: 1,
      ats_score: 57.5,
      status: "resume_rejected",
      requirements: [
        { requirement_id: "r3", status: "no_evidence", evidence: null, explanation: "No Next.js listed." },
        { requirement_id: "r1", status: "matched", evidence: "3 yrs React", explanation: "Direct React match." },
        { requirement_id: "r2", status: "partial", evidence: "1 yr TS", explanation: "1 of 2 years required." },
      ],
      mandatory_warnings: ["TypeScript: partial"],
      feedback: "Resume Rejected (simulation). 1 of 2 years required. Missing evidence does not establish a lack of ability.",
    };

    const gaps = extractSkillGaps(assessment, jobProfile);
    expect(gaps.map((g) => g.skillName)).toEqual(["TypeScript", "Next.js"]);
    expect(gaps[0].priority).toBe("mandatory");
    expect(gaps[0].summary).toBe("1 of 2 years required.");
    expect(summarizeRejectionFeedback(assessment)).toBe("1 of 2 years required.");
  });

  it("caps improvement areas and summarizes unanswered questions once", () => {
    const report: CandidateReport = {
      assessment: {
        candidate_id: "c1",
        candidate_name: "Synthetic A",
        synthetic: true,
        job_id: "job-1",
        profile_version: 1,
        ats_score: 80,
        status: "interview_eligible",
        requirements: [],
        mandatory_warnings: [],
        feedback: "Proceed.",
      },
      session_id: "s1",
      transcript: [
        { question_id: "q1", question: "Q1", answer: "A1", skipped: false },
        { question_id: "q2", question: "Q2", answer: "A2", skipped: false },
        { question_id: "q3", question: "Q3", answer: null, skipped: true },
        { question_id: "q4", question: "Q4", answer: null, skipped: true },
        { question_id: "q5", question: "Q5", answer: null, skipped: true },
      ],
      answer_evaluations: [
        { question_id: "q1", score: 1, justification: "J1", strengths: [], missing_elements: ["Gap A", "Gap B"] },
        { question_id: "q2", score: 2, justification: "J2", strengths: [], missing_elements: ["Gap C", "Gap D"] },
        { question_id: "q3", score: 0, justification: "Unanswered", strengths: [], missing_elements: ["No answer supplied"] },
        { question_id: "q4", score: 0, justification: "Unanswered", strengths: [], missing_elements: ["No answer supplied"] },
        { question_id: "q5", score: 0, justification: "Unanswered", strengths: [], missing_elements: ["No answer supplied"] },
      ],
      interview_score: 15,
      technical_strengths: [],
      technical_weaknesses: ["Gap A", "Gap B", "gap a", "Gap C", "Gap D", "No answer supplied", "No answer supplied", "No answer supplied"],
      status: "evaluated",
    };

    const areas = extractImprovementAreas(report, 5);
    expect(areas).toEqual(["Gap A", "Gap B", "Gap C", "Gap D", "3 interview questions unanswered."]);

    const points = computeInterviewPoints(report);
    expect(points.earned).toBe(3);
    expect(points.max).toBe(20);
    expect(points.rows.map((r) => `${r.number}:${r.score}/${r.max}`)).toEqual([
      "1:1/4",
      "2:2/4",
      "3:0/4",
      "4:0/4",
      "5:0/4",
    ]);
  });
});
