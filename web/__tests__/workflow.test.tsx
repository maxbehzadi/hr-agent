import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppProvider } from "@/components/app-provider";
import JobDescriptionPage from "@/app/job-description/page";
import CandidatesPage from "@/app/candidates/page";
import InterviewPage from "@/app/interview/page";
import ResultsPage from "@/app/results/page";
import type {
  CandidateAssessment,
  CandidateReport,
  InterviewState,
  JobProfile,
} from "@/lib/types";
import { api, ApiError } from "@/services/api";

let mockSearchParams = new URLSearchParams();

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useSearchParams: () => mockSearchParams,
}));

vi.mock("@/services/api", async () => {
  const actual = await vi.importActual<typeof import("@/services/api")>("@/services/api");
  return {
    ...actual,
    api: {
      health: vi.fn(),
      analyzeJob: vi.fn(),
      normalizeWeights: vi.fn(),
      approveJob: vi.fn(),
      getJob: vi.fn(),
      assessCandidate: vi.fn(),
      getCandidate: vi.fn(),
      prepareInterview: vi.fn(),
      startInterview: vi.fn(),
      getInterviewState: vi.fn(),
      submitAnswer: vi.fn(),
      skipQuestion: vi.fn(),
      evaluateInterview: vi.fn(),
      getCandidateReport: vi.fn(),
      compareReports: vi.fn(),
    },
  };
});

const draftJob: JobProfile = {
  job_id: "job-101",
  version: 1,
  job_title: "Python Developer",
  requirements: [
    {
      requirement_id: "req-python",
      original_text: "At least 3 years of Python experience",
      skill_name: "Python",
      required_experience_years: 3,
      priority: "mandatory",
      proposed_weight: 60,
      supporting_evidence: "At least 3 years of Python experience",
    },
    {
      requirement_id: "req-fastapi",
      original_text: "Experience with FastAPI",
      skill_name: "FastAPI",
      required_experience_years: null,
      priority: "preferred",
      proposed_weight: 40,
      supporting_evidence: "Experience with FastAPI",
    },
  ],
  approval_status: "draft",
  created_at: "2026-12-30T00:00:00Z",
  approved_at: null,
};

const approvedJob: JobProfile = {
  ...draftJob,
  approval_status: "approved",
  approved_at: "2026-12-30T00:05:00Z",
};

const eligibleAssessment: CandidateAssessment = {
  candidate_id: "cand-alex",
  candidate_name: "Alex Morgan (Synthetic)",
  synthetic: true,
  job_id: "job-101",
  profile_version: 1,
  ats_score: 80,
  status: "interview_eligible",
  requirements: [
    {
      requirement_id: "req-python",
      status: "matched",
      evidence: "4 years of Python development",
      explanation: "Direct Python evidence found.",
    },
    {
      requirement_id: "req-fastapi",
      status: "partial",
      evidence: "Built APIs with Flask",
      explanation: "Related web framework found.",
    },
  ],
  mandatory_warnings: [],
  feedback: "ATS score 80% exceeds 60%. Eligible for interview.",
};

const rejectedAssessment: CandidateAssessment = {
  candidate_id: "cand-casey",
  candidate_name: "Casey Patel (Synthetic)",
  synthetic: true,
  job_id: "job-101",
  profile_version: 1,
  ats_score: 20,
  status: "resume_rejected",
  requirements: [
    {
      requirement_id: "req-python",
      status: "no_evidence",
      evidence: null,
      explanation: "No Python experience listed.",
    },
    {
      requirement_id: "req-fastapi",
      status: "no_evidence",
      evidence: null,
      explanation: "No FastAPI experience listed.",
    },
  ],
  mandatory_warnings: ["Mandatory requirement not fully matched: Python (no_evidence)."],
  feedback: "ATS score 20% did not exceed the 60% threshold.",
};

