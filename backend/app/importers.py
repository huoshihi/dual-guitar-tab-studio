from __future__ import annotations

import json
import shutil
import subprocess
import zipfile
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Dict, List, Optional, Tuple

import numpy as np

from .arranger import NOTE_NAMES
from .transcriber import CHORD_LABELS, CHORD_TEMPLATES, ProgressCallback, _report, analyze_audio_file


def _guess_chord_from_pitches(midis: List[int]) -> str:
    if not midis:
        return "N"
    vec = np.zeros(12, dtype=np.float32)
    for m in midis:
        # Weight lower notes slightly more (bass/root bias)
        w = 1.4 if m < 55 else 1.0
        vec[m % 12] += w
    norm = float(np.linalg.norm(vec))
    if norm < 1e-6:
        return "N"
    vec /= norm
    scores = CHORD_TEMPLATES @ vec
    return CHORD_LABELS[int(np.argmax(scores))]


def import_midi_file(
    song_id: str,
    midi_path: Path,
    song_dir: Path,
    title: str,
    progress_cb: ProgressCallback = None,
) -> dict:
    """Parse a standard MIDI (.mid/.midi) file into intermediate analysis.json."""
    import mido

    _report(progress_cb, 15, "解析 MIDI 音軌與拍速...")
    mid = mido.MidiFile(str(midi_path))
    tpq = max(1, mid.ticks_per_beat)

    # Extract tempo (default 120 BPM) and time signature
    tempo_us = 500000
    beats_per_bar = 4
    for track in mid.tracks:
        for msg in track:
            if msg.type == "set_tempo":
                tempo_us = msg.tempo
                break
        if tempo_us != 500000:
            break
    for track in mid.tracks:
        for msg in track:
            if msg.type == "time_signature":
                beats_per_bar = max(2, min(6, msg.numerator))
                break

    bpm = round(60_000_000.0 / float(tempo_us), 1)
    sec_per_tick = (tempo_us / 1_000_000.0) / float(tpq)

    # Parse notes per track (excluding percussion channel 9)
    track_infos: List[dict] = []
    max_time = 0.0

    for t_idx, track in enumerate(mid.tracks):
        abs_tick = 0
        program = 0
        t_name = track.name or f"Track {t_idx}"
        active: Dict[Tuple[int, int], Tuple[int, int]] = {}
        notes: List[dict] = []

        for msg in track:
            abs_tick += msg.time
            if msg.type == "program_change":
                program = msg.program
            elif msg.type == "note_on" and msg.velocity > 0:
                if getattr(msg, "channel", 0) == 9:
                    continue
                active[(msg.channel, msg.note)] = (abs_tick, msg.velocity)
            elif msg.type == "note_off" or (msg.type == "note_on" and msg.velocity == 0):
                if getattr(msg, "channel", 0) == 9:
                    continue
                key = (msg.channel, msg.note)
                if key in active:
                    st_tick, vel = active.pop(key)
                    st_sec = st_tick * sec_per_tick
                    ed_sec = max(st_sec + 0.05, abs_tick * sec_per_tick)
                    max_time = max(max_time, ed_sec)
                    notes.append({
                        "start": round(st_sec, 4),
                        "duration": round(ed_sec - st_sec, 4),
                        "midi": int(msg.note),
                        "velocity": round(max(0.3, min(1.0, vel / 127.0)), 3),
                    })

        if notes:
            is_guitar = (24 <= program <= 31) or ("guitar" in t_name.lower()) or ("gt" in t_name.lower())
            avg_pitch = float(np.mean([n["midi"] for n in notes]))
            track_infos.append({
                "index": t_idx,
                "name": t_name,
                "program": program,
                "isGuitar": is_guitar,
                "avgPitch": avg_pitch,
                "notes": notes,
            })

    _report(progress_cb, 55, "自動配對主／副吉他音軌與和弦...")
    if not track_infos:
        raise ValueError("MIDI 檔案裡沒有找到可用的旋律或吉他音軌。")

    # Rank candidate tracks for Lead (prefer guitar or mid-high melody track)
    def lead_score(ti: dict) -> float:
        s = 0.0
        if ti["isGuitar"]:
            s += 40.0
        if "lead" in ti["name"].lower() or "melody" in ti["name"].lower() or "vocal" in ti["name"].lower():
            s += 30.0
        if 55 <= ti["avgPitch"] <= 82:
            s += 20.0
        s += min(25.0, len(ti["notes"]) / 15.0)
        return s

    ranked = sorted(track_infos, key=lead_score, reverse=True)
    lead_notes = ranked[0]["notes"]

    # Build measure grid
    bar_dur = (60.0 / bpm) * beats_per_bar
    duration = max(bar_dur * 4, max_time + 0.5)
    n_measures = max(1, int(np.ceil(duration / bar_dur)))
    all_notes = [n for ti in track_infos for n in ti["notes"]]

    measures: List[dict] = []
    for mi in range(n_measures):
        st = mi * bar_dur
        ed = min(duration, (mi + 1) * bar_dur)
        m_pitches = [n["midi"] for n in all_notes if st <= n["start"] < ed]
        chord = _guess_chord_from_pitches(m_pitches)
        density = len([n for n in all_notes if st <= n["start"] < ed])
        energy = float(np.clip(density / 16.0, 0.25, 0.92))
        measures.append({
            "index": mi,
            "startTime": round(st, 4),
            "endTime": round(ed, 4),
            "beats": beats_per_bar,
            "chord": chord,
            "chords": [{"beat": 0.0, "label": chord}],
            "energy": round(energy, 3),
            "sectionId": f"sec-{mi // 8}",
            "sectionName": f"段落 {mi // 8 + 1}",
        })

    # Group into 8-bar sections
    sections: List[dict] = []
    for s_idx in range(0, n_measures, 8):
        ed_m = min(n_measures - 1, s_idx + 7)
        sid = f"sec-{s_idx // 8}"
        name = "開場" if s_idx == 0 else ("尾奏" if ed_m == n_measures - 1 else f"段落 {s_idx // 8 + 1}")
        for k in range(s_idx, ed_m + 1):
            measures[k]["sectionId"] = sid
            measures[k]["sectionName"] = name
        sections.append({
            "id": sid,
            "name": name,
            "styleLabel": "MIDI 改編",
            "startMeasure": s_idx,
            "endMeasure": ed_m,
        })

    _report(progress_cb, 95, "完成 MIDI 雙吉他編配...")
    return {
        "id": song_id,
        "title": title,
        "artist": "MIDI 匯入",
        "sourceType": "midi",
        "analysisMode": "midi",
        "bpm": bpm,
        "timeSignature": [beats_per_bar, 4],
        "duration": round(duration, 3),
        "hasAudio": False,
        "hasMinusGuitar": False,
        "hasStems": False,
        "createdAt": datetime.now(timezone.utc).isoformat(),
        "sections": sections,
        "measures": measures,
        "leadNotes": lead_notes,
        "guitarNotes": lead_notes,
        "vocalNotes": [],
    }


