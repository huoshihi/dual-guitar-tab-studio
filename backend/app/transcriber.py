from __future__ import annotations

import logging
import math
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Dict, List, Optional, Tuple

import librosa
import numpy as np
import scipy.signal as spsig
import soundfile as sf

logger = logging.getLogger(__name__)

ProgressCallback = Optional[Callable[[int, str], None]]

NOTE_NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"]

# Build 24 major/minor chord templates (12 pitch classes each)
CHORD_LABELS: List[str] = []
CHORD_TEMPLATES_LIST: List[np.ndarray] = []

for root in range(12):
    # Major: root, major 3rd (+4), fifth (+7)
    maj = np.zeros(12, dtype=np.float32)
    maj[root] = 1.0
    maj[(root + 4) % 12] = 0.72
    maj[(root + 7) % 12] = 0.85
    maj /= np.linalg.norm(maj)
    CHORD_LABELS.append(NOTE_NAMES[root])
    CHORD_TEMPLATES_LIST.append(maj)

    # Minor: root, minor 3rd (+3), fifth (+7)
    mn = np.zeros(12, dtype=np.float32)
    mn[root] = 1.0
    mn[(root + 3) % 12] = 0.72
    mn[(root + 7) % 12] = 0.85
    mn /= np.linalg.norm(mn)
    CHORD_LABELS.append(NOTE_NAMES[root] + "m")
    CHORD_TEMPLATES_LIST.append(mn)

CHORD_TEMPLATES = np.stack(CHORD_TEMPLATES_LIST, axis=0)  # (24, 12)


def _report(cb: ProgressCallback, pct: int, stage: str) -> None:
    if cb:
        cb(max(0, min(100, int(pct))), stage)


def convert_to_browser_mp3(input_path: Path, output_mp3: Path) -> None:
    """Convert any audio format into CBR 192k 44.1kHz stereo MP3 for accurate HTML5 seeking."""
    cmd = [
        "ffmpeg", "-y",
        "-i", str(input_path),
        "-vn",
        "-ac", "2",
        "-ar", "44100",
        "-b:a", "192k",
        str(output_mp3),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"FFmpeg 轉檔失敗: {res.stderr[-400:]}")


def convert_to_wav(input_path: Path, output_wav: Path, sr: int = 22050, mono: bool = True) -> None:
    cmd = [
        "ffmpeg", "-y",
        "-i", str(input_path),
        "-vn",
        "-ac", "1" if mono else "2",
        "-ar", str(sr),
        "-sample_fmt", "s16",
        str(output_wav),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"FFmpeg 解碼失敗: {res.stderr[-400:]}")


def bandpass_filter(y: np.ndarray, sr: int, low_hz: float, high_hz: float) -> np.ndarray:
    nyq = 0.5 * sr
    lo = max(0.001, min(0.95, low_hz / nyq))
    hi = max(lo + 0.01, min(0.98, high_hz / nyq))
    sos = spsig.butter(4, [lo, hi], btype="band", output="sos")
    return spsig.sosfiltfilt(sos, y).astype(np.float32)