const evaluatedReport: CandidateReport = {
  assessment: eligibleAssessment,
  session_id: "sess-1",
  transcript: [
    { question_id: "q1", question: "Explain Python decisions.", answer: "Used modular services.", skipped: false },
    { question_id: "q2", question: "Explain API validation.", answer: "Used Pydantic schemas.", skipped: false },
    { question_id: "q3", question: "Explain testing.", answer: "Wrote pytest unit tests.", skipped: false },
    { question_id: "q4", question: "Explain error handling.", answer: "Typed exceptions.", skipped: false },
    { question_id: "q5", question: "Explain deployment.", answer: null, skipped: true },
  ],
  answer_evaluations: [
    { question_id: "q1", score: 3, justification: "Practical architecture explanation.", strengths: ["Clear modularity"], missing_elements: ["Testing details"] },
    { question_id: "q2", score: 4, justification: "Strong schema validation.", strengths: ["Validation"], missing_elements: [] },
    { question_id: "q3", score: 3, justification: "Solid unit test strategy.", strengths: ["Testing"], missing_elements: ["Edge cases"] },
    { question_id: "q4", score: 2, justification: "Basic error handling.", strengths: [], missing_elements: ["Retry strategy"] },
    { question_id: "q5", score: 0, justification: "Unanswered.", strengths: [], missing_elements: ["No answer supplied"] },
  ],
  interview_score: 60,
  technical_strengths: ["Clear modularity", "Validation", "Testing"],
  technical_weaknesses: ["Testing details", "Edge cases", "Retry strategy", "No answer supplied"],
  status: "evaluated",
};

function seedSession(data: {
  jobProfile?: JobProfile | null;
  jobSourceText?: string;
  candidates?: Array<{
    assessment: CandidateAssessment;
    status: string;
    sessionId: string | null;
    report: CandidateReport | null;
    lastError: string | null;
  }>;
}) {
  window.sessionStorage.setItem(
    "hr-interview-agent-workflow-v2",
    JSON.stringify({
      jobProfile: data.jobProfile ?? null,
      jobSourceText: data.jobSourceText ?? "",
      candidates: data.candidates ?? [],
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockSearchParams = new URLSearchParams();
  vi.mocked(api.health).mockResolvedValue({
    status: "ok",
    mode: "mock",
    backend_available: true,
  });
});

describe("JobDescriptionPage", () => {
  it("supports text and PDF selection and validates total weight equals 100 before approval", async () => {
    const user = userEvent.setup();
    vi.mocked(api.analyzeJob).mockResolvedValue(draftJob);
    vi.mocked(api.approveJob).mockResolvedValue(approvedJob);

    render(
      <AppProvider>
        <JobDescriptionPage />
      </AppProvider>,
    );

    // Switch to PDF input and back to text
    await user.click(screen.getByRole("radio", { name: /upload pdf/i }));
    expect(screen.getByLabelText(/upload pdf or utf-8 txt file/i)).toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: /paste text/i }));
    await user.click(screen.getByRole("button", { name: /load synthetic sample/i }));
    await user.click(screen.getByRole("button", { name: /analyze job description/i }));

    expect(await screen.findByText("Python Developer")).toBeInTheDocument();
    expect(screen.getByTestId("total-weight")).toHaveTextContent("100.00");
    const approveBtn = screen.getByRole("button", { name: /approve job profile/i });
    expect(approveBtn).toBeEnabled();

    // Change weight to break total == 100
    const pythonWeight = screen.getByLabelText(/weight \(python\)/i);
    await user.clear(pythonWeight);
    await user.type(pythonWeight, "50");
    expect(screen.getByTestId("total-weight")).toHaveTextContent("90.00");
    expect(approveBtn).toBeDisabled();

    // Test Normalize weights button delegates to backend
    vi.mocked(api.normalizeWeights).mockResolvedValue({
      normalized_weights: { "req-python": 55.56, "req-fastapi": 44.44 },
      total: 100,
    });
    await user.click(screen.getByRole("button", { name: /normalize weights/i }));
    await waitFor(() => {
      expect(api.normalizeWeights).toHaveBeenCalledWith({
        "req-python": 50,
        "req-fastapi": 40,
      });
    });
    expect(screen.getByTestId("total-weight")).toHaveTextContent("100.00");
    expect(approveBtn).toBeEnabled();

    // Restore weight to 60, add a missing requirement, remove it, and approve
    await user.clear(pythonWeight);
    await user.type(pythonWeight, "60");
    await user.clear(screen.getByLabelText(/weight \(fastapi\)/i));
    await user.type(screen.getByLabelText(/weight \(fastapi\)/i), "40");
    await user.type(screen.getByLabelText(/new skill name/i), "Docker");
    await user.type(screen.getByLabelText(/new supporting evidence/i), "Docker containers");
    await user.click(screen.getByRole("button", { name: /^add$/i }));
    expect(screen.getByTestId("total-weight")).toHaveTextContent("110.00");
    expect(approveBtn).toBeDisabled();
    await user.click(screen.getByRole("button", { name: /remove docker/i }));
    expect(screen.getByTestId("total-weight")).toHaveTextContent("100.00");
    expect(approveBtn).toBeEnabled();
    await user.click(approveBtn);

    expect(await screen.findByText(/approved and ready for screening/i)).toBeInTheDocument();
  });
});

