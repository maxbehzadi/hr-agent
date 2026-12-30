/**
 * Minimal browser-based end-to-end smoke test (EXPLICIT MOCK MODE).
 *
 * Clearly distinguished from live LLM integration testing.
 * Uses local Google Chrome via playwright-core and tests:
 *  1. Job description analysis & approval (total weight 100)
 *  2. Strong synthetic resume assessment -> ATS results -> auto-prepare interview
 *  3. Start timed 5-question interview -> submit 5 answers -> auto-evaluate
 *  4. Final report & candidate comparison table
 *  5. PDF resume upload flow
 *  6. Simulated rejection flow ("Resume Rejected" + educational label)
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

const API_URL = process.env.E2E_API_URL || "http://127.0.0.1:8000";
const WEB_URL = process.env.E2E_WEB_URL || "http://127.0.0.1:3000";
const CHROME_PATH =
  process.env.CHROME_PATH ||
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

function buildPdfBytes(text) {
  const escaped = text.replaceAll("\\", "\\\\").replaceAll("(", "\\(").replaceAll(")", "\\)");
  const lines = escaped.split("\n").map((l) => l.trim()).filter(Boolean);
  const streamLines = ["BT", "/F1 12 Tf", "50 750 Td", "14 TL"];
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

async function main() {
  console.log("=== HR Interview Agent E2E Smoke Test (EXPLICIT MOCK MODE) ===");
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

  let tmpPdfPath = null;
  let browser = null;

  try {
    // Start FastAPI in explicit mock mode if not already listening
    if (!(await waitForUrl(`${API_URL}/api/health`, 1500))) {
      const pyBin = path.join(repoRoot, ".venv", "bin", "python");
      const apiProc = spawn(
        pyBin,
        ["-m", "uvicorn", "api.app:app", "--host", "127.0.0.1", "--port", "8000"],
        {
          cwd: repoRoot,
          env: { ...process.env, HR_AGENT_MOCK_MODE: "true" },
          stdio: "pipe",
        },
      );
      spawned.push(apiProc);
      const ready = await waitForUrl(`${API_URL}/api/health`, 20000);
      assert.equal(ready, true, "FastAPI mock server failed to start");
    }

    const health = await (await fetch(`${API_URL}/api/health`)).json();
    assert.equal(health.mode, "mock", "E2E smoke test expects explicit mock mode (HR_AGENT_MOCK_MODE=true)");

    // Start Next.js production server (or dev fallback) if not already listening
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

    tmpPdfPath = path.join(os.tmpdir(), `hr-agent-e2e-${Date.now()}.pdf`);
    fs.writeFileSync(
      tmpPdfPath,
      buildPdfBytes(
        "Candidate: Jordan PDF (Synthetic)\n- 4 years of Python development\n- 2 years of FastAPI experience\n- Experience with PostgreSQL\n- Developed REST APIs\n- Basic Docker knowledge\n- Experience with unit testing",
      ),
    );

    browser = await chromium.launch({ executablePath: CHROME_PATH, headless: true });
    const context = await browser.newContext();
    const page = await context.newPage();

    // 1. Enter synthetic job description, analyze, and approve
    await page.goto(`${WEB_URL}/job-description`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /load synthetic sample/i }).click();
    await page.getByRole("button", { name: /analyze job description/i }).click();
    await page.waitForSelector('[data-testid="total-weight"]');
    const totalWeightText = await page.getByTestId("total-weight").innerText();
    assert.match(totalWeightText, /100/);
    await page.getByRole("button", { name: /approve job profile/i }).click();
    await page.getByText(/approved and ready for screening/i).waitFor({ timeout: 10000 });
    console.log("PASS 1/6: Job description analyzed & approved (weight=100)");

    // 2. Submit strong synthetic resume (text)
    await page.goto(`${WEB_URL}/candidates`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /load eligible sample/i }).click();
    await page.getByRole("button", { name: /assess resume/i }).click();
    await page.getByRole("link", { name: /open interview/i }).waitFor({ timeout: 10000 });
    console.log("PASS 2/6: Eligible synthetic resume assessed & interview auto-prepared");

    // 3. Submit PDF synthetic resume
    await page.getByRole("radio", { name: /upload pdf/i }).click();
    await page.getByLabel(/synthetic candidate name/i).fill("Jordan PDF (Synthetic)");
    await page.locator('input[type="file"]').setInputFiles(tmpPdfPath);
    await page.getByRole("button", { name: /assess resume/i }).click();
    await page.getByRole("heading", { name: "Jordan PDF (Synthetic)" }).waitFor({ timeout: 10000 });
    console.log("PASS 3/6: PDF synthetic resume uploaded & assessed");

    // 4. Submit simulated rejection resume
    await page.getByRole("radio", { name: /paste text/i }).click();
    await page.getByRole("button", { name: /load rejection sample/i }).click();
    await page.getByRole("button", { name: /assess resume/i }).click();
    await page.getByText("Resume Rejected").first().waitFor({ timeout: 10000 });
    console.log("PASS 4/6: Simulated rejection rendered with educational label");

    // 5. Conduct 5-question interview for eligible candidate
    await page.goto(`${WEB_URL}/interview`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /start interview/i }).click();
    for (let i = 1; i <= 5; i += 1) {
      await page.getByText(`Question ${i} of 5`).waitFor({ timeout: 10000 });
      await page
        .getByLabel(/your answer/i)
        .fill(
          `Answer ${i}: I validate request schemas, isolate business logic, add Pytest coverage for edge cases, inspect error logging, and document trade-offs.`,
        );
      await page.getByRole("button", { name: /submit answer/i }).click();
    }
    await page.getByText(/evaluation complete/i).waitFor({ timeout: 15000 });
    console.log("PASS 5/6: Timed 5-question interview completed & auto-evaluated");

    // 6. Inspect Final Report & Comparison Table
    await page.getByRole("link", { name: /view final report/i }).click();
    await page.waitForSelector('[data-testid="report-ats-score"]', { timeout: 10000 });
    const atsScore = await page.getByTestId("report-ats-score").innerText();
    const interviewScore = await page.getByTestId("report-interview-score").innerText();
    assert.match(atsScore, /%/);
    assert.match(interviewScore, /%/);
    await page.getByRole("table").waitFor({ timeout: 10000 });
    console.log(`PASS 6/6: Final report verified (ATS ${atsScore}, Interview ${interviewScore}) & comparison table visible`);
    console.log("=== ALL MOCK E2E SMOKE CHECKS PASSED ===");
  } finally {
    if (browser) await browser.close();
    if (tmpPdfPath && fs.existsSync(tmpPdfPath)) fs.unlinkSync(tmpPdfPath);
    cleanup();
  }
}

main().catch((err) => {
  console.error("E2E SMOKE FAILED:", err);
  process.exit(1);
});
