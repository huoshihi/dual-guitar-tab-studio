from __future__ import annotations

import json
import shutil
import threading
import uuid
from pathlib import Path
from typing import Dict, List, Optional

from .models import JobStatus, SongScore, SongSummary

ROOT_DIR = Path(__file__).resolve().parents[2]
SONGS_DIR = ROOT_DIR / "data" / "songs"
SONGS_DIR.mkdir(parents=True, exist_ok=True)


class JobManager:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._jobs: Dict[str, JobStatus] = {}

    def create(self, stage: str = "排程中...") -> JobStatus:
        jid = uuid.uuid4().hex[:12]
        job = JobStatus(jobId=jid, status="queued", progress=0, stage=stage)
        with self._lock:
            self._jobs[jid] = job
        return job

    def update(
        self,
        jid: str,
        *,
        status: Optional[str] = None,
        progress: Optional[int] = None,
        stage: Optional[str] = None,
        songId: Optional[str] = None,
        error: Optional[str] = None,
    ) -> None:
        with self._lock:
            job = self._jobs.get(jid)
            if not job:
                return
            if status is not None:
                job.status = status  # type: ignore[assignment]
            if progress is not None:
                job.progress = max(0, min(100, int(progress)))
            if stage is not None:
                job.stage = stage
            if songId is not None:
                job.songId = songId
            if error is not None:
                job.error = error

    def get(self, jid: str) -> Optional[JobStatus]:
        with self._lock:
            job = self._jobs.get(jid)
            return job.model_copy() if job else None


job_manager = JobManager()


def get_song_dir(song_id: str) -> Path:
    safe_id = "".join(c for c in song_id if c.isalnum() or c in ("-", "_"))
    return SONGS_DIR / safe_id


def save_analysis(song_id: str, analysis: dict) -> None:
    d = get_song_dir(song_id)
    d.mkdir(parents=True, exist_ok=True)
    (d / "analysis.json").write_text(json.dumps(analysis, ensure_ascii=False, indent=2), encoding="utf-8")


def load_analysis(song_id: str) -> Optional[dict]:
    p = get_song_dir(song_id) / "analysis.json"
    if not p.exists():
        return None
    return json.loads(p.read_text(encoding="utf-8"))


def save_score(song_id: str, score: SongScore) -> None:
    d = get_song_dir(song_id)
    d.mkdir(parents=True, exist_ok=True)
    (d / "score.json").write_text(score.model_dump_json(indent=2), encoding="utf-8")


def load_score(song_id: str) -> Optional[SongScore]:
    p = get_song_dir(song_id) / "score.json"
    if not p.exists():
        return None
    return SongScore.model_validate_json(p.read_text(encoding="utf-8"))


def list_songs() -> List[SongSummary]:
    SONGS_DIR.mkdir(parents=True, exist_ok=True)
    items: List[SongSummary] = []
    for d in SONGS_DIR.iterdir():
        if not d.is_dir():
            continue
        score_path = d / "score.json"
        if not score_path.exists():
            continue
        try:
            data = json.loads(score_path.read_text(encoding="utf-8"))
            items.append(SongSummary(
                id=data["id"],
                title=data.get("title", d.name),
                artist=data.get("artist", ""),
                sourceType=data.get("sourceType", "audio"),
                analysisMode=data.get("analysisMode", "fast"),
                bpm=float(data.get("bpm", 120.0)),
                duration=float(data.get("duration", 0.0)),
                measureCount=len(data.get("measures", [])),
                hasAudio=bool(data.get("hasAudio", False)) and (d / "original.mp3").exists(),
                hasMinusGuitar=bool(data.get("hasMinusGuitar", False)) and (d / "minus_guitar.mp3").exists(),
                createdAt=data.get("createdAt", ""),
            ))
        except Exception:
            continue
    # Sort newest first (keep demo visible if only song)
    items.sort(key=lambda s: (s.sourceType != "demo", s.createdAt), reverse=True)
    return items


def delete_song(song_id: str) -> bool:
    d = get_song_dir(song_id)
    if d.exists() and d.is_dir():
        shutil.rmtree(d, ignore_errors=True)
        return True
    return False