describe("CandidatesPage", () => {
  it("displays compact ATS summary with only gaps and auto-prepares interview for eligible candidates", async () => {
    const user = userEvent.setup();
    seedSession({ jobProfile: approvedJob });
    vi.mocked(api.assessCandidate).mockResolvedValue(eligibleAssessment);
    vi.mocked(api.prepareInterview).mockResolvedValue({
      session_id: "sess-alex",
      candidate_id: "cand-alex",
      status: "interview_ready",
    });

    render(
      <AppProvider>
        <CandidatesPage />
      </AppProvider>,
    );

    await user.click(screen.getByRole("button", { name: /load eligible sample/i }));
    await user.click(screen.getByRole("button", { name: /assess resume/i }));

    expect(await screen.findByTestId("candidate-ats-score")).toHaveTextContent("80%");
    expect(screen.getByTestId("candidate-main-status")).toHaveTextContent("Matched");
    // Only partial/missing skills shown; matched evidence and weights hidden from default view
    expect(screen.getByTestId("candidate-skill-gaps")).toHaveTextContent("FastAPI");
    expect(screen.queryByText(/4 years of Python development/)).toBeNull();
    expect(screen.queryByText(/weight 60/i)).toBeNull();

    await waitFor(() => {
      expect(api.prepareInterview).toHaveBeenCalledWith(
        expect.objectContaining({ candidateId: "cand-alex" }),
      );
    });
    expect(await screen.findByRole("link", { name: /open interview/i })).toBeInTheDocument();
  });

  it("shows 'No evidence gaps identified.' when every requirement is matched and supports candidate selector", async () => {
    const user = userEvent.setup();
    const fullMatch: CandidateAssessment = {
      ...eligibleAssessment,
      candidate_id: "cand-full",
      candidate_name: "Taylor Full (Synthetic)",
      ats_score: 100,
      requirements: eligibleAssessment.requirements.map((r) => ({ ...r, status: "matched" })),
    };
    seedSession({
      jobProfile: approvedJob,
      candidates: [
        { assessment: fullMatch, status: "interview_ready", sessionId: "s-full", report: null, lastError: null },
        { assessment: rejectedAssessment, status: "resume_rejected", sessionId: null, report: null, lastError: null },
      ],
    });

    render(
      <AppProvider>
        <CandidatesPage />
      </AppProvider>,
    );

    expect(await screen.findByTestId("no-evidence-gaps")).toHaveTextContent("No evidence gaps identified.");
    const selector = screen.getByRole("combobox", { name: /select assessed candidate/i });
    await user.selectOptions(selector, "cand-casey");
    expect(screen.getByTestId("candidate-main-status")).toHaveTextContent("Rejected");
  });

  it("shows Resume Rejected with educational label on rejection and error alert on backend failure", async () => {
    const user = userEvent.setup();
    seedSession({ jobProfile: approvedJob });
    vi.mocked(api.assessCandidate)
      .mockResolvedValueOnce(rejectedAssessment)
      .mockRejectedValueOnce(new ApiError(502, "model_output_error", "Model returned invalid JSON."));

    render(
      <AppProvider>
        <CandidatesPage />
      </AppProvider>,
    );

    await user.click(screen.getByRole("button", { name: /load rejection sample/i }));
    await user.click(screen.getByRole("button", { name: /assess resume/i }));

    expect(await screen.findByText("Resume Rejected")).toBeInTheDocument();
    expect(screen.getByTestId("candidate-main-status")).toHaveTextContent("Rejected");
    expect(screen.getAllByText(/educational simulation/i).length).toBeGreaterThan(0);

    // Now test infrastructure error — must show error alert, not another rejection
    await user.type(screen.getByLabelText(/synthetic candidate name/i), "Error Test (Synthetic)");
    await user.type(screen.getByLabelText(/resume text/i), "Some valid synthetic text");
    await user.click(screen.getByRole("button", { name: /assess resume/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/model returned invalid json/i);
  });
});

describe("InterviewPage", () => {
  it("starts countdown only on explicit start, progresses through questions, and evaluates on completion", async () => {
    const user = userEvent.setup();
    seedSession({
      jobProfile: approvedJob,
      candidates: [
        {
          assessment: eligibleAssessment,
          status: "interview_ready",
          sessionId: "sess-1",
          report: null,
          lastError: null,
        },
      ],
    });

    const readyState: InterviewState = {
      session_id: "sess-1",
      candidate_id: "cand-alex",
      status: "interview_ready",
      current_question: null,
      question_number: null,
      total_questions: 5,
      remaining_seconds: 0, // matches real src/interview.py standby return value
      deadline_at: null,
    };
    const q1State: InterviewState = {
      session_id: "sess-1",
      candidate_id: "cand-alex",
      status: "interview_in_progress",
      current_question: { question_id: "q1", text: "First technical question?" },
      question_number: 1,
      total_questions: 5,
      remaining_seconds: 299,
      deadline_at: null,
    };
    const completedState: InterviewState = {
      session_id: "sess-1",
      candidate_id: "cand-alex",
      status: "interview_completed",
      current_question: null,
      question_number: null,
      total_questions: 5,
      remaining_seconds: 180,
      deadline_at: null,
    };

    vi.mocked(api.getInterviewState).mockResolvedValue(readyState);
    vi.mocked(api.startInterview).mockResolvedValue(q1State);
    vi.mocked(api.submitAnswer).mockResolvedValue(completedState);
    vi.mocked(api.evaluateInterview).mockResolvedValue(evaluatedReport);

    render(
      <AppProvider>
        <InterviewPage />
      </AppProvider>,
    );

    expect(await screen.findByRole("button", { name: /start interview/i })).toBeInTheDocument();
    expect(screen.getByTestId("countdown-timer")).toHaveTextContent("05:00");

    await user.click(screen.getByRole("button", { name: /start interview/i }));
    expect(await screen.findByTestId("question-progress")).toHaveTextContent("Question 1 of 5");
    expect(screen.getByTestId("current-question")).toHaveTextContent("First technical question?");

    await user.type(screen.getByLabelText(/your answer/i), "Detailed answer with validation and tests.");
    await user.click(screen.getByRole("button", { name: /submit answer/i }));

    await waitFor(() => {
      expect(api.evaluateInterview).toHaveBeenCalledWith("sess-1");
    });
    expect(await screen.findByText(/evaluation complete/i)).toBeInTheDocument();
    expect(screen.getByTestId("interview-final-score")).toHaveTextContent("60%");
    expect(screen.getByTestId("interview-total-points")).toHaveTextContent("Total: 12/20");
    const scoresList = screen.getByTestId("interview-question-scores");
    expect(scoresList).toHaveTextContent("Question 1");
    expect(scoresList).toHaveTextContent("Question 5");
    expect(scoresList).toHaveTextContent("3/4");
    expect(scoresList).toHaveTextContent("0/4");
    expect(screen.queryByText(/Practical architecture explanation/i)).toBeNull();
    expect(screen.getByRole("link", { name: /view final report/i })).toBeInTheDocument();
  });
});

describe("ResultsPage", () => {
  it("renders compact executive summary, collapsed details, and 4-column comparison table", async () => {
    const user = userEvent.setup();
    seedSession({
      jobProfile: approvedJob,
      candidates: [
        {
          assessment: eligibleAssessment,
          status: "evaluated",
          sessionId: "sess-1",
          report: evaluatedReport,
          lastError: null,
        },
        {
          assessment: rejectedAssessment,
          status: "resume_rejected",
          sessionId: null,
          report: null,
          lastError: null,
        },
      ],
    });
    vi.mocked(api.compareReports).mockResolvedValue({
      job_id: "job-101",
      profile_version: 1,
      reports: [evaluatedReport],
    });

    render(
      <AppProvider>
        <ResultsPage />
      </AppProvider>,
    );

    expect(await screen.findByTestId("report-ats-score")).toHaveTextContent("80%");
    expect(screen.getByTestId("report-interview-score")).toHaveTextContent("60%");
    expect(screen.getByTestId("report-skill-gaps")).toHaveTextContent("FastAPI");
    expect(screen.getByTestId("report-improvement-areas")).toHaveTextContent("Testing details");
    expect(screen.getByTestId("report-improvement-areas")).toHaveTextContent("1 interview question unanswered.");

    // Detailed backend record starts collapsed by default
    const detailsEl = screen.getByText(/view detailed backend record/i).closest("details");
    expect(detailsEl).not.toHaveAttribute("open");
    await user.click(screen.getByText(/view detailed backend record/i));
    expect(detailsEl).toHaveAttribute("open");

    const table = screen.getByRole("table");
    expect(table).toBeInTheDocument();
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
      "Candidate",
      "ATS Score",
      "Interview Score",
      "Status",
    ]);
    expect(await screen.findByRole("rowheader", { name: /alex morgan/i })).toBeInTheDocument();
    expect(screen.getByRole("rowheader", { name: /casey patel/i })).toBeInTheDocument();
    expect(table).toHaveTextContent("—");
  });
});

