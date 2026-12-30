"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowRight,
  Clock3,
  Loader2,
  MessageSquareText,
  Play,
  RefreshCw,
  Send,
  SkipForward,
} from "lucide-react";
import { useAppData } from "@/components/app-provider";
import { PageHeader } from "@/components/page-header";
import { WorkflowStatusBadge } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Textarea } from "@/components/ui/field";
import { computeInterviewPoints } from "@/lib/report-summary";
import type { InterviewState } from "@/lib/types";
import { api, ApiError } from "@/services/api";

function formatCountdown(seconds: number): string {
  const clamped = Math.max(0, Math.ceil(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export default function InterviewPage() {
  return (
    <Suspense fallback={<p className="text-sm subtle">Loading interview…</p>}>
      <InterviewWorkspace />
    </Suspense>
  );
}

function InterviewWorkspace() {
  const search = useSearchParams();
  const { jobProfile, candidates, setCandidateStatus, setCandidateReport } = useAppData();

  const interviewCandidates = candidates.filter((item) => item.sessionId !== null);
  const [selectedCandidateId, setSelectedCandidateId] = useState<string | null>(null);

  const activeRecord =
    interviewCandidates.find(
      (item) => item.assessment.candidate_id === (selectedCandidateId ?? search.get("candidate")),
    ) ?? interviewCandidates[0];

  const sessionId = search.get("session") && activeRecord?.sessionId === search.get("session")
    ? search.get("session")
    : activeRecord?.sessionId ?? null;

  const [state, setState] = useState<InterviewState | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(300);
  const deadlineMsRef = useRef<number | null>(null);

  const [answer, setAnswer] = useState("");
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [evaluating, setEvaluating] = useState(false);
  const [error, setError] = useState("");
  const [evalError, setEvalError] = useState("");

  const submittingRef = useRef(false);
  const autoEvaluatedRef = useRef<Set<string>>(new Set());

  const activeCandidateId = activeRecord?.assessment.candidate_id ?? null;

  const applyAuthoritativeState = useCallback(
    (next: InterviewState) => {
      setState(next);
      setRemainingSeconds(next.status === "interview_ready" ? 300 : next.remaining_seconds);
      if (next.status === "interview_in_progress") {
        deadlineMsRef.current = Date.now() + next.remaining_seconds * 1000;
      } else {
        deadlineMsRef.current = null;
      }
      if (activeCandidateId) {
        setCandidateStatus(activeCandidateId, next.status);
      }
    },
    [activeCandidateId, setCandidateStatus],
  );

  const syncState = useCallback(
    async (sid: string) => {
      setLoading(true);
      setError("");
      try {
        const latest = await api.getInterviewState(sid);
        applyAuthoritativeState(latest);
      } catch (err) {
        setError(
          err instanceof ApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : "Could not load interview session.",
        );
      } finally {
        setLoading(false);
      }
    },
    [applyAuthoritativeState],
  );

  useEffect(() => {
    if (!sessionId) {
      setState(null);
      return;
    }
    void syncState(sessionId);
  }, [sessionId, syncState]);

  // Synchronize countdown display with backend deadline while active
  useEffect(() => {
    if (!sessionId || state?.status !== "interview_in_progress") return;

    const timer = window.setInterval(() => {
      if (deadlineMsRef.current === null) return;
      const secs = Math.max(0, (deadlineMsRef.current - Date.now()) / 1000);
      setRemainingSeconds(secs);
      if (secs <= 0) {
        window.clearInterval(timer);
        void syncState(sessionId);
      }
    }, 500);

    const resync = window.setInterval(() => {
      void syncState(sessionId);
    }, 15000);

    return () => {
      window.clearInterval(timer);
      window.clearInterval(resync);
    };
  }, [sessionId, state?.status, syncState]);

  const runEvaluation = useCallback(
    async (sid: string) => {
      if (!activeCandidateId) return;
      setEvaluating(true);
      setEvalError("");
      try {
        const report = await api.evaluateInterview(sid);
        setCandidateReport(activeCandidateId, report);
        setState((current) =>
          current
            ? {
                ...current,
                status: "evaluated",
                current_question: null,
                question_number: null,
                remaining_seconds: 0,
              }
            : current,
        );
      } catch (err) {
        setEvalError(
          err instanceof ApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : "Evaluation failed. The completed transcript is preserved for retry.",
        );
      } finally {
        setEvaluating(false);
      }
    },
    [activeCandidateId, setCandidateReport],
  );

  // Automatically trigger evaluation once interview finishes
  useEffect(() => {
    if (!sessionId || state?.status !== "interview_completed") return;
    if (autoEvaluatedRef.current.has(sessionId)) return;
    autoEvaluatedRef.current.add(sessionId);
    void runEvaluation(sessionId);
  }, [sessionId, state?.status, runEvaluation]);

  const handleStart = async () => {
    if (!sessionId || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setError("");
    try {
      const started = await api.startInterview(sessionId);
      applyAuthoritativeState(started);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Could not start the interview.",
      );
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const handleAnswer = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!sessionId || !state?.current_question || state.status !== "interview_in_progress") return;
    if (submittingRef.current) return;

    const trimmed = answer.trim();
    if (!trimmed) {
      setError("Enter an answer before submitting, or click Skip question.");
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    setError("");
    try {
      const next = await api.submitAnswer(sessionId, state.current_question.question_id, trimmed);
      setAnswer("");
      applyAuthoritativeState(next);
    } catch (err) {
      if (err instanceof ApiError && (err.code === "interview_expired" || err.code === "invalid_state")) {
        setError(
          err.code === "interview_expired"
            ? "Interview time has expired. Loading completed status…"
            : `${err.message} Refreshing session status…`,
        );
        await syncState(sessionId);
      } else {
        setError(
          err instanceof ApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : "Could not submit answer.",
        );
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const handleSkip = async () => {
    if (!sessionId || !state?.current_question || state.status !== "interview_in_progress") return;
    if (submittingRef.current) return;

    submittingRef.current = true;
    setSubmitting(true);
    setError("");
    try {
      const next = await api.skipQuestion(sessionId, state.current_question.question_id);
      setAnswer("");
      applyAuthoritativeState(next);
    } catch (err) {
      if (err instanceof ApiError && (err.code === "interview_expired" || err.code === "invalid_state")) {
        setError(
          err.code === "interview_expired"
            ? "Interview time has expired. Loading completed status…"
            : `${err.message} Refreshing session status…`,
        );
        await syncState(sessionId);
      } else {
        setError(
          err instanceof ApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : "Could not skip question.",
        );
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const totalQuestions = state?.total_questions ?? 5;
  const displayQuestionNum = state?.question_number ?? 0;
  const isUrgent = state?.status === "interview_in_progress" && remainingSeconds <= 60;

  return (
    <>
      <PageHeader
        eyebrow="Step 3 / Technical interview"
        title="Timed five-question interview."
        description="One question is presented at a time. The five-minute countdown starts only when you explicitly begin and stays synchronized with the backend."
      />

      {!activeRecord || !sessionId ? (
        <Card className="p-10 text-center">
          <MessageSquareText className="mx-auto mb-3 text-teal-700" size={28} />
          <h2 className="section-title">No prepared interview yet</h2>
          <p className="mx-auto mt-2 max-w-md text-sm subtle">
            Assess an eligible synthetic candidate resume first so the backend can prepare a five-question interview
            session.
          </p>
          <Link
            href="/candidates"
            className="mt-5 inline-flex min-h-10 items-center gap-2 rounded-lg bg-teal-700 px-4 text-sm font-bold text-white hover:bg-teal-800"
          >
            Go to resume assessment <ArrowRight size={16} />
          </Link>
        </Card>
      ) : (
        <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_300px]">
          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border)] p-5">
              <div>
                <label className="field-label" htmlFor="interview-candidate">
                  Candidate
                </label>
                <select
                  id="interview-candidate"
                  className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-bold"
                  value={activeRecord.assessment.candidate_id}
                  onChange={(e) => {
                    setSelectedCandidateId(e.target.value);
                    setAnswer("");
                    setError("");
                    setEvalError("");
                  }}
                >
                  {interviewCandidates.map((item) => (
                    <option key={item.assessment.candidate_id} value={item.assessment.candidate_id}>
                      {item.assessment.candidate_name}
                    </option>
                  ))}
                </select>
                {jobProfile && <p className="mt-1 text-xs subtle">{jobProfile.job_title}</p>}
              </div>
              <div className="flex items-center gap-3">
                <div
                  className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 font-mono text-sm font-bold ${
                    isUrgent
                      ? "border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200"
                      : "border-[var(--border)] bg-[var(--surface-muted)]"
                  }`}
                  aria-live="off"
                  data-testid="countdown-timer"
                >
                  <Clock3 size={16} />
                  {formatCountdown(remainingSeconds)}
                </div>
                <WorkflowStatusBadge status={state?.status ?? activeRecord.status} />
              </div>
            </div>

            <div className="p-6 sm:p-8">
              {loading && !state ? (
                <div className="flex items-center justify-center gap-2 py-12 text-sm subtle">
                  <Loader2 size={18} className="animate-spin" /> Loading interview session…
                </div>
              ) : state?.status === "interview_ready" ? (
                <div className="py-8 text-center">
                  <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-full bg-teal-50 text-teal-700 dark:bg-teal-950 dark:text-teal-300">
                    <Play size={22} />
                  </div>
                  <h2 className="section-title text-xl">Ready to begin for {activeRecord.assessment.candidate_name}</h2>
                  <p className="mx-auto mt-2 max-w-md text-sm subtle">
                    This simulated interview contains 5 technical questions and a single 5-minute countdown. The timer
                    begins only when you click Start interview.
                  </p>
                  <Button type="button" className="mt-6" onClick={() => void handleStart()} disabled={submitting}>
                    {submitting ? <Loader2 size={16} className="animate-spin" /> : <Play size={16} />}
                    {submitting ? "Starting…" : "Start interview"}
                  </Button>
                </div>
              ) : state?.status === "interview_in_progress" && state.current_question ? (
                <div className="space-y-6">
                  <div>
                    <div className="mb-2 flex items-center justify-between text-xs font-bold uppercase tracking-wider subtle">
                      <span data-testid="question-progress">
                        Question {displayQuestionNum} of {totalQuestions}
                      </span>
                      <span>Educational simulation</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-[var(--surface-muted)]">
                      <div
                        className="h-full rounded-full bg-teal-600 transition-[width]"
                        style={{ width: `${(displayQuestionNum / totalQuestions) * 100}%` }}
                      />
                    </div>
                  </div>

                  <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] p-5">
                    <p className="eyebrow mb-2">Current question</p>
                    <p className="text-base leading-relaxed font-semibold" data-testid="current-question">
                      {state.current_question.text}
                    </p>
                  </div>

                  <form onSubmit={handleAnswer} className="space-y-4" noValidate>
                    <div>
                      <label className="field-label" htmlFor="interview-answer">
                        Your answer
                      </label>
                      <Textarea
                        id="interview-answer"
                        name="answer"
                        className="min-h-32"
                        value={answer}
                        disabled={submitting}
                        onChange={(e) => {
                          setAnswer(e.target.value);
                          if (error) setError("");
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                            e.preventDefault();
                            void handleAnswer(e as unknown as React.FormEvent<HTMLFormElement>);
                          }
                        }}
                        placeholder="Write a concise, practical technical answer…"
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => void handleSkip()}
                        disabled={submitting}
                      >
                        <SkipForward size={15} /> Skip question
                      </Button>
                      <Button type="submit" disabled={submitting}>
                        {submitting ? <Loader2 size={16} className="animate-spin" /> : <Send size={15} />}
                        {submitting ? "Submitting…" : "Submit answer"}
                      </Button>
                    </div>
                  </form>
                </div>
              ) : state?.status === "interview_completed" ? (
                <div className="space-y-4 py-6 text-center">
                  <h2 className="section-title text-xl">Interview completed</h2>
                  {evaluating ? (
                    <p className="inline-flex items-center gap-2 text-sm subtle" role="status">
                      <Loader2 size={16} className="animate-spin" /> Evaluating interview responses…
                    </p>
                  ) : evalError ? (
                    <div
                      role="alert"
                      className="mx-auto max-w-lg rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200"
                    >
                      <p className="mb-3">{evalError}</p>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => void runEvaluation(sessionId)}
                      >
                        <RefreshCw size={14} /> Retry evaluation
                      </Button>
                    </div>
                  ) : (
                    <Button type="button" onClick={() => void runEvaluation(sessionId)}>
                      Evaluate interview
                    </Button>
                  )}
                </div>
              ) : state?.status === "evaluated" ? (
                (() => {
                  const points = computeInterviewPoints(activeRecord.report);
                  return (
                    <div className="space-y-5 py-2">
                      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--border)] pb-4">
                        <div>
                          <p className="eyebrow mb-1">Interview result</p>
                          <h2 className="section-title text-xl">Evaluation complete</h2>
                          <p className="mt-0.5 text-sm subtle">
                            {activeRecord.assessment.candidate_name}
                          </p>
                        </div>
                        <div className="flex items-center gap-5">
                          <div className="text-right">
                            <p className="display text-4xl leading-none" data-testid="interview-final-score">
                              {activeRecord.report?.interview_score !== null &&
                              activeRecord.report?.interview_score !== undefined
                                ? `${activeRecord.report.interview_score}%`
                                : "—"}
                            </p>
                            <p className="mt-1 text-[10px] font-bold uppercase tracking-wider subtle">
                              Interview score
                            </p>
                          </div>
                          <div className="border-l border-[var(--border)] pl-5 text-right">
                            <p className="mono text-lg font-bold" data-testid="interview-total-points">
                              Total: {points.earned}/{points.max}
                            </p>
                            <p className="mt-0.5 text-[11px] subtle">
                              ATS: {activeRecord.assessment.ats_score}%
                            </p>
                          </div>
                        </div>
                      </div>

                      {points.rows.length > 0 && (
                        <ul
                          data-testid="interview-question-scores"
                          className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)]"
                        >
                          {points.rows.map((row) => {
                            const barTone =
                              row.score >= 3
                                ? "bg-teal-600 dark:bg-teal-400"
                                : row.score >= 1
                                  ? "bg-amber-500 dark:bg-amber-400"
                                  : "bg-rose-400 dark:bg-rose-500";
                            return (
                              <li
                                key={row.questionId}
                                className="flex items-center gap-4 px-4 py-2.5 text-sm"
                              >
                                <span className="w-28 shrink-0 font-semibold">
                                  Question {row.number}
                                </span>
                                <div className="h-2 flex-1 overflow-hidden rounded-full bg-[var(--surface-muted)]">
                                  <div
                                    className={`h-full rounded-full ${barTone}`}
                                    style={{ width: `${(row.score / row.max) * 100}%` }}
                                  />
                                </div>
                                <span className="mono w-12 shrink-0 text-right font-bold">
                                  {row.score}/{row.max}
                                </span>
                              </li>
                            );
                          })}
                        </ul>
                      )}

                      <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
                        <Link
                          href={`/results?candidate=${encodeURIComponent(activeRecord.assessment.candidate_id)}`}
                          className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-teal-700 px-5 text-sm font-bold text-white hover:bg-teal-800"
                        >
                          View final report <ArrowRight size={16} />
                        </Link>
                      </div>
                    </div>
                  );
                })()
              ) : null}

              {error && (
                <p
                  role="alert"
                  className="mt-5 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200"
                >
                  {error}
                </p>
              )}
            </div>
          </Card>

          <div className="space-y-4">
            <Card className="p-5">
              <p className="eyebrow mb-2">Session timing</p>
              <p className="text-sm leading-relaxed subtle">
                One 5-minute deadline is established by the backend when you click Start interview. Unused time carries
                forward across questions.
              </p>
            </Card>
            <Card className="p-5">
              <p className="eyebrow mb-2">Candidate summary</p>
              <p className="text-sm font-bold">{activeRecord.assessment.candidate_name}</p>
              <p className="mt-1 text-xs subtle">
                ATS score: {activeRecord.assessment.ats_score}% (kept separate from interview score).
              </p>
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
