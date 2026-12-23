import type { AppData, Candidate, Requirement } from "./types";

export const initialRequirements: Requirement[] = [
  { id: "python", text: "At least 3 years of Python experience", priority: "mandatory" },
  { id: "fastapi", text: "Experience with FastAPI", priority: "mandatory" },
  { id: "postgresql", text: "Knowledge of PostgreSQL", priority: "mandatory" },
  { id: "rest", text: "Experience with REST APIs", priority: "mandatory" },
  { id: "docker", text: "Basic knowledge of Docker", priority: "mandatory" },
  { id: "testing", text: "Experience with unit testing", priority: "mandatory" },
];

export const mockQuestions = [
  "Tell me about a Python service you built. What were the main technical decisions?",
  "How would you structure a FastAPI endpoint that reads from PostgreSQL?",
  "How do you design a REST API response when a requested resource is missing?",
  "What would you include in a Docker setup for a small Python API?",
  "Describe a unit test you would write for a FastAPI endpoint.",
];

const candidates: Candidate[] = [
  {
    id: "alex", name: "Alex Morgan", headline: "Backend engineer · 4 years Python",
    resume: "Candidate: Alex Morgan\n\nProfessional Experience:\n- 4 years of Python development\n- 2 years of FastAPI experience\n- Experience with PostgreSQL\n- Developed REST APIs\n- Basic Docker knowledge\n- Experience with Pytest",
    resumeScore: 86, interviewScore: 82, interviewStatus: "completed",
    evidence: [
      { requirementId: "python", status: "matched", detail: "Resume states 4 years of Python development." },
      { requirementId: "fastapi", status: "matched", detail: "Resume states 2 years of FastAPI experience." },
      { requirementId: "postgresql", status: "matched", detail: "PostgreSQL experience is explicitly listed." },
      { requirementId: "rest", status: "matched", detail: "Developed REST APIs is explicitly listed." },
      { requirementId: "docker", status: "matched", detail: "Basic Docker knowledge is listed." },
      { requirementId: "testing", status: "matched", detail: "Pytest experience is listed." },
    ],
    strengths: ["Python service development", "FastAPI and REST API experience", "Testing with Pytest"],
    improvements: ["Describe production deployment experience in more detail"],
    messages: [
      { id: "alex-q1", role: "agent", content: mockQuestions[0] },
      { id: "alex-a1", role: "candidate", content: "I built a FastAPI service for internal reporting. I separated routes, service logic, and database access, then added Pytest coverage for the key endpoints." },
      { id: "alex-q2", role: "agent", content: mockQuestions[1] },
      { id: "alex-a2", role: "candidate", content: "I would validate input with Pydantic, use a database session dependency, handle missing records explicitly, and test the endpoint with a temporary database." },
    ],
  },
  {
    id: "sam", name: "Sam Rivera", headline: "API developer · 3 years Python",
    resume: "Candidate: Sam Rivera\n\nProfessional Experience:\n- 3 years building Python APIs\n- Flask and Django projects\n- PostgreSQL query optimization\n- REST API design\n- Containerized development environments",
    resumeScore: 72, interviewScore: null, interviewStatus: "pending",
    evidence: [
      { requirementId: "python", status: "matched", detail: "Resume states 3 years building Python APIs." },
      { requirementId: "fastapi", status: "partial", detail: "Flask and Django are related frameworks; FastAPI is not listed." },
      { requirementId: "postgresql", status: "matched", detail: "PostgreSQL query optimization is listed." },
      { requirementId: "rest", status: "matched", detail: "REST API design is listed." },
      { requirementId: "docker", status: "partial", detail: "Containerized environments are mentioned without naming Docker." },
      { requirementId: "testing", status: "no_evidence", detail: "No unit testing experience is stated in the resume." },
    ],
    strengths: ["Python APIs", "PostgreSQL query work"],
    improvements: ["Clarify FastAPI experience", "Provide unit testing examples"], messages: [],
  },
  {
    id: "taylor", name: "Taylor Chen", headline: "Software engineer · 2 years Python",
    resume: "Candidate: Taylor Chen\n\nProfessional Experience:\n- 2 years of Python scripting and services\n- Built REST endpoints with FastAPI\n- Unit tests with Pytest\n- SQLite projects",
    resumeScore: 61, interviewScore: null, interviewStatus: "pending",
    evidence: [
      { requirementId: "python", status: "partial", detail: "Resume states 2 years of Python; the role asks for 3." },
      { requirementId: "fastapi", status: "matched", detail: "Built REST endpoints with FastAPI." },
      { requirementId: "postgresql", status: "partial", detail: "SQLite is related database experience; PostgreSQL is not listed." },
      { requirementId: "rest", status: "matched", detail: "REST endpoints are explicitly listed." },
      { requirementId: "docker", status: "no_evidence", detail: "No Docker experience is stated in the resume." },
      { requirementId: "testing", status: "matched", detail: "Unit tests with Pytest are listed." },
    ],
    strengths: ["FastAPI endpoints", "Pytest unit tests"],
    improvements: ["Clarify PostgreSQL exposure", "Describe Docker experience if any"], messages: [],
  },
];

export const initialData: AppData = {
  job: {
    title: "Python Developer",
    description: "Position: Python Developer\n\nRequirements:\n- At least 3 years of Python experience\n- Experience with FastAPI\n- Knowledge of PostgreSQL\n- Experience with REST APIs\n- Basic knowledge of Docker\n- Experience with unit testing",
    requirements: initialRequirements,
  },
  candidates,
};

export const evalRecord = {
  id: "EVAL-001",
  name: "Response Repetition and Completeness",
  category: "Resume assessment",
  type: "Manual evaluation",
  expected: "Analyze Python, FastAPI, PostgreSQL, REST APIs, Docker, and unit testing exactly once each.",
  before: { model: "Qwen3.5 9B", status: "FAIL" as const, result: "Repetitive generation; incomplete assessment.", evidence: "At least 3 years of Python experience\nAt least 3 years of Python experience\nAt least 3 years of Python experience\n…remaining requirements omitted" },
  after: { model: "Gemma 4 2B", status: "PASS" as const, result: "All six requirements covered; repetition and completeness passed.", evidence: "Python | matched\nFastAPI | matched\nPostgreSQL | matched\nREST APIs | matched\nDocker | matched\nUnit testing | matched" },
  action: "Changed model to Gemma 4 2B and set reasoning budget to 300 tokens.",
};
