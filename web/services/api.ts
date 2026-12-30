import type {
  ApiErrorPayload,
  CandidateAssessment,
  CandidateReport,
  CompareResponse,
  ExecutionSnapshot,
  HealthStatus,
  InterviewState,
  JobProfile,
  PrepareInterviewResponse,
  RequirementPriority,
} from "@/lib/types";

const DEFAULT_API_BASE_URL = "http://127.0.0.1:8000";

export function getApiBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_BASE_URL?.trim();
  const base = configured || DEFAULT_API_BASE_URL;
  return base.replace(/\/+$/, "");
}

export function createExecutionRunId(): string {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().replace(/-/g, "").slice(0, 10)
      : Math.random().toString(36).slice(2, 12);
  return `RUN-${rand}`;
}

export function getExecutionEventsUrl(params?: { runId?: string; since?: string }): string {
  const search = new URLSearchParams();
  if (params?.runId) search.set("run_id", params.runId);
  if (params?.since) search.set("since", params.since);
  const query = search.toString();
  return `${getApiBaseUrl()}/api/execution/events${query ? `?${query}` : ""}`;
}

export class ApiError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const url = `${getApiBaseUrl()}${path}`;
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers: {
        Accept: "application/json",
        ...(init?.headers ?? {}),
      },
      cache: "no-store",
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Network error";
    throw new ApiError(
      0,
      "network_error",
      `Could not reach the FastAPI server at ${getApiBaseUrl()} (${detail}). Verify the backend is running.`,
    );
  }

  let payload: unknown = null;
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
  } else {
    const raw = await response.text().catch(() => "");
    if (raw) payload = { status: "error", code: "http_error", message: raw };
  }

  if (!response.ok) {
    const err = payload as Partial<ApiErrorPayload> & { detail?: string } | null;
    const code = typeof err?.code === "string" ? err.code : `http_${response.status}`;
    const message =
      typeof err?.message === "string" && err.message.trim()
        ? err.message
        : typeof err?.detail === "string" && err.detail.trim()
          ? err.detail
          : `Request failed with HTTP ${response.status}.`;
    throw new ApiError(response.status, code, message);
  }

  return payload as T;
}

export const api = {
  health(): Promise<HealthStatus> {
    return requestJson<HealthStatus>("/api/health");
  },

  getLatestExecution(runId?: string): Promise<ExecutionSnapshot> {
    const query = runId ? `?run_id=${encodeURIComponent(runId)}` : "";
    return requestJson<ExecutionSnapshot>(`/api/execution/latest${query}`);
  },

  analyzeJob(input: { text?: string; file?: File | null; runId?: string }): Promise<JobProfile> {
    const form = new FormData();
    if (input.file) {
      form.append("file", input.file);
    } else if (typeof input.text === "string") {
      form.append("text", input.text);
    }
    return requestJson<JobProfile>("/api/jobs/analyze", {
      method: "POST",
      body: form,
      headers: input.runId ? { "X-Execution-Run-Id": input.runId } : undefined,
    });
  },

  normalizeWeights(
    weights: Record<string, number>,
  ): Promise<{ normalized_weights: Record<string, number>; total: number }> {
    return requestJson<{ normalized_weights: Record<string, number>; total: number }>(
      "/api/jobs/normalize-weights",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ weights }),
      },
    );
  },

  approveJob(
    jobId: string,
    payload: {
      reviewed_weights: Record<string, number>;
      reviewed_priorities: Record<string, RequirementPriority>;
      requirements?: JobProfile["requirements"];
    },
  ): Promise<JobProfile> {
    return requestJson<JobProfile>(`/api/jobs/${encodeURIComponent(jobId)}/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  getJob(jobId: string, version?: number): Promise<JobProfile> {
    const query = typeof version === "number" ? `?version=${encodeURIComponent(String(version))}` : "";
    return requestJson<JobProfile>(`/api/jobs/${encodeURIComponent(jobId)}${query}`);
  },

  assessCandidate(input: {
    jobId: string;
    profileVersion: number;
    candidateName: string;
    synthetic: boolean;
    text?: string;
    file?: File | null;
    runId?: string;
  }): Promise<CandidateAssessment> {
    const form = new FormData();
    form.append("job_id", input.jobId);
    form.append("profile_version", String(input.profileVersion));
    form.append("candidate_name", input.candidateName);
    form.append("synthetic", String(input.synthetic));
    if (input.file) {
      form.append("file", input.file);
    } else if (typeof input.text === "string") {
      form.append("text", input.text);
    }
    return requestJson<CandidateAssessment>("/api/candidates/assess", {
      method: "POST",
      body: form,
      headers: input.runId ? { "X-Execution-Run-Id": input.runId } : undefined,
    });
  },

  getCandidate(candidateId: string): Promise<CandidateAssessment> {
    return requestJson<CandidateAssessment>(`/api/candidates/${encodeURIComponent(candidateId)}`);
  },

  prepareInterview(input: {
    candidateId: string;
    jobId?: string;
    profileVersion?: number;
    jobDescription?: string;
    runId?: string;
  }): Promise<PrepareInterviewResponse> {
    return requestJson<PrepareInterviewResponse>("/api/interviews/prepare", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(input.runId ? { "X-Execution-Run-Id": input.runId } : {}),
      },
      body: JSON.stringify({
        candidate_id: input.candidateId,
        job_id: input.jobId,
        profile_version: input.profileVersion,
        job_description: input.jobDescription,
      }),
    });
  },

  startInterview(sessionId: string): Promise<InterviewState> {
    return requestJson<InterviewState>("/api/interviews/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session_id: sessionId }),
    });
  },

  getInterviewState(sessionId: string): Promise<InterviewState> {
    return requestJson<InterviewState>(`/api/interviews/${encodeURIComponent(sessionId)}`);
  },

  submitAnswer(sessionId: string, questionId: string, answer: string): Promise<InterviewState> {
    return requestJson<InterviewState>(`/api/interviews/${encodeURIComponent(sessionId)}/answer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question_id: questionId, answer }),
    });
  },

  skipQuestion(sessionId: string, questionId: string): Promise<InterviewState> {
    return requestJson<InterviewState>(`/api/interviews/${encodeURIComponent(sessionId)}/skip`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question_id: questionId }),
    });
  },

  evaluateInterview(sessionId: string, runId?: string): Promise<CandidateReport> {
    return requestJson<CandidateReport>(`/api/interviews/${encodeURIComponent(sessionId)}/evaluate`, {
      method: "POST",
      headers: runId ? { "X-Execution-Run-Id": runId } : undefined,
    });
  },

  getCandidateReport(candidateId: string): Promise<CandidateReport> {
    return requestJson<CandidateReport>(`/api/candidates/${encodeURIComponent(candidateId)}/report`);
  },

  compareReports(candidateIds: string[]): Promise<CompareResponse> {
    return requestJson<CompareResponse>("/api/reports/compare", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ candidate_ids: candidateIds }),
    });
  },
};
