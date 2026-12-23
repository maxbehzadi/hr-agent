export type RequirementPriority = "mandatory" | "preferred" | "unspecified";
export type EvidenceStatus = "matched" | "partial" | "no_evidence";
export type InterviewStatus = "pending" | "in_progress" | "completed";

export interface Requirement {
  id: string;
  text: string;
  priority: RequirementPriority;
}

export interface Evidence {
  requirementId: string;
  status: EvidenceStatus;
  detail: string;
}

export interface Message {
  id: string;
  role: "agent" | "candidate";
  content: string;
}

export interface Candidate {
  id: string;
  name: string;
  headline: string;
  resume: string;
  resumeScore: number | null;
  interviewScore: number | null;
  interviewStatus: InterviewStatus;
  evidence: Evidence[];
  strengths: string[];
  improvements: string[];
  messages: Message[];
}

export interface Job {
  title: string;
  description: string;
  requirements: Requirement[];
}

export interface AppData {
  job: Job;
  candidates: Candidate[];
}
