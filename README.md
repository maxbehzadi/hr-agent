# HR Agent

A hiring assistant for small teams to screen résumés against job requirements, prepare interview questions, and review candidate answers in one place.

HR Agent is a local decision-support prototype. Use fictional candidates and answers only; the hiring team remains responsible for every decision. It has no authentication and is not ready for public hosting or real candidate data. See the [security policy and release blocker](SECURITY.md).

![HR Agent’s reports interface showing a fictional candidate, separate résumé and interview scores, and a comparison table in clearly labeled mock mode](docs/assets/hr-agent-demo.png)

*Real interface from the UI development branch, entirely fictional data. This screenshot uses deterministic mock responses; its scores are not evidence of model accuracy.*

## Hiring workflow

1. **Define the role.** The hiring manager provides a job description as text or a supported document. The agent extracts requirements and source evidence. The manager reviews priorities and weights before approving a version of the role profile.
2. **Screen résumés.** Add fictional résumés one at a time against the approved profile. The agent highlights relevant evidence, partial matches, and missing evidence for each requirement. Application code calculates a weighted résumé match score; missing evidence does not establish a lack of ability.
3. **Prepare questions.** For candidates whose simulated match score is above 60%, the agent prepares five role-based questions informed by résumé evidence and gaps. Shared role tasks provide a common basis for candidates assessed against the same profile version.
4. **Record the interview.** The hiring manager conducts the interview and types the candidate’s answers into the interface. The agent supplies questions and records submitted text; it does not contact or interview the candidate directly. The current prototype presents questions sequentially within a five-minute session and allows questions to be skipped.
5. **Review the evaluation.** The agent evaluates submitted answers against a rubric and provides justifications, strengths, and improvement areas. Reports keep résumé and interview scores separate. The manager can compare completed evaluations for the same approved role version; the hiring team makes the final decision outside the app.

The prototype’s eligibility and rejection labels describe its simulated workflow, not hiring recommendations. Model judgments can be wrong or biased. Review the underlying evidence and answers rather than treating a score as a decision.

## Code Structure

- [web/](web/) contains the Next.js interface for role review, résumé assessment, interview entry, and reports.
- [api/](api/) connects the interface to the workflow service and provides an explicit mock adapter for fictional demonstrations.
- [src/](src/) contains job analysis, document parsing, evidence validation, scoring, interview state, and report generation.
- [tests/](tests/) and [web/__tests__/](web/__tests__/) contain automated checks; [evals/](evals/) holds synthetic model evaluation cases and saved results.

## Architecture

The browser sends job descriptions, résumés, and typed answers through FastAPI to the Python backend. A configured model proposes structured requirements, evidence assessments, questions, and answer evaluations. Application code validates those outputs, checks cited résumé excerpts, calculates scores, and enforces workflow transitions. Invalid output produces an error rather than a fabricated assessment. The execution view shows stages and retries.

Documents are parsed from text or uploaded bytes; uploaded filenames are not used to open server paths. Text-based PDFs are supported, with size and processing limits; scanned PDFs require OCR that is not implemented. The model has no shell or arbitrary file-reading tool. Supplied text reaches the configured model provider, whose logging and retention require separate review. Profiles, shared tasks, completed transcripts, and reports can persist locally; active sessions and the default browser workspace depend on memory. See the [API contract](docs/API_CONTRACT.md) and [security policy](SECURITY.md) for boundaries and storage details.

## Evaluation

**Candidate-answer evaluation** is part of the product workflow: the model assigns rubric scores from 0 to 4, while application code calculates the separate interview percentage. Skipped or unanswered questions receive zero under this prototype’s rubric. These assessments require human review.

**Testing the agent** is a separate activity. Existing backend, API, and acceptance tests cover profile approval, weighted scoring, evidence validation, document limits, interview timing and state, report comparison, and error handling. Frontend tests cover workflow and report presentation. Mock browser checks exercise the interface with deterministic responses; they do not establish live model quality.

The [evaluation notes](evals/EVAL_LOG.md) and saved synthetic model runs examine extraction, structured output, source evidence, and selected prompt-injection cases. They include failures and blocked runs. They do not establish unbiased hiring performance, production reliability, or suitability for real hiring decisions.