def _import_gp_xml(song_id: str, gp_path: Path, title: str, progress_cb: ProgressCallback) -> dict:
    """Fallback parser for modern Guitar Pro 7/8 (.gp) zip archives containing score.gpif XML."""
    _report(progress_cb, 25, "解析 Guitar Pro (.gp) 壓縮譜檔...")
    with zipfile.ZipFile(str(gp_path), "r") as zf:
        gpif_name = next((n for n in zf.namelist() if n.endswith("score.gpif")), None)
        if not gpif_name:
            raise ValueError("無法在 .gp 檔案中找到 score.gpif 譜面資料。")
        root = ET.fromstring(zf.read(gpif_name))

    parsed_title = (root.findtext(".//Score/Title") or "").strip() or title
    parsed_artist = (root.findtext(".//Score/Artist") or "").strip() or "Guitar Pro 匯入"

    # Extract tempo from MasterTrack automations
    bpm = 120.0
    for auto in root.findall(".//MasterTrack/Automations/Automation"):
        if (auto.findtext("Type") or "") == "Tempo":
            val = (auto.findtext("Value") or "120 2").split()[0]
            try:
                bpm = float(val)
            except ValueError:
                pass
            break

    # Extract master bars count
    master_bars = root.findall(".//MasterBars/MasterBar")
    n_measures = max(1, len(master_bars))
    bar_dur = (60.0 / bpm) * 4.0

    # Parse notes lookup
    notes_map: Dict[str, Tuple[int, int]] = {}
    for note_el in root.findall(".//Notes/Note"):
        nid = note_el.attrib.get("id", "")
        s_val = None
        f_val = None
        for prop in note_el.findall(".//Properties/Property"):
            pname = prop.attrib.get("name", "")
            if pname == "String":
                try:
                    s_val = int(prop.findtext("String") or "0")
                except ValueError:
                    pass
            elif pname == "Fret":
                try:
                    f_val = int(prop.findtext("Fret") or "0")
                except ValueError:
                    pass
        if nid and s_val is not None and f_val is not None:
            # GP7 string index 0 is lowest string (6), 5 is highest (1)
            notes_map[nid] = (max(1, min(6, 6 - s_val)), max(0, min(24, f_val)))

    # Parse beats -> note ids
    beats_map: Dict[str, List[str]] = {}
    for beat_el in root.findall(".//Beats/Beat"):
        bid = beat_el.attrib.get("id", "")
        n_txt = (beat_el.findtext("Notes") or "").strip()
        beats_map[bid] = n_txt.split() if n_txt else []

    voices_map: Dict[str, List[str]] = {}
    for v_el in root.findall(".//Voices/Voice"):
        vid = v_el.attrib.get("id", "")
        b_txt = (v_el.findtext("Beats") or "").strip()
        voices_map[vid] = b_txt.split() if b_txt else []

    bars_map: Dict[str, List[str]] = {}
    for b_el in root.findall(".//Bars/Bar"):
        bid = b_el.attrib.get("id", "")
        v_txt = (b_el.findtext("Voices") or "").strip()
        bars_map[bid] = [v for v in v_txt.split() if v != "-1"]

    std_midi = [64, 59, 55, 50, 45, 40]
    lead_notes: List[dict] = []
    rhythm_notes: List[dict] = []
    measures: List[dict] = []
    sections: List[dict] = []

    cur_sec_id = "sec-0"
    cur_sec_name = "開場"
    sec_starts: List[Tuple[int, str]] = [(0, "開場")]

    for mi, mb in enumerate(master_bars):
        sec_text = (mb.findtext("./Section/Text") or "").strip()
        if sec_text and mi > 0:
            sec_starts.append((mi, sec_text))
        st = mi * bar_dur
        ed = (mi + 1) * bar_dur
        bar_ids = (mb.findtext("Bars") or "").strip().split()
        bar_pitches: List[int] = []

        # First guitar bar -> lead, second -> rhythm (if present)
        for track_slot, bar_id in enumerate(bar_ids[:2]):
            v_ids = bars_map.get(bar_id, [])
            if not v_ids:
                continue
            b_ids = voices_map.get(v_ids[0], [])
            n_b = max(1, len(b_ids))
            for b_idx, bid in enumerate(b_ids):
                step = min(15, int(round((b_idx / float(n_b)) * 16)))
                t_sec = st + (step / 16.0) * bar_dur
                for nid in beats_map.get(bid, []):
                    sf_pair = notes_map.get(nid)
                    if not sf_pair:
                        continue
                    s, f = sf_pair
                    midi_val = std_midi[s - 1] + f
                    bar_pitches.append(midi_val)
                    if track_slot == 0:
                        lead_notes.append({
                            "start": round(t_sec, 4),
                            "duration": round(bar_dur / max(4, n_b), 4),
                            "midi": midi_val,
                            "velocity": 0.85,
                            "string": s,
                            "fret": f,
                        })
                    else:
                        rhythm_notes.append({
                            "measure": mi,
                            "step": step,
                            "durationSteps": max(1, 16 // max(1, n_b)),
                            "string": s,
                            "fret": f,
                            "velocity": 0.8,
                        })

        chord = _guess_chord_from_pitches(bar_pitches)
        measures.append({
            "index": mi,
            "startTime": round(st, 4),
            "endTime": round(ed, 4),
            "beats": 4,
            "chord": chord,
            "chords": [{"beat": 0.0, "label": chord}],
            "energy": 0.6,
            "sectionId": cur_sec_id,
            "sectionName": cur_sec_name,
        })

    # Assign sections
    for i, (st_m, sname) in enumerate(sec_starts):
        ed_m = (sec_starts[i + 1][0] - 1) if i + 1 < len(sec_starts) else (n_measures - 1)
        sid = f"sec-{i}"
        sections.append({
            "id": sid,
            "name": sname,
            "styleLabel": "Guitar Pro 原譜",
            "startMeasure": st_m,
            "endMeasure": ed_m,
        })
        for k in range(st_m, ed_m + 1):
            measures[k]["sectionId"] = sid
            measures[k]["sectionName"] = sname

    _report(progress_cb, 95, "完成 Guitar Pro 譜面轉換...")
    return {
        "id": song_id,
        "title": parsed_title,
        "artist": parsed_artist,
        "sourceType": "gp",
        "analysisMode": "gp",
        "bpm": round(bpm, 1),
        "timeSignature": [4, 4],
        "duration": round(n_measures * bar_dur, 3),
        "hasAudio": False,
        "hasMinusGuitar": False,
        "hasStems": False,
        "createdAt": datetime.now(timezone.utc).isoformat(),
        "sections": sections,
        "measures": measures,
        "leadNotes": lead_notes,
        "guitarNotes": lead_notes,
        "rhythmNotes": rhythm_notes,
        "vocalNotes": [],
    }


def import_guitar_pro_file(
    song_id: str,
    gp_path: Path,
    song_dir: Path,
    title: str,
    progress_cb: ProgressCallback = None,
) -> dict:
    """Import .gp3 / .gp4 / .gp5 via pyguitarpro, or .gp via zip/gpif XML."""
    ext = gp_path.suffix.lower()
    if ext == ".gp":
        return _import_gp_xml(song_id, gp_path, title, progress_cb)

    import guitarpro

    _report(progress_cb, 20, "讀取 Guitar Pro (.gp3/.gp4/.gp5) 譜檔...")
    song = guitarpro.parse(str(gp_path))
    parsed_title = (song.title or "").strip() or title
    parsed_artist = (song.artist or "").strip() or "Guitar Pro 匯入"
    bpm = float(song.tempo or 120.0)

    # Filter non-percussion 6-string guitar tracks first
    guitar_tracks = [t for t in song.tracks if not t.isPercussionTrack and len(t.strings) >= 5]
    if not guitar_tracks:
        guitar_tracks = [t for t in song.tracks if not t.isPercussionTrack]
    if not guitar_tracks:
        raise ValueError("Guitar Pro 檔案裡找不到吉他音軌。")

    lead_track = guitar_tracks[0]
    rhythm_track = guitar_tracks[1] if len(guitar_tracks) > 1 else None

    _report(progress_cb, 55, "轉換原譜指法與小節時間軸...")
    n_measures = len(song.measureHeaders)
    measures: List[dict] = []
    sections: List[dict] = []
    lead_notes: List[dict] = []
    rhythm_notes: List[dict] = []

    sec_starts: List[Tuple[int, str]] = []
    cur_time = 0.0

    for mi, header in enumerate(song.measureHeaders):
        beats_in_bar = max(2, min(6, header.timeSignature.numerator))
        bar_dur = (60.0 / bpm) * beats_in_bar
        st = cur_time
        ed = cur_time + bar_dur
        cur_time = ed

        if header.marker and header.marker.title:
            sec_starts.append((mi, header.marker.title.strip()))
        elif mi == 0:
            sec_starts.append((0, "開場"))

        bar_pitches: List[int] = []

        # Extract Lead Track notes
        if mi < len(lead_track.measures):
            m_obj = lead_track.measures[mi]
            if m_obj.voices:
                v = m_obj.voices[0]
                t_pos = 0.0
                total_q = float(beats_in_bar)
                for beat in v.beats:
                    q_len = 4.0 / float(max(1, beat.duration.value))
                    if beat.duration.isDotted:
                        q_len *= 1.5
                    rel = min(0.99, t_pos / max(0.1, total_q))
                    t_sec = st + rel * bar_dur
                    for note in beat.notes:
                        if note.type.name == "tie":
                            continue
                        s_idx = max(1, min(6, int(note.string)))
                        fret = max(0, min(24, int(note.value)))
                        open_midi = lead_track.strings[s_idx - 1].value if s_idx - 1 < len(lead_track.strings) else 64
                        midi_val = open_midi + fret
                        bar_pitches.append(midi_val)
                        lead_notes.append({
                            "start": round(t_sec, 4),
                            "duration": round((q_len / total_q) * bar_dur, 4),
                            "midi": midi_val,
                            "velocity": round(max(0.4, min(1.0, note.velocity / 127.0)), 3),
                            "string": s_idx,
                            "fret": fret,
                        })
                    t_pos += q_len

        # Extract Rhythm Track notes if available
        if rhythm_track and mi < len(rhythm_track.measures):
            m_obj = rhythm_track.measures[mi]
            if m_obj.voices:
                v = m_obj.voices[0]
                t_pos = 0.0
                total_q = float(beats_in_bar)
                for beat in v.beats:
                    q_len = 4.0 / float(max(1, beat.duration.value))
                    if beat.duration.isDotted:
                        q_len *= 1.5
                    step = min(beats_in_bar * 4 - 1, int(round((t_pos / max(0.1, total_q)) * (beats_in_bar * 4))))
                    dur_steps = max(1, int(round(q_len * 4)))
                    for note in beat.notes:
                        if note.type.name == "tie":
                            continue
                        s_idx = max(1, min(6, int(note.string)))
                        fret = max(0, min(24, int(note.value)))
                        open_midi = rhythm_track.strings[s_idx - 1].value if s_idx - 1 < len(rhythm_track.strings) else 45
                        bar_pitches.append(open_midi + fret)
                        rhythm_notes.append({
                            "measure": mi,
                            "step": step,
                            "durationSteps": dur_steps,
                            "string": s_idx,
                            "fret": fret,
                            "velocity": round(max(0.4, min(1.0, note.velocity / 127.0)), 3),
                            "technique": "pm" if getattr(note.effect, "palmMute", False) else "",
                        })
                    t_pos += q_len

        chord = _guess_chord_from_pitches(bar_pitches)
        measures.append({
            "index": mi,
            "startTime": round(st, 4),
            "endTime": round(ed, 4),
            "beats": beats_in_bar,
            "chord": chord,
            "chords": [{"beat": 0.0, "label": chord}],
            "energy": 0.65,
            "sectionId": "sec-0",
            "sectionName": "開場",
        })

    if not sec_starts:
        sec_starts = [(0, "全曲")]
    # Add automatic 8-bar sections if GP had no markers
    if len(sec_starts) == 1 and n_measures > 12:
        sec_starts = [(i, "開場" if i == 0 else f"段落 {i // 8 + 1}") for i in range(0, n_measures, 8)]

    for i, (st_m, sname) in enumerate(sec_starts):
        ed_m = (sec_starts[i + 1][0] - 1) if i + 1 < len(sec_starts) else (n_measures - 1)
        sid = f"sec-{i}"
        sections.append({
            "id": sid,
            "name": sname,
            "styleLabel": "Guitar Pro 原譜",
            "startMeasure": st_m,
            "endMeasure": ed_m,
        })
        for k in range(st_m, ed_m + 1):
            measures[k]["sectionId"] = sid
            measures[k]["sectionName"] = sname

    _report(progress_cb, 95, "完成 Guitar Pro 譜面匯入...")
    return {
        "id": song_id,
        "title": parsed_title,
        "artist": parsed_artist,
        "sourceType": "gp",
        "analysisMode": "gp",
        "bpm": round(bpm, 1),
        "timeSignature": [4, 4],
        "duration": round(cur_time, 3),
        "hasAudio": False,
        "hasMinusGuitar": False,
        "hasStems": False,
        "createdAt": datetime.now(timezone.utc).isoformat(),
        "sections": sections,
        "measures": measures,
        "leadNotes": lead_notes,
        "guitarNotes": lead_notes,
        "rhythmNotes": rhythm_notes,
        "vocalNotes": [],
    }


def import_youtube_url(
    song_id: str,
    url: str,
    song_dir: Path,
    mode: str = "fast",
    title_override: Optional[str] = None,
    progress_cb: ProgressCallback = None,
) -> dict:
    """Download audio from YouTube using the venv's yt_dlp Python API and analyze it."""
    import yt_dlp

    song_dir.mkdir(parents=True, exist_ok=True)
    _report(progress_cb, 3, "連線 YouTube 取得音訊資訊...")

    outtmpl = str(song_dir / "_yt_raw.%(ext)s")

    def _hook(d: dict) -> None:
        status = d.get("status")
        if status == "downloading":
            total = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
            done = d.get("downloaded_bytes") or 0
            if total > 0:
                pct = 5 + int((done / total) * 7)
                _report(progress_cb, pct, f"下載 YouTube 音訊中 ({int((done / total) * 100)}%)...")
        elif status == "finished":
            _report(progress_cb, 12, "YouTube 音訊下載完成，轉換音檔中...")

    ydl_opts: dict = {
        "noplaylist": True,
        "format": "bestaudio/best",
        "outtmpl": outtmpl,
        "quiet": True,
        "no_warnings": True,
        "retries": 3,
        "fragment_retries": 3,
        "progress_hooks": [_hook],
        "postprocessors": [
            {
                "key": "FFmpegExtractAudio",
                "preferredcodec": "mp3",
                "preferredquality": "192",
            }
        ],
    }

    # Enable Node.js JS runtime if installed (needed by modern yt-dlp for YouTube player challenges)
    if shutil.which("node"):
        ydl_opts["js_runtimes"] = {"node": {}}

    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(url, download=True)
    except Exception as exc:
        raise RuntimeError(f"YouTube 下載失敗，請確認連結是否有效或影片是否公開：{exc}") from exc

    yt_title = title_override or (str(info.get("title") or "YouTube 匯入曲目")[:80] if isinstance(info, dict) else "YouTube 匯入曲目")
    yt_artist = str(info.get("uploader") or "YouTube")[:60] if isinstance(info, dict) else "YouTube"

    raw_files = sorted(song_dir.glob("_yt_raw.*"), key=lambda p: p.suffix != ".mp3")
    if not raw_files:
        raise RuntimeError("YouTube 下載後找不到音檔。")
    raw_file = raw_files[0]

    def scaled_cb(pct: int, stage: str) -> None:
        # Map transcription 0..100 to 14..100
        _report(progress_cb, 14 + int(pct * 0.86), stage)

    try:
        analysis = analyze_audio_file(
            song_id=song_id,
            input_path=raw_file,
            song_dir=song_dir,
            title=yt_title,
            artist=yt_artist,
            source_type="youtube",
            mode=mode,
            progress_cb=scaled_cb,
        )
    finally:
        for f in song_dir.glob("_yt_raw.*"):
            f.unlink(missing_ok=True)

    return analysis
