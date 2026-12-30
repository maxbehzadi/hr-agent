"use client";

import { useCallback, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  FileUp,
  Info,
  Loader2,
  RefreshCw,
  UserPlus,
} from "lucide-react";
import { useAppData } from "@/components/app-provider";
import { PageHeader } from "@/components/page-header";
import { EvidenceBadge, WorkflowStatusBadge } from "@/components/status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/field";
import { sampleStrongResume, sampleWeakResume } from "@/lib/mock-data";
import type { CandidateAssessment, EvidenceStatus } from "@/lib/types";
import { api, ApiError } from "@/services/api";

type InputMode = "text" | "pdf";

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
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const preparingRef = useRef<Set<string>>(new Set());

  const isJobApproved = jobProfile?.approval_status === "approved";

  const reqLookup = new Map(
    (jobProfile?.requirements ?? []).map((req) => [req.requirement_id, req]),
  );

  const prepareInterviewFor = useCallback(
    async (assessment: CandidateAssessment) => {
      if (!jobProfile || preparingRef.current.has(assessment.candidate_id)) return;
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
      } catch (err) {
        const msg =
          err instanceof ApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : "Could not prepare interview.";
        setCandidateStatus(assessment.candidate_id, "error", msg);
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
      setExpandedId(assessment.candidate_id);
      setCandidateName("");
      setResumeText("");
      setResumeFile(null);

      if (assessment.status === "interview_eligible") {
        setSuccess(
          `${assessment.candidate_name} scored ${assessment.ats_score}% (${assessment.status}). Preparing the simulated interview…`,
        );
        await prepareInterviewFor(assessment);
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

  const renderGroup = (
    title: string,
    status: EvidenceStatus,
    items: CandidateAssessment["requirements"],
  ) => {
    const filtered = items.filter((item) => item.status === status);
    if (!filtered.length) return null;
    return (
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <h4 className="text-xs font-bold uppercase tracking-wider subtle">{title}</h4>
          <Badge tone="slate">{filtered.length}</Badge>
        </div>
        {filtered.map((item) => {
          const req = reqLookup.get(item.requirement_id);
          return (
            <div
              key={item.requirement_id}
              className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-bold">{req?.skill_name ?? item.requirement_id}</span>
                  {req && (
                    <span className="mono text-[11px] subtle">weight {req.proposed_weight}</span>
                  )}
                </div>
                <EvidenceBadge status={item.status} />
              </div>
              {item.evidence ? (
                <blockquote className="mt-2 rounded bg-[var(--surface-muted)] px-2.5 py-1.5 text-xs italic subtle">
                  “{item.evidence}”
                </blockquote>
              ) : (
                <p className="mt-1 text-xs subtle">No supporting excerpt found in resume.</p>
              )}
              <p className="mt-1.5 text-xs subtle">{item.explanation}</p>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <>
      <PageHeader
        eyebrow="Step 2 / Screening & ATS"
        title="Resume assessment & ATS results."
        description="Assess multiple synthetic candidate resumes sequentially against the approved job profile. Scores and eligibility come directly from the backend."
      />

      {!isJobApproved && (
        <div
          role="alert"
          className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/50 dark:text-amber-200"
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
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-3 text-sm">
          <div>
            <span className="subtle">Assessing against approved role: </span>
            <strong>{jobProfile.job_title}</strong>
            <span className="mono ml-2 text-xs subtle">v{jobProfile.version}</span>
          </div>
          <WorkflowStatusBadge status={jobProfile.approval_status} />
        </div>
      )}

      <div className="grid items-start gap-6 xl:grid-cols-[0.82fr_1.18fr]">
        <Card className="p-5 sm:p-7">
          <p className="eyebrow mb-2">01 / Submit synthetic resume</p>
          <h2 id="assess-heading" className="section-title mb-5">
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
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--border)] px-3 py-2 text-sm font-semibold has-[:checked]:border-teal-600 has-[:checked]:bg-teal-50 dark:has-[:checked]:bg-teal-950/60">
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
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--border)] px-3 py-2 text-sm font-semibold has-[:checked]:border-teal-600 has-[:checked]:bg-teal-50 dark:has-[:checked]:bg-teal-950/60">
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
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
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
                  className="min-h-48"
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
                      {resumeFile ? `${(resumeFile.size / 1024).toFixed(1)} KB selected` : "No OCR — text-based PDFs only."}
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
              {submitting ? "Assessing resume (LLM may take a moment)…" : "Assess resume"}
            </Button>
          </form>

          {error && (
            <div
              role="alert"
              className="mt-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200"
            >
              <strong>Assessment error:</strong> {error}
            </div>
          )}

          {success && (
            <p
              role="status"
              className="mt-4 rounded-lg border border-teal-200 bg-teal-50 p-3 text-sm text-teal-800 dark:border-teal-900 dark:bg-teal-950/60 dark:text-teal-200"
            >
              {success}
            </p>
          )}

          <p className="mt-4 flex items-start gap-2 text-xs leading-relaxed subtle">
            <Info size={14} className="mt-0.5 shrink-0" />
            <span>
              Educational simulation: only synthetic resumes are permitted. Document or model errors never produce a
              simulated rejection.
            </span>
          </p>
        </Card>

        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="eyebrow mb-2">02 / ATS results</p>
              <h2 className="section-title">
                Assessed candidates <span className="font-normal subtle">({candidates.length})</span>
              </h2>
            </div>
          </div>

          {!candidates.length ? (
            <Card className="p-8 text-center text-sm subtle">
              No resumes assessed yet. Submit a synthetic candidate resume on the left to view ATS results.
            </Card>
          ) : (
            candidates.map((record) => {
              const { assessment } = record;
              const isExpanded =
                expandedId === assessment.candidate_id || candidates[0]?.assessment.candidate_id === assessment.candidate_id && expandedId === null;
              const isPreparing = preparingId === assessment.candidate_id;

              return (
                <Card key={assessment.candidate_id} className="overflow-hidden">
                  <div className="flex flex-wrap items-start gap-4 p-5">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-bold">{assessment.candidate_name}</h3>
                        <WorkflowStatusBadge status={record.status} />
                      </div>
                      <p className="mt-1 text-xs subtle">{assessment.feedback}</p>
                    </div>
                    <div className="text-right">
                      <p className="display text-3xl">{assessment.ats_score}%</p>
                      <p className="text-[10px] font-bold uppercase tracking-wider subtle">ATS score</p>
                    </div>
                  </div>

                  {assessment.status === "resume_rejected" && (
                    <div className="mx-5 mb-4 rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-200">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <strong className="text-base">Resume Rejected</strong>
                        <Badge tone="rose">Educational simulation</Badge>
                      </div>
                      <p className="mt-1 text-xs leading-relaxed">{assessment.feedback}</p>
                    </div>
                  )}

                  {assessment.mandatory_warnings.length > 0 && (
                    <div className="mx-5 mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                      <p className="mb-1 flex items-center gap-1.5 font-bold">
                        <AlertTriangle size={14} /> Mandatory skill warnings
                      </p>
                      <ul className="space-y-1 pl-5 list-disc">
                        {assessment.mandatory_warnings.map((warning) => (
                          <li key={warning}>{warning}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {record.status === "error" && record.lastError && (
                    <div
                      role="alert"
                      className="mx-5 mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-200"
                    >
                      <span>Interview preparation failed: {record.lastError}</span>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => void prepareInterviewFor(assessment)}
                        disabled={isPreparing}
                      >
                        <RefreshCw size={13} /> Retry preparation
                      </Button>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] px-5 py-3">
                    <button
                      type="button"
                      className="text-xs font-bold text-teal-700 hover:underline dark:text-teal-300"
                      onClick={() =>
                        setExpandedId(isExpanded ? "__none__" : assessment.candidate_id)
                      }
                      aria-expanded={isExpanded}
                    >
                      {isExpanded ? "Hide requirement breakdown" : "Show requirement breakdown"}
                    </button>

                    <div className="flex flex-wrap items-center gap-3">
                      {isPreparing && (
                        <span className="inline-flex items-center gap-1.5 text-xs subtle">
                          <Loader2 size={13} className="animate-spin" /> Preparing interview (LLM may take a moment)…
                        </span>
                      )}
                      {assessment.status === "interview_eligible" && !record.sessionId && !isPreparing && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => void prepareInterviewFor(assessment)}
                        >
                          Prepare interview
                        </Button>
                      )}
                      {record.sessionId && (
                        <Link
                          href={`/interview?candidate=${encodeURIComponent(assessment.candidate_id)}&session=${encodeURIComponent(record.sessionId)}`}
                          className="inline-flex min-h-8 items-center gap-1.5 rounded-lg bg-teal-700 px-3 text-xs font-bold text-white hover:bg-teal-800"
                        >
                          {record.status === "evaluated" ? "View interview" : "Open interview"}
                          <ArrowRight size={13} />
                        </Link>
                      )}
                      <Link
                        href={`/results?candidate=${encodeURIComponent(assessment.candidate_id)}`}
                        className="text-xs font-bold text-[var(--text)] hover:text-teal-700"
                      >
                        Report
                      </Link>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="space-y-4 border-t border-[var(--border)] bg-[var(--surface-muted)] p-5">
                      {renderGroup("Matched requirements", "matched", assessment.requirements)}
                      {renderGroup("Partially matched", "partial", assessment.requirements)}
                      {renderGroup("Unsupported / no evidence", "no_evidence", assessment.requirements)}
                    </div>
                  )}
                </Card>
              );
            })
          )}
        </div>
      </div>
    </>
  );
}
