"""pytest-bdd step definitions verifying HR Interview Agent business requirements."""

from __future__ import annotations

import json
import os
from unittest.mock import Mock

from fastapi.testclient import TestClient
import pytest
from pytest_bdd import given, parsers, scenarios, then, when

from api.app import create_app
from api.service import WorkflowService
from src.backend import Backend
from tests.test_api import FakeClock, make_pdf_bytes

scenarios("features/hr_interview_workflow.feature")


def _job_json(title: str = "Python Developer") -> str:
    return json.dumps({
        "job_title": title,
        "requirements": [
            {
                "original_text": "Python is required.",
                "skill_name": "Python",
                "required_experience_years": None,
                "priority": "mandatory",
                "proposed_weight": 60,
                "supporting_evidence": "Python is required.",
            },
            {
                "original_text": "SQL is required.",
                "skill_name": "SQL",
                "required_experience_years": None,
                "priority": "mandatory",
                "proposed_weight": 40,
                "supporting_evidence": "SQL is required.",
            },
        ],
    })


def _evidence_json(job: dict, statuses: list[str]) -> str:
    items = []
    for req, status in zip(job["requirements"], statuses):
        skill = req["skill_name"]
        evidence = f"Built {skill} services" if status != "no_evidence" else None
        items.append({
            "requirement_id": req["requirement_id"],
            "status": status,
            "evidence": evidence,
            "explanation": f"Synthetic {status} assessment for {skill}.",
        })
    return json.dumps({"requirements": items})


def _approve_job(tc: TestClient, draft: dict, w1: float, w2: float):
    r1, r2 = draft["requirements"][0]["requirement_id"], draft["requirements"][1]["requirement_id"]
    return tc.post(
        f"/api/jobs/{draft['job_id']}/approve",
        json={
            "reviewed_weights": {r1: w1, r2: w2},
            "reviewed_priorities": {r1: "mandatory", r2: "mandatory"},
        },
    )


def _complete_candidate_interview(ctx: dict, name: str, job: dict, resume_text: str) -> str:
    ctx["llm"].generate.return_value = _evidence_json(job, ["matched", "matched"])
    cand = ctx["tc"].post(
        "/api/candidates/assess",
        data={
            "job_id": job["job_id"],
            "profile_version": str(job["version"]),
            "candidate_name": name,
            "synthetic": "true",
            "text": resume_text,
        },
    ).json()
    ctx["llm"].generate.return_value = json.dumps({"items": [f"Oral task {i}" for i in range(5)]})
    sid = ctx["tc"].post("/api/interviews/prepare", json={"candidate_id": cand["candidate_id"]}).json()["session_id"]
    st = ctx["tc"].post("/api/interviews/start", json={"session_id": sid}).json()
    qids = []
    for idx in range(5):
        qid = st["current_question"]["question_id"]
        qids.append(qid)
        st = ctx["tc"].post(
            f"/api/interviews/{sid}/answer",
            json={"question_id": qid, "answer": f"Structured practical answer {idx} with validation."},
        ).json()
    ctx["llm"].generate.return_value = json.dumps({
        "answers": [
            {"question_id": qid, "score": 3, "justification": "Practical", "strengths": ["Clear"], "missing_elements": []}
            for qid in qids
        ]
    })
    ev = ctx["tc"].post(f"/api/interviews/{sid}/evaluate")
    assert ev.status_code == 200, ev.text
    return cand["candidate_id"]


@given("a deterministic backend connected through FastAPI", target_fixture="ctx")
def given_deterministic_backend(tmp_path) -> dict:
    clock = FakeClock(100.0)
    llm = Mock()
    backend = Backend(llm, root=tmp_path, clock=clock)
    tc = TestClient(create_app(WorkflowService(mode="real", backend=backend)))
    return {"tc": tc, "llm": llm, "clock": clock, "tmp_path": tmp_path}