def detect_beats_and_measures(y: np.ndarray, sr: int, duration: float) -> Tuple[float, List[dict]]:
    """
    Detect tempo, beat grid, downbeat phase, and build a contiguous 4/4 measure grid
    covering [0, duration].
    """
    hop = 512
    onset_env = librosa.onset.onset_strength(y=y, sr=sr, hop_length=hop)
    tempo_raw, beat_frames = librosa.beat.beat_track(
        onset_envelope=onset_env, sr=sr, hop_length=hop, start_bpm=125.0, tightness=100
    )
    bpm = float(np.atleast_1d(tempo_raw)[0]) if tempo_raw is not None else 120.0
    if not np.isfinite(bpm) or bpm < 40:
        bpm = 120.0

    # Keep BPM in comfortable rock/pop range (80..176)
    while bpm < 78.0:
        bpm *= 2.0
    while bpm > 178.0:
        bpm /= 2.0

    beat_times = librosa.frames_to_time(beat_frames, sr=sr, hop_length=hop)
    beat_dur = 60.0 / bpm

    # Find best beat anchor phase & downbeat offset (0..3)
    if len(beat_times) >= 8:
        # Check if detected beat spacing matches adjusted bpm; otherwise build regularized grid
        med_diff = float(np.median(np.diff(beat_times)))
        if abs(med_diff - beat_dur) / beat_dur > 0.22:
            # Re-anchor regular grid to strongest early onset
            first_beat = float(beat_times[0]) % beat_dur
            beat_times = np.arange(first_beat, duration, beat_dur)

        # Estimate downbeat phase (0..3) using low-band onset strength + chroma novelty
        low_y = bandpass_filter(y, sr, 40.0, 220.0)
        low_onset = librosa.onset.onset_strength(y=low_y, sr=sr, hop_length=hop)
        beat_fr_idx = np.clip(librosa.time_to_frames(beat_times, sr=sr, hop_length=hop), 0, len(low_onset) - 1)
        scores = np.zeros(4, dtype=np.float64)
        for p in range(4):
            idxs = beat_fr_idx[p::4]
            if len(idxs) > 0:
                scores[p] = float(np.mean(low_onset[idxs]))
        best_phase = int(np.argmax(scores))

        # Backfill downbeats to cover from t=0 smoothly
        anchor = float(beat_times[best_phase])
        bar_dur = beat_dur * 4.0
        while anchor - bar_dur >= -0.15 * bar_dur:
            anchor -= bar_dur

        downbeats: List[float] = []
        # Follow real detected downbeats where available, keeping smooth bar duration
        if anchor < 0.0:
            anchor = 0.0
        if anchor > 0.45 * bar_dur:
            # Add pickup bar from 0.0
            downbeats.append(0.0)

        # Collect downbeats from tracked beats starting at best_phase
        tracked_db = [float(t) for t in beat_times[best_phase::4]]
        # Prepend regular bars before first tracked downbeat if needed
        cur = tracked_db[0]
        pre: List[float] = []
        while cur - bar_dur > 0.25 * bar_dur:
            cur -= bar_dur
            pre.append(cur)
        pre.reverse()
        if pre:
            if pre[0] > 0.25 * bar_dur:
                downbeats = [0.0] + pre + tracked_db
            else:
                pre[0] = 0.0
                downbeats = pre + tracked_db
        else:
            if tracked_db[0] > 0.25 * bar_dur:
                downbeats = [0.0] + tracked_db
            else:
                tracked_db[0] = 0.0
                downbeats = tracked_db

        # Extend to cover end of song
        while downbeats[-1] + bar_dur < duration - 0.15 * bar_dur:
            downbeats.append(downbeats[-1] + bar_dur)
        # Final end boundary
        if downbeats[-1] < duration:
            downbeats.append(duration)
    else:
        bar_dur = beat_dur * 4.0
        downbeats = list(np.arange(0.0, duration, bar_dur))
        if not downbeats or downbeats[-1] < duration - 0.1:
            downbeats.append(duration)

    # Sanitize strictly increasing measure spans
    measures: List[dict] = []
    idx = 0
    for i in range(len(downbeats) - 1):
        st = max(0.0, float(downbeats[i]))
        ed = min(duration, float(downbeats[i + 1]))
        if ed - st < 0.35:
            continue
        measures.append({
            "index": idx,
            "startTime": round(st, 4),
            "endTime": round(ed, 4),
            "beats": 4,
            "chord": "N",
            "chords": [],
            "energy": 0.5,
            "sectionId": "sec-0",
            "sectionName": "開場",
        })
        idx += 1

    if not measures:
        measures.append({
            "index": 0,
            "startTime": 0.0,
            "endTime": max(2.0, round(duration, 4)),
            "beats": 4,
            "chord": "C",
            "chords": [{"beat": 0.0, "label": "C"}],
            "energy": 0.5,
            "sectionId": "sec-0",
            "sectionName": "開場",
        })

    return round(bpm, 1), measures


