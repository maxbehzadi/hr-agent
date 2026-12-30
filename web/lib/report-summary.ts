import type {
  CandidateAssessment,
  CandidateReport,
  JobProfile,
  RequirementPriority,
} from "@/lib/types";

export interface SkillGapItem {
  requirementId: string;
  skillName: string;
  status: "partial" | "no_evidence";
  priority: RequirementPriority;
  summary: string;
}

export interface InterviewQuestionPoint {
  number: number;
  questionId: string;
  score: number;
  max: number;
  skipped: boolean;
}

export interface InterviewPointsSummary {
  earned: number;
  max: number;
  rows: InterviewQuestionPoint[];
}

const PRIORITY_RANK: Record<RequirementPriority, number> = {
  mandatory: 0,
  preferred: 1,
  unspecified: 2,
};

function truncateSentence(text: string, maxLength = 110): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return "";
  const firstSentence = cleaned.match(/^[^.!?]+[.!?]?/)?.[0]?.trim() ?? cleaned;
  if (firstSentence.length <= maxLength) {
    return firstSentence;
  }
  const clipped = firstSentence.slice(0, maxLength - 1);
  const lastSpace = clipped.lastIndexOf(" ");
  return `${(lastSpace > 40 ? clipped.slice(0, lastSpace) : clipped).trim()}…`;
}

export function extractSkillGaps(
  assessment: CandidateAssessment,
  jobProfile: JobProfile | null,
): SkillGapItem[] {
  const reqLookup = new Map(
    (jobProfile?.requirements ?? []).map((req) => [req.requirement_id, req]),
  );

  return assessment.requirements
    .filter(
      (item): item is typeof item & { status: "partial" | "no_evidence" } =>
        item.status === "partial" || item.status === "no_evidence",
    )
    .map((item) => {
      const req = reqLookup.get(item.requirement_id);
      const rawExplanation = (item.explanation ?? "").trim();
      const summary = rawExplanation
        ? truncateSentence(rawExplanation, 110)
        : item.status === "no_evidence"
          ? "No supporting evidence."
          : "Partial supporting evidence.";
      return {
        requirementId: item.requirement_id,
        skillName: req?.skill_name ?? item.requirement_id,
        status: item.status,
        priority: req?.priority ?? "unspecified",
        summary,
      };
    })
    .sort((a, b) => {
      const prioDiff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
      if (prioDiff !== 0) return prioDiff;
      if (a.status !== b.status) {
        return a.status === "no_evidence" ? -1 : 1;
      }
      return a.skillName.localeCompare(b.skillName);
    });
}

export function extractImprovementAreas(
  report: CandidateReport,
  maxItems = 5,
): string[] {
  const rawItems =
    report.technical_weaknesses.length > 0
      ? report.technical_weaknesses
      : report.answer_evaluations.flatMap((ev) => ev.missing_elements);

  let unansweredCount = 0;
  const seen = new Set<string>();
  const substantive: string[] = [];

  for (const raw of rawItems) {
    const cleaned = raw.replace(/\s+/g, " ").trim();
    if (!cleaned) continue;
    if (/^no answer supplied\.?$/i.test(cleaned)) {
      unansweredCount += 1;
      continue;
    }
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    substantive.push(truncateSentence(cleaned, 110));
  }

  const unansweredItem =
    unansweredCount > 0
      ? `${unansweredCount} interview ${unansweredCount === 1 ? "question" : "questions"} unanswered.`
      : null;

  const limit = Math.max(1, maxItems);
  if (unansweredItem && substantive.length >= limit) {
    return [...substantive.slice(0, limit - 1), unansweredItem];
  }
  const combined = unansweredItem ? [...substantive, unansweredItem] : substantive;
  return combined.slice(0, limit);
}

export function summarizeRejectionFeedback(assessment: CandidateAssessment): string {
  const cleaned = (assessment.feedback ?? "")
    .replace(/^\s*Resume Rejected\s*\(simulation\)\.\s*/i, "")
    .replace(/\s*Missing evidence does not establish a lack of ability\.\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) {
    return "ATS score did not exceed the 60% simulation threshold.";
  }
  return truncateSentence(cleaned, 140);
}

export function computeInterviewPoints(
  report: CandidateReport | null,
): InterviewPointsSummary {
  if (!report || report.answer_evaluations.length === 0) {
    return { earned: 0, max: 20, rows: [] };
  }

  const transcriptMap = new Map(
    report.transcript.map((entry) => [entry.question_id, entry]),
  );

  const orderedEvaluations =
    report.transcript.length > 0
      ? report.transcript
          .map((entry) =>
            report.answer_evaluations.find((ev) => ev.question_id === entry.question_id),
          )
          .filter((ev): ev is NonNullable<typeof ev> => Boolean(ev))
      : report.answer_evaluations;

  const finalEvaluations =
    orderedEvaluations.length > 0 ? orderedEvaluations : report.answer_evaluations;

  const rows: InterviewQuestionPoint[] = finalEvaluations.map((ev, index) => {
    const entry = transcriptMap.get(ev.question_id);
    return {
      number: index + 1,
      questionId: ev.question_id,
      score: ev.score,
      max: 4,
      skipped: Boolean(entry?.skipped || !entry?.answer),
    };
  });

  const earned = rows.reduce((sum, row) => sum + row.score, 0);
  return {
    earned,
    max: Math.max(20, rows.length * 4),
    rows,
  };
}
