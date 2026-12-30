"""Thread-safe, bounded execution event bus and context tracker.

Emits sanitized operational metadata only — never credentials, environment
variables, private URLs, prompts, raw model output, or document contents.
"""

from __future__ import annotations

import asyncio
from collections import OrderedDict
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from datetime import datetime, timezone
import re
import threading
import time
from typing import Any, Iterator, Literal
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field

ExecutionWorkflow = Literal[
    "job_analysis",
    "resume_assessment",
    "interview_preparation",
    "interview_evaluation",
]

ExecutionEventType = Literal[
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
]

ExecutionOperationType = Literal[
    "workflow",
    "step",
    "llm_call",
    "tool_call",
    "function_execution",
    "validation",
    "retry",
]

ExecutionStatus = Literal[
    "idle",
    "pending",
    "running",
    "completed",
    "retrying",
    "failed",
]

JOB_ANALYSIS_PIPELINE: list[dict[str, str]] = [
    {"id": "document_reading", "label": "Document Reading"},
    {"id": "context", "label": "Context"},
    {"id": "prompt_preparation", "label": "Prompt Preparation"},
    {"id": "llm_call", "label": "LLM Call"},
    {"id": "validation", "label": "Validation"},
    {"id": "weight_normalization", "label": "Weight Normalization"},
    {"id": "draft_profile", "label": "Draft Profile"},
]

RESUME_ASSESSMENT_PIPELINE: list[dict[str, str]] = [
    {"id": "document_reading", "label": "Document Reading"},
    {"id": "context", "label": "Context"},
    {"id": "prompt_preparation", "label": "Prompt Preparation"},
    {"id": "llm_call", "label": "LLM Call"},
    {"id": "evidence_validation", "label": "Evidence Validation"},
    {"id": "weighted_scoring", "label": "Weighted Scoring"},
    {"id": "assessment_report", "label": "Assessment Report"},
]

INTERVIEW_PREPARATION_PIPELINE: list[dict[str, str]] = [
    {"id": "job_profile", "label": "Job Profile"},
    {"id": "role_tasks", "label": "Role Tasks"},
    {"id": "context", "label": "Context"},
    {"id": "llm_call", "label": "LLM Call"},
    {"id": "question_validation", "label": "Question Validation"},
    {"id": "interview_ready", "label": "Interview Ready"},
]

INTERVIEW_EVALUATION_PIPELINE: list[dict[str, str]] = [
    {"id": "transcript_reading", "label": "Transcript Reading"},
    {"id": "rubric_preparation", "label": "Rubric Preparation"},
    {"id": "llm_call", "label": "LLM Call"},
    {"id": "validation", "label": "Validation"},
    {"id": "score_calculation", "label": "Score Calculation"},
    {"id": "final_report", "label": "Final Report"},
]

WORKFLOW_PIPELINES: dict[ExecutionWorkflow, list[dict[str, str]]] = {
    "job_analysis": JOB_ANALYSIS_PIPELINE,
    "resume_assessment": RESUME_ASSESSMENT_PIPELINE,
    "interview_preparation": INTERVIEW_PREPARATION_PIPELINE,
    "interview_evaluation": INTERVIEW_EVALUATION_PIPELINE,
}

_RUN_ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]{4,64}$")

_SAFE_ERROR_CATEGORIES: tuple[str, ...] = (
    "structured response schema failed",
    "duplicate requirement",
    "original_text is not an exact source excerpt",
    "supporting_evidence is not an exact source excerpt",
    "supporting_evidence does not mention the skill",
    "mandatory priority is not explicit",
    "preferred priority is not explicit",
    "explicit source priority was not preserved",
    "instruction-like source text",
    "skill_name is empty after normalization",
    "Evaluate each answered question exactly once",
    "Answer evaluation must match the supplied question_id",
    "Unsupported resume evidence",
    "Positive assessment needs source evidence",
    "Five distinct nonempty items required",
    "invalid field types or bounds",
    "missing required fields",
    "json_invalid",
    "validation_failed",
    "document_error",
    "invalid_input",
    "model_output_error",
    "backend_unavailable",
    "invalid_state",
    "interview_expired",
    "not_found",
    "internal_error",
)


