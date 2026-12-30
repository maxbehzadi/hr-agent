import type {
  ExecutionEvent,
  ExecutionPipelineStage,
  ExecutionRunState,
  ExecutionSnapshot,
  ExecutionStepState,
  ExecutionWorkflow,
} from "@/lib/types";

export const DEFAULT_PIPELINES: Record<ExecutionWorkflow, ExecutionPipelineStage[]> = {
  job_analysis: [
    { id: "document_reading", label: "Document Reading" },
    { id: "context", label: "Context" },
    { id: "prompt_preparation", label: "Prompt Preparation" },
    { id: "llm_call", label: "LLM Call" },
    { id: "validation", label: "Validation" },
    { id: "weight_normalization", label: "Weight Normalization" },
    { id: "draft_profile", label: "Draft Profile" },
  ],
  resume_assessment: [
    { id: "document_reading", label: "Document Reading" },
    { id: "context", label: "Context" },
    { id: "prompt_preparation", label: "Prompt Preparation" },
    { id: "llm_call", label: "LLM Call" },
    { id: "evidence_validation", label: "Evidence Validation" },
    { id: "weighted_scoring", label: "Weighted Scoring" },
    { id: "assessment_report", label: "Assessment Report" },
  ],
  interview_preparation: [
    { id: "job_profile", label: "Job Profile" },
    { id: "role_tasks", label: "Role Tasks" },
    { id: "context", label: "Context" },
    { id: "llm_call", label: "LLM Call" },
    { id: "question_validation", label: "Question Validation" },
    { id: "interview_ready", label: "Interview Ready" },
  ],
  interview_evaluation: [
    { id: "transcript_reading", label: "Transcript Reading" },
    { id: "rubric_preparation", label: "Rubric Preparation" },
    { id: "llm_call", label: "LLM Call" },
    { id: "validation", label: "Validation" },
    { id: "score_calculation", label: "Score Calculation" },
    { id: "final_report", label: "Final Report" },
  ],
};

export const EXECUTION_EVENT_TYPES = [
  "workflow_started",
  "step_started",
  "step_completed",
  "llm_call_started",
  "llm_call_completed",
  "tool_call_started",
  "tool_call_completed",
  "function_started",
  "function_completed",
  "validation_failed",
  "retry_started",
  "workflow_completed",
  "workflow_failed",
] as const;

export const MAX_TRACKED_RUNS = 10;

export interface ExecutionVisualizerState {
  activeRunId: string | null;
  displayRunId: string | null;
  runOrder: string[];
  runs: Record<string, ExecutionRunState>;
}

export const initialExecutionState: ExecutionVisualizerState = {
  activeRunId: null,
  displayRunId: null,
  runOrder: [],
  runs: {},
};

function createSteps(
  workflow: ExecutionWorkflow,
  pipeline: ExecutionPipelineStage[] | null | undefined,
): ExecutionStepState[] {
  const stages = pipeline && pipeline.length > 0 ? pipeline : DEFAULT_PIPELINES[workflow];
  return stages.map((stage) => ({
    id: stage.id,
    label: stage.label,
    status: "pending",
    operation: null,
    type: null,
    attempt: 1,
    callCount: 0,
    durationMs: null,
    model: null,
    errorCategory: null,
  }));
}

function parseTimestampMs(iso: string): number {
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : Date.now();
}

function pruneRuns(
  runOrder: string[],
  runs: Record<string, ExecutionRunState>,
): { runOrder: string[]; runs: Record<string, ExecutionRunState> } {
  if (runOrder.length <= MAX_TRACKED_RUNS) {
    return { runOrder, runs };
  }
  const keep = runOrder.slice(runOrder.length - MAX_TRACKED_RUNS);
  const nextRuns: Record<string, ExecutionRunState> = {};
  for (const id of keep) {
    if (runs[id]) nextRuns[id] = runs[id];
  }
  return { runOrder: keep, runs: nextRuns };
}

