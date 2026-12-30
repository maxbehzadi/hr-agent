/**
 * Real end-to-end browser test against FastAPI (HR_AGENT_MOCK_MODE=false),
 * Python backend, and the configured LM Studio model.
 *
 * Covers:
 *  - Scenario 1: Successful synthetic candidate (text JD -> analyze -> approve -> resume -> ATS -> 5Q interview -> evaluate -> report)
 *  - Scenario 2: Simulated rejection (unrelated synthetic resume -> ATS <= 60% -> Resume Rejected, no interview)
 *  - Scenario 5: Candidate comparison (2nd evaluated synthetic candidate on same job profile -> comparison table)
 *  - Scenario 3: PDF support (synthetic JD PDF upload -> analyze -> approve -> synthetic resume PDF upload -> ATS assessment)
 *  - Scenario 4: UI error handling (empty input, corrupt PDF, invalid weight sum)
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

const API_URL = process.env.E2E_API_URL || "http://127.0.0.1:8000";
const WEB_URL = process.env.E2E_WEB_URL || "http://127.0.0.1:3000";
const CHROME_PATH = process.env.CHROME_PATH;
const LLM_TIMEOUT_MS = 300_000;

function buildPdfBytes(text) {
  const escaped = text.replaceAll("\\", "\\\\").replaceAll("(", "\\(").replaceAll(")", "\\)");
  const lines = escaped.split("\n").map((l) => l.trim()).filter(Boolean);
  const streamLines = ["BT", "/F1 11 Tf", "50 750 Td", "14 TL"];
  lines.forEach((line, idx) => {
    streamLines.push(idx === 0 ? `(${line}) Tj` : `T* (${line}) Tj`);
  });
  streamLines.push("ET");
  const stream = Buffer.from(streamLines.join("\n"), "latin1");
  const objs = [
    Buffer.from("1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n", "latin1"),
    Buffer.from("2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n", "latin1"),
    Buffer.from(
      "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj\n",
      "latin1",
    ),
    Buffer.from("4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n", "latin1"),
    Buffer.concat([
      Buffer.from(`5 0 obj << /Length ${stream.length} >> stream\n`, "latin1"),
      stream,
      Buffer.from("\nendstream endobj\n", "latin1"),
    ]),
  ];
  const chunks = [Buffer.from("%PDF-1.4\n", "latin1")];
  let offset = chunks[0].length;
  const offsets = [0];
  for (const obj of objs) {
    offsets.push(offset);
    chunks.push(obj);
    offset += obj.length;
  }
  const xrefPos = offset;
  let xref = `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  for (const off of offsets.slice(1)) {
    xref += `${String(off).padStart(10, "0")} 00000 n \n`;
  }
  xref += `trailer << /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  chunks.push(Buffer.from(xref, "latin1"));
  return Buffer.concat(chunks);
}

async function waitForUrl(url, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

async function normalizeWeightsTo100(page) {
  const weightInputs = page.locator('input[id^="weight-"]');
  const count = await weightInputs.count();
  assert.ok(count > 0, "Expected at least one requirement weight input");
  const totalText = await page.getByTestId("total-weight").innerText();
  const parsed = Number(totalText.split("/")[0].trim());
  if (parsed === 100) return;
  const base = Math.floor(100 / count);
  const rem = 100 - base * count;
  for (let i = 0; i < count; i += 1) {
    const val = String(base + (i < rem ? 1 : 0));
    await weightInputs.nth(i).fill(val);
  }
  const updatedText = await page.getByTestId("total-weight").innerText();
  assert.match(updatedText, /^100\b/, `Expected total weight 100, got: ${updatedText}`);
}

function buildSyntheticAnswer(questionText) {
  const q = questionText.toLowerCase();
  if (q.includes("list") || q.includes("tuple")) {
    return "Lists are mutable dynamic arrays suited for collections that change, while tuples are immutable sequences with lower memory overhead, safe for dictionary keys and fixed records. I validate inputs and write unit tests covering both cases.";
  }
  if (q.includes("csv") || q.includes("pandas")) {
    return "I load the CSV with pandas.read_csv specifying dtypes, inspect missing values and schema with info and isna, drop or impute nulls explicitly, deduplicate rows, validate ranges, and test the cleaning pipeline on edge-case fixtures.";
  }
  if (q.includes("request") || q.includes("api") || q.includes("http")) {
    return "I use requests.get with a timeout, call raise_for_status to handle HTTP errors, wrap network exceptions, validate the parsed JSON schema with Pydantic, log failures without secrets, and mock HTTP responses in unit tests.";
  }
  if (q.includes("oop") || q.includes("class") || q.includes("object")) {
    return "In Python, classes encapsulate state and behavior via __init__, methods, and composition. I model a service component with small typed classes, clear responsibilities, explicit error handling, and unit tests for state transitions.";
  }
  if (q.includes("virtual env") || q.includes("venv") || q.includes("dependency")) {
    return "Virtual environments isolate per-project Python interpreters and package versions, preventing dependency conflicts across projects and matching locked requirements in CI. I pin versions and verify clean installs with automated tests.";
  }
  if (q.includes("dict")) {
    return "Dictionaries provide O(1) average key-value lookup via hashing, ideal for indexed access, while lists preserve ordered sequences for iteration and slicing. I choose based on access patterns and verify edge cases with tests.";
  }
  if (q.includes("error") || q.includes("exception") || q.includes("validat")) {
    return "I validate inputs early using explicit schemas and type checks, catch specific exceptions rather than bare except, return clear actionable error messages without exposing internals, and test normal and failure paths with pytest.";
  }
  if (q.includes("test") || q.includes("pytest")) {
    return "I write isolated pytest unit tests covering normal behavior, boundary inputs, and failure modes using fixtures and mocks for external dependencies, keeping assertions focused and deterministic.";
  }
  return `To address "${questionText.slice(0, 60)}", I decompose the Python solution into clear, small functions, validate inputs and edge cases explicitly, handle errors cleanly, verify behavior with pytest unit tests, and weigh readability against performance trade-offs.`;
}
async function waitForOrAlert(page, targetLocator, label, timeoutMs = LLM_TIMEOUT_MS) {
  const alertLocator = page.locator('main [role="alert"]').first();
  const outcome = await Promise.race([
    targetLocator.waitFor({ timeout: timeoutMs }).then(() => "ok"),
    alertLocator.waitFor({ timeout: timeoutMs }).then(async () => {
      const msg = await alertLocator.innerText();
      return `alert:${msg}`;
    }),
  ]);
  if (outcome !== "ok") {
    throw new Error(`${label} showed error alert: ${outcome}`);
  }
}

async function runFiveQuestionInterview(page, candidateName) {
  const startBtn = page.getByRole("button", { name: /start interview/i });
  await startBtn.waitFor({ timeout: 30000 });
  const timerStandby = await page.getByTestId("countdown-timer").innerText();
  assert.equal(timerStandby.trim(), "05:00", "Expected 05:00 standby before starting interview");

  await startBtn.click();
  for (let i = 1; i <= 5; i += 1) {
    await page.getByText(`Question ${i} of 5`).waitFor({ timeout: 30000 });
    const qText = await page.getByTestId("current-question").innerText();
    console.log(`  [${candidateName}] Q${i}: ${qText.slice(0, 90)}${qText.length > 90 ? "..." : ""}`);
    await page.getByLabel(/your answer/i).fill(buildSyntheticAnswer(qText));
    await page.getByRole("button", { name: /submit answer/i }).click();
  }
  const doneLocator = page.getByText(/evaluation complete/i);
  const retryLocator = page.getByRole("button", { name: /retry evaluation/i });
  const firstOutcome = await Promise.race([
    doneLocator.waitFor({ timeout: LLM_TIMEOUT_MS }).then(() => "ok"),
    retryLocator.waitFor({ timeout: LLM_TIMEOUT_MS }).then(() => "retry"),
  ]);
  if (firstOutcome === "retry") {
    console.log(`  NOTE: [${candidateName}] evaluation returned 502; exercising UI Retry evaluation button once`);
    await retryLocator.click();
    await waitForOrAlert(page, doneLocator, `${candidateName} evaluation retry`);
  }
}

async function main() {
  console.log("=== HR Interview Agent LIVE E2E Browser Test (REAL LM Studio) ===");
  const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "..");
  const webRoot = path.join(repoRoot, "web");
  const spawned = [];

  const cleanup = () => {
    for (const child of spawned) {
      try {
        child.kill("SIGTERM");
      } catch {
        // ignore
      }
    }
  };
  process.on("exit", cleanup);

  let tmpDir = null;
  let browser = null;

  try {
    // 1. Start FastAPI in REAL mode (HR_AGENT_MOCK_MODE=false)
    if (!(await waitForUrl(`${API_URL}/api/health`, 1500))) {
      const pyBin = path.join(repoRoot, ".venv", "bin", "python");
      const apiProc = spawn(
        pyBin,
        ["-m", "uvicorn", "api.app:app", "--host", "127.0.0.1", "--port", "8000"],
        {
          cwd: repoRoot,
          env: { ...process.env, HR_AGENT_MOCK_MODE: "false" },
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      apiProc.stdout.on("data", (chunk) => {
        const line = chunk.toString().trim();
        if (line && (line.includes("/api/") || line.includes("ERROR") || line.includes("502") || line.includes("500"))) {
          console.log(`  [api] ${line}`);
        }
      });
      apiProc.stderr.on("data", (chunk) => {
        const line = chunk.toString().trim();
        if (line && (line.includes("HTTP/1.1") || line.includes("ERROR") || line.includes("Traceback"))) {
          console.log(`  [api] ${line}`);
        }
      });
      spawned.push(apiProc);
      const ready = await waitForUrl(`${API_URL}/api/health`, 20000);
      assert.equal(ready, true, "FastAPI real-mode server failed to start");
    }

    const health = await (await fetch(`${API_URL}/api/health`)).json();
    console.log("Health:", JSON.stringify(health));
    assert.equal(health.mode, "real", "Live E2E MUST run with mode='real'");
    assert.equal(health.backend_available, true, "Real backend must be available");

    // 2. Start Next.js production server if not already running
    if (!(await waitForUrl(WEB_URL, 1500))) {
      const webProc = spawn(
        "npx",
        ["next", "start", "-H", "127.0.0.1", "-p", "3000"],
        {
          cwd: webRoot,
          env: { ...process.env, NEXT_PUBLIC_API_BASE_URL: API_URL },
          stdio: "pipe",
        },
      );
      spawned.push(webProc);
      const ready = await waitForUrl(WEB_URL, 25000);
      assert.equal(ready, true, "Next.js server failed to start");
    }

    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hr-agent-live-e2e-"));
    const jdPdfPath = path.join(tmpDir, "synthetic-jd.pdf");
    const resumePdfPath = path.join(tmpDir, "synthetic-resume.pdf");
    const corruptPdfPath = path.join(tmpDir, "corrupt.pdf");
    fs.writeFileSync(jdPdfPath, buildPdfBytes("Position: Python Developer\nPython is required."));
    fs.writeFileSync(
      resumePdfPath,
      buildPdfBytes(
        "Candidate: Jordan PDF (Synthetic)\nI built Python services for three years with automated tests and input validation.",
      ),
    );
    fs.writeFileSync(corruptPdfPath, Buffer.from("%PDF-1.4-CORRUPT-DATA", "latin1"));

    browser = await chromium.launch({ ...(CHROME_PATH ? {executablePath: CHROME_PATH} : {channel: "chrome"}), headless: true });
    const context = await browser.newContext();
    const page = await context.newPage();

    // Verify header badge indicates Live backend (not Mock mode)
    await page.goto(`${WEB_URL}/`, { waitUntil: "networkidle" });
    await page.getByText(/live backend/i).waitFor({ timeout: 10000 });
    console.log("PASS Setup: UI connected to Live backend");

    // === Scenario 4 (partial): empty input & invalid weight sum ===
    await page.getByRole("link", {name: "Job description", exact: true}).first().click();
    await page.getByRole("button", { name: /analyze job description/i }).click();
    await page.locator('main [role="alert"]').first().waitFor({ timeout: 5000 });
    console.log("PASS Scenario 4a: Empty job description shows error alert");

    // === Scenario 1: Successful Synthetic Candidate (text) ===
    await page.getByLabel(/job description text/i).fill("Position: Python Developer. Python is required.");
    await page.getByRole("button", { name: /analyze job description/i }).click();
    await page.waitForSelector('[data-testid="total-weight"]', { timeout: LLM_TIMEOUT_MS });
    await normalizeWeightsTo100(page);

    // Check invalid weight blocks approval
    const firstWeight = page.locator('input[id^="weight-"]').first();
    const savedWeight = await firstWeight.inputValue();
    await firstWeight.fill("10");
    const approveBtn = page.getByRole("button", { name: /approve job profile/i });
    const isDisabledBadWeight = await approveBtn.isDisabled();
    assert.equal(isDisabledBadWeight, true, "Approve button must be disabled when total weight != 100");
    await firstWeight.fill(savedWeight);
    assert.equal(await approveBtn.isDisabled(), false, "Approve button must be enabled when total weight == 100");
    console.log("PASS Scenario 4b: Invalid weight sum blocks approval");

    await approveBtn.click();
    await page.getByText(/approved and ready for screening/i).waitFor({ timeout: 15000 });
    console.log("PASS Scenario 1a: Job description analyzed (LIVE) & approved with weight=100");

    // Assess strong synthetic candidate 1
    await page.getByRole("link", {name: "Resume assessment", exact: true}).first().click();
    await page.getByLabel(/synthetic candidate name/i).fill("Alex Live (Synthetic)");
    await page
      .getByLabel(/resume text/i)
      .fill("I built Python services for three years, with automated tests and input validation.");
    await page.getByRole("button", { name: /assess resume/i }).click();
    await waitForOrAlert(page, page.getByRole("link", { name: /open interview/i }).first(), "Scenario 1b assess+prepare");
    console.log("PASS Scenario 1b: Strong synthetic candidate assessed (LIVE) & interview auto-prepared");

    // Run 5-question interview + auto-evaluate
    await page.getByRole("link", { name: /open interview/i }).first().click();
    await runFiveQuestionInterview(page, "Alex Live");
    console.log("PASS Scenario 1c: 5-question interview completed & evaluated (LIVE)");

    // Inspect final report
    await page.getByRole("link", { name: /view final report/i }).click();
    await page.waitForSelector('[data-testid="report-ats-score"]', { timeout: 15000 });
    const alexAts = await page.getByTestId("report-ats-score").innerText();
    const alexInt = await page.getByTestId("report-interview-score").innerText();
    assert.match(alexAts, /%/);
    assert.match(alexInt, /%/);
    console.log(`PASS Scenario 1d: Final report rendered (ATS=${alexAts}, Interview=${alexInt})`);

    // === Scenario 2: Simulated Rejection ===
    await page.getByRole("link", {name: "Resume assessment", exact: true}).first().click();
    await page.getByLabel(/synthetic candidate name/i).fill("Casey Unrelated (Synthetic)");
    await page
      .getByLabel(/resume text/i)
      .fill("I practice watercolor painting, botanical sketching, and gallery curation.");
    await page.getByRole("button", { name: /assess resume/i }).click();
    await waitForOrAlert(page, page.getByText("Resume Rejected").first(), "Scenario 2 rejection");
    const rejText = await page.locator("body").innerText();
    assert.match(rejText, /educational simulation/i);
    console.log("PASS Scenario 2: Simulated rejection rendered (LIVE) with educational label");

    // === Scenario 4c: Corrupt PDF error alert (NOT rejection) ===
    await page.getByRole("radio", { name: /upload pdf/i }).click();
    await page.getByLabel(/synthetic candidate name/i).fill("Bad PDF (Synthetic)");
    await page.locator('input[type="file"]').setInputFiles(corruptPdfPath);
    await page.getByRole("button", { name: /assess resume/i }).click();
    const corruptAlert = page.locator('main [role="alert"]').first();
    await corruptAlert.waitFor({ timeout: 10000 });
    const alertText = await corruptAlert.innerText();
    assert.doesNotMatch(alertText, /resume rejected/i);
    console.log(`PASS Scenario 4c: Corrupt PDF produced error alert (${alertText.slice(0, 80)})`);

    // === Scenario 5: Second Evaluated Candidate + Comparison ===
    await page.getByRole("radio", { name: /paste text/i }).click();
    await page.getByLabel(/synthetic candidate name/i).fill("Sam Live (Synthetic)");
    await page
      .getByLabel(/resume text/i)
      .fill("Four years writing Python backend services, API validation, and unit tests.");
    await page.getByRole("button", { name: /assess resume/i }).click();
    await waitForOrAlert(page, page.getByRole("link", { name: /open interview/i }).first(), "Scenario 5 assess+prepare");
    await page.getByRole("link", { name: /open interview/i }).first().click();
    await runFiveQuestionInterview(page, "Sam Live");

    await page.getByRole("link", {name: "Reports & compare", exact: true}).first().click();
    await page.getByRole("rowheader", { name: /alex live/i }).waitFor({ timeout: 15000 });
    await page.getByRole("rowheader", { name: /sam live/i }).waitFor({ timeout: 15000 });
    const tableText = await page.getByRole("table").innerText();
    assert.doesNotMatch(tableText, /combined/i);
    console.log("PASS Scenario 5: Candidate comparison table displays both evaluated synthetic candidates");

    // === Scenario 3: PDF Job Description + PDF Resume ===
    await page.getByRole("link", {name: "Job description", exact: true}).first().click();
    await page.getByRole("radio", { name: /upload pdf/i }).click();
    await page.locator('input[type="file"]').setInputFiles(jdPdfPath);
    await page.getByRole("button", { name: /analyze job description/i }).click();
    await page.waitForSelector('[data-testid="total-weight"]', { timeout: LLM_TIMEOUT_MS });
    await normalizeWeightsTo100(page);
    await page.getByRole("button", { name: /approve job profile/i }).click();
    await page.getByText(/approved and ready for screening/i).waitFor({ timeout: 15000 });

    await page.getByRole("link", {name: "Resume assessment", exact: true}).first().click();
    await page.getByRole("radio", { name: /upload pdf/i }).click();
    await page.getByLabel(/synthetic candidate name/i).fill("Jordan PDF (Synthetic)");
    await page.locator('input[type="file"]').setInputFiles(resumePdfPath);
    await page.getByRole("button", { name: /assess resume/i }).click();
    await page.getByRole("heading", { name: "Jordan PDF (Synthetic)" }).waitFor({ timeout: LLM_TIMEOUT_MS });
    console.log("PASS Scenario 3: PDF job description and PDF resume analyzed through LIVE LM Studio");

    console.log("=== ALL LIVE E2E BROWSER SCENARIOS PASSED ===");
  } finally {
    if (browser) await browser.close();
    if (tmpDir && fs.existsSync(tmpDir)) fs.rmSync(tmpDir, { recursive: true, force: true });
    cleanup();
  }
}

main().catch((err) => {
  console.error("LIVE E2E FAILED:", err);
  process.exit(1);
});
