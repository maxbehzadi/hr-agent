"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowRight, BarChart3, CheckCircle2, ChevronDown, Loader2 } from "lucide-react";
import { useAppData } from "@/components/app-provider";
import { PageHeader } from "@/components/page-header";
import { EvidenceBadge, WorkflowStatusBadge } from "@/components/status";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import {
  computeInterviewPoints,
  extractImprovementAreas,
  extractSkillGaps,
  summarizeRejectionFeedback,
} from "@/lib/report-summary";
import type { CandidateReport } from "@/lib/types";
import { api, ApiError } from "@/services/api";

export default function ResultsPage() {
  return (
    <Suspense fallback={<p className="text-sm subtle">Loading reports…</p>}>
      <ResultsWorkspace />
    </Suspense>
  );
}

function ResultsWorkspace() {
  const search = useSearchParams();
  const { jobProfile, candidates, setCandidateReport } = useAppData();

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const currentId = selectedId ?? search.get("candidate") ?? candidates[0]?.assessment.candidate_id ?? null;
  const activeRecord = candidates.find((c) => c.assessment.candidate_id === currentId) ?? candidates[0];

  const [report, setReport] = useState<CandidateReport | null>(activeRecord?.report ?? null);
  const [loadingReport, setLoadingReport] = useState(false);
  const [reportError, setReportError] = useState("");

  const [comparedReports, setComparedReports] = useState<CandidateReport[]>([]);
  const [compareError, setCompareError] = useState("");

  const fetchReport = useCallback(
    async (candidateId: string) => {
      setLoadingReport(true);
      setReportError("");
      try {
        const fetched = await api.getCandidateReport(candidateId);
        setReport(fetched);
        setCandidateReport(candidateId, fetched);
      } catch (err) {
        setReport(null);
        setReportError(
          err instanceof ApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : "Final report is not available yet.",
        );
      } finally {
        setLoadingReport(false);
      }
    },
    [setCandidateReport],
  );

  useEffect(() => {
    if (!activeRecord) {
      setReport(null);
      return;
    }
    if (activeRecord.report) {
      setReport(activeRecord.report);
      setReportError("");
      return;
    }
    if (activeRecord.status === "evaluated" || activeRecord.status === "resume_rejected") {
      void fetchReport(activeRecord.assessment.candidate_id);
    } else {
      setReport(null);
      setReportError("Complete and evaluate the interview to view the final report.");
    }
  }, [activeRecord, fetchReport]);

  const sameJobCandidates = jobProfile
    ? candidates.filter(
        (c) =>
          c.assessment.job_id === jobProfile.job_id &&
          c.assessment.profile_version === jobProfile.version,
      )
    : candidates;

  const evaluatedSameJobIds = sameJobCandidates
    .filter((c) => c.status === "evaluated")
    .map((c) => c.assessment.candidate_id);
  const evaluatedIdsKey = evaluatedSameJobIds.join(",");

  useEffect(() => {
    if (!evaluatedIdsKey) {
      setComparedReports([]);
      setCompareError("");
      return;
    }
    let cancelled = false;
    api
      .compareReports(evaluatedIdsKey.split(","))
      .then((res) => {
        if (!cancelled) {
          setComparedReports(res.reports);
          setCompareError("");
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setCompareError(err instanceof ApiError ? err.message : "Could not load candidate comparison.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [evaluatedIdsKey]);

  const reqLookup = new Map(
    (jobProfile?.requirements ?? []).map((req) => [req.requirement_id, req]),
  );

  const nonEvaluatedSameJob = sameJobCandidates.filter((c) => c.status !== "evaluated");
  const skillGaps = report ? extractSkillGaps(report.assessment, jobProfile) : [];
  const improvementAreas = report ? extractImprovementAreas(report, 5) : [];
  const interviewPoints = computeInterviewPoints(report);

  const comparisonRows = [
    ...comparedReports.map((row) => ({
      candidateId: row.assessment.candidate_id,
      name: row.assessment.candidate_name,
      atsScore: row.assessment.ats_score,
      interviewScore: row.interview_score,
      status: row.status,
    })),
    ...nonEvaluatedSameJob.map((row) => ({
      candidateId: row.assessment.candidate_id,
      name: row.assessment.candidate_name,
      atsScore: row.assessment.ats_score,
      interviewScore: null,
      status: row.status,
    })),
  ];

  return (
    <>
      <PageHeader
        eyebrow="Step 4 / Reports"
        title="Assessment report & comparison."
        description="Executive summary of synthetic candidate results. ATS and interview scores remain separate with no combined ranking."
      />

      {!candidates.length ? (
        <Card className="p-8 text-center">
          <BarChart3 className="mx-auto mb-3 subtle" />
          <h2 className="section-title">No reports available yet</h2>
          <p className="mt-1.5 text-sm subtle">
            Assess a synthetic candidate resume to generate ATS and interview summaries.
          </p>
          <Link
            href="/candidates"
            className="mt-4 inline-flex min-h-9 items-center gap-2 rounded-lg bg-teal-700 px-4 text-sm font-bold text-white hover:bg-teal-800"
          >
            Go to resume assessment <ArrowRight size={15} />
          </Link>
        </Card>
      ) : (
        <div className="space-y-5">
          {/* Compact Executive Summary */}
          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] px-5 py-3.5">
              <div className="flex flex-wrap items-center gap-3">
                <label className="text-xs font-bold uppercase tracking-wider subtle" htmlFor="report-candidate-select">
                  Candidate
                </label>
                <select
                  id="report-candidate-select"
                  className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm font-bold"
                  value={activeRecord?.assessment.candidate_id ?? ""}
                  onChange={(e) => setSelectedId(e.target.value)}
                >
                  {candidates.map((item) => (
                    <option key={item.assessment.candidate_id} value={item.assessment.candidate_id}>
                      {item.assessment.candidate_name}
                    </option>
                  ))}
                </select>
                {jobProfile && (
                  <span className="hidden text-xs subtle sm:inline">
                    {jobProfile.job_title} <span className="mono">v{jobProfile.version}</span>
                  </span>
                )}
              </div>
              {activeRecord && <WorkflowStatusBadge status={report?.status ?? activeRecord.status} />}
            </div>

            {loadingReport ? (
              <div className="flex items-center justify-center gap-2 p-8 text-sm subtle">
                <Loader2 size={18} className="animate-spin" /> Loading summary…
              </div>
            ) : reportError ? (
              <div className="p-5 text-sm subtle" role="status">
                {reportError}
              </div>
            ) : report ? (
              <div className="space-y-4 p-5">
                {report.status === "resume_rejected" && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-200">
                    <span>
                      <strong>Resume Rejected:</strong> {summarizeRejectionFeedback(report.assessment)}
                    </span>
                    <Badge tone="rose">Educational simulation</Badge>
                  </div>
                )}

                {/* Side-by-side Score Overview */}
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] px-4 py-3.5">
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-wider subtle">
                        ATS Match Score
                      </p>
                      <p className="mt-1 text-xs subtle">
                        {report.assessment.status === "interview_eligible"
                          ? "Passed synthetic threshold"
                          : "Below 60% threshold"}
                      </p>
                    </div>
                    <p className="display text-4xl leading-none" data-testid="report-ats-score">
                      {report.assessment.ats_score}%
                    </p>
                  </div>

                  <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] px-4 py-3.5">
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-wider subtle">
                        Interview Score
                      </p>
                      <p className="mt-1 text-xs subtle">
                        {report.interview_score !== null
                          ? `${interviewPoints.earned}/${interviewPoints.max} rubric points`
                          : "No interview completed"}
                      </p>
                    </div>
                    <p className="display text-4xl leading-none" data-testid="report-interview-score">
                      {report.interview_score !== null ? `${report.interview_score}%` : "—"}
                    </p>
                  </div>
                </div>

                {/* Compact Summary Columns: separate resume gaps vs interview performance */}
                <div className="grid gap-4 md:grid-cols-2">
                  <div>
                    <h3 className="mb-2 text-xs font-bold uppercase tracking-wider subtle">
                      Missing &amp; partial skills
                    </h3>
                    {skillGaps.length === 0 ? (
                      <p className="inline-flex items-center gap-1.5 text-sm font-medium text-teal-700 dark:text-teal-300">
                        <CheckCircle2 size={15} aria-hidden="true" />
                        No evidence gaps identified.
                      </p>
                    ) : (
                      <ul className="space-y-1.5 text-sm" data-testid="report-skill-gaps">
                        {skillGaps.map((gap) => (
                          <li key={gap.requirementId} className="flex items-start justify-between gap-2">
                            <span className="min-w-0">
                              <strong className="font-semibold">{gap.skillName}</strong>
                              <span className="subtle"> — {gap.summary}</span>
                            </span>
                            <Badge tone={gap.status === "partial" ? "amber" : "rose"} className="shrink-0">
                              {gap.status === "partial" ? "Partial" : "No Evidence"}
                            </Badge>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div>
                    <h3 className="mb-2 text-xs font-bold uppercase tracking-wider subtle">
                      Interview improvement areas
                    </h3>
                    {report.interview_score === null ? (
                      <p className="text-sm subtle">Interview not completed.</p>
                    ) : improvementAreas.length === 0 ? (
                      <p className="inline-flex items-center gap-1.5 text-sm font-medium text-teal-700 dark:text-teal-300">
                        <CheckCircle2 size={15} aria-hidden="true" />
                        No major improvement areas flagged.
                      </p>
                    ) : (
                      <ul className="list-disc space-y-1 pl-5 text-sm" data-testid="report-improvement-areas">
                        {improvementAreas.map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>

                {/* Optional secondary details (closed by default) */}
                <details className="group border-t border-[var(--border)] pt-3">
                  <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 text-xs font-bold text-teal-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600 dark:text-teal-300">
                    <ChevronDown size={14} className="transition-transform group-open:rotate-180" aria-hidden="true" />
                    View detailed backend record
                  </summary>

                  <div className="mt-4 space-y-4">
                    {report.answer_evaluations.length > 0 && (
                      <div>
                        <h4 className="mb-2 text-xs font-bold uppercase tracking-wider subtle">
                          Question-level evaluation
                        </h4>
                        <div className="space-y-2">
                          {report.answer_evaluations.map((ev, index) => {
                            const entry = report.transcript.find((t) => t.question_id === ev.question_id);
                            return (
                              <div
                                key={ev.question_id}
                                className="rounded-lg border border-[var(--border)] bg-[var(--surface-muted)]/50 px-3.5 py-2.5 text-xs"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="font-bold">
                                    Q{index + 1}: {entry?.question ?? ev.question_id}
                                  </span>
                                  <Badge tone={ev.score >= 3 ? "teal" : ev.score >= 1 ? "amber" : "rose"}>
                                    {ev.score}/4
                                  </Badge>
                                </div>
                                <p className="mt-1 subtle">
                                  <strong>Answer:</strong>{" "}
                                  {entry?.skipped ? "Skipped" : entry?.answer || "Unanswered"}
                                </p>
                                <p className="mt-1">{ev.justification}</p>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <div>
                      <h4 className="mb-2 text-xs font-bold uppercase tracking-wider subtle">
                        Full ATS requirement evidence
                      </h4>
                      <ul className="grid gap-2 md:grid-cols-2">
                        {report.assessment.requirements.map((item) => {
                          const req = reqLookup.get(item.requirement_id);
                          return (
                            <li
                              key={item.requirement_id}
                              className="rounded-lg border border-[var(--border)] px-3 py-2 text-xs"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-bold">
                                  {req?.skill_name ?? item.requirement_id}
                                </span>
                                <EvidenceBadge status={item.status} />
                              </div>
                              <p className="mt-1 subtle">{item.explanation}</p>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  </div>
                </details>
              </div>
            ) : null}
          </Card>

          {/* Compact Candidate Comparison directly below summary */}
          <Card className="p-5">
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <h2 id="comparison-caption" className="section-title">
                Candidate comparison
              </h2>
              <p className="text-xs subtle">
                Same approved role{jobProfile ? ` (${jobProfile.job_title}, v${jobProfile.version})` : ""} — select a
                candidate to view their summary.
              </p>
            </div>

            {compareError && (
              <p
                role="alert"
                className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200"
              >
                {compareError}
              </p>
            )}

            <div
              tabIndex={0}
              role="region"
              aria-labelledby="comparison-caption"
              className="comparison-table-wrapper rounded-lg border border-[var(--border)]"
            >
              <table className="comparison-table text-left text-sm">
                <caption className="sr-only">
                  Comparison of synthetic candidates for the active approved job profile
                </caption>
                <thead className="bg-[var(--surface-muted)] text-xs font-bold uppercase tracking-wider subtle">
                  <tr>
                    <th scope="col" className="px-4 py-2.5">Candidate</th>
                    <th scope="col" className="px-4 py-2.5">ATS Score</th>
                    <th scope="col" className="px-4 py-2.5">Interview Score</th>
                    <th scope="col" className="px-4 py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {comparisonRows.map((row) => {
                    const isSelected = activeRecord?.assessment.candidate_id === row.candidateId;
                    return (
                      <tr
                        key={row.candidateId}
                        className={isSelected ? "bg-teal-50/50 dark:bg-teal-950/30" : undefined}
                      >
                        <th scope="row" className="px-4 py-2.5 font-semibold">
                          <button
                            type="button"
                            onClick={() => setSelectedId(row.candidateId)}
                            className="text-left hover:text-teal-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600 dark:hover:text-teal-300"
                          >
                            {row.name}
                          </button>
                        </th>
                        <td data-label="ATS Score" className="px-4 py-2.5 mono">
                          {row.atsScore}%
                        </td>
                        <td data-label="Interview Score" className="px-4 py-2.5 mono">
                          {row.interviewScore !== null ? `${row.interviewScore}%` : "—"}
                        </td>
                        <td data-label="Status" className="px-4 py-2.5">
                          <WorkflowStatusBadge status={row.status} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}
    </>
  );
}