it("renders untrusted feedback as text rather than executable HTML", async () => {
  const user = userEvent.setup();
  vi.mocked(api.analyzeJob).mockRejectedValue(new ApiError(400, "invalid_input", '<img src=x onerror="window.__xss=1">'));
  const {container} = render(<AppProvider><JobDescriptionPage /></AppProvider>);
  await user.type(screen.getByLabelText(/job description text/i), "Synthetic Python role");
  await user.click(screen.getByRole("button", {name: /analyze job description/i}));
  await screen.findByText('<img src=x onerror="window.__xss=1">');
  expect(container.querySelector('img[onerror]')).toBeNull();
});

it("clears private persisted workflow content by default", async () => {
  process.env.NEXT_PUBLIC_PERSIST_SYNTHETIC_STATE = "false";
  seedSession({jobProfile: approvedJob, jobSourceText: "PRIVATE-DOCUMENT"});
  const view = render(<AppProvider><JobDescriptionPage /></AppProvider>);
  await waitFor(() => expect(window.sessionStorage.getItem("hr-interview-agent-workflow-v2")).toBeNull());
  expect(screen.queryByText("PRIVATE-DOCUMENT")).toBeNull();
  view.unmount();
  process.env.NEXT_PUBLIC_PERSIST_SYNTHETIC_STATE = "true";
});
