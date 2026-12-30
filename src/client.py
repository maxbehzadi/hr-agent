import json
import os
import ipaddress
from urllib.parse import urlparse

from dotenv import load_dotenv
from openai import OpenAI


class OpenAIClient:
    def __init__(self):
        load_dotenv()

        base_url = os.getenv("OPENAI_BASE_URL") or os.getenv("GEMINI_BASE_URL")
        api_key = os.getenv("OPENAI_API_KEY") or os.getenv("GEMINI_API_KEY") or "lm-studio"
        model = os.getenv("OPENAI_MODEL") or os.getenv("GEMINI_MODEL")

        if not base_url or not base_url.strip():
            raise ValueError("OPENAI_BASE_URL (or GEMINI_BASE_URL) is missing")

        if not api_key or not api_key.strip():
            raise ValueError("API key must not be whitespace")

        if not model or not model.strip():
            raise ValueError("OPENAI_MODEL (or GEMINI_MODEL) is missing")

        parsed_url = urlparse(base_url)
        if parsed_url.scheme not in {'http', 'https'} or not parsed_url.hostname or parsed_url.username or parsed_url.password or parsed_url.query or parsed_url.fragment:
            raise ValueError('Invalid model endpoint configuration')
        local = parsed_url.hostname == 'localhost'
        try:
            address = ipaddress.ip_address(parsed_url.hostname)
            local = (address.is_private or address.is_loopback) and not (address.is_link_local or address.is_unspecified or address.is_multicast)
        except ValueError:
            pass
        if not local and os.getenv('HR_AGENT_ALLOW_EXTERNAL_PROVIDER') != 'true':
            raise ValueError('External provider requires explicit HR_AGENT_ALLOW_EXTERNAL_PROVIDER=true authorization')
        self.model = model.strip()

        self.client = OpenAI(
            api_key=api_key or "lm-studio",
            base_url=base_url,
            timeout=300,
            max_retries=0,
        )

    def generate(self, context: dict[str, str], task: str) -> str:

        instructions = (
            context["system_prompt"] + "\n\n# CURRENT APPLICATION TASK\n" + task
        )

        payload = {
            "job_description": context["job_description"],
            "resume": context["resume"],
        }

        if len(instructions) + len(json.dumps(payload)) > 48_000:
            raise ValueError("Model input exceeds the processing limit")
        stream = self.client.responses.create(
            model=self.model,
            instructions=instructions,
            input=json.dumps(payload, ensure_ascii=False),
            max_output_tokens=2000,
            stream=True,
            store=False,
        )

        result = ""
        completed = False

        with stream:
            for event in stream:
                if event.type == "response.output_text.delta":
                    result += event.delta

                elif event.type == "response.completed":
                    completed = True

        if not completed:
            raise RuntimeError("Model response did not complete")

        if not result.strip():
            raise RuntimeError("Model returned an empty response")

        return result