@given("a deterministic backend with an approved Python 60 and SQL 40 job profile", target_fixture="ctx")
def given_approved_profile(tmp_path) -> dict:
    ctx = given_deterministic_backend(tmp_path)
    ctx["llm"].generate.return_value = _job_json()
    draft = ctx["tc"].post(
        "/api/jobs/analyze",
        data={"text": "Position: Python Developer\nPython is required.\nSQL is required."},
    ).json()
    approved = _approve_job(ctx["tc"], draft, 60, 40)
    assert approved.status_code == 200, approved.text
    ctx["draft"] = draft
    ctx["job"] = approved.json()
    return ctx


@given(
    parsers.parse('a deterministic backend with an interview-eligible synthetic candidate "{name}"'),
    target_fixture="ctx",
)
def given_eligible_candidate(tmp_path, name: str) -> dict:
    ctx = given_approved_profile(tmp_path)
    ctx["llm"].generate.return_value = _evidence_json(ctx["job"], ["matched", "matched"])
    res = ctx["tc"].post(
        "/api/candidates/assess",
        data={
            "job_id": ctx["job"]["job_id"],
            "profile_version": "1",
            "candidate_name": name,
            "synthetic": "true",
            "text": "Built Python services. Built SQL services.",
        },
    )
    assert res.status_code == 200, res.text
    ctx["candidate"] = res.json()
    return ctx


@given("a real FastAPI backend connected to LM Studio without mock mode", target_fixture="ctx")
def given_live_backend(tmp_path) -> dict:
    if os.getenv("HR_AGENT_RUN_LIVE_TESTS", "").strip().lower() != "true":
        pytest.skip("Set HR_AGENT_RUN_LIVE_TESTS=true to run live LM Studio BDD scenario.")
    from src.client import OpenAIClient

    backend = Backend(OpenAIClient(), root=tmp_path)
    tc = TestClient(create_app(WorkflowService(mode="real", backend=backend)))
    return {"tc": tc, "tmp_path": tmp_path}


@when("I analyze a pasted job description requiring Python and SQL")
def when_analyze_pasted_jd(ctx: dict) -> None:
    ctx["llm"].generate.return_value = _job_json()
    res = ctx["tc"].post(
        "/api/jobs/analyze",
        data={"text": "Position: Python Developer\nPython is required.\nSQL is required."},
    )
    assert res.status_code == 200, res.text
    ctx["draft"] = res.json()


@when("I analyze a synthetic job description PDF requiring Python and SQL")
def when_analyze_pdf_jd(ctx: dict) -> None:
    ctx["llm"].generate.return_value = _job_json()
    pdf = make_pdf_bytes("Position: Python Developer\nPython is required.\nSQL is required.")
    res = ctx["tc"].post("/api/jobs/analyze", files={"file": ("job.pdf", pdf, "application/pdf")})
    assert res.status_code == 200, res.text
    ctx["draft"] = res.json()


@when("I explicitly approve the job profile with weights 60 and 40 totaling 100")
def when_approve_exact_100(ctx: dict) -> None:
    res = _approve_job(ctx["tc"], ctx["draft"], 60, 40)
    assert res.status_code == 200, res.text
    ctx["job"] = res.json()


@when("I assess a synthetic candidate PDF matching both Python and SQL")
def when_assess_pdf_resume(ctx: dict) -> None:
    ctx["llm"].generate.return_value = _evidence_json(ctx["job"], ["matched", "matched"])
    pdf = make_pdf_bytes("Built Python services\nBuilt SQL services")
    res = ctx["tc"].post(
        "/api/candidates/assess",
        data={
            "job_id": ctx["job"]["job_id"],
            "profile_version": "1",
            "candidate_name": "PDF Candidate (Synthetic)",
            "synthetic": "true",
        },
        files={"file": ("resume.pdf", pdf, "application/pdf")},
    )
    assert res.status_code == 200, res.text
    ctx["candidate"] = res.json()