class ExecutionEvent(BaseModel):
    """Sanitized operational metadata for one step of an agent execution run."""

    model_config = ConfigDict(extra="forbid")

    run_id: str = Field(min_length=1, max_length=64)
    sequence: int = Field(ge=1)
    event_id: str = Field(min_length=1, max_length=96)
    timestamp: str = Field(min_length=1)
    event_type: ExecutionEventType
    workflow: ExecutionWorkflow
    step: str = Field(min_length=1, max_length=64)
    step_label: str = Field(min_length=1, max_length=80)
    operation: str = Field(min_length=1, max_length=120)
    type: ExecutionOperationType
    status: ExecutionStatus
    attempt: int = Field(default=1, ge=1)
    duration_ms: int | None = Field(default=None, ge=0)
    model: str | None = Field(default=None, max_length=120)
    error_category: str | None = Field(default=None, max_length=120)
    pipeline: list[dict[str, str]] | None = None


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def validate_run_id(candidate: str | None) -> str | None:
    """Return candidate if it matches the safe run-ID format, else None."""
    if not candidate or not isinstance(candidate, str):
        return None
    cleaned = candidate.strip()
    if _RUN_ID_PATTERN.match(cleaned):
        return cleaned
    return None


def sanitize_model_name(client: Any) -> str | None:
    """Extract only a short, non-URL configured model identifier."""
    raw = getattr(client, "model", None)
    if not isinstance(raw, str):
        return None
    cleaned = raw.strip()
    if not cleaned or len(cleaned) > 120 or "://" in cleaned or "\n" in cleaned or "\r" in cleaned:
        return None
    return cleaned


def sanitize_error_category(raw: str | None) -> str | None:
    """Map an error string strictly to an allowlisted operational category."""
    if raw is None:
        return None
    text = str(raw).strip()
    if not text:
        return None
    lowered = text.casefold()
    for category in _SAFE_ERROR_CATEGORIES:
        if category.casefold() in lowered:
            return category
    if "pdf" in lowered or "document" in lowered or "file" in lowered:
        return "document_error"
    if "expired" in lowered:
        return "interview_expired"
    if "after two retries" in lowered or "after retries" in lowered or "modeloutputerror" in lowered:
        return "model_output_error"
    if "connection" in lowered or "unavailable" in lowered or "timeout" in lowered:
        return "backend_unavailable"
    return "execution_error"


@dataclass(frozen=True)
class _Subscriber:
    loop: asyncio.AbstractEventLoop
    queue: asyncio.Queue[ExecutionEvent]
    run_id: str | None = None


