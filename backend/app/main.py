from __future__ import annotations

import logging
import mimetypes
import shutil
import threading
import uuid
from pathlib import Path
from typing import List, Optional

# Fix Windows registry MIME type quirk where .js can be mapped to text/plain
mimetypes.init()
mimetypes.add_type("application/javascript", ".js", strict=True)
mimetypes.add_type("application/javascript", ".mjs", strict=True)
mimetypes.types_map[".js"] = "application/javascript"
mimetypes.types_map[".mjs"] = "application/javascript"
mimetypes.types_map[".css"] = "text/css"
mimetypes.types_map[".svg"] = "image/svg+xml"

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from .arranger import arrange_from_analysis
from .demo_generator import create_demo_song
from .importers import import_guitar_pro_file, import_midi_file, import_youtube_url
from .models import ArrangementConfig, JobStatus, SongScore, SongSummary, YouTubeImportRequest
from .storage import (
    ROOT_DIR,
    delete_song,
    get_song_dir,
    job_manager,
    list_songs,
    load_analysis,
    load_score,
    save_analysis,
    save_score,
)
from .transcriber import analyze_audio_file

logging.basicConfig(level=logging.INFO, format="[%(levelname)s] %(name)s: %(message)s")
logger = logging.getLogger(__name__)

app = FastAPI(title="Dual Guitar TAB Studio API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _check_gpu_info() -> dict:
    try:
        import torch
        if torch.cuda.is_available():
            return {"cuda": True, "deviceName": torch.cuda.get_device_name(0)}
    except Exception:
        pass
    return {"cuda": False, "deviceName": "CPU"}


def _ensure_demo_song() -> None:
    try:
        if not list_songs():
            logger.info("Library empty — generating built-in demo song...")
            d = get_song_dir("demo-neon-lariat")
            analysis, score = create_demo_song(d)
            save_analysis(score.id, analysis)
            save_score(score.id, score)
            logger.info("Built-in demo song ready: %s", score.id)
    except Exception as exc:
        logger.warning("Could not auto-generate demo song on startup: %s", exc)


@app.on_event("startup")
def on_startup() -> None:
    # Generate demo song asynchronously so startup is instant
    threading.Thread(target=_ensure_demo_song, daemon=True).start()


@app.get("/api/health")
def health() -> dict:
    return {"ok": True, "gpu": _check_gpu_info()}


@app.get("/api/songs", response_model=List[SongSummary])
def api_list_songs() -> List[SongSummary]:
    return list_songs()


@app.get("/api/songs/{song_id}", response_model=SongScore)
def api_get_song(song_id: str) -> SongScore:
    score = load_score(song_id)
    if not score:
        raise HTTPException(status_code=404, detail="找不到該歌曲資料")
    return score


@app.delete("/api/songs/{song_id}")
def api_delete_song(song_id: str) -> dict:
    if not delete_song(song_id):
        raise HTTPException(status_code=404, detail="找不到該歌曲")
    return {"ok": True}


@app.put("/api/songs/{song_id}/score", response_model=SongScore)
def api_save_score(song_id: str, score: SongScore) -> SongScore:
    if score.id != song_id:
        score.id = song_id
    save_score(song_id, score)
    return score


@app.post("/api/songs/{song_id}/rearrange", response_model=SongScore)
def api_rearrange_song(song_id: str, config: ArrangementConfig) -> SongScore:
    analysis = load_analysis(song_id)
    if not analysis:
        raise HTTPException(status_code=404, detail="找不到原始分析資料，無法重新編配")
    new_score = arrange_from_analysis(analysis, config)
    save_score(song_id, new_score)
    return new_score


@app.post("/api/demo/reset", response_model=SongScore)
def api_reset_demo() -> SongScore:
    d = get_song_dir("demo-neon-lariat")
    analysis, score = create_demo_song(d)
    save_analysis(score.id, analysis)
    save_score(score.id, score)
    return score


@app.get("/api/songs/{song_id}/audio/{track_name}")
def api_stream_audio(song_id: str, track_name: str) -> FileResponse:
    if track_name not in ("original", "minus_guitar"):
        raise HTTPException(status_code=400, detail="不支援的音軌名稱")
    path = get_song_dir(song_id) / f"{track_name}.mp3"
    if not path.exists():
        raise HTTPException(status_code=404, detail="該歌曲沒有此音軌檔案")
    return FileResponse(path=str(path), media_type="audio/mpeg", filename=f"{song_id}_{track_name}.mp3")


@app.get("/api/jobs/{job_id}", response_model=JobStatus)
def api_get_job(job_id: str) -> JobStatus:
    job = job_manager.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="找不到分析任務")
    return job