def recognize_chords(y_harm: np.ndarray, sr: int, measures: List[dict]) -> None:
    """
    Estimate chords per half-measure using CQT chroma + Viterbi temporal smoothing,
    and compute normalized per-measure RMS energy.
    """
    hop = 512
    tuning = librosa.estimate_tuning(y=y_harm, sr=sr)
    chroma = librosa.feature.chroma_cqt(y=y_harm, sr=sr, hop_length=hop, tuning=tuning)
    rms = librosa.feature.rms(y=y_harm, hop_length=hop)[0]

    # Normalize RMS robustly (5th to 95th percentile)
    rms_lo = float(np.percentile(rms, 5)) if len(rms) else 0.0
    rms_hi = float(np.percentile(rms, 95)) if len(rms) else 1.0
    rms_span = max(1e-6, rms_hi - rms_lo)

    n_frames = chroma.shape[1]
    # Collect half-measure chroma vectors (2 slots per measure)
    slot_vecs: List[np.ndarray] = []
    slot_energies: List[float] = []

    for m in measures:
        st, ed = m["startTime"], m["endTime"]
        mid = 0.5 * (st + ed)
        m_f0 = max(0, min(n_frames - 1, int(librosa.time_to_frames(st, sr=sr, hop_length=hop))))
        m_f1 = max(m_f0 + 1, min(n_frames, int(librosa.time_to_frames(ed, sr=sr, hop_length=hop))))
        m_rms = float(np.mean(rms[m_f0:m_f1])) if m_f1 > m_f0 else 0.0
        m["energy"] = round(float(np.clip((m_rms - rms_lo) / rms_span, 0.0, 1.0)), 3)

        for (a, b) in ((st, mid), (mid, ed)):
            f0 = max(0, min(n_frames - 1, int(librosa.time_to_frames(a, sr=sr, hop_length=hop))))
            f1 = max(f0 + 1, min(n_frames, int(librosa.time_to_frames(b, sr=sr, hop_length=hop))))
            vec = np.mean(chroma[:, f0:f1], axis=1)
            norm = float(np.linalg.norm(vec))
            slot_vecs.append((vec / norm) if norm > 1e-6 else np.zeros(12, dtype=np.float32))
            slot_energies.append(float(np.mean(rms[f0:f1])) if f1 > f0 else 0.0)

    n_slots = len(slot_vecs)
    if n_slots == 0:
        return

    # Raw similarity scores (n_slots, 24)
    obs = np.stack(slot_vecs, axis=0) @ CHORD_TEMPLATES.T

    # Viterbi decoding over 24 chords (higher self-stay on half-bar, slight change freedom on downbeat)
    dp = np.zeros_like(obs)
    back = np.zeros((n_slots, 24), dtype=np.int32)
    dp[0] = obs[0]

    for t in range(1, n_slots):
        is_downbeat = (t % 2 == 0)
        stay_bonus = 0.16 if is_downbeat else 0.28
        for c in range(24):
            scores = dp[t - 1].copy()
            scores[c] += stay_bonus
            best_prev = int(np.argmax(scores))
            dp[t, c] = scores[best_prev] + obs[t, c]
            back[t, c] = best_prev

    path = np.zeros(n_slots, dtype=np.int32)
    path[-1] = int(np.argmax(dp[-1]))
    for t in range(n_slots - 2, -1, -1):
        path[t] = back[t + 1, path[t + 1]]

    silence_thresh = rms_lo + 0.06 * rms_span
    for mi, m in enumerate(measures):
        c1 = CHORD_LABELS[path[2 * mi]] if slot_energies[2 * mi] >= silence_thresh else "N"
        c2 = CHORD_LABELS[path[2 * mi + 1]] if slot_energies[2 * mi + 1] >= silence_thresh else "N"
        if c1 == "N" and c2 != "N":
            c1 = c2
        m["chord"] = c1
        if c2 != c1 and c2 != "N":
            m["chords"] = [{"beat": 0.0, "label": c1}, {"beat": 2.0, "label": c2}]
        else:
            m["chords"] = [{"beat": 0.0, "label": c1}]