class ExecutionEventBus:
    """In-memory, thread-safe, bounded pub/sub bus for execution events."""

    def __init__(self, *, max_runs: int = 20, max_events_per_run: int = 200) -> None:
        self._lock = threading.RLock()
        self._max_runs = max(1, max_runs)
        self._max_events_per_run = max(10, max_events_per_run)
        self._runs: OrderedDict[str, list[ExecutionEvent]] = OrderedDict()
        self._active_run_id: str | None = None
        self._latest_run_id: str | None = None
        self._run_counter = 0
        self._subscribers: list[_Subscriber] = []

    def new_run_id(self, preferred: str | None = None) -> str:
        with self._lock:
            self._run_counter += 1
            safe = validate_run_id(preferred)
            if safe and safe not in self._runs:
                return safe
            return f"RUN-{self._run_counter:04d}-{uuid4().hex[:6]}"

    def emit(self, event: ExecutionEvent) -> ExecutionEvent:
        with self._lock:
            events = self._runs.get(event.run_id)
            if events is None:
                events = []
                self._runs[event.run_id] = events
            else:
                self._runs.move_to_end(event.run_id)

            if len(events) >= self._max_events_per_run:
                # Preserve workflow_started (index 0) when evicting older middle events.
                if len(events) > 1 and events[0].event_type == "workflow_started":
                    events.pop(1)
                else:
                    events.pop(0)
            events.append(event)

            while len(self._runs) > self._max_runs:
                evicted_id, _ = self._runs.popitem(last=False)
                if self._active_run_id == evicted_id:
                    self._active_run_id = None

            self._latest_run_id = event.run_id
            if event.event_type == "workflow_started":
                self._active_run_id = event.run_id
            elif event.event_type in {"workflow_completed", "workflow_failed"}:
                if self._active_run_id == event.run_id:
                    self._active_run_id = None

            subscribers = list(self._subscribers)

        for sub in subscribers:
            if sub.run_id is not None and sub.run_id != event.run_id:
                continue
            self._deliver(sub, event)
        return event

    @staticmethod
    def _deliver(sub: _Subscriber, event: ExecutionEvent) -> None:
        if sub.loop.is_closed():
            return

        def _put() -> None:
            try:
                sub.queue.put_nowait(event)
            except asyncio.QueueFull:
                # Never block worker threads if a slow SSE client falls behind.
                pass

        try:
            sub.loop.call_soon_threadsafe(_put)
        except RuntimeError:
            # Event loop closed concurrently.
            pass

    def _filter_replay(
        self,
        events: list[ExecutionEvent],
        since_event_id: str | None,
    ) -> list[ExecutionEvent]:
        if not since_event_id:
            return list(events)
        for index, ev in enumerate(events):
            if ev.event_id == since_event_id:
                return list(events[index + 1 :])
        # If since_event_id refers to the same run via sequence suffix, resume after it.
        if ":" in since_event_id:
            prefix, seq_str = since_event_id.rsplit(":", 1)
            if seq_str.isdigit() and events and events[0].run_id == prefix:
                min_seq = int(seq_str)
                return [ev for ev in events if ev.sequence > min_seq]
        return list(events)

    def subscribe(
        self,
        loop: asyncio.AbstractEventLoop,
        *,
        run_id: str | None = None,
        since_event_id: str | None = None,
        queue_maxsize: int = 256,
    ) -> tuple[list[ExecutionEvent], _Subscriber]:
        with self._lock:
            target_run_id = run_id or self._active_run_id or self._latest_run_id
            events = self._runs.get(target_run_id, []) if target_run_id else []
            replay = self._filter_replay(events, since_event_id)
            subscriber = _Subscriber(
                loop=loop,
                queue=asyncio.Queue(maxsize=queue_maxsize),
                run_id=run_id,
            )
            self._subscribers.append(subscriber)
            return replay, subscriber

    def unsubscribe(self, subscriber: _Subscriber) -> None:
        with self._lock:
            self._subscribers = [item for item in self._subscribers if item is not subscriber]

    def subscriber_count(self) -> int:
        with self._lock:
            return len(self._subscribers)

    def get_run_events(self, run_id: str) -> list[ExecutionEvent]:
        with self._lock:
            return list(self._runs.get(run_id, []))

    def snapshot(self, *, run_id: str | None = None) -> dict[str, Any]:
        with self._lock:
            target = run_id or self._active_run_id or self._latest_run_id
            events = [ev.model_dump(mode="json") for ev in self._runs.get(target, [])] if target else []
            return {
                "active_run_id": self._active_run_id,
                "latest_run_id": self._latest_run_id,
                "events": events,
            }

    def clear(self) -> None:
        with self._lock:
            self._runs.clear()
            self._active_run_id = None
            self._latest_run_id = None


