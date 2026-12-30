"""Shared exception types for the FastAPI integration layer."""


class BackendUnavailableError(RuntimeError):
    """Raised when the real AI backend is missing, misconfigured, or unreachable."""


class InvalidStateError(ValueError):
    """Raised when an operation is not valid for the current workflow state."""


class InterviewExpiredError(InvalidStateError):
    """Raised when submitting to an interview whose deadline has passed."""


class ModelFailureError(RuntimeError):
    """Raised when the LLM returns invalid output after retries or fails."""
