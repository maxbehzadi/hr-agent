"use client";

import { useEffect, useState } from "react";
import {
  Activity,
  AlertCircle,
  BrainCircuit,
  Calculator,
  CheckCircle2,
  ChevronRight,
  Cpu,
  FileCheck2,
  FileSearch,
  FileText,
  Layers,
  ListChecks,
  Loader2,
  MessageSquareText,
  RotateCw,
  Scale,
  ScrollText,
  ShieldCheck,
  Sparkles,
  Wrench,
  X,
} from "lucide-react";
import { useAppData } from "@/components/app-provider";
import type {
  ExecutionNodeStatus,
  ExecutionOperationType,
  ExecutionRunState,
  ExecutionWorkflow,
} from "@/lib/types";
import { cn } from "@/lib/utils";

const WORKFLOW_LABELS: Record<ExecutionWorkflow, string> = {
  job_analysis: "Job Analysis",
  resume_assessment: "Resume Assessment",
  interview_preparation: "Interview Preparation",
  interview_evaluation: "Interview Evaluation",
};

const TYPE_META: Record<
  ExecutionOperationType,
  { label: string; className: string; icon: React.ComponentType<{ size?: number; className?: string }> }
> = {
  llm_call: {
    label: "LLM Call",
    className:
      "border-teal-300/70 bg-teal-50 text-teal-900 dark:border-teal-700/70 dark:bg-teal-950/60 dark:text-teal-200",
    icon: BrainCircuit,
  },
  tool_call: {
    label: "LLM Tool",
    className:
      "border-sky-300/70 bg-sky-50 text-sky-900 dark:border-sky-700/70 dark:bg-sky-950/60 dark:text-sky-200",
    icon: Wrench,
  },
  function_execution: {
    label: "Python Function",
    className:
      "border-[var(--border)] bg-[var(--surface-muted)] text-[var(--text)]",
    icon: Cpu,
  },
  validation: {
    label: "Validation",
    className:
      "border-amber-300/70 bg-amber-50 text-amber-900 dark:border-amber-700/70 dark:bg-amber-950/60 dark:text-amber-200",
    icon: ShieldCheck,
  },
  retry: {
    label: "Retry",
    className:
      "border-amber-300/70 bg-amber-50 text-amber-900 dark:border-amber-700/70 dark:bg-amber-950/60 dark:text-amber-200",
    icon: RotateCw,
  },
  step: {
    label: "Step",
    className: "border-[var(--border)] bg-[var(--surface-muted)] text-[var(--muted)]",
    icon: Layers,
  },
  workflow: {
    label: "Workflow",
    className: "border-[var(--border)] bg-[var(--surface-muted)] text-[var(--muted)]",
    icon: Activity,
  },
};

function getStepIcon(stepId: string) {
  switch (stepId) {
    case "document_reading":
      return FileText;
    case "transcript_reading":
      return ScrollText;
    case "context":
      return Layers;
    case "prompt_preparation":
    case "rubric_preparation":
      return Sparkles;
    case "llm_call":
      return BrainCircuit;
    case "validation":
    case "evidence_validation":
    case "question_validation":
      return ShieldCheck;
    case "weight_normalization":
      return Scale;
    case "weighted_scoring":
    case "score_calculation":
      return Calculator;
    case "draft_profile":
    case "job_profile":
      return FileSearch;
    case "role_tasks":
      return ListChecks;
    case "interview_ready":
      return MessageSquareText;
    case "assessment_report":
    case "final_report":
      return FileCheck2;
    default:
      return Cpu;
  }
}

