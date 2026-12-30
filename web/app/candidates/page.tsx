"use client";

import { useCallback, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  CheckCircle2,
  FileUp,
  Info,
  Loader2,
  RefreshCw,
  UserPlus,
} from "lucide-react";
import { useAppData } from "@/components/app-provider";
import { PageHeader } from "@/components/page-header";
import { WorkflowStatusBadge } from "@/components/status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/field";
import { sampleStrongResume, sampleWeakResume } from "@/lib/mock-data";
import { extractSkillGaps, summarizeRejectionFeedback } from "@/lib/report-summary";
import type { CandidateAssessment, CandidateRecord } from "@/lib/types";
import { api, ApiError } from "@/services/api";

type InputMode = "text" | "pdf";

function getPrepStatusLabel(record: CandidateRecord, isPreparing: boolean): string {
  if (isPreparing) return "Preparing interview…";
  if (record.status === "error") return "Preparation error";
  if (record.status === "evaluated") return "Interview evaluated";
  if (record.status === "interview_completed") return "Interview completed";
  if (record.status === "interview_in_progress") return "Interview in progress";
  if (record.status === "interview_ready" || record.sessionId) return "Interview ready";
  if (record.assessment.status === "resume_rejected") return "Not eligible for interview";
  return "Pending interview prep";
}

