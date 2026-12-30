"""Focused tests for backend execution event bus, instrumentation, privacy, and SSE."""

from __future__ import annotations

import asyncio
import json
from unittest.mock import Mock

from fastapi.testclient import TestClient
import pytest

from api.app import create_app
from api.service import WorkflowService
from src.backend import Backend, ModelOutputError
from src.execution_events import (
    ExecutionEventBus,
    INTERVIEW_EVALUATION_PIPELINE,
    INTERVIEW_PREPARATION_PIPELINE,
    JOB_ANALYSIS_PIPELINE,
    RESUME_ASSESSMENT_PIPELINE,
    sanitize_error_category,
    sanitize_model_name,
    start_run,
)
from src.job_analyzer import approve_job_profile
from src.schemas import JobProfile, JobRequirement, SkillAssessment
from src.scoring import score_weighted_resume


def _approved_profile() -> JobProfile:
    draft = JobProfile(
        job_title="Synthetic Engineer",
        requirements=[
            JobRequirement(
                skill_name="Python",
                original_text="Python is required.",
                supporting_evidence="Python is required.",
                proposed_weight=60,
                priority="mandatory",
            ),
            JobRequirement(
                skill_name="SQL",
                original_text="SQL is required.",
                supporting_evidence="SQL is required.",
                proposed_weight=40,
                priority="mandatory",
            ),
        ],
    )
    return approve_job_profile(
        draft,
        reviewed_weights={r.requirement_id: r.proposed_weight for r in draft.requirements},
        reviewed_priorities={r.requirement_id: r.priority for r in draft.requirements},
    )


def _assert_ordered_sequences(events) -> None:
    assert events
    seqs = [ev.sequence for ev in events]
    assert seqs == list(range(1, len(events) + 1))
    assert len({ev.event_id for ev in events}) == len(events)


def test_job_analysis_events_including_retry_and_privacy(tmp_path) -> None:
    bus = ExecutionEventBus()
    client = Mock()
    client.model = "gemma-4-test"
    secret_jd = "Python is required. SECRET-JD-CANARY-12345"
    secret_key = "sk-SUPER-SECRET-API-KEY-999"

    client.generate.side_effect = [
        '{"not_valid": true}',
        json.dumps({
            "job_title": "Python Engineer",
            "requirements": [{
                "original_text": "Python is required.",
                "skill_name": "Python",
                "required_experience_years": None,
                "priority": "mandatory",
                "proposed_weight": 3,
                "supporting_evidence": "Python is required.",
            }],
        }),
    ]
    backend = Backend(client, tmp_path)

    with start_run(bus, "job_analysis", JOB_ANALYSIS_PIPELINE, run_id="RUN-job-retry") as tracker:
        profile = backend.analyze_job(text=secret_jd)
        tracker.complete_workflow("draft_profile", "Draft Profile", "analyze_job")

    assert profile.requirements[0].proposed_weight == 100.0
    events = bus.get_run_events("RUN-job-retry")
    _assert_ordered_sequences(events)

    event_types = [ev.event_type for ev in events]
    assert event_types[0] == "workflow_started"
    assert event_types[-1] == "workflow_completed"
    assert "validation_failed" in event_types
    assert "retry_started" in event_types
    assert "llm_call_started" in event_types
    assert "llm_call_completed" in event_types

    llm_events = [ev for ev in events if ev.type == "llm_call"]
    assert llm_events[0].model == "gemma-4-test"
    assert llm_events[0].attempt == 1
    assert any(ev.attempt == 2 for ev in llm_events)

    serialized = json.dumps([ev.model_dump(mode="json") for ev in events])
    assert secret_jd not in serialized
    assert "SECRET-JD-CANARY-12345" not in serialized
    assert secret_key not in serialized


