"""FastAPI integration layer tests using TestClient and explicit mock/stub backends."""

from __future__ import annotations

from datetime import datetime, timezone
from unittest.mock import Mock

from fastapi.testclient import TestClient
import pytest

from api.app import create_app
from api.errors import ModelFailureError
from api.mock_backend import MAX_DOCUMENT_BYTES, MockBackend
from api.models import (
    CandidateAssessmentDTO,
    CandidateRequirementResultDTO,
    JobProfileDTO,
    JobRequirementDTO,
)
from api.service import WorkflowService

SAMPLE_JD = """Position: Python Developer

Requirements:
- Required: At least 3 years of Python experience
- Required: Experience with FastAPI
- Required: Knowledge of PostgreSQL
- Required: Experience with REST APIs
- Preferred: Basic knowledge of Docker
- Preferred: Experience with unit testing
"""

STRONG_RESUME = """Candidate: Alex Morgan

Professional Experience:
- 4 years of Python development
- 2 years of FastAPI experience
- Experience with PostgreSQL
- Developed REST APIs
- Basic Docker knowledge
- Experience with unit testing and Pytest
"""

WEAK_RESUME = """Candidate: Casey Patel

Professional Experience:
- 1 year of HTML and CSS static sites
- Copywriting and newsletter scheduling
"""


def make_pdf_bytes(text: str) -> bytes:
    """Create a minimal valid single-page text PDF parseable by pypdf."""
    escaped = text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
    lines = [line.strip() for line in escaped.splitlines() if line.strip()]
    stream_lines = ["BT", "/F1 12 Tf", "50 750 Td", "14 TL"]
    for idx, line in enumerate(lines):
        if idx == 0:
            stream_lines.append(f"({line}) Tj")
        else:
            stream_lines.append(f"T* ({line}) Tj")
    stream_lines.append("ET")
    stream = "\n".join(stream_lines).encode("latin-1")

    objects = [
        b"1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
        b"2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n",
        b"3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj\n",
        b"4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n",
        f"5 0 obj << /Length {len(stream)} >> stream\n".encode("latin-1") + stream + b"\nendstream endobj\n",
    ]

    out = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for obj in objects:
        offsets.append(len(out))
        out.extend(obj)
    xref_pos = len(out)
    out.extend(f"xref\n0 {len(offsets)}\n".encode("latin-1"))
    out.extend(b"0000000000 65535 f \n")
    for offset in offsets[1:]:
        out.extend(f"{offset:010d} 00000 n \n".encode("latin-1"))
    out.extend(
        f"trailer << /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode("latin-1")
    )
    return bytes(out)


class FakeClock:
    def __init__(self, start: float = 100.0):
        self.now = start

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds


@pytest.fixture
def clock() -> FakeClock:
    return FakeClock()


@pytest.fixture
def client(clock: FakeClock) -> TestClient:
    service = WorkflowService(mode="mock", clock=clock)
    return TestClient(create_app(service))


def analyze_and_approve(client: TestClient, jd_text: str = SAMPLE_JD) -> dict:
    analyze_res = client.post("/api/jobs/analyze", data={"text": jd_text})
    assert analyze_res.status_code == 200, analyze_res.text
    draft = analyze_res.json()
    assert draft["approval_status"] == "draft"
    weights = {req["requirement_id"]: req["proposed_weight"] for req in draft["requirements"]}
    priorities = {req["requirement_id"]: req["priority"] for req in draft["requirements"]}
    approve_res = client.post(
        f"/api/jobs/{draft['job_id']}/approve",
        json={"reviewed_weights": weights, "reviewed_priorities": priorities},
    )
    assert approve_res.status_code == 200, approve_res.text
    return approve_res.json()