export default function CandidatesPage() {
  const {
    jobProfile,
    jobSourceText,
    candidates,
    upsertCandidateAssessment,
    setCandidateSession,
    setCandidateStatus,
  } = useAppData();

  const [candidateName, setCandidateName] = useState("");
  const [inputMode, setInputMode] = useState<InputMode>("text");
  const [resumeText, setResumeText] = useState("");
  const [resumeFile, setResumeFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [preparingId, setPreparingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [selectedCandidateId, setSelectedCandidateId] = useState<string | null>(null);
  const preparingRef = useRef<Set<string>>(new Set());

  const isJobApproved = jobProfile?.approval_status === "approved";

  const activeRecord =
    candidates.find((item) => item.assessment.candidate_id === selectedCandidateId) ??
    candidates[0] ??
    null;

  const prepareInterviewFor = useCallback(
    async (assessment: CandidateAssessment): Promise<boolean> => {
      if (!jobProfile || preparingRef.current.has(assessment.candidate_id)) return false;
      preparingRef.current.add(assessment.candidate_id);
      setPreparingId(assessment.candidate_id);
      try {
        const prepared = await api.prepareInterview({
          candidateId: assessment.candidate_id,
          jobId: assessment.job_id,
          profileVersion: assessment.profile_version,
          jobDescription: jobSourceText || undefined,
        });
        setCandidateSession(assessment.candidate_id, prepared.session_id, prepared.status);
        return true;
      } catch (err) {
        const msg =
          err instanceof ApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : "Could not prepare interview.";
        setCandidateStatus(assessment.candidate_id, "error", msg);
        return false;
      } finally {
        preparingRef.current.delete(assessment.candidate_id);
        setPreparingId((current) => (current === assessment.candidate_id ? null : current));
      }
    },
    [jobProfile, jobSourceText, setCandidateSession, setCandidateStatus],
  );

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    setSuccess("");

    if (!jobProfile || !isJobApproved) {
      setError("Approve a job profile before assessing resumes.");
      return;
    }
    if (!candidateName.trim()) {
      setError("Enter a synthetic candidate name.");
      return;
    }
    if (inputMode === "text" && !resumeText.trim()) {
      setError("Paste synthetic resume text or load a sample resume.");
      return;
    }
    if (inputMode === "pdf" && !resumeFile) {
      setError("Select a PDF or UTF-8 TXT resume file.");
      return;
    }

    setSubmitting(true);
    try {
      const assessment = await api.assessCandidate({
        jobId: jobProfile.job_id,
        profileVersion: jobProfile.version,
        candidateName: candidateName.trim(),
        synthetic: true,
        ...(inputMode === "pdf" ? { file: resumeFile } : { text: resumeText.trim() }),
      });

      upsertCandidateAssessment(assessment);
      setSelectedCandidateId(assessment.candidate_id);
      setCandidateName("");
      setResumeText("");
      setResumeFile(null);

      if (assessment.status === "interview_eligible") {
        setSuccess(
          `${assessment.candidate_name} scored ${assessment.ats_score}%. Preparing simulated interview…`,
        );
        const ok = await prepareInterviewFor(assessment);
        setSuccess(
          ok
            ? `${assessment.candidate_name} scored ${assessment.ats_score}%. Simulated interview ready.`
            : "",
        );
      } else {
        setSuccess(
          `${assessment.candidate_name} assessed (${assessment.ats_score}%). Educational simulation status: Resume Rejected.`,
        );
      }
    } catch (err) {
      // Never convert document/model/infrastructure errors into simulated rejection.
      setError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Assessment failed due to a backend or network error.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const activeGaps = activeRecord
    ? extractSkillGaps(activeRecord.assessment, jobProfile)
    : [];
  const activeIsPreparing = activeRecord
    ? preparingId === activeRecord.assessment.candidate_id
    : false;

  const mainResultBadge = activeRecord
    ? activeRecord.status === "error"
      ? { label: "Assessment Error", tone: "rose" as const }
      : activeRecord.assessment.status === "interview_eligible"
        ? { label: "Matched", tone: "teal" as const }
        : { label: "Rejected", tone: "rose" as const }
    : null;

  return (
    <>
      <PageHeader
        eyebrow="Step 2 / Screening & ATS"
        title="Resume assessment & ATS results."
        description="Assess synthetic candidate resumes sequentially against the approved job profile. Only concise score summaries and evidence gaps appear here."
      />

      {!isJobApproved && (
        <div
          role="alert"
          className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/50 dark:text-amber-200"
        >
          <span>No approved job profile is active. Analyze and approve a role first.</span>
          <Link
            href="/job-description"
            className="inline-flex min-h-9 items-center gap-2 rounded-lg bg-teal-700 px-3 text-xs font-bold text-white hover:bg-teal-800"
          >
            Go to job description <ArrowRight size={14} />
          </Link>
        </div>
      )}

      {isJobApproved && jobProfile && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-2.5 text-sm">
          <div className="min-w-0 truncate">
            <span className="subtle">Approved role: </span>
            <strong>{jobProfile.job_title}</strong>
            <span className="mono ml-2 text-xs subtle">v{jobProfile.version}</span>
          </div>
          <WorkflowStatusBadge status={jobProfile.approval_status} />
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-[0.95fr_1.05fr] xl:items-stretch">
        {/* Left column strictly defines desktop row height */}
        <Card data-testid="resume-submit-card" className="flex flex-col p-5 sm:p-6">
          <p className="eyebrow mb-1.5">01 / Submit synthetic resume</p>
          <h2 id="assess-heading" className="section-title mb-4">
            Assess candidate
          </h2>

          <form aria-labelledby="assess-heading" onSubmit={handleSubmit} className="space-y-4" noValidate>
            <div>
              <label className="field-label" htmlFor="candidate-name">
                Synthetic candidate name
              </label>
              <Input
                id="candidate-name"
                name="candidate_name"
                value={candidateName}
                onChange={(e) => {
                  setCandidateName(e.target.value);
                  if (error) setError("");
                }}
                placeholder="e.g. Alex Morgan (Synthetic)"
                required
                disabled={!isJobApproved || submitting}
              />
            </div>

            <fieldset className="space-y-2" disabled={!isJobApproved || submitting}>
              <legend className="field-label">Resume input format</legend>
              <div className="flex flex-wrap gap-3">
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm font-semibold has-[:checked]:border-teal-600 has-[:checked]:bg-teal-50 dark:has-[:checked]:bg-teal-950/60">
                  <input
                    type="radio"
                    name="resume-input-mode"
                    value="text"
                    checked={inputMode === "text"}
                    onChange={() => {
                      setInputMode("text");
                      setError("");
                    }}
                    className="accent-teal-700"
                  />
                  Paste text
                </label>
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm font-semibold has-[:checked]:border-teal-600 has-[:checked]:bg-teal-50 dark:has-[:checked]:bg-teal-950/60">
                  <input
                    type="radio"
                    name="resume-input-mode"
                    value="pdf"
                    checked={inputMode === "pdf"}
                    onChange={() => {
                      setInputMode("pdf");
                      setError("");
                    }}
                    className="accent-teal-700"
                  />
                  Upload PDF / TXT
                </label>
              </div>
            </fieldset>

            {inputMode === "text" ? (
              <div>
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                  <label className="field-label mb-0" htmlFor="candidate-resume-text">
                    Resume text
                  </label>
                  <div className="flex gap-3 text-xs font-bold">
                    <button
                      type="button"
                      className="text-teal-700 hover:underline dark:text-teal-300"
                      onClick={() => {
                        setCandidateName(sampleStrongResume.name);
                        setResumeText(sampleStrongResume.text);
                        setError("");
                      }}
                      disabled={!isJobApproved || submitting}
                    >
                      Load eligible sample
                    </button>
                    <button
                      type="button"
                      className="text-amber-700 hover:underline dark:text-amber-300"
                      onClick={() => {
                        setCandidateName(sampleWeakResume.name);
                        setResumeText(sampleWeakResume.text);
                        setError("");
                      }}
                      disabled={!isJobApproved || submitting}
                    >
                      Load rejection sample
                    </button>
                  </div>
                </div>
                <Textarea
                  id="candidate-resume-text"
                  name="resume_text"
                  className="min-h-40"
                  value={resumeText}
                  onChange={(e) => {
                    setResumeText(e.target.value);
                    if (error) setError("");
                  }}
                  placeholder="Paste synthetic candidate experience here…"
                  disabled={!isJobApproved || submitting}
                />
              </div>
            ) : (
              <div>
                <label className="field-label" htmlFor="candidate-resume-file">
                  Upload PDF or UTF-8 TXT resume (max 10 MB)
                </label>
                <div className="rounded-lg border border-dashed border-[var(--border)] bg-[var(--surface-muted)] p-5">
                  <label
                    htmlFor="candidate-resume-file"
                    className="flex cursor-pointer flex-col items-center gap-2 text-center text-sm"
                  >
                    <FileUp size={22} className="text-teal-700 dark:text-teal-400" />
                    <span className="font-semibold">
                      {resumeFile ? resumeFile.name : "Choose a .pdf or .txt resume"}
                    </span>
                    <span className="text-xs subtle">
                      {resumeFile
                        ? `${(resumeFile.size / 1024).toFixed(1)} KB selected`
                        : "No OCR — text-based PDFs only."}
                    </span>
                  </label>
                  <input
                    id="candidate-resume-file"
                    name="resume_file"
                    type="file"
                    accept=".pdf,.txt,application/pdf,text/plain"
                    className="sr-only"
                    disabled={!isJobApproved || submitting}
                    onChange={(e) => {
                      setResumeFile(e.target.files?.[0] ?? null);
                      setError("");
                    }}
                  />
                </div>
              </div>
            )}

            <Button type="submit" disabled={!isJobApproved || submitting} className="w-full">
              {submitting ? <Loader2 size={16} className="animate-spin" /> : <UserPlus size={16} />}
              {submitting ? "Assessing resume…" : "Assess resume"}
            </Button>
          </form>

          {error && (
            <div
              role="alert"
              className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200"
            >
              <strong>Assessment error:</strong> {error}
            </div>
          )}

          {success && (
            <p
              role="status"
              className="mt-3 rounded-lg border border-teal-200 bg-teal-50 px-3 py-2.5 text-xs text-teal-800 dark:border-teal-900 dark:bg-teal-950/60 dark:text-teal-200"
            >
              {success}
            </p>
          )}

          <p className="mt-auto flex items-start gap-2 pt-4 text-xs leading-relaxed subtle">
            <Info size={14} className="mt-0.5 shrink-0" />
            <span>
              Educational simulation: synthetic resumes only. Document or model errors never produce a simulated
              rejection.
            </span>
          </p>
        </Card>

        {/* Right column matches left form height exactly on desktop; only internal gaps scroll */}
        <div className="relative xl:min-h-0">
          <Card
            data-testid="resume-result-card"
            className="flex flex-col overflow-hidden p-5 sm:p-6 xl:absolute xl:inset-0"
          >
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-3">
              <div>
                <p className="eyebrow mb-1">02 / ATS result</p>
                <h2 className="section-title">
                  Assessment summary
                  {candidates.length > 0 && (
                    <span className="ml-1.5 text-sm font-normal subtle">({candidates.length})</span>
                  )}
                </h2>
              </div>

              {candidates.length > 1 && (
                <select
                  aria-label="Select assessed candidate"
                  className="max-w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-semibold"
                  value={activeRecord?.assessment.candidate_id ?? ""}
                  onChange={(e) => setSelectedCandidateId(e.target.value)}
                >
                  {candidates.map((item) => (
                    <option key={item.assessment.candidate_id} value={item.assessment.candidate_id}>
                      {item.assessment.candidate_name} ({item.assessment.ats_score}%)
                    </option>
                  ))}
                </select>
              )}
            </div>

            {!activeRecord ? (
              <div className="mt-4 flex flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-[var(--border)] p-8 text-center text-sm subtle">
                No resumes assessed yet. Submit a synthetic candidate resume on the left to view the compact ATS
                summary.
              </div>
            ) : (
              <>
                {/* Result Header & Main Score */}
                <div className="mt-4 flex shrink-0 items-start justify-between gap-4 border-t border-[var(--border)] pt-4">
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate text-lg font-bold">
                      {activeRecord.assessment.candidate_name}
                    </h3>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2">
                      {mainResultBadge && (
                        <Badge tone={mainResultBadge.tone} data-testid="candidate-main-status">
                          {mainResultBadge.label}
                        </Badge>
                      )}
                      <span className="text-xs subtle">
                        {getPrepStatusLabel(activeRecord, activeIsPreparing)}
                      </span>
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="display text-4xl leading-none" data-testid="candidate-ats-score">
                      {activeRecord.assessment.ats_score}%
                    </p>
                    <p className="mt-1 text-[10px] font-bold uppercase tracking-wider subtle">
                      ATS score
                    </p>
                  </div>
                </div>

                {/* Compact Rejection or Prep Error notice */}
                {activeRecord.assessment.status === "resume_rejected" && (
                  <div className="mt-3 shrink-0 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-200">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <strong>Resume Rejected</strong>
                      <Badge tone="rose">Educational simulation</Badge>
                    </div>
                    <p className="mt-1 leading-relaxed">
                      {summarizeRejectionFeedback(activeRecord.assessment)}
                    </p>
                  </div>
                )}

                {activeRecord.status === "error" && activeRecord.lastError && (
                  <div
                    role="alert"
                    className="mt-3 flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-200"
                  >
                    <span className="min-w-0 flex-1">
                      Interview preparation failed: {activeRecord.lastError}
                    </span>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => void prepareInterviewFor(activeRecord.assessment)}
                      disabled={activeIsPreparing}
                    >
                      <RefreshCw size={13} /> Retry
                    </Button>
                  </div>
                )}

                {/* Internal scrollable Missing & Partial Skills section */}
                <div className="mt-4 flex min-h-0 flex-1 flex-col border-t border-[var(--border)] pt-3.5">
                  <div className="flex shrink-0 items-center justify-between gap-2">
                    <h4 className="text-xs font-bold uppercase tracking-wider subtle">
                      Missing &amp; partial skills
                    </h4>
                    {activeGaps.length > 0 && <Badge tone="slate">{activeGaps.length}</Badge>}
                  </div>

                  {activeGaps.length === 0 ? (
                    <p
                      data-testid="no-evidence-gaps"
                      className="mt-3 inline-flex items-center gap-2 text-sm font-medium text-teal-700 dark:text-teal-300"
                    >
                      <CheckCircle2 size={16} aria-hidden="true" />
                      No evidence gaps identified.
                    </p>
                  ) : (
                    <ul
                      data-testid="candidate-skill-gaps"
                      className="mt-2.5 min-h-0 flex-1 space-y-2 overflow-y-auto pr-1"
                    >
                      {activeGaps.map((gap) => (
                        <li
                          key={gap.requirementId}
                          className="flex flex-col gap-0.5 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)]/60 px-3 py-2 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-bold text-[var(--text)]">
                              {gap.skillName}
                              {gap.priority === "mandatory" && (
                                <span className="ml-1.5 text-[10px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">
                                  Mandatory
                                </span>
                              )}
                            </span>
                            <Badge tone={gap.status === "partial" ? "amber" : "rose"}>
                              {gap.status === "partial" ? "Partial" : "No Evidence"}
                            </Badge>
                          </div>
                          <p className="subtle">{gap.summary}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {/* Compact Footer Actions */}
                <div className="mt-4 flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-3">
                  <Link
                    href={`/results?candidate=${encodeURIComponent(activeRecord.assessment.candidate_id)}`}
                    className="text-xs font-bold text-[var(--text)] hover:text-teal-700 dark:hover:text-teal-300"
                  >
                    View report
                  </Link>

                  <div className="flex flex-wrap items-center gap-2">
                    {activeIsPreparing && (
                      <span className="inline-flex items-center gap-1.5 text-xs subtle">
                        <Loader2 size={13} className="animate-spin" /> Preparing…
                      </span>
                    )}
                    {activeRecord.assessment.status === "interview_eligible" &&
                      !activeRecord.sessionId &&
                      !activeIsPreparing && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => void prepareInterviewFor(activeRecord.assessment)}
                        >
                          Prepare interview
                        </Button>
                      )}
                    {activeRecord.sessionId && (
                      <Link
                        href={`/interview?candidate=${encodeURIComponent(activeRecord.assessment.candidate_id)}&session=${encodeURIComponent(activeRecord.sessionId)}`}
                        className="inline-flex min-h-8 items-center gap-1.5 rounded-lg bg-teal-700 px-3 text-xs font-bold text-white hover:bg-teal-800"
                      >
                        {activeRecord.status === "evaluated" ? "View interview" : "Open interview"}
                        <ArrowRight size={13} />
                      </Link>
                    )}
                  </div>
                </div>
              </>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
