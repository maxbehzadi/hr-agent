"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowRight, BarChart3, Info, Loader2 } from "lucide-react";
import { useAppData } from "@/components/app-provider";
import { PageHeader } from "@/components/page-header";
import { EvidenceBadge, WorkflowStatusBadge } from "@/components/status";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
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

  return (
    <>
      <PageHeader
        eyebrow="Step 4 / Final reports"
        title="Final report & candidate comparison."
        description="Inspect separate ATS and interview scores alongside question-level evaluations. No combined score or ranking is computed."
      />

      <div className="mb-6 flex items-start gap-3 rounded-xl border border-teal-200 bg-teal-50 p-4 text-sm text-teal-900 dark:border-teal-900 dark:bg-teal-950/60 dark:text-teal-200">
        <Info size={18} className="mt-0.5 shrink-0" />
        <p>
          <strong>Educational simulation:</strong> All candidates are synthetic. ATS score and interview score remain
          separate and are never merged into a single ranking score.
        </p>
      </div>

      {!candidates.length ? (
        <Card className="p-10 text-center">
          <BarChart3 className="mx-auto mb-3 subtle" />
          <h2 className="section-title">No reports available yet</h2>
          <p className="mt-2 text-sm subtle">Assess a synthetic candidate resume to generate ATS and interview reports.</p>
          <Link
            href="/candidates"
            className="mt-5 inline-flex min-h-10 items-center gap-2 rounded-lg bg-teal-700 px-4 text-sm font-bold text-white hover:bg-teal-800"
          >
            Go to resume assessment <ArrowRight size={16} />
          </Link>
        </Card>
      ) : (
        <div className="space-y-8">
          {/* Section E: Final Report */}
          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border)] p-5 sm:p-6">
              <div>
                <p className="eyebrow mb-1">Final report</p>
                <label className="field-label" htmlFor="report-candidate-select">
                  Select candidate
                </label>
                <select
                  id="report-candidate-select"
                  className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-bold"
                  value={activeRecord?.assessment.candidate_id ?? ""}
                  onChange={(e) => setSelectedId(e.target.value)}
                >
                  {candidates.map((item) => (
                    <option key={item.assessment.candidate_id} value={item.assessment.candidate_id}>
                      {item.assessment.candidate_name}
                    </option>
                  ))}
                </select>
              </div>
              {activeRecord && <WorkflowStatusBadge status={report?.status ?? activeRecord.status} />}
            </div>

            {loadingReport ? (
              <div className="flex items-center justify-center gap-2 p-10 text-sm subtle">
                <Loader2 size={18} className="animate-spin" /> Loading report…
              </div>
            ) : reportError ? (
              <div className="p-6 text-sm subtle" role="status">
                {reportError}
              </div>
            ) : report ? (
              <div className="space-y-6 p-5 sm:p-7">
                {report.status === "resume_rejected" && (
                  <div className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-200">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <strong>Resume Rejected</strong>
                      <Badge tone="rose">Educational simulation</Badge>
                    </div>
                    <p className="mt-1 text-xs">{report.assessment.feedback}</p>
                  </div>
                )}

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] p-5">
                    <p className="text-xs font-bold uppercase tracking-wider subtle">ATS score</p>
                    <p className="display mt-2 text-4xl" data-testid="report-ats-score">
                      {report.assessment.ats_score}%
                    </p>
                    <p className="mt-2 text-xs subtle">Weighted requirement evidence score from backend.</p>
                  </div>
                  <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] p-5">
                    <p className="text-xs font-bold uppercase tracking-wider subtle">Interview score</p>
                    <p className="display mt-2 text-4xl" data-testid="report-interview-score">
                      {report.interview_score !== null ? `${report.interview_score}%` : "N/A"}
                    </p>
                    <p className="mt-2 text-xs subtle">
                      {report.interview_score !== null
                        ? "Sum of 5 question rubric scores (0–4 each) divided by 20."
                        : "Not applicable — candidate did not complete an interview."}
                    </p>
                  </div>
                </div>

                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider subtle">Evaluation feedback</h3>
                  <p className="mt-2 text-sm leading-relaxed">{report.assessment.feedback}</p>
                </div>

                <div className="grid gap-6 md:grid-cols-2">
                  <div className="rounded-lg border border-[var(--border)] p-4">
                    <h3 className="mb-2 text-xs font-bold uppercase tracking-wider subtle">
                      Technical strengths
                    </h3>
                    {report.technical_strengths.length ? (
                      <ul className="list-disc space-y-1 pl-5 text-sm">
                        {report.technical_strengths.map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-sm subtle">No technical strengths recorded.</p>
                    )}
                  </div>
                  <div className="rounded-lg border border-[var(--border)] p-4">
                    <h3 className="mb-2 text-xs font-bold uppercase tracking-wider subtle">
                      Missing evidence & areas for improvement
                    </h3>
                    {report.technical_weaknesses.length ? (
                      <ul className="list-disc space-y-1 pl-5 text-sm">
                        {report.technical_weaknesses.map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-sm subtle">No major gaps flagged.</p>
                    )}
                  </div>
                </div>

                {report.answer_evaluations.length > 0 && (
                  <div>
                    <h3 className="mb-3 text-xs font-bold uppercase tracking-wider subtle">
                      Individual question results
                    </h3>
                    <div className="space-y-3">
                      {report.answer_evaluations.map((ev, index) => {
                        const entry = report.transcript.find((t) => t.question_id === ev.question_id);
                        return (
                          <div
                            key={ev.question_id}
                            className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <p className="text-sm font-bold">
                                Q{index + 1}: {entry?.question ?? ev.question_id}
                              </p>
                              <Badge tone={ev.score >= 3 ? "teal" : ev.score >= 1 ? "amber" : "rose"}>
                                {ev.score} / 4
                              </Badge>
                            </div>
                            <p className="mt-2 rounded bg-[var(--surface-muted)] px-3 py-2 text-xs subtle">
                              <strong>Answer:</strong>{" "}
                              {entry?.skipped
                                ? "Skipped"
                                : entry?.answer
                                  ? entry.answer
                                  : "Unanswered"}
                            </p>
                            <p className="mt-2 text-xs">{ev.justification}</p>
                            {ev.missing_elements.length > 0 && (
                              <p className="mt-1.5 text-xs subtle">
                                <strong>Missing:</strong> {ev.missing_elements.join(" ")}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div>
                  <h3 className="mb-3 text-xs font-bold uppercase tracking-wider subtle">
                    ATS requirement breakdown
                  </h3>
                  <div className="grid gap-3 md:grid-cols-2">
                    {report.assessment.requirements.map((item) => {
                      const req = reqLookup.get(item.requirement_id);
                      return (
                        <div
                          key={item.requirement_id}
                          className="rounded-lg border border-[var(--border)] p-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-bold">
                              {req?.skill_name ?? item.requirement_id}
                            </span>
                            <EvidenceBadge status={item.status} />
                          </div>
                          <p className="mt-1 text-xs subtle">{item.explanation}</p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : null}
          </Card>

          {/* Section F: Candidate Comparison Table */}
          <Card className="p-5 sm:p-7">
            <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="eyebrow mb-1">Comparison</p>
                <h2 id="comparison-caption" className="section-title">
                  Candidate comparison
                </h2>
                <p className="mt-1 text-xs subtle">
                  Only candidates assessed against the same approved job profile
                  {jobProfile ? ` (${jobProfile.job_title}, v${jobProfile.version})` : ""} are shown together. No
                  combined score or ranking is calculated.
                </p>
              </div>
            </div>

            {compareError && (
              <p
                role="alert"
                className="mb-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200"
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
                    <th scope="col" className="px-4 py-3">Synthetic candidate</th>
                    <th scope="col" className="px-4 py-3">ATS score</th>
                    <th scope="col" className="px-4 py-3">Interview score</th>
                    <th scope="col" className="px-4 py-3">Workflow status</th>
                    <th scope="col" className="px-4 py-3">Report</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {comparedReports.map((row) => (
                    <tr key={row.assessment.candidate_id}>
                      <th scope="row" className="px-4 py-3 font-semibold">
                        {row.assessment.candidate_name}
                      </th>
                      <td data-label="ATS score" className="px-4 py-3 mono">
                        {row.assessment.ats_score}%
                      </td>
                      <td data-label="Interview score" className="px-4 py-3 mono">
                        {row.interview_score !== null ? `${row.interview_score}%` : "—"}
                      </td>
                      <td data-label="Workflow status" className="px-4 py-3">
                        <WorkflowStatusBadge status={row.status} />
                      </td>
                      <td data-label="Report" className="px-4 py-3">
                        <button
                          type="button"
                          className="text-xs font-bold text-teal-700 hover:underline dark:text-teal-300"
                          onClick={() => setSelectedId(row.assessment.candidate_id)}
                        >
                          View report
                        </button>
                      </td>
                    </tr>
                  ))}
                  {nonEvaluatedSameJob.map((row) => (
                    <tr key={row.assessment.candidate_id}>
                      <th scope="row" className="px-4 py-3 font-semibold">
                        {row.assessment.candidate_name}
                      </th>
                      <td data-label="ATS score" className="px-4 py-3 mono">
                        {row.assessment.ats_score}%
                      </td>
                      <td data-label="Interview score" className="px-4 py-3 mono">
                        —
                      </td>
                      <td data-label="Workflow status" className="px-4 py-3">
                        <WorkflowStatusBadge status={row.status} />
                      </td>
                      <td data-label="Report" className="px-4 py-3">
                        <button
                          type="button"
                          className="text-xs font-bold text-teal-700 hover:underline dark:text-teal-300"
                          onClick={() => setSelectedId(row.assessment.candidate_id)}
                        >
                          View report
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}
    </>
  );
}
