import re
from datetime import datetime, timezone
from pathlib import Path

from src.schemas import JobProfile


class JobRepository:
    """Filesystem JSON repository for immutable, versioned job profiles."""

    _SAFE_ID = re.compile(r"^[A-Za-z0-9_-]{1,128}$")

    def __init__(self, root: str | Path = "data/jobs"):
        self.root = Path(root)

    def _job_dir(self, job_id: str) -> Path:
        if not self._SAFE_ID.fullmatch(job_id) or job_id in {".", ".."}:
            raise ValueError("Invalid job ID")
        root = self.root.resolve()
        directory = (root / job_id).resolve()
        if directory.parent != root:
            raise ValueError("Invalid job ID")
        return directory

    def _version_path(self, job_id: str, version: int) -> Path:
        if type(version) is not int or version < 1:
            raise ValueError("Version must be a positive integer")
        directory = self._job_dir(job_id)
        path = directory / f"v{version}.json"
        if path.resolve().parent != directory:
            raise ValueError("Invalid profile path")
        return path

    def save(self, profile: JobProfile) -> Path:
        profile = JobProfile.model_validate(profile.model_dump())
        path = self._version_path(profile.job_id, profile.version)
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("x", encoding="utf-8") as output:
            output.write(profile.model_dump_json(indent=2))
        return path

    def load(self, job_id: str, version: int) -> JobProfile:
        path = self._version_path(job_id, version)
        profile = JobProfile.model_validate_json(path.read_text(encoding="utf-8"))
        if profile.job_id != job_id or profile.version != version:
            raise ValueError("Stored profile identity does not match the requested version")
        return profile

    def load_latest(self, job_id: str) -> JobProfile:
        directory = self._job_dir(job_id)
        if not directory.is_dir():
            raise FileNotFoundError(f"No profiles found for job {job_id}")
        versions = [
            int(match.group(1))
            for path in directory.iterdir()
            if (match := re.fullmatch(r"v([1-9][0-9]*)\.json", path.name))
        ]
        if not versions:
            raise FileNotFoundError(f"No profiles found for job {job_id}")
        return self.load(job_id, max(versions))

    def create_draft_version(self, job_id: str) -> JobProfile:
        latest = self.load_latest(job_id)
        return JobProfile.model_validate(
            {
                **latest.model_dump(),
                "version": latest.version + 1,
                "approval_status": "draft",
                "created_at": datetime.now(timezone.utc),
                "approved_at": None,
            }
        )