def segment_sections(y: np.ndarray, sr: int, measures: List[dict]) -> List[dict]:
    """
    Partition measures into musical sections (4-16 bars each) and assign intuitive
    Traditional Chinese section labels (開場, 主歌, 副歌, Solo, 橋段, 尾奏...).
    """
    n_m = len(measures)
    if n_m <= 8:
        sec = {"id": "sec-0", "name": "全曲", "styleLabel": "節奏編配", "startMeasure": 0, "endMeasure": n_m - 1}
        for m in measures:
            m["sectionId"] = "sec-0"
            m["sectionName"] = "全曲"
        return [sec]

    # Build bar-level feature matrix (12 chroma + 13 MFCC + energy)
    hop = 512
    chroma = librosa.feature.chroma_cqt(y=y, sr=sr, hop_length=hop)
    mfcc = librosa.feature.mfcc(y=y, sr=sr, n_mfcc=13, hop_length=hop)
    n_f = chroma.shape[1]

    feats = []
    for m in measures:
        f0 = max(0, min(n_f - 1, int(librosa.time_to_frames(m["startTime"], sr=sr, hop_length=hop))))
        f1 = max(f0 + 1, min(n_f, int(librosa.time_to_frames(m["endTime"], sr=sr, hop_length=hop))))
        c_mean = np.mean(chroma[:, f0:f1], axis=1)
        m_mean = np.mean(mfcc[:, f0:f1], axis=1)
        m_mean = m_mean / (np.linalg.norm(m_mean) + 1e-6)
        feats.append(np.concatenate([c_mean, m_mean, [m["energy"] * 1.5]]))
    F = np.stack(feats, axis=1)  # (26, n_m)

    # Target ~6 to 12 sections depending on length
    target_k = max(3, min(12, int(round(n_m / 10.0))))
    try:
        bounds = list(librosa.segment.agglomerative(F, k=target_k))
    except Exception:
        bounds = list(range(0, n_m, max(4, n_m // target_k)))

    # Snap boundaries to multiples of 2/4 bars when close, and enforce min section length of 4 bars
    clean_bounds: List[int] = [0]
    for b in sorted(set(int(x) for x in bounds if 0 < x < n_m)):
        snapped = int(round(b / 4.0) * 4)
        if snapped <= clean_bounds[-1] + 3:
            continue
        if n_m - snapped < 4:
            continue
        clean_bounds.append(snapped)

    # Split overly long sections (> 20 bars) evenly at 8/12 bar intervals
    final_bounds: List[int] = []
    all_b = clean_bounds + [n_m]
    for i in range(len(all_b) - 1):
        st, ed = all_b[i], all_b[i + 1]
        final_bounds.append(st)
        while ed - st > 20:
            st += 8
            if ed - st >= 6:
                final_bounds.append(st)
    final_bounds = sorted(set(final_bounds))

    # Compute mean energy per section to distinguish Verse vs Chorus vs Bridge/Solo
    sec_spans = []
    for i, st in enumerate(final_bounds):
        ed = (final_bounds[i + 1] - 1) if i + 1 < len(final_bounds) else (n_m - 1)
        avg_e = float(np.mean([measures[k]["energy"] for k in range(st, ed + 1)]))
        sec_spans.append((st, ed, avg_e))

    median_e = float(np.median([x[2] for x in sec_spans]))
    verse_n = 0
    chorus_n = 0
    interlude_n = 0
    sections: List[dict] = []

    for i, (st, ed, avg_e) in enumerate(sec_spans):
        sid = f"sec-{i}"
        if i == 0 and (ed - st + 1) <= 12:
            name = "開場"
        elif i == len(sec_spans) - 1 and (ed - st + 1) <= 12 and avg_e <= median_e + 0.15:
            name = "尾奏"
        elif i == len(sec_spans) - 1:
            name = "最後副歌"
        elif i == len(sec_spans) - 2 and len(sec_spans) >= 6 and avg_e >= median_e:
            name = "最後副歌"
        elif avg_e >= median_e + 0.08:
            # High energy -> Chorus or Solo (around 60-80% of song)
            pos_ratio = st / max(1, n_m)
            if 0.58 <= pos_ratio <= 0.78 and chorus_n >= 2 and (ed - st + 1) <= 12:
                name = "Solo"
            else:
                chorus_n += 1
                name = f"副歌 {chorus_n}"
        elif avg_e <= median_e - 0.12 and i > 1:
            name = "橋段" if (st / max(1, n_m)) > 0.55 else f"間奏 {interlude_n + 1}"
            if name.startswith("間奏"):
                interlude_n += 1
        else:
            verse_n += 1
            name = f"主歌 {verse_n}"

        style_lbl = "清音分解" if avg_e < 0.38 else ("強力五和弦" if avg_e >= 0.65 else "節奏刷弦")
        sections.append({
            "id": sid,
            "name": name,
            "styleLabel": style_lbl,
            "startMeasure": st,
            "endMeasure": ed,
        })
        for k in range(st, ed + 1):
            measures[k]["sectionId"] = sid
            measures[k]["sectionName"] = name

    return sections


def extract_melody_notes(
    y: np.ndarray,
    sr: int,
    low_hz: float = 140.0,
    high_hz: float = 1550.0,
    min_dur: float = 0.07,
) -> List[dict]:
    """
    Extract discrete MIDI note events [{start, duration, midi, velocity}, ...] from a mono audio signal
    using bandpass filtering + pYIN pitch tracking + onset-aware note segmentation.
    """
    if len(y) < sr * 0.3 or float(np.max(np.abs(y))) < 1e-4:
        return []

    # Resample to 16kHz for ~3-4x faster pYIN pitch tracking without losing guitar/vocal fundamental precision
    target_sr = 16000
    if sr != target_sr:
        y = librosa.resample(y, orig_sr=sr, target_sr=target_sr)
        sr = target_sr

    y_filt = bandpass_filter(y, sr, low_hz, high_hz)
    hop = 512
    frame_len = 2048

    # RMS envelope for velocity and silence gating
    rms = librosa.feature.rms(y=y_filt, frame_length=frame_len, hop_length=hop)[0]
    rms_max = float(np.percentile(rms, 98)) if len(rms) else 1.0
    if rms_max < 1e-5:
        return []
    rms_gate = rms_max * 0.05

    # Detect onsets so repeated notes of the same pitch get cleanly separated
    onset_frames = set(
        librosa.onset.onset_detect(
            y=y_filt, sr=sr, hop_length=hop, backtrack=False, delta=0.12, wait=3
        ).tolist()
    )

    f0, voiced_flag, voiced_prob = librosa.pyin(
        y_filt,
        fmin=low_hz,
        fmax=high_hz,
        sr=sr,
        frame_length=frame_len,
        hop_length=hop,
        fill_na=np.nan,
    )

    frame_dur = hop / float(sr)
    n_frames = len(f0)
    midi_frames = np.full(n_frames, np.nan, dtype=np.float32)

    for i in range(n_frames):
        if (
            voiced_flag[i]
            and np.isfinite(f0[i])
            and f0[i] > 0
            and (i < len(rms) and rms[i] >= rms_gate)
            and (voiced_prob[i] >= 0.08)
        ):
            midi_frames[i] = float(librosa.hz_to_midi(f0[i]))

    # Smooth isolated 1-frame pitch glitches with median filter of width 3 on voiced runs
    smoothed = midi_frames.copy()
    for i in range(1, n_frames - 1):
        if np.isfinite(midi_frames[i - 1]) and np.isfinite(midi_frames[i + 1]):
            if not np.isfinite(midi_frames[i]):
                if abs(midi_frames[i - 1] - midi_frames[i + 1]) <= 1.0:
                    smoothed[i] = 0.5 * (midi_frames[i - 1] + midi_frames[i + 1])
            else:
                smoothed[i] = float(np.median(midi_frames[i - 1 : i + 2]))

    notes: List[dict] = []
    cur_start: Optional[int] = None
    cur_pitches: List[float] = []
    cur_rms: List[float] = []

    def flush(end_frame: int) -> None:
        nonlocal cur_start, cur_pitches, cur_rms
        if cur_start is None or not cur_pitches:
            cur_start = None
            cur_pitches = []
            cur_rms = []
            return
        dur = (end_frame - cur_start) * frame_dur
        if dur >= min_dur:
            med_midi = int(round(float(np.median(cur_pitches))))
            peak_rms = float(np.max(cur_rms)) if cur_rms else rms_gate
            vel = float(np.clip(0.45 + 0.52 * (peak_rms / max(1e-6, rms_max)), 0.45, 0.98))
            notes.append({
                "start": round(cur_start * frame_dur, 4),
                "duration": round(dur, 4),
                "midi": med_midi,
                "velocity": round(vel, 3),
            })
        cur_start = None
        cur_pitches = []
        cur_rms = []

    for i in range(n_frames):
        p = smoothed[i]
        if not np.isfinite(p):
            flush(i)
            continue

        if cur_start is None:
            cur_start = i
            cur_pitches = [float(p)]
            cur_rms = [float(rms[i]) if i < len(rms) else rms_gate]
        else:
            ref_p = float(np.median(cur_pitches[-6:]))
            pitch_jump = abs(float(p) - ref_p) >= 0.72
            is_retrigger = (i in onset_frames) and ((i - cur_start) * frame_dur >= 0.11)
            if pitch_jump or is_retrigger:
                flush(i)
                cur_start = i
                cur_pitches = [float(p)]
                cur_rms = [float(rms[i]) if i < len(rms) else rms_gate]
            else:
                cur_pitches.append(float(p))
                cur_rms.append(float(rms[i]) if i < len(rms) else rms_gate)

    flush(n_frames)
    return notes


def run_demucs_separation(
    audio_path: Path,
    stems_dir: Path,
    minus_guitar_mp3: Path,
    progress_cb: ProgressCallback = None,
) -> Dict[str, Path]:
    """
    Separate audio into 6 stems (drums, bass, other, vocals, guitar, piano) using Demucs htdemucs_6s
    on CUDA GPU (RTX 3060) if available, and render a minus_guitar.mp3 backing track.
    """
    import torch
    from demucs.apply import apply_model
    from demucs.pretrained import get_model

    stems_dir.mkdir(parents=True, exist_ok=True)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    _report(progress_cb, 18, f"載入 Demucs 6 軌分離模型（{device.upper()}）...")

    model = get_model("htdemucs_6s")
    model.to(device)
    model.eval()
    sr = model.samplerate  # 44100

    # Decode stereo wav at model samplerate via ffmpeg so torchaudio codec issues never occur on Windows
    tmp_wav = stems_dir / "_input_44k.wav"
    convert_to_wav(audio_path, tmp_wav, sr=sr, mono=False)
    wav_np, _ = sf.read(str(tmp_wav), dtype="float32", always_2d=True)  # (T, 2)
    tmp_wav.unlink(missing_ok=True)

    wav_tensor = torch.from_numpy(wav_np.T).unsqueeze(0)  # (1, 2, T)
    ref = wav_tensor.mean(0)
    wav_norm = (wav_tensor - ref.mean()) / (ref.std() + 1e-8)

    _report(progress_cb, 30, f"AI 六軌分離運算中（{device.upper()}）...")
    with torch.no_grad():
        sources = apply_model(
            model,
            wav_norm.to(device),
            shifts=1,
            split=True,
            overlap=0.25,
            progress=False,
            device=device,
        )[0]  # (n_sources, 2, T)
    sources = sources.cpu() * (ref.std() + 1e-8) + ref.mean()

    stem_names: List[str] = list(model.sources)  # ['drums', 'bass', 'other', 'vocals', 'guitar', 'piano']
    stem_paths: Dict[str, Path] = {}
    minus_mix = np.zeros_like(wav_np, dtype=np.float32)

    _report(progress_cb, 62, "匯出分離音軌與無吉他伴奏...")
    for idx, name in enumerate(stem_names):
        audio_arr = sources[idx].numpy().T  # (T, 2)
        out_wav = stems_dir / f"{name}.wav"
        sf.write(str(out_wav), audio_arr, sr)
        stem_paths[name] = out_wav
        if name != "guitar":
            minus_mix += audio_arr

    # Prevent clipping on minus-guitar mixdown
    peak = float(np.max(np.abs(minus_mix)))
    if peak > 0.98:
        minus_mix = minus_mix * (0.98 / peak)

    tmp_minus_wav = stems_dir / "_minus_guitar.wav"
    sf.write(str(tmp_minus_wav), minus_mix, sr)
    convert_to_browser_mp3(tmp_minus_wav, minus_guitar_mp3)
    tmp_minus_wav.unlink(missing_ok=True)

    if device == "cuda":
        torch.cuda.empty_cache()

    return stem_paths


def analyze_audio_file(
    song_id: str,
    input_path: Path,
    song_dir: Path,
    title: str,
    artist: str = "自動扒譜",
    source_type: str = "audio",
    mode: str = "fast",
    progress_cb: ProgressCallback = None,
) -> dict:
    """
    Full audio -> intermediate analysis.json pipeline.
    mode='fast': librosa HPSS + CQT chords + pYIN melody (~10-15s).
    mode='accurate': Demucs htdemucs_6s GPU separation + minus-guitar backing + stem-level chords & melody.
    """
    song_dir.mkdir(parents=True, exist_ok=True)
    original_mp3 = song_dir / "original.mp3"
    minus_guitar_mp3 = song_dir / "minus_guitar.mp3"
    work_wav = song_dir / "_analysis_22k.wav"

    _report(progress_cb, 6, "轉換音訊格式...")
    convert_to_browser_mp3(input_path, original_mp3)
    convert_to_wav(original_mp3, work_wav, sr=22050, mono=True)

    y, sr = sf.read(str(work_wav), dtype="float32")
    if y.ndim > 1:
        y = np.mean(y, axis=1)
    work_wav.unlink(missing_ok=True)
    duration = float(len(y)) / float(sr)

    _report(progress_cb, 14, "偵測 BPM、拍點與小節格線...")
    bpm, measures = detect_beats_and_measures(y, sr, duration)

    has_stems = False
    has_minus_guitar = False
    guitar_notes: List[dict] = []
    vocal_notes: List[dict] = []
    lead_notes: List[dict] = []

    if mode == "accurate":
        try:
            stems_dir = song_dir / "stems"
            stem_paths = run_demucs_separation(original_mp3, stems_dir, minus_guitar_mp3, progress_cb)
            has_stems = True
            has_minus_guitar = minus_guitar_mp3.exists()

            _report(progress_cb, 72, "分析分軌和弦進行與段落結構...")
            # Mix harmonic stems (bass + guitar + piano + other) for cleaner chord detection
            harm_mix: Optional[np.ndarray] = None
            for sname in ("bass", "guitar", "piano", "other"):
                sp = stem_paths.get(sname)
                if sp and sp.exists():
                    sy, _ = librosa.load(str(sp), sr=22050, mono=True)
                    if harm_mix is None:
                        harm_mix = sy.copy()
                    else:
                        n = min(len(harm_mix), len(sy))
                        harm_mix[:n] += sy[:n]
            y_harm = harm_mix if harm_mix is not None else librosa.effects.harmonic(y)
            recognize_chords(y_harm, sr, measures)
            sections = segment_sections(y, sr, measures)

            _report(progress_cb, 82, "擷取主電吉他軌旋律音高...")
            if "guitar" in stem_paths and stem_paths["guitar"].exists():
                yg, _ = librosa.load(str(stem_paths["guitar"]), sr=22050, mono=True)
                guitar_notes = extract_melody_notes(yg, 22050, low_hz=110.0, high_hz=1650.0, min_dur=0.065)

            _report(progress_cb, 90, "擷取人聲／主旋律備援音高...")
            if "vocals" in stem_paths and stem_paths["vocals"].exists():
                yv, _ = librosa.load(str(stem_paths["vocals"]), sr=22050, mono=True)
                vocal_notes = extract_melody_notes(yv, 22050, low_hz=165.0, high_hz=1350.0, min_dur=0.08)

            # Fallback if guitar stem is sparse (e.g. synth-heavy track)
            if len(guitar_notes) >= max(20, len(measures)):
                lead_notes = guitar_notes
            elif len(vocal_notes) >= 12:
                lead_notes = vocal_notes
            else:
                lead_notes = extract_melody_notes(y_harm, sr, low_hz=160.0, high_hz=1500.0)

            # Clean up large raw wav stems after extracting notes to save disk space (keep minus_guitar.mp3!)
            for sp in stem_paths.values():
                sp.unlink(missing_ok=True)
            try:
                stems_dir.rmdir()
            except OSError:
                pass
        except Exception as exc:
            logger.exception("Demucs accurate mode failed, falling back to fast mode: %s", exc)
            _report(progress_cb, 50, "AI 分軌發生異常，自動切換快速分析模式...")
            mode = "fast"

    if mode == "fast":
        _report(progress_cb, 38, "分離和聲訊號與辨識和弦進行...")
        y_harm, _ = librosa.effects.hpss(y, margin=2.0)
        recognize_chords(y_harm, sr, measures)

        _report(progress_cb, 62, "切分歌曲段落結構...")
        sections = segment_sections(y, sr, measures)

        _report(progress_cb, 78, "追蹤主旋律音高並轉成音符...")
        lead_notes = extract_melody_notes(y_harm, sr, low_hz=175.0, high_hz=1500.0, min_dur=0.075)

    _report(progress_cb, 96, "產生雙吉他指法與 TAB 譜面...")

    return {
        "id": song_id,
        "title": title,
        "artist": artist,
        "sourceType": source_type,
        "analysisMode": mode,
        "bpm": bpm,
        "timeSignature": [4, 4],
        "duration": round(duration, 3),
        "hasAudio": True,
        "hasMinusGuitar": has_minus_guitar,
        "hasStems": has_stems,
        "createdAt": datetime.now(timezone.utc).isoformat(),
        "sections": sections,
        "measures": measures,
        "leadNotes": lead_notes,
        "guitarNotes": guitar_notes,
        "vocalNotes": vocal_notes,
    }
