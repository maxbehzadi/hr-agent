/**
 * Minimal real end-to-end browser scenarios against FastAPI (HR_AGENT_MOCK_MODE=false),
 * Python backend, Next.js frontend, and live LM Studio (NO mock mode).
 *
 * Covers:
 *  - Setup: UI connected to Live backend
 *  - Scenario 1: Empty JD alert -> PDF JD analyze -> invalid weight blocks approval -> approve=100
 *                -> PDF resume upload -> ATS > 60% -> auto-prepare -> 5Q timed interview
 *                -> evaluate (max 1 UI retry on transient 502) -> Final Report (separate scores)
 *  - Scenario 2: Unrelated synthetic resume -> Resume Rejected + educational label, no interview
 *  - Scenario 3: Corrupt PDF upload -> HTTP 400 error alert (never Resume Rejected)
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
    await weightInputs.nth(i).fill(String(base + (i < rem ? 1 : 0)));
  }
  const updatedText = await page.getByTestId("total-weight").innerText();
  assert.match(updatedText, /^100\b/, `Expected total weight 100, got: ${updatedText}`);
}

function buildSyntheticAnswer(questionText) {
  const q = questionText.toLowerCase();
  if (q.includes("list") || q.includes("tuple")) {
    return "Lists are mutable dynamic arrays for changing collections, while tuples are immutable sequences safe for dict keys and fixed records. I validate inputs and test both.";
  }
  if (q.includes("dict")) {
    return "Dictionaries provide O(1) average key-value lookup via hashing, while lists preserve ordered sequences for iteration. I choose based on access patterns and write pytest cases.";
  }
  if (q.includes("csv") || q.includes("pandas") || q.includes("file")) {
    return "I read files safely using a context manager or csv module, validate expected columns and types, handle missing values and encoding errors explicitly, and test edge cases with pytest.";
  }
  if (q.includes("oop") || q.includes("class") || q.includes("encapsul")) {
    return "Classes encapsulate state and behavior with clear responsibilities and type annotations. I prefer small composable classes with explicit error handling and unit tests.";
  }
  if (q.includes("error") || q.includes("exception") || q.includes("validat")) {
    return "I validate inputs early, catch specific exceptions rather than bare except, return safe actionable messages without leaking secrets, and test normal and failure paths with pytest.";
  }
  return `For "${questionText.slice(0, 60)}", I decompose the Python logic into small functions, validate inputs and edge cases, handle errors cleanly, and verify behavior with pytest unit tests.`;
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

async function main() {
  console.log("=== HR Interview Agent MINIMAL LIVE E2E Browser Test (REAL LM Studio) ===");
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
        "Candidate: Alex PDF (Synthetic)\nI built Python services for three years with automated tests and input validation.",
      ),
    );
    fs.writeFileSync(corruptPdfPath, Buffer.from("%PDF-1.4-CORRUPT-DATA", "latin1"));

    browser = await chromium.launch({ ...(CHROME_PATH ? { executablePath: CHROME_PATH } : { channel: "chrome" }), headless: true });
    const context = await browser.newContext();
    const page = await context.newPage();

    await page.goto(`${WEB_URL}/`, { waitUntil: "networkidle" });
    await page.getByText(/live backend/i).waitFor({ timeout: 10000 });
    console.log("PASS Setup: UI connected to Live backend");

    // Scenario 1a: Empty JD alert, then PDF JD analysis + invalid weight check + approval
    await page.getByRole("link", { name: "Job description", exact: true }).first().click();
    await page.getByRole("button", { name: /analyze job description/i }).click();
    await page.locator('main [role="alert"]').first().waitFor({ timeout: 5000 });
    await page.getByRole("radio", { name: /upload pdf/i }).click();
    await page.locator('input[type="file"]').setInputFiles(jdPdfPath);
    await page.getByRole("button", { name: /analyze job description/i }).click();
    await waitForOrAlert(page, page.getByTestId("total-weight"), "PDF JD analysis");
    await normalizeWeightsTo100(page);

    const firstWeight = page.locator('input[id^="weight-"]').first();
    const savedWeight = await firstWeight.inputValue();
    await firstWeight.fill("10");
    const approveBtn = page.getByRole("button", { name: /approve job profile/i });
    assert.equal(await approveBtn.isDisabled(), true, "Approve button must be disabled when weight != 100");
    await firstWeight.fill(savedWeight);
    assert.equal(await approveBtn.isDisabled(), false, "Approve button must be enabled when weight == 100");
    await approveBtn.click();
    await page.getByText(/approved and ready for screening/i).waitFor({ timeout: 15000 });
    console.log("PASS Scenario 1a: PDF JD analyzed (LIVE) & approved with exact weight 100");

    // Scenario 1b: Strong synthetic PDF resume -> ATS > 60% -> auto-prepare interview
    await page.getByRole("link", { name: "Resume assessment", exact: true }).first().click();
    await page.getByRole("radio", { name: /upload pdf/i }).click();
    await page.getByLabel(/synthetic candidate name/i).fill("Alex PDF (Synthetic)");
    await page.locator('input[type="file"]').setInputFiles(resumePdfPath);
    await page.getByRole("button", { name: /assess resume/i }).click();
    await waitForOrAlert(page, page.getByRole("link", { name: /open interview/i }).first(), "PDF resume assess+prepare");
    console.log("PASS Scenario 1b: Strong PDF resume assessed (LIVE) & interview auto-prepared");

    // Scenario 1c: Timed 5-question interview -> evaluation -> Final Report
    await page.getByRole("link", { name: /open interview/i }).first().click();
    const startBtn = page.getByRole("button", { name: /start interview/i });
    await startBtn.waitFor({ timeout: 30000 });
    assert.equal((await page.getByTestId("countdown-timer").innerText()).trim(), "05:00");
    await startBtn.click();
    for (let i = 1; i <= 5; i += 1) {
      await page.getByText(`Question ${i} of 5`).waitFor({ timeout: 30000 });
      const qText = await page.getByTestId("current-question").innerText();
      console.log(`  [Alex PDF] Q${i}: ${qText.slice(0, 85)}${qText.length > 85 ? "..." : ""}`);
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
      console.log("  NOTE: [Alex PDF] evaluation returned 502; exercising UI Retry evaluation button once");
      await retryLocator.click();
      await waitForOrAlert(page, doneLocator, "Alex PDF evaluation retry");
    }
    await page.getByRole("link", { name: /view final report/i }).click();
    await page.waitForSelector('[data-testid="report-ats-score"]', { timeout: 15000 });
    const atsScore = await page.getByTestId("report-ats-score").innerText();
    const interviewScore = await page.getByTestId("report-interview-score").innerText();
    assert.match(atsScore, /%/);
    assert.match(interviewScore, /%/);
    console.log(`PASS Scenario 1c: 5-question interview evaluated & report rendered (ATS=${atsScore}, Interview=${interviewScore})`);

    // Scenario 2: Simulated rejection (unrelated synthetic resume)
    await page.getByRole("link", { name: "Resume assessment", exact: true }).first().click();
    await page.getByRole("radio", { name: /paste text/i }).click();
    await page.getByLabel(/synthetic candidate name/i).fill("Casey Unrelated (Synthetic)");
    await page.getByLabel(/resume text/i).fill("I practice watercolor painting, botanical sketching, and gallery curation.");
    await page.getByRole("button", { name: /assess resume/i }).click();
    await waitForOrAlert(page, page.getByText("Resume Rejected").first(), "Simulated rejection");
    assert.match(await page.locator("body").innerText(), /educational simulation/i);
    console.log("PASS Scenario 2: Unrelated synthetic resume rejected (LIVE) with educational label");

    // Scenario 3: Corrupt PDF error alert (never Resume Rejected)
    await page.getByRole("radio", { name: /upload pdf/i }).click();
    await page.getByLabel(/synthetic candidate name/i).fill("Bad PDF (Synthetic)");
    await page.locator('input[type="file"]').setInputFiles(corruptPdfPath);
    await page.getByRole("button", { name: /assess resume/i }).click();
    const corruptAlert = page.locator('main [role="alert"]').first();
    await corruptAlert.waitFor({ timeout: 10000 });
    const alertText = await corruptAlert.innerText();
    assert.doesNotMatch(alertText, /resume rejected/i);
    console.log(`PASS Scenario 3: Corrupt PDF returned error alert (${alertText.slice(0, 75)})`);

    console.log("=== ALL MINIMAL LIVE E2E BROWSER SCENARIOS PASSED ===");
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