@app.post("/api/import/file", response_model=JobStatus)
async def api_import_file(
    file: UploadFile = File(...),
    mode: str = Form("fast"),
    difficulty: str = Form("practice"),
    rhythmStyle: str = Form("auto"),
    tuning: str = Form("standard"),
    title: Optional[str] = Form(None),
) -> JobStatus:
    orig_name = file.filename or "uploaded_song.mp3"
    ext = Path(orig_name).suffix.lower()
    allowed_audio = {".mp3", ".wav", ".m4a", ".flac", ".ogg", ".aac", ".wma", ".webm"}
    allowed_midi = {".mid", ".midi"}
    allowed_gp = {".gp", ".gp3", ".gp4", ".gp5"}

    if ext not in (allowed_audio | allowed_midi | allowed_gp):
        raise HTTPException(
            status_code=400,
            detail=f"不支援的檔案格式 {ext}（支援 MP3/WAV/M4A/FLAC/OGG、MIDI、Guitar Pro .gp3/.gp4/.gp5/.gp）",
        )

    song_id = f"song-{uuid.uuid4().hex[:10]}"
    song_dir = get_song_dir(song_id)
    song_dir.mkdir(parents=True, exist_ok=True)
    tmp_input = song_dir / f"_upload{ext}"

    with tmp_input.open("wb") as out_f:
        shutil.copyfileobj(file.file, out_f)

    clean_title = (title or "").strip() or Path(orig_name).stem
    cfg = ArrangementConfig(
        difficulty=difficulty if difficulty in ("practice", "full") else "practice",  # type: ignore[arg-type]
        rhythmStyle=rhythmStyle if rhythmStyle in ("auto", "power", "strum", "arpeggio") else "auto",  # type: ignore[arg-type]
        tuning=tuning if tuning in ("standard", "drop_d", "half_down") else "standard",  # type: ignore[arg-type]
        leadSource="auto",
    )

    job = job_manager.create(stage="已接收檔案，開始分析...")

    def worker() -> None:
        job_manager.update(job.jobId, status="running", progress=3, stage="初始化分析流程...")
        try:
            def cb(pct: int, stg: str) -> None:
                job_manager.update(job.jobId, progress=pct, stage=stg)

            if ext in allowed_midi:
                analysis = import_midi_file(song_id, tmp_input, song_dir, clean_title, progress_cb=cb)
            elif ext in allowed_gp:
                analysis = import_guitar_pro_file(song_id, tmp_input, song_dir, clean_title, progress_cb=cb)
            else:
                effective_mode = mode if mode in ("fast", "accurate") else "fast"
                analysis = analyze_audio_file(
                    song_id=song_id,
                    input_path=tmp_input,
                    song_dir=song_dir,
                    title=clean_title,
                    artist="本地音檔匯入",
                    source_type="audio",
                    mode=effective_mode,
                    progress_cb=cb,
                )

            score = arrange_from_analysis(analysis, cfg)
            save_analysis(song_id, analysis)
            save_score(song_id, score)
            job_manager.update(
                job.jobId,
                status="completed",
                progress=100,
                stage="完成！正在載入雙吉他練習室...",
                songId=song_id,
            )
        except Exception as exc:
            logger.exception("File import failed: %s", exc)
            delete_song(song_id)
            job_manager.update(job.jobId, status="failed", stage="分析失敗", error=str(exc))
        finally:
            tmp_input.unlink(missing_ok=True)

    threading.Thread(target=worker, daemon=True).start()
    return job


@app.post("/api/import/youtube", response_model=JobStatus)
def api_import_youtube(req: YouTubeImportRequest) -> JobStatus:
    url = req.url.strip()
    if not url.startswith(("http://", "https://")):
        raise HTTPException(status_code=400, detail="請輸入有效的 YouTube 網址（http:// 或 https://）")

    song_id = f"yt-{uuid.uuid4().hex[:10]}"
    song_dir = get_song_dir(song_id)
    cfg = ArrangementConfig(
        difficulty=req.difficulty,
        rhythmStyle=req.rhythmStyle,
        tuning=req.tuning,
        leadSource="auto",
    )

    job = job_manager.create(stage="排隊下載 YouTube 音訊...")

    def worker() -> None:
        job_manager.update(job.jobId, status="running", progress=2, stage="準備連線 YouTube...")
        try:
            def cb(pct: int, stg: str) -> None:
                job_manager.update(job.jobId, progress=pct, stage=stg)

            analysis = import_youtube_url(
                song_id=song_id,
                url=url,
                song_dir=song_dir,
                mode=req.mode,
                title_override=req.title,
                progress_cb=cb,
            )
            score = arrange_from_analysis(analysis, cfg)
            save_analysis(song_id, analysis)
            save_score(song_id, score)
            job_manager.update(
                job.jobId,
                status="completed",
                progress=100,
                stage="完成！正在載入雙吉他練習室...",
                songId=song_id,
            )
        except Exception as exc:
            logger.exception("YouTube import failed: %s", exc)
            delete_song(song_id)
            job_manager.update(job.jobId, status="failed", stage="YouTube 匯入失敗", error=str(exc))

    threading.Thread(target=worker, daemon=True).start()
    return job


# Serve built frontend in production (when frontend/dist exists)
class FixedStaticFiles(StaticFiles):
    async def get_response(self, path: str, scope):
        response = await super().get_response(path, scope)
        lower = path.lower()
        if lower.endswith((".js", ".mjs")):
            response.headers["content-type"] = "application/javascript; charset=utf-8"
            response.headers["cache-control"] = "no-store"
        elif lower.endswith(".css"):
            response.headers["content-type"] = "text/css; charset=utf-8"
        elif lower.endswith(".svg"):
            response.headers["content-type"] = "image/svg+xml"
        elif lower in ("", "index.html") or lower.endswith(".html"):
            response.headers["cache-control"] = "no-store"
        return response


FRONTEND_DIST = ROOT_DIR / "frontend" / "dist"
if FRONTEND_DIST.exists():
    app.mount("/", FixedStaticFiles(directory=str(FRONTEND_DIST), html=True), name="frontend")
