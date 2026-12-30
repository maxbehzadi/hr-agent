"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, FileUp, Loader2, Plus, Scale, Sparkles, Trash2 } from "lucide-react";
import { useAppData } from "@/components/app-provider";
import { PageHeader } from "@/components/page-header";
import { PriorityBadge, WorkflowStatusBadge } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/field";
import { sampleJobDescription } from "@/lib/mock-data";
import type { JobRequirement, RequirementPriority } from "@/lib/types";
import { api, ApiError } from "@/services/api";

type InputMode = "text" | "pdf";

function toCenti(value: string): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return NaN;
  return Math.round(num * 100);
}

export default function JobDescriptionPage() {
  const { jobProfile, jobSourceText, setJobProfile, setJobSourceText } = useAppData();

  const [inputMode, setInputMode] = useState<InputMode>("text");
  const [text, setText] = useState(jobSourceText || "");
  const [file, setFile] = useState<File | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [normalizing, setNormalizing] = useState(false);
  const [approving, setApproving] = useState(false);
  const [error, setError] = useState("");
  const [approvalError, setApprovalError] = useState("");
  const [feedback, setFeedback] = useState("");

  const [editedReqs, setEditedReqs] = useState<JobRequirement[]>([]);
  const [weights, setWeights] = useState<Record<string, string>>({});
  const [priorities, setPriorities] = useState<Record<string, RequirementPriority>>({});
  const [newSkill, setNewSkill] = useState("");
  const [newEvidence, setNewEvidence] = useState("");

  useEffect(() => {
    if (jobSourceText && !text) {
      setText(jobSourceText);
    }
  }, [jobSourceText, text]);

  useEffect(() => {
    if (!jobProfile) {
      setEditedReqs([]);
      setWeights({});
      setPriorities({});
      return;
    }
    setEditedReqs(jobProfile.requirements);
    const nextWeights: Record<string, string> = {};
    const nextPriorities: Record<string, RequirementPriority> = {};
    for (const req of jobProfile.requirements) {
      nextWeights[req.requirement_id] = String(req.proposed_weight);
      nextPriorities[req.requirement_id] = req.priority;
    }
    setWeights(nextWeights);
    setPriorities(nextPriorities);
  }, [jobProfile]);

  const activeReqs = editedReqs;

  const weightSummary = useMemo(() => {
    if (!jobProfile || !activeReqs.length) {
      return { totalCenti: 0, totalDisplay: "0", hasInvalid: false, isExact100: false };
    }
    let totalCenti = 0;
    let hasInvalid = false;
    for (const req of activeReqs) {
      const centi = toCenti(weights[req.requirement_id] ?? "");
      if (!Number.isFinite(centi) || centi <= 0) {
        hasInvalid = true;
      } else {
        totalCenti += centi;
      }
    }
    const totalNumber = totalCenti / 100;
    return {
      totalCenti,
      totalDisplay: totalNumber.toFixed(2),
      hasInvalid,
      isExact100: !hasInvalid && totalCenti === 10000,
    };
  }, [jobProfile, activeReqs, weights]);

  const updateRequirement = (id: string, patch: Partial<JobRequirement>) => {
    setEditedReqs((prev) =>
      prev.map((req) => (req.requirement_id === id ? { ...req, ...patch } : req)),
    );
    setApprovalError("");
  };

  const removeRequirement = (id: string) => {
    if (activeReqs.length <= 1) return;
    setEditedReqs((prev) => prev.filter((req) => req.requirement_id !== id));
    setWeights((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setPriorities((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setApprovalError("");
  };

  const addRequirement = () => {
    const skill = newSkill.trim();
    const evidence = newEvidence.trim() || skill;
    if (!skill) {
      setApprovalError("Enter a skill name before adding a requirement.");
      return;
    }
    const id = typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID()
      : `req-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const added: JobRequirement = {
      requirement_id: id,
      skill_name: skill,
      original_text: evidence,
      required_experience_years: null,
      priority: "unspecified",
      proposed_weight: 0,
      supporting_evidence: evidence,
    };
    setEditedReqs((prev) => [...prev, added]);
    setWeights((prev) => ({ ...prev, [id]: "10" }));
    setPriorities((prev) => ({ ...prev, [id]: "unspecified" }));
    setNewSkill("");
    setNewEvidence("");
    setApprovalError("");
  };

  const handleAnalyze = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    setApprovalError("");
    setFeedback("");

    if (inputMode === "text" && !text.trim()) {
      setError("Paste a job description or load the synthetic sample before analyzing.");
      return;
    }
    if (inputMode === "pdf" && !file) {
      setError("Select a PDF or UTF-8 TXT file to upload.");
      return;
    }

    setAnalyzing(true);
    try {
      const profile = await api.analyzeJob(
        inputMode === "pdf" ? { file } : { text: text.trim() },
      );
      setJobProfile(profile);
      setJobSourceText(inputMode === "text" ? text.trim() : "");
      setFeedback("Draft job profile extracted. Review requirements, weights, and priorities so the total equals 100 before approval.");
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Could not analyze the job description.",
      );
    } finally {
      setAnalyzing(false);
    }
  };

  const handleNormalize = async () => {
    if (!jobProfile || jobProfile.approval_status !== "draft" || !activeReqs.length) return;
    setApprovalError("");
    setFeedback("");

    if (weightSummary.hasInvalid) {
      setApprovalError("Enter a positive numeric weight for every requirement before normalizing.");
      return;
    }

    const rawWeights: Record<string, number> = {};
    for (const req of activeReqs) {
      rawWeights[req.requirement_id] = Number(weights[req.requirement_id]);
    }

    setNormalizing(true);
    try {
      const result = await api.normalizeWeights(rawWeights);
      const nextWeights: Record<string, string> = {};
      for (const req of activeReqs) {
        const val = result.normalized_weights[req.requirement_id];
        nextWeights[req.requirement_id] = val.toFixed(2);
      }
      setWeights(nextWeights);
      setFeedback("Weights proportionally normalized to 100.00 by the backend. Review and approve when ready.");
    } catch (err) {
      setApprovalError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Could not normalize weights.",
      );
    } finally {
      setNormalizing(false);
    }
  };

  const handleApprove = async () => {
    if (!jobProfile || jobProfile.approval_status !== "draft") return;
    setApprovalError("");
    setFeedback("");

    if (!activeReqs.length) {
      setApprovalError("Include at least one requirement before approving.");
      return;
    }
    for (const req of activeReqs) {
      if (!req.skill_name.trim() || !req.original_text.trim() || !req.supporting_evidence.trim()) {
        setApprovalError("Every requirement needs a non-empty skill name, requirement text, and supporting evidence.");
        return;
      }
      if (req.required_experience_years !== null && (!Number.isFinite(req.required_experience_years) || req.required_experience_years < 0)) {
        setApprovalError(`Required experience years for ${req.skill_name} must be 0 or greater.`);
        return;
      }
    }
    if (weightSummary.hasInvalid) {
      setApprovalError("Every requirement must have a positive numeric weight greater than 0.");
      return;
    }
    if (!weightSummary.isExact100) {
      setApprovalError(`Total weight must equal exactly 100 (currently ${weightSummary.totalDisplay}).`);
      return;
    }

    const reviewed_weights: Record<string, number> = {};
    const reviewed_priorities: Record<string, RequirementPriority> = {};
    const requirements: JobRequirement[] = activeReqs.map((req) => {
      const w = Number(weights[req.requirement_id]);
      const p = priorities[req.requirement_id] ?? req.priority;
      reviewed_weights[req.requirement_id] = w;
      reviewed_priorities[req.requirement_id] = p;
      return {
        requirement_id: req.requirement_id,
        skill_name: req.skill_name.trim(),
        original_text: req.original_text.trim(),
        required_experience_years: req.required_experience_years,
        priority: p,
        proposed_weight: w,
        supporting_evidence: req.supporting_evidence.trim(),
      };
    });

    setApproving(true);
    try {
      const approved = await api.approveJob(jobProfile.job_id, {
        reviewed_weights,
        reviewed_priorities,
        requirements,
      });
      setJobProfile(approved);
      setFeedback(`Job profile approved (version ${approved.version}). You can now assess synthetic resumes.`);
    } catch (err) {
      setApprovalError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Could not approve the job profile.",
      );
    } finally {
      setApproving(false);
    }
  };

  const isDraft = jobProfile?.approval_status === "draft";
  const isApproved = jobProfile?.approval_status === "approved";

  return (
    <>
      <PageHeader
        eyebrow="Step 1 / Job profile"
        title="Analyze & approve the role."
        description="Submit a job description as pasted text or a PDF/TXT upload. Review and edit extracted skills, evidence, priorities, and weights (total must equal exactly 100) before explicit approval."
        action={
          isApproved ? (
            <Link
              href="/candidates"
              className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-teal-700 px-4 text-sm font-bold text-white hover:bg-teal-800"
            >
              Continue to resume assessment <ArrowRight size={16} />
            </Link>
          ) : undefined
        }
      />

      <div className="grid items-start gap-6 xl:grid-cols-[0.9fr_1.1fr]">
        <Card className="p-5 sm:p-7">
          <p className="eyebrow mb-2">01 / Source input</p>
          <h2 id="jd-source-heading" className="section-title mb-5">
            Job description
          </h2>

          <form aria-labelledby="jd-source-heading" onSubmit={handleAnalyze} className="space-y-5" noValidate>
            <fieldset className="space-y-2">
              <legend className="field-label">Input format</legend>
              <div className="flex flex-wrap gap-3">
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--border)] px-3 py-2 text-sm font-semibold has-[:checked]:border-teal-600 has-[:checked]:bg-teal-50 dark:has-[:checked]:bg-teal-950/60">
                  <input
                    type="radio"
                    name="jd-input-mode"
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
                    name="jd-input-mode"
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
                <div className="mb-2 flex items-center justify-between gap-2">
                  <label className="field-label mb-0" htmlFor="job-description-text">
                    Job description text
                  </label>
                  <button
                    type="button"
                    className="text-xs font-bold text-teal-700 hover:underline dark:text-teal-300"
                    onClick={() => {
                      setText(sampleJobDescription);
                      setError("");
                    }}
                  >
                    Load synthetic sample
                  </button>
                </div>
                <Textarea
                  id="job-description-text"
                  name="job_description_text"
                  className="min-h-68 leading-relaxed"
                  value={text}
                  onChange={(e) => {
                    setText(e.target.value);
                    if (error) setError("");
                  }}
                  placeholder="Paste the job description text here…"
                  aria-invalid={Boolean(error && inputMode === "text" && !text.trim())}
                />
              </div>
            ) : (
              <div>
                <label className="field-label" htmlFor="job-description-file">
                  Upload PDF or UTF-8 TXT file (max 10 MB)
                </label>
                <div className="rounded-lg border border-dashed border-[var(--border)] bg-[var(--surface-muted)] p-5">
                  <label
                    htmlFor="job-description-file"
                    className="flex cursor-pointer flex-col items-center gap-2 text-center text-sm"
                  >
                    <FileUp size={22} className="text-teal-700 dark:text-teal-400" />
                    <span className="font-semibold">
                      {file ? file.name : "Choose a .pdf or .txt document"}
                    </span>
                    <span className="text-xs subtle">
                      {file
                        ? `${(file.size / 1024).toFixed(1)} KB selected`
                        : "Encrypted or image-only PDFs are rejected by the backend."}
                    </span>
                  </label>
                  <input
                    id="job-description-file"
                    name="job_description_file"
                    type="file"
                    accept=".pdf,.txt,application/pdf,text/plain"
                    className="sr-only"
                    onChange={(e) => {
                      setFile(e.target.files?.[0] ?? null);
                      setError("");
                    }}
                  />
                </div>
              </div>
            )}

            <Button type="submit" disabled={analyzing} className="w-full">
              {analyzing ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />}
              {analyzing ? "Analyzing job description (LLM may take a moment)…" : "Analyze job description"}
            </Button>
          </form>

          {error && (
            <p
              role="alert"
              className="mt-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200"
            >
              {error}
            </p>
          )}
          {feedback && (
            <p
              role="status"
              className="mt-4 rounded-lg border border-teal-200 bg-teal-50 p-3 text-sm text-teal-800 dark:border-teal-900 dark:bg-teal-950/60 dark:text-teal-200"
            >
              {feedback}
            </p>
          )}
        </Card>

        <Card className="p-5 sm:p-7">
          <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="eyebrow mb-2">02 / Extracted requirements</p>
              <h2 className="section-title">
                {jobProfile ? jobProfile.job_title : "Awaiting job analysis"}
              </h2>
              {jobProfile && (
                <p className="mt-1 text-xs subtle mono">
                  ID: {jobProfile.job_id.slice(0, 8)}… · Version {jobProfile.version}
                  {jobProfile.approved_at ? " · Approved" : ""}
                </p>
              )}
            </div>
            {jobProfile && <WorkflowStatusBadge status={jobProfile.approval_status} />}
          </div>

          {!jobProfile ? (
            <div className="rounded-lg border border-dashed border-[var(--border)] p-8 text-center text-sm subtle">
              Submit a job description on the left to extract skills, required experience, priority, supporting
              evidence, and proposed weights.
            </div>
          ) : (
            <>
              <div
                className={`mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4 ${
                  weightSummary.isExact100
                    ? "border-teal-200 bg-teal-50 text-teal-900 dark:border-teal-900 dark:bg-teal-950/40 dark:text-teal-200"
                    : "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
                }`}
              >
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider">Total weight</p>
                  <p className="display text-3xl" data-testid="total-weight">
                    {weightSummary.totalDisplay} <span className="text-base font-sans">/ 100</span>
                  </p>
                </div>
                <p className="max-w-xs text-xs leading-relaxed">
                  {isApproved
                    ? "Profile is approved and immutable for resume assessments."
                    : weightSummary.isExact100
                      ? "Total equals exactly 100. Ready for explicit approval."
                      : weightSummary.hasInvalid
                        ? "All weights must be positive numbers greater than 0."
                        : "Adjust weights so the total equals exactly 100 before approving."}
                </p>
              </div>

              <div className="space-y-4">
                {activeReqs.map((req, index) => (
                  <div
                    key={req.requirement_id}
                    className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="mono text-xs subtle">
                          {String(index + 1).padStart(2, "0")}
                        </span>
                        <span className="text-sm font-bold">{req.skill_name}</span>
                        {req.required_experience_years !== null && (
                          <span className="text-xs subtle">
                            ({req.required_experience_years}+ yrs)
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <PriorityBadge priority={priorities[req.requirement_id] ?? req.priority} />
                        {isDraft && (
                          <button
                            type="button"
                            onClick={() => removeRequirement(req.requirement_id)}
                            disabled={activeReqs.length <= 1 || approving}
                            aria-label={`Remove ${req.skill_name}`}
                            className="rounded p-1 text-[var(--muted)] hover:bg-rose-50 hover:text-rose-700 disabled:opacity-40 dark:hover:bg-rose-950/60"
                          >
                            <Trash2 size={15} />
                          </button>
                        )}
                      </div>
                    </div>

                    {isDraft ? (
                      <div className="mt-3 space-y-3">
                        <div className="grid gap-3 sm:grid-cols-[1.4fr_0.6fr]">
                          <div>
                            <label className="field-label" htmlFor={`skill-${req.requirement_id}`}>
                              Skill name
                            </label>
                            <Input
                              id={`skill-${req.requirement_id}`}
                              value={req.skill_name}
                              disabled={approving}
                              onChange={(e) =>
                                updateRequirement(req.requirement_id, { skill_name: e.target.value })
                              }
                            />
                          </div>
                          <div>
                            <label className="field-label" htmlFor={`years-${req.requirement_id}`}>
                              Years (optional)
                            </label>
                            <Input
                              id={`years-${req.requirement_id}`}
                              type="number"
                              min="0"
                              step="any"
                              value={req.required_experience_years ?? ""}
                              disabled={approving}
                              onChange={(e) =>
                                updateRequirement(req.requirement_id, {
                                  required_experience_years:
                                    e.target.value === "" ? null : Number(e.target.value),
                                })
                              }
                            />
                          </div>
                        </div>
                        <div>
                          <label className="field-label" htmlFor={`evidence-${req.requirement_id}`}>
                            Supporting evidence
                          </label>
                          <Input
                            id={`evidence-${req.requirement_id}`}
                            value={req.supporting_evidence}
                            disabled={approving}
                            onChange={(e) =>
                              updateRequirement(req.requirement_id, {
                                supporting_evidence: e.target.value,
                                original_text: e.target.value,
                              })
                            }
                          />
                        </div>
                      </div>
                    ) : (
                      <>
                        <p className="mt-2 text-xs subtle">{req.original_text}</p>
                        <blockquote className="mt-2 rounded bg-[var(--surface-muted)] px-3 py-2 text-xs italic subtle">
                          Evidence: “{req.supporting_evidence}”
                        </blockquote>
                      </>
                    )}

                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                      <div>
                        <label
                          className="field-label"
                          htmlFor={`priority-${req.requirement_id}`}
                        >
                          Priority ({req.skill_name})
                        </label>
                        <select
                          id={`priority-${req.requirement_id}`}
                          className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)] disabled:opacity-60"
                          value={priorities[req.requirement_id] ?? req.priority}
                          disabled={!isDraft || approving}
                          onChange={(e) => {
                            setPriorities((prev) => ({
                              ...prev,
                              [req.requirement_id]: e.target.value as RequirementPriority,
                            }));
                            setApprovalError("");
                          }}
                        >
                          <option value="mandatory">Mandatory</option>
                          <option value="preferred">Preferred</option>
                          <option value="unspecified">Unspecified</option>
                        </select>
                      </div>
                      <div>
                        <label
                          className="field-label"
                          htmlFor={`weight-${req.requirement_id}`}
                        >
                          Weight ({req.skill_name})
                        </label>
                        <Input
                          id={`weight-${req.requirement_id}`}
                          type="number"
                          min="0.01"
                          max="100"
                          step="any"
                          value={weights[req.requirement_id] ?? ""}
                          disabled={!isDraft || approving}
                          aria-invalid={
                            isDraft &&
                            (!Number.isFinite(toCenti(weights[req.requirement_id] ?? "")) ||
                              toCenti(weights[req.requirement_id] ?? "") <= 0)
                          }
                          onChange={(e) => {
                            setWeights((prev) => ({
                              ...prev,
                              [req.requirement_id]: e.target.value,
                            }));
                            setApprovalError("");
                          }}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {isDraft && (
                <div className="mt-5 rounded-lg border border-dashed border-[var(--border)] bg-[var(--surface-muted)] p-4">
                  <p className="field-label">Add missing requirement</p>
                  <div className="grid gap-3 sm:grid-cols-[1fr_1.4fr_auto]">
                    <Input
                      aria-label="New skill name"
                      placeholder="Skill name (e.g. Docker)"
                      value={newSkill}
                      disabled={approving}
                      onChange={(e) => setNewSkill(e.target.value)}
                    />
                    <Input
                      aria-label="New supporting evidence"
                      placeholder="Requirement / evidence text"
                      value={newEvidence}
                      disabled={approving}
                      onChange={(e) => setNewEvidence(e.target.value)}
                    />
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={addRequirement}
                      disabled={approving}
                    >
                      <Plus size={16} /> Add
                    </Button>
                  </div>
                </div>
              )}

              {approvalError && (
                <p
                  role="alert"
                  className="mt-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200"
                >
                  {approvalError}
                </p>
              )}

              <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
                {isDraft ? (
                  <div className="flex flex-wrap items-center gap-3">
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => void handleNormalize()}
                      disabled={weightSummary.hasInvalid || normalizing || approving}
                    >
                      {normalizing ? (
                        <Loader2 size={16} className="animate-spin" />
                      ) : (
                        <Scale size={16} />
                      )}
                      {normalizing ? "Normalizing…" : "Normalize weights"}
                    </Button>
                    <Button
                      type="button"
                      onClick={() => void handleApprove()}
                      disabled={!weightSummary.isExact100 || normalizing || approving}
                    >
                      {approving ? (
                        <Loader2 size={16} className="animate-spin" />
                      ) : (
                        <CheckCircle2 size={16} />
                      )}
                      {approving ? "Approving…" : "Approve job profile"}
                    </Button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="inline-flex items-center gap-2 text-sm font-semibold text-teal-700 dark:text-teal-300">
                      <CheckCircle2 size={17} /> Approved and ready for screening
                    </span>
                    <Link
                      href="/candidates"
                      className="inline-flex min-h-9 items-center gap-2 rounded-lg bg-teal-700 px-4 text-xs font-bold text-white hover:bg-teal-800"
                    >
                      Assess resumes <ArrowRight size={14} />
                    </Link>
                  </div>
                )}
              </div>
            </>
          )}
        </Card>
      </div>
    </>
  );
}
