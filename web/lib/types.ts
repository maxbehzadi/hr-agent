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

export type ExecutionWorkflow =
  | "job_analysis"
  | "resume_assessment"
  | "interview_preparation"
  | "interview_evaluation";

export type ExecutionEventType =
  | "workflow_started"
  | "step_started"
  | "step_completed"
  | "llm_call_started"
  | "llm_call_completed"
  | "tool_call_started"
  | "tool_call_completed"
  | "function_started"
  | "function_completed"
  | "validation_failed"
  | "retry_started"
  | "workflow_completed"
  | "workflow_failed";

export type ExecutionOperationType =
  | "workflow"
  | "step"
  | "llm_call"
  | "tool_call"
  | "function_execution"
  | "validation"
  | "retry";

export type ExecutionNodeStatus =
  | "idle"
  | "pending"
  | "running"
  | "completed"
  | "retrying"
  | "failed";

export interface ExecutionPipelineStage {
  id: string;
  label: string;
}

export interface ExecutionEvent {
  run_id: string;
  sequence: number;
  event_id: string;
  timestamp: string;
  event_type: ExecutionEventType;
  workflow: ExecutionWorkflow;
  step: string;
  step_label: string;
  operation: string;
  type: ExecutionOperationType;
  status: ExecutionNodeStatus;
  attempt: number;
  duration_ms: number | null;
  model: string | null;
  error_category: string | null;
  pipeline: ExecutionPipelineStage[] | null;
}

export interface ExecutionStepState {
  id: string;
  label: string;
  status: ExecutionNodeStatus;
  operation: string | null;
  type: ExecutionOperationType | null;
  attempt: number;
  callCount: number;
  durationMs: number | null;
  model: string | null;
  errorCategory: string | null;
}

export interface ExecutionRunState {
  runId: string;
  workflow: ExecutionWorkflow;
  status: ExecutionNodeStatus;
  steps: ExecutionStepState[];
  currentStepId: string | null;
  currentOperation: string | null;
  currentType: ExecutionOperationType | null;
  model: string | null;
  attempt: number;
  retryCount: number;
  errorCategory: string | null;
  startedAtMs: number;
  durationMs: number | null;
  lastSequence: number;
  seenEventIds: Record<string, true>;
}

export interface ExecutionSnapshot {
  active_run_id: string | null;
  latest_run_id: string | null;
  events: ExecutionEvent[];
}

export type ExecutionConnectionState =
  | "connecting"
  | "connected"
  | "reconnecting"
  | "disconnected";