@when(
    parsers.parse(
        'I assess synthetic candidate "{name}" with Python "{python_status}" and SQL "{sql_status}"'
    )
)
def when_assess_boundary_candidate(ctx: dict, name: str, python_status: str, sql_status: str) -> None:
    ctx["llm"].generate.return_value = _evidence_json(ctx["job"], [python_status, sql_status])
    res = ctx["tc"].post(
        "/api/candidates/assess",
        data={
            "job_id": ctx["job"]["job_id"],
            "profile_version": "1",
            "candidate_name": name,
            "synthetic": "true",
            "text": "Built Python services. Built SQL services.",
        },
    )
    assert res.status_code == 200, res.text
    ctx["candidate"] = res.json()


@when("the model returns invalid JSON during resume assessment")
def when_model_invalid_json(ctx: dict) -> None:
    ctx["llm"].generate.return_value = "{not-valid-json"
    ctx["last_response"] = ctx["tc"].post(
        "/api/candidates/assess",
        data={
            "job_id": ctx["job"]["job_id"],
            "profile_version": "1",
            "candidate_name": "Error Candidate",
            "synthetic": "true",
            "text": "Built Python services.",
        },
    )


@when("the model provider raises a connection failure during resume assessment")
def when_model_connection_error(ctx: dict) -> None:
    ctx["llm"].generate.side_effect = ConnectionError("LM Studio unreachable")
    ctx["last_response"] = ctx["tc"].post(
        "/api/candidates/assess",
        data={
            "job_id": ctx["job"]["job_id"],
            "profile_version": "1",
            "candidate_name": "Offline Candidate",
            "synthetic": "true",
            "text": "Built Python services.",
        },
    )


@when("I prepare and start the five-question interview")
def when_prepare_and_start(ctx: dict) -> None:
    ctx["llm"].generate.return_value = json.dumps({"items": [f"Technical oral task {i}" for i in range(5)]})
    prep = ctx["tc"].post("/api/interviews/prepare", json={"candidate_id": ctx["candidate"]["candidate_id"]})
    assert prep.status_code == 200, prep.text
    ctx["session_id"] = prep.json()["session_id"]
    start = ctx["tc"].post("/api/interviews/start", json={"session_id": ctx["session_id"]})
    assert start.status_code == 200, start.text
    ctx["interview_state"] = start.json()


@when("I submit 4 answers and skip the 5th question")
def when_submit_four_and_skip_fifth(ctx: dict) -> None:
    st = ctx["interview_state"]
    answered_qids = []
    for idx in range(5):
        qid = st["current_question"]["question_id"]
        if idx == 4:
            res = ctx["tc"].post(f"/api/interviews/{ctx['session_id']}/skip", json={"question_id": qid})
        else:
            answered_qids.append(qid)
            res = ctx["tc"].post(
                f"/api/interviews/{ctx['session_id']}/answer",
                json={"question_id": qid, "answer": f"Practical answer {idx} with tests and validation."},
            )
        assert res.status_code == 200, res.text
        st = res.json()
    ctx["interview_state"] = st
    ctx["answered_qids"] = answered_qids


@when("I evaluate the completed interview with score 3 per answered question")
def when_evaluate_interview(ctx: dict) -> None:
    ctx["llm"].generate.return_value = json.dumps({
        "answers": [
            {"question_id": qid, "score": 3, "justification": "Practical", "strengths": ["Clear"], "missing_elements": ["Metrics"]}
            for qid in ctx["answered_qids"]
        ]
    })
    ev = ctx["tc"].post(f"/api/interviews/{ctx['session_id']}/evaluate")
    assert ev.status_code == 200, ev.text
    ctx["report"] = ctx["tc"].get(f"/api/candidates/{ctx['candidate']['candidate_id']}/report").json()


@when(parsers.parse("the interview clock advances by {seconds:d} seconds"))
def when_clock_advances(ctx: dict, seconds: int) -> None:
    ctx["clock"].advance(float(seconds))