function formatDuration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return "—";
  if (ms < 1000) return `${Math.max(0, Math.round(ms))} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

function StatusGlyph({ status }: { status: ExecutionNodeStatus }) {
  if (status === "completed") {
    return <CheckCircle2 size={13} className="shrink-0 text-teal-600 dark:text-teal-300" aria-hidden="true" />;
  }
  if (status === "running") {
    return (
      <Loader2
        size={13}
        className="shrink-0 animate-spin text-teal-700 motion-reduce:animate-none dark:text-teal-200"
        aria-hidden="true"
      />
    );
  }
  if (status === "retrying") {
    return (
      <RotateCw
        size={13}
        className="shrink-0 animate-spin text-amber-600 motion-reduce:animate-none dark:text-amber-300"
        aria-hidden="true"
      />
    );
  }
  if (status === "failed") {
    return <AlertCircle size={13} className="shrink-0 text-rose-600 dark:text-rose-300" aria-hidden="true" />;
  }
  return (
    <span
      className="size-2 shrink-0 rounded-full bg-slate-300 dark:bg-slate-600"
      aria-hidden="true"
    />
  );
}

function nodeClassName(status: ExecutionNodeStatus, isActive: boolean): string {
  if (status === "running") {
    return "border-teal-600 bg-teal-50/90 text-teal-950 ring-2 ring-teal-500/25 dark:border-teal-400 dark:bg-teal-950/70 dark:text-teal-100 dark:ring-teal-400/25";
  }
  if (status === "retrying") {
    return "border-amber-500 bg-amber-50/90 text-amber-950 ring-2 ring-amber-500/25 dark:border-amber-400 dark:bg-amber-950/70 dark:text-amber-100 dark:ring-amber-400/25";
  }
  if (status === "failed") {
    return "border-rose-500 bg-rose-50/90 text-rose-950 dark:border-rose-400 dark:bg-rose-950/60 dark:text-rose-100";
  }
  if (status === "completed") {
    return cn(
      "border-teal-300/80 bg-[var(--surface)] text-[var(--text)] dark:border-teal-800/80",
      isActive && "ring-1 ring-teal-400/40",
    );
  }
  return "border-[var(--border)] bg-[var(--surface-muted)]/60 text-[var(--muted)]";
}

function getAnnouncement(run: ExecutionRunState | null): string {
  if (!run) return "Agent Ready";
  const label = WORKFLOW_LABELS[run.workflow];
  if (run.status === "completed") return `${label} completed in ${formatDuration(run.durationMs)}.`;
  if (run.status === "failed") {
    return `${label} failed${run.errorCategory ? `: ${run.errorCategory}` : "."}`;
  }
  if (run.status === "retrying") {
    return `${label} retrying on attempt ${run.attempt}.`;
  }
  if (run.status === "running") return `${label} started.`;
  return "";
}

export function ExecutionVisualizer() {
  const { execution, executionConnection, clearExecution } = useAppData();
  const displayRun = execution.displayRunId ? execution.runs[execution.displayRunId] ?? null : null;
  const isRunning = displayRun?.status === "running" || displayRun?.status === "retrying";

  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!isRunning) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 250);
    return () => window.clearInterval(timer);
  }, [isRunning, displayRun?.runId]);

  const elapsedMs = displayRun
    ? displayRun.durationMs !== null
      ? displayRun.durationMs
      : Math.max(0, nowMs - displayRun.startedAtMs)
    : null;

  const typeMeta = displayRun?.currentType ? TYPE_META[displayRun.currentType] : null;
  const TypeIcon = typeMeta?.icon;

  const announcement = getAnnouncement(displayRun);

  const connectionDot =
    executionConnection === "connected"
      ? "bg-teal-500"
      : executionConnection === "connecting" || executionConnection === "reconnecting"
        ? "bg-amber-500"
        : "bg-slate-400";

  const connectionLabel =
    executionConnection === "connected"
      ? "Stream live"
      : executionConnection === "connecting"
        ? "Connecting"
        : executionConnection === "reconnecting"
          ? "Reconnecting"
          : "Stream idle";

  const statusPill = !displayRun
    ? {
        label: "Agent Ready",
        className:
          "border-[var(--border)] bg-[var(--surface-muted)] text-[var(--muted)]",
      }
    : displayRun.status === "running"
      ? {
          label: "Running",
          className:
            "border-teal-300 bg-teal-50 text-teal-900 dark:border-teal-700 dark:bg-teal-950/70 dark:text-teal-200",
        }
      : displayRun.status === "retrying"
        ? {
            label: "Retrying",
            className:
              "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/70 dark:text-amber-200",
          }
        : displayRun.status === "completed"
          ? {
              label: "Completed",
              className:
                "border-teal-300/80 bg-teal-50/70 text-teal-900 dark:border-teal-800 dark:bg-teal-950/40 dark:text-teal-200",
            }
          : {
              label: "Failed",
              className:
                "border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200",
            };

  return (
    <section
      aria-label="Live agent execution visualizer"
      data-testid="execution-visualizer"
      className="border-b border-[var(--border)] bg-[var(--surface)]/95 px-5 py-2.5 backdrop-blur-md sm:px-8 lg:px-11"
    >
      <p className="visually-hidden" role="status" aria-live="polite">
        {announcement}
      </p>

      {/* Top compact pipeline diagram */}
      {!displayRun ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-bold tracking-wide",
                statusPill.className,
              )}
            >
              <Activity size={12} aria-hidden="true" />
              Agent Ready
            </span>
            <span className="text-xs text-[var(--muted)]">
              Waiting for workflow execution. Steps stream live from the backend.
            </span>
          </div>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--muted)]">
            <span className={cn("size-2 rounded-full", connectionDot)} aria-hidden="true" />
            {connectionLabel}
          </span>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="execution-pipeline-scroll pb-1">
            <ol role="list" className="flex min-w-max items-center gap-1.5">
              {displayRun.steps.map((step, index) => {
                const Icon = getStepIcon(step.id);
                const isActive = displayRun.currentStepId === step.id;
                return (
                  <li key={step.id} className="flex items-center gap-1.5">
                    <div
                      data-testid={`exec-step-${step.id}`}
                      data-status={step.status}
                      className={cn(
                        "flex min-w-[116px] items-center gap-2 rounded-lg border px-2.5 py-1.5 transition-colors",
                        nodeClassName(step.status, isActive),
                      )}
                    >
                      <Icon size={14} className="shrink-0 opacity-85" aria-hidden="true" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[11px] font-semibold leading-tight">
                            {step.label}
                          </span>
                          <StatusGlyph status={step.status} />
                          {step.callCount > 1 && (
                            <span className="mono rounded bg-black/5 px-1 text-[9px] font-bold leading-4 dark:bg-white/10">
                              ×{step.callCount}
                            </span>
                          )}
                        </div>
                        <div className="mono truncate text-[10px] leading-tight text-[var(--muted)]">
                          {step.operation
                            ? step.operation
                            : step.status === "pending"
                              ? "pending"
                              : step.status}
                        </div>
                      </div>
                    </div>
                    {index < displayRun.steps.length - 1 && (
                      <ChevronRight
                        size={14}
                        className="shrink-0 text-[var(--muted)]/60"
                        aria-hidden="true"
                      />
                    )}
                  </li>
                );
              })}
            </ol>
          </div>

          {/* Current Operation Details row */}
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-t border-[var(--border)]/70 pt-1.5 text-[11px]">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <span
                className={cn(
                  "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider",
                  statusPill.className,
                )}
              >
                <StatusGlyph status={displayRun.status} />
                {statusPill.label}
              </span>

              <span className="font-bold text-[var(--text)]">
                {WORKFLOW_LABELS[displayRun.workflow]}
              </span>

              {displayRun.currentOperation && (
                <span className="mono text-[var(--muted)]" title="Current operation">
                  {displayRun.currentOperation}
                </span>
              )}

              {typeMeta && TypeIcon && (
                <span
                  data-testid="exec-operation-type"
                  className={cn(
                    "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold",
                    typeMeta.className,
                  )}
                >
                  <TypeIcon size={11} aria-hidden="true" />
                  {typeMeta.label}
                </span>
              )}

              {displayRun.model && (
                <span
                  data-testid="exec-model"
                  className="mono inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface-muted)] px-1.5 py-0.5 text-[10px] text-[var(--text)]"
                >
                  {displayRun.model}
                </span>
              )}

              <span className="text-[var(--muted)]">
                Attempt <strong className="text-[var(--text)]">{displayRun.attempt}</strong>
              </span>

              <span className="mono text-[var(--muted)]" data-testid="exec-elapsed">
                {formatDuration(elapsedMs)}
              </span>

              {(displayRun.status === "retrying" || displayRun.status === "failed") &&
                displayRun.errorCategory && (
                  <span
                    data-testid="exec-error"
                    className="inline-flex items-center gap-1 rounded-md border border-rose-300/70 bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium text-rose-800 dark:border-rose-800/70 dark:bg-rose-950/60 dark:text-rose-200"
                  >
                    <AlertCircle size={11} aria-hidden="true" />
                    {displayRun.errorCategory}
                  </span>
                )}
            </div>

            <div className="flex items-center gap-2.5 text-[var(--muted)]">
              <span className="inline-flex items-center gap-1">
                <span className={cn("size-1.5 rounded-full", connectionDot)} aria-hidden="true" />
                {connectionLabel}
              </span>
              <span className="mono text-[10px]" data-testid="exec-run-id">
                {displayRun.runId}
              </span>
              {!isRunning && (
                <button
                  type="button"
                  onClick={clearExecution}
                  aria-label="Clear execution visualizer"
                  className="inline-flex min-h-6 min-w-6 items-center justify-center rounded-md p-0.5 text-[var(--muted)] transition-colors hover:bg-[var(--surface-muted)] hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600"
                >
                  <X size={13} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
