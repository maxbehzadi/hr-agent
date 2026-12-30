"""Focused unit tests for deterministic job profile weight normalization."""

from decimal import Decimal
import json
import math
from unittest.mock import Mock

import pytest

from src.job_analyzer import analyze_job, normalize_requirement_weights, normalize_weights


def _exact_total(weights: dict[str, float]) -> Decimal:
    return sum((Decimal(str(value)) for value in weights.values()), Decimal("0"))


def test_raw_weights_less_than_100_normalize_proportionally():
    result = normalize_weights({"a": 3, "b": 3, "c": 4})
    assert result == {"a": 30.0, "b": 30.0, "c": 40.0}
    assert _exact_total(result) == Decimal("100")


def test_raw_weights_more_than_100_normalize_proportionally():
    result = normalize_weights({"a": 60, "b": 60, "c": 80})
    assert result == {"a": 30.0, "b": 30.0, "c": 40.0}
    assert _exact_total(result) == Decimal("100")


def test_raw_weights_already_totaling_100_are_preserved():
    raw = {"python": 45.25, "ts": 34.75, "react": 20.0}
    result = normalize_weights(raw)
    assert result == raw
    assert _exact_total(result) == Decimal("100")


def test_unequal_skill_importance_and_order_preserved():
    result = normalize_weights({"core": 10, "secondary": 5, "bonus": 2})
    assert result["core"] > result["secondary"] > result["bonus"] > 0
    assert _exact_total(result) == Decimal("100")


def test_decimal_raw_weights_normalize_cleanly():
    result = normalize_weights({"js": 3.5, "ts": 2.5, "react": 4.0})
    assert result == {"js": 35.0, "ts": 25.0, "react": 40.0}
    assert _exact_total(result) == Decimal("100")


def test_rounding_difference_distributed_deterministically():
    result = normalize_weights({"a": 1, "b": 1, "c": 1})
    assert result == {"a": 33.34, "b": 33.33, "c": 33.33}
    assert _exact_total(result) == Decimal("100")

    six = normalize_weights({f"s{i}": 1 for i in range(6)})
    assert list(six.values()) == [16.67, 16.67, 16.67, 16.67, 16.66, 16.66]
    assert _exact_total(six) == Decimal("100")


def test_single_requirement_receives_weight_100():
    result = normalize_weights({"only": 3.7})
    assert result == {"only": 100.0}
    assert _exact_total(result) == Decimal("100")


@pytest.mark.parametrize(
    "bad_weights",
    [
        {},
        {"a": 0},
        {"a": 5, "b": 0},
        {"a": -1, "b": 5},
        {"a": math.nan, "b": 1},
        {"a": math.inf, "b": 1},
        {"a": -math.inf, "b": 1},
        {"a": True, "b": 1},
    ],
)
def test_invalid_weights_raise_value_error(bad_weights):
    with pytest.raises(ValueError):
        normalize_weights(bad_weights)


def test_empty_requirements_rejected():
    with pytest.raises(ValueError, match="At least one requirement"):
        normalize_requirement_weights([])


def test_analyze_job_normalizes_weights_and_preserves_metadata():
    jd = (
        "Position: Frontend Developer\n\n"
        "Required Qualifications:\n"
        "- At least 3 years of JavaScript\n"
        "- At least 2 years of TypeScript\n\n"
        "Nice to Have:\n"
        "- Experience with React\n"
    )
    payload = {
        "job_title": "Frontend Developer",
        "requirements": [
            {
                "original_text": "At least 3 years of JavaScript",
                "skill_name": "JavaScript",
                "required_experience_years": 3,
                "priority": "mandatory",
                "proposed_weight": 3,
                "supporting_evidence": "At least 3 years of JavaScript",
            },
            {
                "original_text": "At least 2 years of TypeScript",
                "skill_name": "TypeScript",
                "required_experience_years": 2,
                "priority": "mandatory",
                "proposed_weight": 3,
                "supporting_evidence": "At least 2 years of TypeScript",
            },
            {
                "original_text": "Experience with React",
                "skill_name": "React",
                "required_experience_years": None,
                "priority": "preferred",
                "proposed_weight": 4,
                "supporting_evidence": "Experience with React",
            },
        ],
    }
    client = Mock()
    client.generate.return_value = json.dumps(payload)

    draft = analyze_job(client, jd)
    assert draft.approval_status == "draft"
    assert [r.proposed_weight for r in draft.requirements] == [30.0, 30.0, 40.0]
    assert sum((Decimal(str(r.proposed_weight)) for r in draft.requirements), Decimal("0")) == Decimal("100")
    assert [r.skill_name for r in draft.requirements] == ["JavaScript", "TypeScript", "React"]
    assert [r.required_experience_years for r in draft.requirements] == [3.0, 2.0, None]
    assert [r.priority for r in draft.requirements] == ["mandatory", "mandatory", "preferred"]
    assert all(r.requirement_id for r in draft.requirements)
    assert [r.supporting_evidence for r in draft.requirements] == [
        "At least 3 years of JavaScript",
        "At least 2 years of TypeScript",
        "Experience with React",
    ]