@when("I attempt to submit an answer after the deadline")
def when_submit_after_deadline(ctx: dict) -> None:
    qid = ctx["interview_state"]["current_question"]["question_id"]
    ctx["last_response"] = ctx["tc"].post(
        f"/api/interviews/{ctx['session_id']}/answer",
        json={"question_id": qid, "answer": "Too late answer"},
    )


@when("two synthetic candidates complete evaluated interviews on that same profile")
def when_two_candidates_evaluated(ctx: dict) -> None:
    c1 = _complete_candidate_interview(ctx, "Alex BDD", ctx["job"], "Built Python services. Built SQL services.")
    c2 = _complete_candidate_interview(ctx, "Sam BDD", ctx["job"], "Built Python services. Built SQL services.")
    ctx["compared_ids"] = [c1, c2]


@when("I check the API health endpoint")
def when_check_health(ctx: dict) -> None:
    ctx["health"] = ctx["tc"].get("/api/health").json()


@when("I analyze and approve a synthetic Python job description via LM Studio")
def when_live_analyze_and_approve(ctx: dict) -> None:
    draft_res = ctx["tc"].post("/api/jobs/analyze", data={"text": "Position: Python Developer. Python is required."})
    assert draft_res.status_code == 200, draft_res.text
    draft = draft_res.json()
    reqs = draft["requirements"]
    weights = {req["requirement_id"]: round(100.0 / len(reqs), 2) for req in reqs}
    # Adjust first weight so total sums to exactly 100
    first_id = reqs[0]["requirement_id"]
    diff = round(100.0 - sum(weights.values()), 2)
    weights[first_id] = round(weights[first_id] + diff, 2)
    priorities = {req["requirement_id"]: req["priority"] for req in reqs}
    approved = ctx["tc"].post(
        f"/api/jobs/{draft['job_id']}/approve",
        json={"reviewed_weights": weights, "reviewed_priorities": priorities},
    )
    assert approved.status_code == 200, approved.text
    ctx["job"] = approved.json()


@when("I assess a synthetic Python resume against that approved profile")
def when_live_assess_resume(ctx: dict) -> None:
    res = ctx["tc"].post(
        "/api/candidates/assess",
        data={
            "job_id": ctx["job"]["job_id"],
            "profile_version": str(ctx["job"]["version"]),
            "candidate_name": "Live BDD Synthetic",
            "synthetic": "true",
            "text": "I built Python services for three years, with automated tests and input validation.",
        },
    )
    assert res.status_code == 200, res.text
    ctx["candidate"] = res.json()


@then("a draft job profile is returned with extracted requirements")
def then_draft_profile(ctx: dict) -> None:
    assert ctx["draft"]["approval_status"] == "draft"
    assert len(ctx["draft"]["requirements"]) == 2


@then(parsers.parse("approving weights totaling 90 is rejected with status {status_code:d}"))
def then_bad_weights_rejected(ctx: dict, status_code: int) -> None:
    res = _approve_job(ctx["tc"], ctx["draft"], 50, 40)
    assert res.status_code == status_code
    assert res.json()["status"] == "error"


@then(parsers.parse('the job profile status is "{expected_status}"'))
def then_job_status(ctx: dict, expected_status: str) -> None:
    assert ctx["job"]["approval_status"] == expected_status


@then(parsers.parse('the candidate ATS score is {expected_score:f} with status "{expected_status}"'))
def then_candidate_score_and_status(ctx: dict, expected_score: float, expected_status: str) -> None:
    assert ctx["candidate"]["ats_score"] == expected_score
    assert ctx["candidate"]["status"] == expected_status


@then(parsers.parse('mandatory warning presence is "{has_warning}"'))
def then_mandatory_warning(ctx: dict, has_warning: str) -> None:
    expected = has_warning == "true"
    assert bool(ctx["candidate"]["mandatory_warnings"]) is expected


