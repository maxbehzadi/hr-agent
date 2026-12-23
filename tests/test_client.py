import json
from types import SimpleNamespace
from unittest.mock import patch

import pytest

from src.client import OpenAIClient
from src.context_builder import build_context


@patch("src.client.load_dotenv")
@patch("src.client.OpenAI")
def test_generate(mock_openai, mock_dotenv, monkeypatch):

    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    monkeypatch.setenv("OPENAI_MODEL", "test-model")
    monkeypatch.setenv("OPENAI_BASE_URL", "http://localhost:1234/v1")

    stream = mock_openai.return_value.responses.create.return_value

    stream.__iter__.return_value = iter([
        SimpleNamespace(
            type="response.output_text.delta",
            delta="Python"
        ),
        SimpleNamespace(
            type="response.output_text.delta",
            delta=" evidence found"
        ),
        SimpleNamespace(
            type="response.completed"
        ),
    ])

    client = OpenAIClient()

    context = build_context("Python Developer", "3 years of Python experience")

    result = client.generate(context, "Analyze evidence")

    assert result == "Python evidence found"

    request = mock_openai.return_value.responses.create.call_args.kwargs

    assert request["model"] == "test-model"
    assert request["store"] is False
    assert "Analyze evidence" in request["instructions"]

    payload = json.loads(request["input"])

    print("Payload:", payload)
    print("Context:", context)
    assert payload["resume"] == context["resume"]


@patch("src.client.load_dotenv")
@patch("src.client.OpenAI")

# def test_missing_api_key(mock_openai, mock_dotenv, monkeypatch):
#     monkeypatch.delenv("OPENAI_API_KEY", raising=False)

#     with pytest.raises(ValueError, match="OPENAI_API_KEY"):
#         OpenAIClient()

#     mock_openai.assert_not_called()


# @patch("src.client.load_dotenv")
# @patch("src.client.OpenAI")

def test_empty_model_response(mock_openai, mock_dotenv, monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    monkeypatch.setenv("OPENAI_MODEL", "test-model")
    monkeypatch.setenv("OPENAI_BASE_URL", "http://localhost:1234/v1")

    stream = mock_openai.return_value.responses.create.return_value

    stream.__iter__.return_value = iter([
        SimpleNamespace(
            type="response.completed"
        ),
    ])

    client = OpenAIClient()
    context = build_context("Python", "Python Developer")

    with pytest.raises(RuntimeError, match="empty response"):
        client.generate(context, "Analyze evidence")

@patch("src.client.load_dotenv")
@patch("src.client.OpenAI")
    
def test_incomplete_stream(mock_openai, mock_dotenv, monkeypatch):

        monkeypatch.setenv("OPENAI_API_KEY", "test-key")
        monkeypatch.setenv("OPENAI_MODEL", "test-model")
        monkeypatch.setenv("OPENAI_BASE_URL", "http://localhost:1234/v1")

        stream = mock_openai.return_value.responses.create.return_value

        stream.__iter__.return_value = iter([
            SimpleNamespace(
                type="response.output_text.delta",
                delta="Python evidence"
            ),
        ])

        client = OpenAIClient()
        context = build_context("Python Developer", "Python experience")

        with pytest.raises(RuntimeError, match="did not complete"):
            client.generate(context, "Analyze evidence")