def test_health_mock_mode(client: TestClient) -> None:
    res = client.get("/api/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["mode"] == "mock"
    assert body["backend_available"] is True


def test_real_mode_unavailable_never_falls_back_to_mock(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("HR_AGENT_MOCK_MODE", raising=False)
    monkeypatch.setenv("GEMINI_API_KEY", "super-secret-value-123")
    monkeypatch.setenv("OPENAI_API_KEY", "super-secret-value-123")

    def boom():
        raise ValueError("Missing model config for super-secret-value-123")

    monkeypatch.setattr("src.client.OpenAIClient", boom)
    service = WorkflowService(mode="real")
    app = create_app(service)
    tc = TestClient(app)

    health = tc.get("/api/health").json()
    assert health["mode"] == "real"
    assert health["backend_available"] is False
    assert "super-secret-value-123" not in (health.get("detail") or "")

    res = tc.post("/api/jobs/analyze", data={"text": SAMPLE_JD})
    assert res.status_code == 503
    body = res.json()
    assert body["status"] == "error"
    assert body["code"] == "backend_unavailable"
    assert "super-secret-value-123" not in body["message"]


def test_analyze_job_text_and_pdf(client: TestClient) -> None:
    text_res = client.post("/api/jobs/analyze", data={"text": SAMPLE_JD})
    assert text_res.status_code == 200
    draft = text_res.json()
    assert draft["approval_status"] == "draft"
    assert len(draft["requirements"]) == 6
    assert sum(req["proposed_weight"] for req in draft["requirements"]) == 100

    pdf_bytes = make_pdf_bytes("Position: Backend Engineer\n- Required: Python\n- Required: FastAPI")
    pdf_res = client.post(
        "/api/jobs/analyze",
        files={"file": ("job.pdf", pdf_bytes, "application/pdf")},
    )
    assert pdf_res.status_code == 200, pdf_res.text
    pdf_draft = pdf_res.json()
    assert pdf_draft["job_title"] == "Backend Engineer"
    assert len(pdf_draft["requirements"]) == 2


def test_invalid_document_errors(client: TestClient) -> None:
    # Empty text
    r1 = client.post("/api/jobs/analyze", data={"text": "   "})
    assert r1.status_code == 400 and r1.json()["status"] == "error"

    # Both text and file
    r2 = client.post(
        "/api/jobs/analyze",
        data={"text": SAMPLE_JD},
        files={"file": ("jd.txt", b"hello", "text/plain")},
    )
    assert r2.status_code == 400 and r2.json()["status"] == "error"

    # Unsupported extension
    r3 = client.post(
        "/api/jobs/analyze",
        files={"file": ("jd.docx", b"fake", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
    )
    assert r3.status_code == 400 and r3.json()["status"] == "error"

    # Corrupt PDF
    r4 = client.post(
        "/api/jobs/analyze",
        files={"file": ("bad.pdf", b"%PDF-not-valid", "application/pdf")},
    )
    assert r4.status_code == 400 and r4.json()["status"] == "error"

    # Oversized file (> 10 MB)
    r5 = client.post(
        "/api/jobs/analyze",
        files={"file": ("big.txt", b"a" * (MAX_DOCUMENT_BYTES + 1), "text/plain")},
    )
    assert r5.status_code == 400 and r5.json()["status"] == "error"


def test_approve_job_validation_and_get_job(client: TestClient) -> None:
    draft = client.post("/api/jobs/analyze", data={"text": SAMPLE_JD}).json()
    req_ids = [r["requirement_id"] for r in draft["requirements"]]

    # Bad weight sum
    bad_weights = {rid: 10.0 for rid in req_ids}
    priorities = {rid: "mandatory" for rid in req_ids}
    bad = client.post(
        f"/api/jobs/{draft['job_id']}/approve",
        json={"reviewed_weights": bad_weights, "reviewed_priorities": priorities},
    )
    assert bad.status_code == 400 and bad.json()["status"] == "error"

    # Valid approval summing to 100
    good_weights = {req["requirement_id"]: req["proposed_weight"] for req in draft["requirements"]}
    ok = client.post(
        f"/api/jobs/{draft['job_id']}/approve",
        json={"reviewed_weights": good_weights, "reviewed_priorities": priorities},
    )
    assert ok.status_code == 200
    approved = ok.json()
    assert approved["approval_status"] == "approved"
    assert approved["approved_at"] is not None

    # Double approve fails
    dup = client.post(
        f"/api/jobs/{draft['job_id']}/approve",
        json={"reviewed_weights": good_weights, "reviewed_priorities": priorities},
    )
    assert dup.status_code == 404

    # GET approved job
    got = client.get(f"/api/jobs/{draft['job_id']}?version=1")
    assert got.status_code == 200
    assert got.json()["job_id"] == draft["job_id"]

    # Unknown job
    missing = client.get("/api/jobs/does-not-exist")
    assert missing.status_code == 404 and missing.json()["status"] == "error"


def test_assess_resume_eligible_rejected_and_pdf(client: TestClient) -> None:
    approved = analyze_and_approve(client)

    # Reject synthetic=false
    non_synth = client.post(
        "/api/candidates/assess",
        data={
            "job_id": approved["job_id"],
            "profile_version": "1",
            "candidate_name": "Real Person",
            "synthetic": "false",
            "text": STRONG_RESUME,
        },
    )
    assert non_synth.status_code == 400

    # Eligible via text
    elig = client.post(
        "/api/candidates/assess",
        data={
            "job_id": approved["job_id"],
            "profile_version": "1",
            "candidate_name": "Alex Morgan (Synthetic)",
            "synthetic": "true",
            "text": STRONG_RESUME,
        },
    )
    assert elig.status_code == 200, elig.text
    alex = elig.json()
    assert alex["status"] == "interview_eligible"
    assert alex["ats_score"] > 60
    assert len(alex["requirements"]) == len(approved["requirements"])

    # GET candidate
    got = client.get(f"/api/candidates/{alex['candidate_id']}")
    assert got.status_code == 200
    assert got.json()["candidate_id"] == alex["candidate_id"]

    # Rejected via PDF
    weak_pdf = make_pdf_bytes("Candidate: Casey Patel\n1 year of HTML and CSS static sites")
    rej = client.post(
        "/api/candidates/assess",
        data={
            "job_id": approved["job_id"],
            "profile_version": "1",
            "candidate_name": "Casey Patel (Synthetic)",
            "synthetic": "true",
        },
        files={"file": ("casey.pdf", weak_pdf, "application/pdf")},
    )
    assert rej.status_code == 200, rej.text
    casey = rej.json()
    assert casey["status"] == "resume_rejected"
    assert casey["ats_score"] <= 60
    assert len(casey["mandatory_warnings"]) > 0

    # Preparing interview for rejected candidate fails with 409
    prep_rej = client.post("/api/interviews/prepare", json={"candidate_id": casey["candidate_id"]})
    assert prep_rej.status_code == 409

    # Rejected candidate final report has no interview score
    rep = client.get(f"/api/candidates/{casey['candidate_id']}/report")
    assert rep.status_code == 200
    assert rep.json()["status"] == "resume_rejected"
    assert rep.json()["interview_score"] is None


def test_interview_full_lifecycle_skip_and_compare(client: TestClient) -> None:
    approved = analyze_and_approve(client)

    def assess(name: str, resume: str) -> dict:
        r = client.post(
            "/api/candidates/assess",
            data={
                "job_id": approved["job_id"],
                "profile_version": "1",
                "candidate_name": name,
                "synthetic": "true",
                "text": resume,
            },
        )
        assert r.status_code == 200
        return r.json()

    alex = assess("Alex (Synthetic)", STRONG_RESUME)
    sam = assess("Sam (Synthetic)", STRONG_RESUME)

    def run_interview(candidate_id: str, skip_last: bool) -> dict:
        prep = client.post("/api/interviews/prepare", json={"candidate_id": candidate_id})
        assert prep.status_code == 200
        sid = prep.json()["session_id"]
        assert prep.json()["status"] == "interview_ready"

        started = client.post("/api/interviews/start", json={"session_id": sid})
        assert started.status_code == 200
        state = started.json()
        assert state["status"] == "interview_in_progress"
        assert state["question_number"] == 1
        assert state["remaining_seconds"] == pytest.approx(300.0, abs=1.0)
        assert "questions" not in state  # never expose future questions

        for idx in range(5):
            qid = state["current_question"]["question_id"]
            if idx == 4 and skip_last:
                step = client.post(f"/api/interviews/{sid}/skip", json={"question_id": qid})
            else:
                step = client.post(
                    f"/api/interviews/{sid}/answer",
                    json={
                        "question_id": qid,
                        "answer": (
                            "I would validate request schemas, isolate database logic, add Pytest coverage "
                            "for edge cases, inspect error logging, and evaluate performance trade-offs before deploy."
                        ),
                    },
                )
            assert step.status_code == 200, step.text
            state = step.json()

        assert state["status"] == "interview_completed"
        assert state["current_question"] is None

        ev = client.post(f"/api/interviews/{sid}/evaluate")
        assert ev.status_code == 200, ev.text
        report = ev.json()
        assert report["status"] == "evaluated"
        assert report["interview_score"] is not None
        assert len(report["answer_evaluations"]) == 5
        if skip_last:
            assert report["answer_evaluations"][4]["score"] == 0
        return report

    r1 = run_interview(alex["candidate_id"], skip_last=False)
    r2 = run_interview(sam["candidate_id"], skip_last=True)

    # Retrieve report via GET
    got_report = client.get(f"/api/candidates/{alex['candidate_id']}/report")
    assert got_report.status_code == 200
    assert got_report.json()["interview_score"] == r1["interview_score"]

    # Compare both candidates under same approved job profile
    cmp_res = client.post(
        "/api/reports/compare",
        json={"candidate_ids": [alex["candidate_id"], sam["candidate_id"]]},
    )
    assert cmp_res.status_code == 200
    cmp_body = cmp_res.json()
    assert len(cmp_body["reports"]) == 2
    assert "combined_score" not in cmp_body
    assert cmp_body["reports"][0]["assessment"]["ats_score"] == r1["assessment"]["ats_score"]
    assert cmp_body["reports"][1]["interview_score"] == r2["interview_score"]


def test_interview_expiry_duplicate_and_empty_answer(client: TestClient, clock: FakeClock) -> None:
    approved = analyze_and_approve(client)
    alex = client.post(
        "/api/candidates/assess",
        data={
            "job_id": approved["job_id"],
            "profile_version": "1",
            "candidate_name": "Alex (Synthetic)",
            "synthetic": "true",
            "text": STRONG_RESUME,
        },
    ).json()
    sid = client.post("/api/interviews/prepare", json={"candidate_id": alex["candidate_id"]}).json()["session_id"]
    state = client.post("/api/interviews/start", json={"session_id": sid}).json()
    q1 = state["current_question"]["question_id"]

    # Empty answer rejected
    empty = client.post(f"/api/interviews/{sid}/answer", json={"question_id": q1, "answer": "   "})
    assert empty.status_code == 400

    # Valid answer advances to q2
    ok = client.post(
        f"/api/interviews/{sid}/answer",
        json={"question_id": q1, "answer": "Structured FastAPI endpoints with validation and unit tests."},
    )
    assert ok.status_code == 200
    assert ok.json()["question_number"] == 2

    # Duplicate submission for q1 rejected
    dup = client.post(
        f"/api/interviews/{sid}/answer",
        json={"question_id": q1, "answer": "Duplicate attempt"},
    )
    assert dup.status_code == 400

    # Jump past 300-second deadline
    q2 = ok.json()["current_question"]["question_id"]
    clock.advance(301.0)
    expired = client.post(
        f"/api/interviews/{sid}/answer",
        json={"question_id": q2, "answer": "Too late"},
    )
    assert expired.status_code == 409
    assert expired.json()["code"] == "interview_expired"

    st = client.get(f"/api/interviews/{sid}").json()
    assert st["status"] == "interview_completed"
    assert st["remaining_seconds"] == 0.0


def test_model_failure_is_error_not_rejection() -> None:
    profile = JobProfileDTO(
        job_id="job-1",
        version=1,
        job_title="Python Dev",
        requirements=[
            JobRequirementDTO(
                requirement_id="r1",
                original_text="Python required",
                skill_name="Python",
                priority="mandatory",
                proposed_weight=100.0,
                supporting_evidence="Python required",
            )
        ],
        approval_status="approved",
        created_at=datetime.now(timezone.utc),
        approved_at=datetime.now(timezone.utc),
    )

    class ModelOutputError(Exception):
        pass

    fake_backend = Mock()
    fake_backend.get_job.return_value = profile
    fake_backend.assess_resume.side_effect = ModelOutputError("Invalid JSON after retries")
    fake_backend.interviews.evaluate.side_effect = ConnectionError("Upstream unreachable")

    service = WorkflowService(mode="real", backend=fake_backend)
    tc = TestClient(create_app(service))

    assess_res = tc.post(
        "/api/candidates/assess",
        data={
            "job_id": "job-1",
            "profile_version": "1",
            "candidate_name": "Synthetic User",
            "synthetic": "true",
            "text": STRONG_RESUME,
        },
    )
    assert assess_res.status_code == 502
    assert assess_res.json()["status"] == "error"
    assert assess_res.json()["code"] == "model_output_error"
    assert "resume_rejected" not in assess_res.text

    eval_res = tc.post("/api/interviews/sess-1/evaluate")
    assert eval_res.status_code == 503
    assert eval_res.json()["status"] == "error"
    assert eval_res.json()["code"] == "backend_unavailable"


def test_compare_rejects_mismatched_job_profiles(client: TestClient) -> None:
    j1 = analyze_and_approve(client, SAMPLE_JD)
    j2 = analyze_and_approve(client, "Position: Data Engineer\n- Required: Python\n- Required: SQL")

    def complete_one(job: dict, name: str) -> str:
        c = client.post(
            "/api/candidates/assess",
            data={
                "job_id": job["job_id"],
                "profile_version": str(job["version"]),
                "candidate_name": name,
                "synthetic": "true",
                "text": STRONG_RESUME + "\n- SQL query optimization",
            },
        ).json()
        sid = client.post("/api/interviews/prepare", json={"candidate_id": c["candidate_id"]}).json()["session_id"]
        st = client.post("/api/interviews/start", json={"session_id": sid}).json()
        for _ in range(5):
            qid = st["current_question"]["question_id"]
            st = client.post(
                f"/api/interviews/{sid}/answer",
                json={"question_id": qid, "answer": "Practical engineering solution with tests and validation."},
            ).json()
        client.post(f"/api/interviews/{sid}/evaluate")
        return c["candidate_id"]

    c1 = complete_one(j1, "Cand A (Synthetic)")
    c2 = complete_one(j2, "Cand B (Synthetic)")

    mismatch = client.post("/api/reports/compare", json={"candidate_ids": [c1, c2]})
    assert mismatch.status_code == 400
    assert mismatch.json()["status"] == "error"


def test_real_backend_full_workflow_and_reviewed_requirements(tmp_path) -> None:
    """Exercise FastAPI -> WorkflowService(mode='real') -> src.backend.Backend with a stub LLM client."""
    import json
    from src.backend import Backend

    clock = FakeClock(50.0)
    fake_client = Mock()
    backend = Backend(fake_client, root=tmp_path, clock=clock)
    tc = TestClient(create_app(WorkflowService(mode="real", backend=backend)))

    # 1. Analyze job description (draft with 1 requirement)
    fake_client.generate.return_value = json.dumps({
        "job_title": "Python Engineer",
        "requirements": [{
            "original_text": "Python is required.",
            "skill_name": "Python",
            "required_experience_years": None,
            "priority": "mandatory",
            "proposed_weight": 100,
            "supporting_evidence": "Python is required.",
        }],
    })
    draft_res = tc.post("/api/jobs/analyze", data={"text": "Python is required."})
    assert draft_res.status_code == 200, draft_res.text
    draft = draft_res.json()
    orig_req = draft["requirements"][0]

    # 2. Reviewer edits existing requirement and adds a missing requirement before approval
    added_req = {
        "requirement_id": "req-added-testing",
        "original_text": "Unit testing with pytest",
        "skill_name": "Pytest",
        "required_experience_years": None,
        "priority": "preferred",
        "proposed_weight": 40,
        "supporting_evidence": "Unit testing with pytest",
    }
    edited_orig = {**orig_req, "proposed_weight": 60}
    approve_res = tc.post(
        f"/api/jobs/{draft['job_id']}/approve",
        json={
            "reviewed_weights": {orig_req["requirement_id"]: 60, "req-added-testing": 40},
            "reviewed_priorities": {orig_req["requirement_id"]: "mandatory", "req-added-testing": "preferred"},
            "requirements": [edited_orig, added_req],
        },
    )
    assert approve_res.status_code == 200, approve_res.text
    job = approve_res.json()
    assert job["approval_status"] == "approved"
    assert len(job["requirements"]) == 2

    # 3. Assess eligible synthetic candidate via PDF
    fake_client.generate.return_value = json.dumps({
        "requirements": [
            {"requirement_id": orig_req["requirement_id"], "status": "matched",
             "evidence": "Python services", "explanation": "Direct Python evidence."},
            {"requirement_id": "req-added-testing", "status": "partial",
             "evidence": "automated tests", "explanation": "Related testing evidence."},
        ]
    })
    pdf = make_pdf_bytes("Python services with automated tests")
    cand_res = tc.post(
        "/api/candidates/assess",
        data={
            "job_id": job["job_id"],
            "profile_version": "1",
            "candidate_name": "Alex (Synthetic)",
            "synthetic": "true",
        },
        files={"file": ("alex.pdf", pdf, "application/pdf")},
    )
    assert cand_res.status_code == 200, cand_res.text
    alex = cand_res.json()
    assert alex["ats_score"] == 80.0
    assert alex["status"] == "interview_eligible"

    # Non-evaluated eligible candidate report returns 409 invalid_state
    unready_rep = tc.get(f"/api/candidates/{alex['candidate_id']}/report")
    assert unready_rep.status_code == 409
    assert unready_rep.json()["code"] == "invalid_state"

    # 4. Prepare, start, submit 4 answers + 1 skip, evaluate
    fake_client.generate.return_value = json.dumps({"items": [f"Task {i}" for i in range(5)]})
    prep_res = tc.post("/api/interviews/prepare", json={"candidate_id": alex["candidate_id"]})
    assert prep_res.status_code == 200, prep_res.text
    sid = prep_res.json()["session_id"]

    start_res = tc.post("/api/interviews/start", json={"session_id": sid})
    assert start_res.status_code == 200
    st = start_res.json()
    assert st["question_number"] == 1
    assert st["remaining_seconds"] == pytest.approx(300.0, abs=0.5)

    answered_qids = []
    for idx in range(5):
        qid = st["current_question"]["question_id"]
        if idx == 4:
            step = tc.post(f"/api/interviews/{sid}/skip", json={"question_id": qid})
        else:
            answered_qids.append(qid)
            step = tc.post(
                f"/api/interviews/{sid}/answer",
                json={"question_id": qid, "answer": f"Structured answer {idx} with validation."},
            )
        assert step.status_code == 200, step.text
        st = step.json()
    assert st["status"] == "interview_completed"

    fake_client.generate.return_value = json.dumps({
        "answers": [
            {"question_id": qid, "score": 3, "justification": "Practical",
             "strengths": ["Clear"], "missing_elements": ["Metrics"]}
            for qid in answered_qids
        ]
    })
    ev_res = tc.post(f"/api/interviews/{sid}/evaluate")
    assert ev_res.status_code == 200, ev_res.text
    report = ev_res.json()
    assert report["status"] == "evaluated"
    assert report["interview_score"] == 60.0  # (3*4 + 0) / 20 * 100
    assert report["assessment"]["ats_score"] == 80.0

    # 5. Rejected candidate via exact 60% threshold (matched 60, no_evidence 40)
    fake_client.generate.return_value = json.dumps({
        "requirements": [
            {"requirement_id": orig_req["requirement_id"], "status": "matched",
             "evidence": "Python services", "explanation": "Direct Python evidence."},
            {"requirement_id": "req-added-testing", "status": "no_evidence",
             "evidence": None, "explanation": "No testing evidence."},
        ]
    })
    boundary = tc.post(
        "/api/candidates/assess",
        data={
            "job_id": job["job_id"],
            "profile_version": "1",
            "candidate_name": "Boundary (Synthetic)",
            "synthetic": "true",
            "text": "Python services",
        },
    ).json()
    assert boundary["ats_score"] == 60.0
    assert boundary["status"] == "resume_rejected"


def test_real_backend_expiry_and_model_output_errors(tmp_path) -> None:
    import json
    from src.backend import Backend

    clock = FakeClock(10.0)
    fake_client = Mock()
    backend = Backend(fake_client, root=tmp_path, clock=clock)
    tc = TestClient(create_app(WorkflowService(mode="real", backend=backend)))

    # Job analyzer retry exhaustion maps to 502 model_output_error
    fake_client.generate.return_value = "{}"
    bad_job = tc.post("/api/jobs/analyze", data={"text": "Python required."})
    assert bad_job.status_code == 502
    assert bad_job.json()["code"] == "model_output_error"

    # Prepare valid approved job & interview, then expire clock past 300s
    fake_client.generate.return_value = json.dumps({
        "job_title": "Python Engineer",
        "requirements": [{
            "original_text": "Python required.",
            "skill_name": "Python",
            "required_experience_years": None,
            "priority": "mandatory",
            "proposed_weight": 100,
            "supporting_evidence": "Python required.",
        }],
    })
    draft = tc.post("/api/jobs/analyze", data={"text": "Python required."}).json()
    rid = draft["requirements"][0]["requirement_id"]
    job = tc.post(
        f"/api/jobs/{draft['job_id']}/approve",
        json={"reviewed_weights": {rid: 100}, "reviewed_priorities": {rid: "mandatory"}},
    ).json()

    # Invalid resume model output maps to 502 model_output_error (never rejection)
    fake_client.generate.return_value = "{}"
    bad_res = tc.post(
        "/api/candidates/assess",
        data={"job_id": job["job_id"], "profile_version": "1", "candidate_name": "Test", "synthetic": "true", "text": "Python"},
    )
    assert bad_res.status_code == 502
    assert bad_res.json()["code"] == "model_output_error"
    assert "resume_rejected" not in bad_res.text

    # Valid candidate -> interview -> expire -> 409 interview_expired
    fake_client.generate.return_value = json.dumps({
        "requirements": [{"requirement_id": rid, "status": "matched", "evidence": "Python", "explanation": "Found"}]
    })
    cand = tc.post(
        "/api/candidates/assess",
        data={"job_id": job["job_id"], "profile_version": "1", "candidate_name": "Test", "synthetic": "true", "text": "Python"},
    ).json()
    fake_client.generate.return_value = json.dumps({"items": [f"Task {i}" for i in range(5)]})
    sid = tc.post("/api/interviews/prepare", json={"candidate_id": cand["candidate_id"]}).json()["session_id"]
    st = tc.post("/api/interviews/start", json={"session_id": sid}).json()
    qid = st["current_question"]["question_id"]

    clock.advance(301.0)
    expired = tc.post(f"/api/interviews/{sid}/answer", json={"question_id": qid, "answer": "Late"})
    assert expired.status_code == 409
    assert expired.json()["code"] == "interview_expired"


def test_normalize_weights_endpoint_and_analyze_normalization(tmp_path) -> None:
    import json
    from src.backend import Backend

    fake_client = Mock()
    backend = Backend(fake_client, root=tmp_path)
    tc = TestClient(create_app(WorkflowService(mode="real", backend=backend)))

    # 1. Endpoint normalizes 3, 3, 4 -> 30, 30, 40
    res = tc.post("/api/jobs/normalize-weights", json={"weights": {"a": 3, "b": 3, "c": 4}})
    assert res.status_code == 200, res.text
    assert res.json() == {"normalized_weights": {"a": 30.0, "b": 30.0, "c": 40.0}, "total": 100.0}

    # 2. Endpoint handles rounding deterministically
    r_round = tc.post("/api/jobs/normalize-weights", json={"weights": {"a": 1, "b": 1, "c": 1}})
    assert r_round.status_code == 200
    assert r_round.json()["normalized_weights"] == {"a": 33.34, "b": 33.33, "c": 33.33}

    # 3. Invalid weights rejected with 400
    for bad in [{}, {"a": 0, "b": 1}, {"a": -2, "b": 3}]:
        err = tc.post("/api/jobs/normalize-weights", json={"weights": bad})
        assert err.status_code == 400

    # 4. analyze_job returns deterministically normalized weights summing to 100
    fake_client.generate.return_value = json.dumps({
        "job_title": "Python Engineer",
        "requirements": [
            {
                "original_text": "Python required.",
                "skill_name": "Python",
                "required_experience_years": None,
                "priority": "mandatory",
                "proposed_weight": 3,
                "supporting_evidence": "Python required.",
            },
            {
                "original_text": "SQL preferred.",
                "skill_name": "SQL",
                "required_experience_years": None,
                "priority": "preferred",
                "proposed_weight": 2,
                "supporting_evidence": "SQL preferred.",
            },
        ],
    })
    analyzed = tc.post("/api/jobs/analyze", data={"text": "Python required. SQL preferred."})
    assert analyzed.status_code == 200, analyzed.text
    reqs = analyzed.json()["requirements"]
    assert [r["proposed_weight"] for r in reqs] == [60.0, 40.0]


def test_safe_error_categories_extracts_allowlisted_evaluation_categories() -> None:
    from api.app import _safe_error_categories

    msg = (
        "Invalid model output after two retries: missing required fields "
        "SECRET-CANDIDATE-ANSWER"
    )
    extracted = _safe_error_categories(msg)
    assert "Invalid model output after two retries" in extracted
    assert "missing required fields" in extracted
    assert "SECRET-CANDIDATE-ANSWER" not in extracted

    validator_msg = "Invalid model output after two retries: Evaluate each answered question exactly once"
    extracted_validator = _safe_error_categories(validator_msg)
    assert "Evaluate each answered question exactly once" in extracted_validator

    unknown = _safe_error_categories("Sensitive raw payload leaked here")
    assert unknown == "unspecified validation/provider failure"
    assert "Sensitive raw payload" not in unknown

