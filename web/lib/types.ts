export type WorkflowStatus =
  | "draft"
  | "approved"
  | "interview_eligible"
  | "resume_rejected"
  | "interview_ready"
  | "interview_in_progress"
  | "interview_completed"
  | "evaluated"
  | "error";

export type RequirementPriority = "mandatory" | "preferred" | "unspecified";
export type EvidenceStatus = "matched" | "partial" | "no_evidence";

export interface HealthStatus {
  status: "ok";
  mode: "mock" | "real";
  backend_available: boolean;
  detail?: string | null;
}

export interface ApiErrorPayload {
  status: "error";
  code: string;
  message: string;
}

export interface JobRequirement {
  requirement_id: string;
  original_text: string;
  skill_name: string;
  required_experience_years: number | null;
  priority: RequirementPriority;
  proposed_weight: number;
  supporting_evidence: string;
}

export interface JobProfile {
  job_id: string;
  version: number;
  job_title: string;
  requirements: JobRequirement[];
  approval_status: "draft" | "approved";
  created_at: string;
  approved_at: string | null;
}

export interface CandidateRequirementResult {
  requirement_id: string;
  status: EvidenceStatus;
  evidence: string | null;
  explanation: string;
}

export interface CandidateAssessment {
  candidate_id: string;
  candidate_name: string;
  synthetic: boolean;
  job_id: string;
  profile_version: number;
  ats_score: number;
  status: "interview_eligible" | "resume_rejected";
  requirements: CandidateRequirementResult[];
  mandatory_warnings: string[];
  feedback: string;
}

export interface PrepareInterviewResponse {
  session_id: string;
  candidate_id: string;
  status: "interview_ready";
}

export interface InterviewQuestion {
  question_id: string;
  text: string;
}

export interface InterviewState {
  session_id: string;
  candidate_id: string | null;
  status: WorkflowStatus;
  current_question: InterviewQuestion | null;
  question_number: number | null;
  total_questions: number;
  remaining_seconds: number;
  deadline_at: string | null;
}

export interface TranscriptEntry {
  question_id: string;
  question: string;
  answer: string | null;
  skipped: boolean;
}

export interface AnswerEvaluation {
  question_id: string;
  score: number;
  justification: string;
  strengths: string[];
  missing_elements: string[];
}

export interface CandidateReport {
  assessment: CandidateAssessment;
  session_id: string | null;
  transcript: TranscriptEntry[];
  answer_evaluations: AnswerEvaluation[];
  interview_score: number | null;
  technical_strengths: string[];
  technical_weaknesses: string[];
  status: WorkflowStatus;
}

export interface CompareResponse {
  job_id: string;
  profile_version: number;
  reports: CandidateReport[];
}

export interface CandidateRecord {
  assessment: CandidateAssessment;
  status: WorkflowStatus;
  sessionId: string | null;
  report: CandidateReport | null;
  lastError: string | null;
}