@then(parsers.parse('interview preparation outcome is "{prep_outcome}"'))
def then_prep_outcome(ctx: dict, prep_outcome: str) -> None:
    ctx["llm"].generate.return_value = json.dumps({"items": [f"Task {i}" for i in range(5)]})
    res = ctx["tc"].post("/api/interviews/prepare", json={"candidate_id": ctx["candidate"]["candidate_id"]})
    if prep_outcome == "blocked_409":
        assert res.status_code == 409
    else:
        assert res.status_code == 200
        assert res.json()["status"] == prep_outcome


@then(parsers.parse('the API returns status {status_code:d} with error code "{error_code}"'))
def then_api_error(ctx: dict, status_code: int, error_code: str) -> None:
    res = ctx["last_response"]
    assert res.status_code == status_code, res.text
    assert res.json()["code"] == error_code


@then("the response does not indicate candidate rejection")
def then_no_rejection(ctx: dict) -> None:
    assert "resume_rejected" not in ctx["last_response"].text


@then(parsers.parse('the interview timer starts at 300 seconds with status "{expected_status}"'))
def then_timer_started(ctx: dict, expected_status: str) -> None:
    assert ctx["interview_state"]["status"] == expected_status
    assert ctx["interview_state"]["remaining_seconds"] == pytest.approx(300.0, abs=0.5)
    assert ctx["interview_state"]["question_number"] == 1


@then(parsers.parse('the interview status becomes "{expected_status}"'))
def then_interview_status(ctx: dict, expected_status: str) -> None:
    assert ctx["interview_state"]["status"] == expected_status


@then(
    parsers.parse(
        'the final report has status "{expected_status}", ATS score {ats_score:f}, and interview score {interview_score:f}'
    )
)
def then_final_report(ctx: dict, expected_status: str, ats_score: float, interview_score: float) -> None:
    rep = ctx["report"]
    assert rep["status"] == expected_status
    assert rep["assessment"]["ats_score"] == ats_score
    assert rep["interview_score"] == interview_score


@then(parsers.parse('the interview session status is "{expected_status}"'))
def then_session_status_after_timeout(ctx: dict, expected_status: str) -> None:
    st = ctx["tc"].get(f"/api/interviews/{ctx['session_id']}").json()
    assert st["status"] == expected_status
    assert st["remaining_seconds"] == 0.0


@then("comparing both candidates returns 2 separate reports with no combined score")
def then_compare_two(ctx: dict) -> None:
    res = ctx["tc"].post("/api/reports/compare", json={"candidate_ids": ctx["compared_ids"]})
    assert res.status_code == 200, res.text
    body = res.json()
    assert len(body["reports"]) == 2
    assert "combined_score" not in body


@then(parsers.parse("comparing candidates from different job profiles is rejected with status {status_code:d}"))
def then_compare_mismatch_rejected(ctx: dict, status_code: int) -> None:
    ctx["llm"].generate.return_value = _job_json("Other Role")
    other_draft = ctx["tc"].post(
        "/api/jobs/analyze",
        data={"text": "Position: Other Role\nPython is required.\nSQL is required."},
    ).json()
    other_job = _approve_job(ctx["tc"], other_draft, 60, 40).json()
    other_cid = _complete_candidate_interview(ctx, "Other Profile BDD", other_job, "Built Python services. Built SQL services.")
    res = ctx["tc"].post("/api/reports/compare", json={"candidate_ids": [ctx["compared_ids"][0], other_cid]})
    assert res.status_code == status_code
    assert res.json()["status"] == "error"


@then('health reports mode "real" with backend available')
def then_health_real(ctx: dict) -> None:
    assert ctx["health"]["mode"] == "real"
    assert ctx["health"]["backend_available"] is True


@then('the live assessment returns status "interview_eligible" with an ATS score above 60')
def then_live_assessment_eligible(ctx: dict) -> None:
    assert ctx["candidate"]["status"] == "interview_eligible"
    assert ctx["candidate"]["ats_score"] > 60