class RunTracker:
    """Scoped helper that assigns monotonic sequence numbers and durations per run."""

    def __init__(
        self,
        bus: ExecutionEventBus,
        *,
        run_id: str,
        workflow: ExecutionWorkflow,
        pipeline: list[dict[str, str]],
    ) -> None:
        self.bus = bus
        self.run_id = run_id
        self.workflow = workflow
        self.pipeline = [dict(stage) for stage in pipeline]
        self._seq = 0
        self._started_at = time.monotonic()
        self._finished = False
        self._last_step = pipeline[0]["id"] if pipeline else "workflow"
        self._last_label = pipeline[0]["label"] if pipeline else workflow
        self._last_operation = workflow

    def emit(
        self,
        event_type: ExecutionEventType,
        step: str,
        step_label: str,
        operation: str,
        op_type: ExecutionOperationType,
        status: ExecutionStatus,
        *,
        attempt: int = 1,
        duration_ms: int | None = None,
        model: str | None = None,
        error_category: str | None = None,
        pipeline: list[dict[str, str]] | None = None,
    ) -> ExecutionEvent:
        self._seq += 1
        self._last_step = step
        self._last_label = step_label
        self._last_operation = operation
        event = ExecutionEvent(
            run_id=self.run_id,
            sequence=self._seq,
            event_id=f"{self.run_id}:{self._seq}",
            timestamp=_utc_now_iso(),
            event_type=event_type,
            workflow=self.workflow,
            step=step,
            step_label=step_label,
            operation=operation,
            type=op_type,
            status=status,
            attempt=max(1, attempt),
            duration_ms=max(0, duration_ms) if duration_ms is not None else None,
            model=model,
            error_category=sanitize_error_category(error_category),
            pipeline=pipeline,
        )
        return self.bus.emit(event)

    @contextmanager
    def _track_pair(
        self,
        start_event: ExecutionEventType,
        end_event: ExecutionEventType,
        op_type: ExecutionOperationType,
        step: str,
        step_label: str,
        operation: str,
        *,
        attempt: int = 1,
        model: str | None = None,
    ) -> Iterator[None]:
        started = time.monotonic()
        self.emit(
            start_event,
            step,
            step_label,
            operation,
            op_type,
            "running",
            attempt=attempt,
            model=model,
        )
        try:
            yield
        except Exception as exc:
            elapsed = int((time.monotonic() - started) * 1000)
            self.emit(
                end_event,
                step,
                step_label,
                operation,
                op_type,
                "failed",
                attempt=attempt,
                duration_ms=elapsed,
                model=model,
                error_category=str(exc) or type(exc).__name__,
            )
            raise
        else:
            elapsed = int((time.monotonic() - started) * 1000)
            self.emit(
                end_event,
                step,
                step_label,
                operation,
                op_type,
                "completed",
                attempt=attempt,
                duration_ms=elapsed,
                model=model,
            )

    def track_function(self, step: str, step_label: str, operation: str, *, attempt: int = 1):
        return self._track_pair(
            "function_started",
            "function_completed",
            "function_execution",
            step,
            step_label,
            operation,
            attempt=attempt,
        )

    def track_tool(self, step: str, step_label: str, operation: str, *, attempt: int = 1):
        return self._track_pair(
            "tool_call_started",
            "tool_call_completed",
            "tool_call",
            step,
            step_label,
            operation,
            attempt=attempt,
        )

    def track_step(self, step: str, step_label: str, operation: str, *, attempt: int = 1):
        return self._track_pair(
            "step_started",
            "step_completed",
            "step",
            step,
            step_label,
            operation,
            attempt=attempt,
        )

    def track_llm(
        self,
        step: str,
        step_label: str,
        operation: str,
        *,
        model: str | None = None,
        attempt: int = 1,
    ):
        return self._track_pair(
            "llm_call_started",
            "llm_call_completed",
            "llm_call",
            step,
            step_label,
            operation,
            attempt=attempt,
            model=model,
        )

    def record_validation_failed(
        self,
        step: str,
        step_label: str,
        operation: str,
        error_category: str,
        *,
        attempt: int = 1,
    ) -> ExecutionEvent:
        return self.emit(
            "validation_failed",
            step,
            step_label,
            operation,
            "validation",
            "failed",
            attempt=attempt,
            error_category=error_category,
        )

    def record_retry_started(
        self,
        step: str,
        step_label: str,
        operation: str,
        *,
        attempt: int,
        error_category: str | None = None,
    ) -> ExecutionEvent:
        return self.emit(
            "retry_started",
            step,
            step_label,
            operation,
            "retry",
            "retrying",
            attempt=attempt,
            error_category=error_category,
        )

    def complete_workflow(self, step: str, step_label: str, operation: str) -> ExecutionEvent | None:
        if self._finished:
            return None
        self._finished = True
        elapsed = int((time.monotonic() - self._started_at) * 1000)
        return self.emit(
            "workflow_completed",
            step,
            step_label,
            operation,
            "workflow",
            "completed",
            duration_ms=elapsed,
        )

    def fail_workflow(self, error_category: str) -> ExecutionEvent | None:
        if self._finished:
            return None
        self._finished = True
        elapsed = int((time.monotonic() - self._started_at) * 1000)
        return self.emit(
            "workflow_failed",
            self._last_step,
            self._last_label,
            self._last_operation,
            "workflow",
            "failed",
            duration_ms=elapsed,
            error_category=error_category,
        )


_current_tracker: ContextVar[RunTracker | None] = ContextVar("hr_agent_run_tracker", default=None)


def get_current_tracker() -> RunTracker | None:
    return _current_tracker.get()


@contextmanager
def start_run(
    bus: ExecutionEventBus,
    workflow: ExecutionWorkflow,
    pipeline: list[dict[str, str]] | None = None,
    *,
    run_id: str | None = None,
) -> Iterator[RunTracker]:
    resolved_pipeline = pipeline if pipeline is not None else WORKFLOW_PIPELINES[workflow]
    resolved_run_id = bus.new_run_id(run_id)
    tracker = RunTracker(
        bus,
        run_id=resolved_run_id,
        workflow=workflow,
        pipeline=resolved_pipeline,
    )
    token = _current_tracker.set(tracker)
    first = resolved_pipeline[0] if resolved_pipeline else {"id": "start", "label": workflow}
    tracker.emit(
        "workflow_started",
        first["id"],
        first["label"],
        workflow,
        "workflow",
        "running",
        pipeline=tracker.pipeline,
    )
    try:
        yield tracker
    finally:
        _current_tracker.reset(token)
