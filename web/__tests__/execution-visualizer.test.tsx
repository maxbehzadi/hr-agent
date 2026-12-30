import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProvider } from "@/components/app-provider";
import { Shell } from "@/components/shell";
import {
  applyExecutionEvent,
  DEFAULT_PIPELINES,
  initialExecutionState,
} from "@/lib/execution-reducer";
import type { ExecutionEvent } from "@/lib/types";
import { api } from "@/services/api";

let mockPathname = "/";

vi.mock("next/navigation", () => ({
  usePathname: () => mockPathname,
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/services/api", async () => {
  const actual = await vi.importActual<typeof import("@/services/api")>("@/services/api");
  return {
    ...actual,
    api: {
      ...actual.api,
      health: vi.fn(),
      getLatestExecution: vi.fn(),
    },
  };
});

class MockEventSource {
  static instances: MockEventSource[] = [];
  url: string;
  onopen: ((ev: Event) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  listeners: Record<string, Array<(ev: MessageEvent<string>) => void>> = {};
  closed = false;

  constructor(url: string) {
    this.url = url;
    MockEventSource.instances.push(this);
  }

  addEventListener(type: string, cb: (ev: MessageEvent<string>) => void) {
    this.listeners[type] = this.listeners[type] ?? [];
    this.listeners[type].push(cb);
  }

  removeEventListener(type: string, cb: (ev: MessageEvent<string>) => void) {
    this.listeners[type] = (this.listeners[type] ?? []).filter((item) => item !== cb);
  }

  emit(type: string, payload: ExecutionEvent) {
    const ev = { data: JSON.stringify(payload) } as MessageEvent<string>;
    for (const cb of this.listeners[type] ?? []) {
      cb(ev);
    }
  }

  close() {
    this.closed = true;
  }
}

function makeEvent(overrides: Partial<ExecutionEvent>): ExecutionEvent {
  const runId = overrides.run_id ?? "RUN-001";
  const seq = overrides.sequence ?? 1;
  return {
    run_id: runId,
    sequence: seq,
    event_id: overrides.event_id ?? `${runId}:${seq}`,
    timestamp: overrides.timestamp ?? "2026-12-30T16:00:00Z",
    event_type: overrides.event_type ?? "workflow_started",
    workflow: overrides.workflow ?? "job_analysis",
    step: overrides.step ?? "document_reading",
    step_label: overrides.step_label ?? "Document Reading",
    operation: overrides.operation ?? "job_analysis",
    type: overrides.type ?? "workflow",
    status: overrides.status ?? "running",
    attempt: overrides.attempt ?? 1,
    duration_ms: overrides.duration_ms ?? null,
    model: overrides.model ?? null,
    error_category: overrides.error_category ?? null,
    pipeline: overrides.pipeline ?? null,
  };
}

describe("execution-reducer", () => {
  it("deduplicates events, isolates runs, and tracks retries and repeated calls", () => {
    let state = initialExecutionState;
    state = applyExecutionEvent(
      state,
      makeEvent({
        sequence: 1,
        event_type: "workflow_started",
        pipeline: DEFAULT_PIPELINES.job_analysis,
      }),
    );
    const llmStart = makeEvent({
      sequence: 2,
      event_type: "llm_call_started",
      step: "llm_call",
      step_label: "LLM Call",
      operation: "OpenAIClient.generate",
      type: "llm_call",
      status: "running",
      model: "gemma-4-e2b-it",
      attempt: 1,
    });
    state = applyExecutionEvent(state, llmStart);
    // Duplicate event must be ignored
    state = applyExecutionEvent(state, llmStart);
    expect(state.runs["RUN-001"].steps.find((s) => s.id === "llm_call")?.callCount).toBe(1);

    // Retry + second call increments callCount and retryCount
    state = applyExecutionEvent(
      state,
      makeEvent({
        sequence: 3,
        event_type: "retry_started",
        step: "llm_call",
        step_label: "LLM Call",
        operation: "analyze_job_retry",
        type: "retry",
        status: "retrying",
        attempt: 2,
        error_category: "json_invalid",
      }),
    );
    state = applyExecutionEvent(
      state,
      makeEvent({
        sequence: 4,
        event_type: "llm_call_started",
        step: "llm_call",
        step_label: "LLM Call",
        operation: "OpenAIClient.generate",
        type: "llm_call",
        status: "running",
        model: "gemma-4-e2b-it",
        attempt: 2,
      }),
    );
    expect(state.runs["RUN-001"].retryCount).toBe(1);
    expect(state.runs["RUN-001"].steps.find((s) => s.id === "llm_call")?.callCount).toBe(2);

    // Second run stays strictly isolated from RUN-001
    state = applyExecutionEvent(
      state,
      makeEvent({
        run_id: "RUN-002",
        sequence: 1,
        workflow: "resume_assessment",
        event_type: "workflow_started",
        pipeline: DEFAULT_PIPELINES.resume_assessment,
      }),
    );
    expect(state.displayRunId).toBe("RUN-002");
    expect(state.runs["RUN-001"].workflow).toBe("job_analysis");
    expect(state.runs["RUN-002"].workflow).toBe("resume_assessment");
  });
});

describe("Global ExecutionVisualizer in Shell", () => {
  beforeEach(() => {
    mockPathname = "/";
    MockEventSource.instances = [];
    vi.stubGlobal("EventSource", MockEventSource);
    vi.mocked(api.health).mockResolvedValue({
      status: "ok",
      mode: "real",
      backend_available: true,
    });
    vi.mocked(api.getLatestExecution).mockResolvedValue({
      active_run_id: null,
      latest_run_id: null,
      events: [],
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders Agent Ready, streams live SSE steps, and persists across navigation", async () => {
    const { rerender } = render(
      <AppProvider>
        <Shell>
          <div>Overview body</div>
        </Shell>
      </AppProvider>,
    );

    expect(screen.getByTestId("execution-visualizer")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Agent Ready");
    expect(screen.getAllByText("Agent Ready").length).toBeGreaterThanOrEqual(2);

    await waitFor(() => expect(MockEventSource.instances.length).toBe(1));
    const source = MockEventSource.instances[0];

    act(() => {
      source.onopen?.(new Event("open"));
      source.emit(
        "workflow_started",
        makeEvent({
          run_id: "RUN-live-1",
          sequence: 1,
          workflow: "resume_assessment",
          event_type: "workflow_started",
          pipeline: DEFAULT_PIPELINES.resume_assessment,
        }),
      );
      source.emit(
        "llm_call_started",
        makeEvent({
          run_id: "RUN-live-1",
          sequence: 2,
          workflow: "resume_assessment",
          event_type: "llm_call_started",
          step: "llm_call",
          step_label: "LLM Call",
          operation: "OpenAIClient.generate",
          type: "llm_call",
          status: "running",
          model: "gemma-4-e2b-it",
          attempt: 1,
        }),
      );
    });

    expect(screen.getByTestId("exec-step-llm_call")).toHaveAttribute("data-status", "running");
    expect(screen.getByTestId("exec-operation-type")).toHaveTextContent("LLM Call");
    expect(screen.getByTestId("exec-model")).toHaveTextContent("gemma-4-e2b-it");

    // Navigate to another page — visualizer state and SSE stream must persist
    mockPathname = "/candidates";
    rerender(
      <AppProvider>
        <Shell>
          <div>Candidates body</div>
        </Shell>
      </AppProvider>,
    );

    expect(MockEventSource.instances.length).toBe(1);
    expect(screen.getByTestId("exec-run-id")).toHaveTextContent("RUN-live-1");

    act(() => {
      source.emit(
        "function_started",
        makeEvent({
          run_id: "RUN-live-1",
          sequence: 3,
          workflow: "resume_assessment",
          event_type: "function_started",
          step: "weighted_scoring",
          step_label: "Weighted Scoring",
          operation: "score_weighted_resume",
          type: "function_execution",
          status: "running",
        }),
      );
      source.emit(
        "function_completed",
        makeEvent({
          run_id: "RUN-live-1",
          sequence: 4,
          workflow: "resume_assessment",
          event_type: "function_completed",
          step: "weighted_scoring",
          step_label: "Weighted Scoring",
          operation: "score_weighted_resume",
          type: "function_execution",
          status: "completed",
          duration_ms: 12,
        }),
      );
      source.emit(
        "workflow_completed",
        makeEvent({
          run_id: "RUN-live-1",
          sequence: 5,
          workflow: "resume_assessment",
          event_type: "workflow_completed",
          step: "assessment_report",
          step_label: "Assessment Report",
          operation: "assess_resume",
          type: "workflow",
          status: "completed",
          duration_ms: 1240,
        }),
      );
    });

    expect(screen.getByTestId("exec-step-weighted_scoring")).toHaveAttribute("data-status", "completed");
    expect(screen.getByTestId("exec-elapsed")).toHaveTextContent("1.2 s");
    expect(screen.getByText("Completed")).toBeInTheDocument();
  });
});