def test_resume_interview_prep_and_eval_events_including_fallback(tmp_path) -> None:
    bus = ExecutionEventBus()
    client = Mock()
    client.model = "local-model-v1"
    profile = _approved_profile()
    backend = Backend(client, tmp_path)
    resume_secret = "Built Python and SQL services. PRIVATE-RESUME-CANARY-777"

    # 1. Resume Assessment
    assessments = [
        SkillAssessment(
            requirement_id=r.requirement_id,
            status="matched",
            evidence="Built Python and SQL services.",
            explanation="Matched evidence.",
        ).model_dump()
        for r in profile.requirements
    ]
    client.generate.return_value = json.dumps({"requirements": assessments})
    with start_run(bus, "resume_assessment", RESUME_ASSESSMENT_PIPELINE, run_id="RUN-resume-1") as tracker:
        cand = backend.assess_resume(profile, candidate_name="Private Name Canary", synthetic=True, text=resume_secret)
        tracker.complete_workflow("assessment_report", "Assessment Report", "assess_resume")

    resume_events = bus.get_run_events("RUN-resume-1")
    _assert_ordered_sequences(resume_events)
    assert any(ev.step == "weighted_scoring" and ev.type == "function_execution" for ev in resume_events)
    resume_blob = json.dumps([ev.model_dump(mode="json") for ev in resume_events])
    assert "PRIVATE-RESUME-CANARY-777" not in resume_blob
    assert "Private Name Canary" not in resume_blob

    # 2. Interview Preparation (uncached -> role_tasks LLM + questions LLM)
    client.generate.return_value = json.dumps({"items": [f"Technical task {i}" for i in range(5)]})
    with start_run(bus, "interview_preparation", INTERVIEW_PREPARATION_PIPELINE, run_id="RUN-prep-1") as tracker:
        ready = backend.prepare_interview(cand.candidate_id, profile, "Python and SQL required.")
        tracker.complete_workflow("interview_ready", "Interview Ready", "prepare_interview")

    prep_events = bus.get_run_events("RUN-prep-1")
    _assert_ordered_sequences(prep_events)
    assert any(ev.step == "role_tasks" and ev.operation == "generate_shared_role_tasks" for ev in prep_events)
    assert any(ev.step == "question_validation" for ev in prep_events)
    assert prep_events[-1].event_type == "workflow_completed"

    # 3. Interview Evaluation (batch JSON error -> per-answer fallback)
    sid = ready["session_id"]
    state = backend.interviews.start(sid)
    qids = []
    for idx in range(5):
        qid = state["current_question"]["question_id"]
        qids.append(qid)
        if idx < 2:
            state = backend.interviews.submit(sid, qid, answer=f"SECRET-ANSWER-{idx} validation and tests")
        else:
            state = backend.interviews.submit(sid, qid, skip=True)

    client.generate.side_effect = [
        '{"answers":[{"question_id":"broken"',
        '{"answers":[{"question_id":"broken"',
        json.dumps({
            "question_id": qids[0],
            "score": 3,
            "justification": "Good practical answer.",
            "strengths": ["Clear"],
            "missing_elements": [],
        }),
        json.dumps({
            "question_id": qids[1],
            "score": 2,
            "justification": "Partial answer.",
            "strengths": ["Basics"],
            "missing_elements": ["Edge cases"],
        }),
    ]
    with start_run(bus, "interview_evaluation", INTERVIEW_EVALUATION_PIPELINE, run_id="RUN-eval-1") as tracker:
        report = backend.interviews.evaluate(sid)
        tracker.complete_workflow("final_report", "Final Report", "evaluate_interview")

    assert report.interview_score == 25.0
    eval_events = bus.get_run_events("RUN-eval-1")
    _assert_ordered_sequences(eval_events)
    assert any(ev.operation == "per_answer_evaluation_fallback" and ev.event_type == "retry_started" for ev in eval_events)
    assert any(ev.step == "score_calculation" and ev.type == "function_execution" for ev in eval_events)
    assert any(ev.step == "final_report" and ev.event_type == "function_completed" for ev in eval_events)
    eval_blob = json.dumps([ev.model_dump(mode="json") for ev in eval_events])
    assert "SECRET-ANSWER-0" not in eval_blob
    assert "SECRET-ANSWER-1" not in eval_blob


def test_run_isolation_and_bounded_history() -> None:
    bus = ExecutionEventBus(max_runs=2, max_events_per_run=20)
    with start_run(bus, "job_analysis", JOB_ANALYSIS_PIPELINE, run_id="RUN-one") as t1:
        t1.complete_workflow("draft_profile", "Draft Profile", "done")
    with start_run(bus, "resume_assessment", RESUME_ASSESSMENT_PIPELINE, run_id="RUN-two") as t2:
        t2.fail_workflow("model_output_error")
    with start_run(bus, "interview_evaluation", INTERVIEW_EVALUATION_PIPELINE, run_id="RUN-three") as t3:
        t3.complete_workflow("final_report", "Final Report", "done")

    assert bus.get_run_events("RUN-one") == []
    assert [ev.run_id for ev in bus.get_run_events("RUN-two")] == ["RUN-two"] * 2
    assert bus.get_run_events("RUN-two")[-1].event_type == "workflow_failed"
    assert bus.get_run_events("RUN-three")[-1].event_type == "workflow_completed"


