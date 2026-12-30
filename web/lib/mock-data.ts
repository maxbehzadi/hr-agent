/** Synthetic sample texts for convenience buttons and the manual EVAL-001 log. */

export const sampleJobDescription = `Position: Python Developer

Requirements:
- Required: At least 3 years of Python experience
- Required: Experience with FastAPI
- Required: Knowledge of PostgreSQL
- Required: Experience with REST APIs
- Preferred: Basic knowledge of Docker
- Preferred: Experience with unit testing`;

export const sampleStrongResume = {
  name: "Alex Morgan (Synthetic)",
  text: `Candidate: Alex Morgan

Professional Experience:
- 4 years of Python development building backend APIs
- 2 years of FastAPI experience in production services
- Experience with PostgreSQL schema design and query tuning
- Developed REST APIs with validation and clear error responses
- Basic Docker knowledge for local development containers
- Experience with unit testing using Pytest`,
};

export const sampleWeakResume = {
  name: "Casey Patel (Synthetic)",
  text: `Candidate: Casey Patel

Professional Experience:
- 1 year of HTML, CSS, and static marketing site updates
- Coordinated content schedules and copywriting reviews
- Created spreadsheets and presentation decks for weekly team meetings`,
};

export const evalRecord = {
  id: "EVAL-001",
  name: "Response Repetition and Completeness",
  category: "Resume assessment",
  type: "Manual evaluation",
  expected: "Analyze Python, FastAPI, PostgreSQL, REST APIs, Docker, and unit testing exactly once each.",
  before: {
    model: "Qwen3.5 9B",
    status: "FAIL" as const,
    result: "Repetitive generation; incomplete assessment.",
    evidence:
      "At least 3 years of Python experience\nAt least 3 years of Python experience\nAt least 3 years of Python experience\n…remaining requirements omitted",
  },
  after: {
    model: "Gemma 4 2B",
    status: "PASS" as const,
    result: "All six requirements covered; repetition and completeness passed.",
    evidence:
      "Python | matched\nFastAPI | matched\nPostgreSQL | matched\nREST APIs | matched\nDocker | matched\nUnit testing | matched",
  },
  action: "Changed model to Gemma 4 2B and set reasoning budget to 300 tokens.",
};