export function applyExecutionEvent(
  state: ExecutionVisualizerState,
  event: ExecutionEvent,
): ExecutionVisualizerState {
  if (!event || !event.run_id || !event.event_id) {
    return state;
  }

  const existing = state.runs[event.run_id];
  if (existing && (existing.seenEventIds[event.event_id] || event.sequence <= existing.lastSequence)) {
    return state;
  }

  const run: ExecutionRunState = existing
    ? {
        ...existing,
        steps: existing.steps.map((step) => ({ ...step })),
        seenEventIds: { ...existing.seenEventIds, [event.event_id]: true },
        lastSequence: event.sequence,
      }
    : {
        runId: event.run_id,
        workflow: event.workflow,
        status: "running",
        steps: createSteps(event.workflow, event.pipeline),
        currentStepId: null,
        currentOperation: null,
        currentType: null,
        model: null,
        attempt: 1,
        retryCount: 0,
        errorCategory: null,
        startedAtMs: parseTimestampMs(event.timestamp),
        durationMs: null,
        lastSequence: event.sequence,
        seenEventIds: { [event.event_id]: true },
      };

  // Update pipeline if workflow_started arrives with authoritative backend stages.
  if (event.event_type === "workflow_started") {
    run.workflow = event.workflow;
    run.status = "running";
    run.startedAtMs = parseTimestampMs(event.timestamp);
    run.durationMs = null;
    run.errorCategory = null;
    run.attempt = event.attempt || 1;
    run.currentStepId = event.step;
    run.currentOperation = event.operation;
    run.currentType = event.type;
    if (event.pipeline && event.pipeline.length > 0 && !existing) {
      run.steps = createSteps(event.workflow, event.pipeline);
    }
  } else if (event.event_type === "workflow_completed") {
    run.status = "completed";
    run.durationMs = event.duration_ms ?? Math.max(0, parseTimestampMs(event.timestamp) - run.startedAtMs);
    run.errorCategory = null;
    run.currentStepId = event.step;
    run.currentOperation = event.operation;
    run.currentType = event.type;
  } else if (event.event_type === "workflow_failed") {
    run.status = "failed";
    run.durationMs = event.duration_ms ?? Math.max(0, parseTimestampMs(event.timestamp) - run.startedAtMs);
    run.errorCategory = event.error_category ?? "execution_error";
    run.currentStepId = event.step;
    run.currentOperation = event.operation;
    run.currentType = event.type;
    const failedIndex = run.steps.findIndex((s) => s.id === event.step);
    if (failedIndex >= 0 && run.steps[failedIndex].status !== "completed") {
      run.steps[failedIndex].status = "failed";
      run.steps[failedIndex].errorCategory = run.errorCategory;
    }
  } else {
    let stepIndex = run.steps.findIndex((s) => s.id === event.step);
    if (stepIndex < 0) {
      run.steps.push({
        id: event.step,
        label: event.step_label,
        status: "pending",
        operation: null,
        type: null,
        attempt: 1,
        callCount: 0,
        durationMs: null,
        model: null,
        errorCategory: null,
      });
      stepIndex = run.steps.length - 1;
    }

    const step = run.steps[stepIndex];
    step.operation = event.operation;
    step.type = event.type;
    step.attempt = Math.max(step.attempt, event.attempt || 1);
    if (event.model) {
      step.model = event.model;
      run.model = event.model;
    }

    run.currentStepId = step.id;
    run.currentOperation = event.operation;
    run.currentType = event.type;
    run.attempt = Math.max(1, event.attempt || 1);

    if (
      event.event_type === "step_started" ||
      event.event_type === "llm_call_started" ||
      event.event_type === "tool_call_started" ||
      event.event_type === "function_started"
    ) {
      step.callCount += 1;
      step.status = "running";
      step.errorCategory = null;
      run.status = "running";
    } else if (
      event.event_type === "step_completed" ||
      event.event_type === "llm_call_completed" ||
      event.event_type === "tool_call_completed" ||
      event.event_type === "function_completed"
    ) {
      step.status = event.status === "failed" ? "failed" : "completed";
      if (event.duration_ms !== null) {
        step.durationMs = event.duration_ms;
      }
      if (event.error_category) {
        step.errorCategory = event.error_category;
      }
    } else if (event.event_type === "validation_failed") {
      step.status = "failed";
      step.errorCategory = event.error_category ?? "validation_failed";
      run.errorCategory = step.errorCategory;
    } else if (event.event_type === "retry_started") {
      step.status = "retrying";
      step.errorCategory = event.error_category ?? step.errorCategory;
      run.status = "retrying";
      run.retryCount += 1;
      if (event.error_category) {
        run.errorCategory = event.error_category;
      }
    }
  }

  const nextRunOrder = state.runOrder.includes(event.run_id)
    ? [...state.runOrder.filter((id) => id !== event.run_id), event.run_id]
    : [...state.runOrder, event.run_id];
  const mergedRuns = { ...state.runs, [event.run_id]: run };
  const pruned = pruneRuns(nextRunOrder, mergedRuns);

  let activeRunId = state.activeRunId;
  if (event.event_type === "workflow_started") {
    activeRunId = event.run_id;
  } else if (event.event_type === "workflow_completed" || event.event_type === "workflow_failed") {
    if (activeRunId === event.run_id) {
      activeRunId = null;
    }
  } else if (activeRunId === null && run.status === "running") {
    activeRunId = event.run_id;
  }

  // Always show the active run, or the run whose event just arrived if idle.
  const displayRunId =
    activeRunId && pruned.runs[activeRunId]
      ? activeRunId
      : pruned.runs[event.run_id]
        ? event.run_id
        : state.displayRunId;

  return {
    activeRunId: activeRunId && pruned.runs[activeRunId] ? activeRunId : null,
    displayRunId,
    runOrder: pruned.runOrder,
    runs: pruned.runs,
  };
}

export function applyExecutionSnapshot(
  state: ExecutionVisualizerState,
  snapshot: ExecutionSnapshot,
): ExecutionVisualizerState {
  if (!snapshot || !Array.isArray(snapshot.events) || snapshot.events.length === 0) {
    return state;
  }
  let next = state;
  for (const event of snapshot.events) {
    next = applyExecutionEvent(next, event);
  }
  return next;
}

export function resetExecutionState(): ExecutionVisualizerState {
  return initialExecutionState;
}