def test_sanitizers_strip_urls_and_raw_errors() -> None:
    class FakeClient:
        def __init__(self, model):
            self.model = model

    assert sanitize_model_name(FakeClient("http://192.168.1.242:1234/v1")) is None
    assert sanitize_model_name(FakeClient("gemma-4-e2b-it")) == "gemma-4-e2b-it"
    assert sanitize_error_category("Leaked secret token sk-123456") == "execution_error"
    assert sanitize_error_category("Invalid JSON: missing required fields") == "missing required fields"


def test_sse_endpoint_replay_and_subscriber_cleanup() -> None:
    service = WorkflowService(mode="mock")
    client = TestClient(create_app(service))

    # Execute one mock workflow with an explicit run ID
    res = client.post(
        "/api/jobs/analyze",
        data={"text": "Python is required for backend APIs."},
        headers={"X-Execution-Run-Id": "RUN-sse-check"},
    )
    assert res.status_code == 200

    # Snapshot returns the completed run
    snap = client.get("/api/execution/latest", params={"run_id": "RUN-sse-check"})
    assert snap.status_code == 200
    body = snap.json()
    assert body["latest_run_id"] == "RUN-sse-check"
    assert len(body["events"]) >= 2
    first_id = body["events"][0]["event_id"]

    # Replay via EventBus subscribe with since_event_id skips already-seen event
    async def _check_bus_replay() -> None:
        loop = asyncio.get_running_loop()
        replay, sub = service.event_bus.subscribe(loop, run_id="RUN-sse-check", since_event_id=first_id)
        try:
            assert all(ev.event_id != first_id for ev in replay)
            assert replay[0].sequence == 2
            assert replay[-1].event_type == "workflow_completed"
        finally:
            service.event_bus.unsubscribe(sub)

    asyncio.run(_check_bus_replay())
    assert service.event_bus.subscriber_count() == 0

    # Test real SSE endpoint streaming chunks directly through the ASGI middleware stack
    async def _stream_smoke() -> None:
        app = create_app(service)
        scope = {
            "type": "http",
            "asgi": {"version": "3.0"},
            "http_version": "1.1",
            "method": "GET",
            "scheme": "http",
            "path": "/api/execution/events",
            "raw_path": b"/api/execution/events",
            "query_string": f"run_id=RUN-sse-check&since={first_id}".encode("ascii"),
            "headers": [(b"host", b"127.0.0.1:8000")],
            "client": ("127.0.0.1", 50000),
            "server": ("127.0.0.1", 8000),
        }
        first = True

        async def receive():
            nonlocal first
            if first:
                first = False
                return {"type": "http.request", "body": b"", "more_body": False}
            await asyncio.sleep(10)
            return {"type": "http.disconnect"}

        status_holder: list[int] = []
        headers_holder: dict[bytes, bytes] = {}
        chunks: list[bytes] = []
        done = asyncio.Event()

        async def send(msg):
            if msg["type"] == "http.response.start":
                status_holder.append(msg["status"])
                for k, v in msg.get("headers", []):
                    headers_holder.setdefault(k.lower(), v)
            elif msg["type"] == "http.response.body":
                chunks.append(msg.get("body", b""))
                if b"event: workflow_completed" in b"".join(chunks):
                    done.set()

        task = asyncio.create_task(app(scope, receive, send))
        try:
            await asyncio.wait_for(done.wait(), timeout=5.0)
        finally:
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass

        assert status_holder == [200]
        assert headers_holder[b"content-type"].startswith(b"text/event-stream")
        joined = b"".join(chunks).decode("utf-8")
        assert "event: workflow_completed" in joined
        assert f"id: {first_id}" not in joined.splitlines()
        assert "RUN-sse-check" in joined

    asyncio.run(_stream_smoke())
    assert service.event_bus.subscriber_count() == 0
