from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
from typing import List, Tuple

import numpy as np
import soundfile as sf

from .arranger import arrange_from_analysis
from .models import ArrangementConfig, SongScore
from .transcriber import convert_to_browser_mp3


def _midi_to_hz(midi: int) -> float:
    return 440.0 * (2.0 ** ((midi - 69) / 12.0))


def _synth_pluck(freq: float, dur: float, sr: int, overdrive: float = 0.0, brightness: float = 0.65) -> np.ndarray:
    """Fast Karplus-Strong plucked electric guitar synth for demo backing track generation."""
    n = max(64, int(dur * sr))
    period = max(2, int(round(sr / max(45.0, freq))))
    rng = np.random.default_rng(int(freq * 100) & 0xFFFF)
    buf = rng.uniform(-1.0, 1.0, period).astype(np.float32)
    # Shape initial excitation slightly warmer
    buf = np.convolve(buf, [0.25, 0.5, 0.25], mode="same").astype(np.float32)

    out = np.zeros(n, dtype=np.float32)
    decay = 0.994 - (1.0 - brightness) * 0.008
    idx = 0
    for i in range(n):
        out[i] = buf[idx]
        nxt = (idx + 1) % period
        buf[idx] = decay * (brightness * buf[idx] + (1.0 - brightness) * buf[nxt])
        idx = nxt

    if overdrive > 0:
        out = np.tanh(out * (1.0 + overdrive * 5.0)) / (1.0 + overdrive * 0.7)

    # Smooth release tail
    fade = min(n, int(0.03 * sr))
    if fade > 0:
        out[-fade:] *= np.linspace(1.0, 0.0, fade, dtype=np.float32)
    return out


def _synth_drum_hit(kind: str, sr: int) -> np.ndarray:
    if kind == "kick":
        n = int(0.18 * sr)
        t = np.arange(n, dtype=np.float32) / sr
        freq = 125.0 * np.exp(-t * 28.0) + 46.0
        phase = 2.0 * np.pi * np.cumsum(freq) / sr
        return (np.sin(phase) * np.exp(-t * 18.0) * 0.65).astype(np.float32)
    if kind == "snare":
        n = int(0.16 * sr)
        t = np.arange(n, dtype=np.float32) / sr
        rng = np.random.default_rng(42)
        noise = rng.uniform(-1.0, 1.0, n).astype(np.float32)
        body = np.sin(2.0 * np.pi * 185.0 * t) * np.exp(-t * 24.0)
        return ((noise * 0.45 + body * 0.55) * np.exp(-t * 17.0) * 0.42).astype(np.float32)
    # hi-hat
    n = int(0.055 * sr)
    t = np.arange(n, dtype=np.float32) / sr
    rng = np.random.default_rng(99)
    noise = rng.uniform(-1.0, 1.0, n).astype(np.float32)
    # High-pass approx via diff
    hp = np.diff(noise, prepend=0.0)
    return (hp * np.exp(-t * 55.0) * 0.16).astype(np.float32)


def _add_mono(dst: np.ndarray, src: np.ndarray, start_sample: int, gain_l: float, gain_r: float) -> None:
    if start_sample >= dst.shape[0]:
        return
    end = min(dst.shape[0], start_sample + len(src))
    length = end - start_sample
    if length <= 0:
        return
    dst[start_sample:end, 0] += src[:length] * gain_l
    dst[start_sample:end, 1] += src[:length] * gain_r


def create_demo_song(song_dir: Path) -> Tuple[dict, SongScore]:
    """
    Create a built-in J-Rock Dual-Guitar Practice Demo Song ('Neon Lariat')
    at 138 BPM with real synthesized backing + guitar audio (original.mp3 & minus_guitar.mp3).
    """
    song_id = "demo-neon-lariat"
    song_dir.mkdir(parents=True, exist_ok=True)
    bpm = 138.0
    beat_dur = 60.0 / bpm
    bar_dur = beat_dur * 4.0
    step_dur = bar_dur / 16.0

    # 32-bar energetic J-Rock progression in Em (inspired by Vocaloid rock vibe)
    section_defs = [
        ("sec-0", "開場", "清音分解", 0, 3, 0.30, ["Em", "C", "G", "D"]),
        ("sec-1", "主歌 1", "悶音節奏", 4, 11, 0.52, ["Em", "Bm", "C", "G", "Am", "Em", "C", "D"]),
        ("sec-2", "副歌 1", "強力五和弦", 12, 19, 0.88, ["C", "D", "Bm", "Em", "C", "D", "G", "B"]),
        ("sec-3", "Solo", "十六分音符", 20, 27, 0.92, ["Em", "C", "D", "Bm", "C", "D", "Em", "B"]),
        ("sec-4", "尾奏", "清音分解", 28, 31, 0.34, ["Em", "C", "G", "Em"]),
    ]

    measures: List[dict] = []
    sections: List[dict] = []
    for sid, sname, style_lbl, st_m, ed_m, energy, chords in section_defs:
        sections.append({
            "id": sid,
            "name": sname,
            "styleLabel": style_lbl,
            "startMeasure": st_m,
            "endMeasure": ed_m,
        })
        for offset, mi in enumerate(range(st_m, ed_m + 1)):
            c = chords[offset % len(chords)]
            measures.append({
                "index": mi,
                "startTime": round(mi * bar_dur, 4),
                "endTime": round((mi + 1) * bar_dur, 4),
                "beats": 4,
                "chord": c,
                "chords": [{"beat": 0.0, "label": c}],
                "energy": energy,
                "sectionId": sid,
                "sectionName": sname,
            })

    # Hand-crafted catchy Lead Guitar melody notes (MIDI) per section
    # Em pentatonic / E natural minor: E4=64, F#4=66, G4=67, A4=69, B4=71, C5=72, D5=74, E5=76, F#5=78, G5=79
    lead_patterns = {
        "sec-0": [
            # Intro bright clean hook
            [(0, 4, 71), (4, 2, 74), (6, 2, 76), (8, 4, 74), (12, 4, 71)],
            [(0, 4, 72), (4, 2, 71), (6, 2, 67), (8, 8, 69)],
            [(0, 4, 74), (4, 2, 76), (6, 2, 79), (8, 4, 78), (12, 4, 74)],
            [(0, 4, 78), (4, 4, 76), (8, 8, 74)],
        ],
        "sec-1": [
            # Verse melodic phrases
            [(0, 2, 67), (2, 2, 71), (4, 4, 76), (8, 2, 74), (10, 2, 71), (12, 4, 71)],
            [(0, 2, 66), (2, 2, 69), (4, 4, 74), (8, 4, 71), (12, 4, 69)],
            [(0, 2, 67), (2, 2, 72), (4, 4, 76), (8, 2, 74), (10, 2, 72), (12, 4, 71)],
            [(0, 4, 74), (4, 4, 71), (8, 8, 67)],
        ],
        "sec-2": [
            # Chorus soaring anthem riff
            [(0, 2, 76), (2, 2, 76), (4, 2, 74), (6, 2, 72), (8, 4, 71), (12, 4, 72)],
            [(0, 2, 74), (2, 2, 76), (4, 4, 78), (8, 4, 74), (12, 4, 76)],
            [(0, 2, 74), (2, 2, 71), (4, 4, 74), (8, 2, 76), (10, 2, 74), (12, 4, 71)],
            [(0, 4, 76), (4, 2, 74), (6, 2, 71), (8, 4, 76), (12, 4, 79)],
        ],
        "sec-3": [
            # Solo 16th-note runs
            [(0, 1, 76), (1, 1, 74), (2, 1, 71), (3, 1, 74), (4, 2, 76), (6, 2, 79), (8, 2, 78), (10, 2, 76), (12, 2, 74), (14, 2, 71)],
            [(0, 2, 72), (2, 2, 74), (4, 1, 76), (5, 1, 79), (6, 2, 78), (8, 2, 76), (10, 2, 74), (12, 4, 72)],
            [(0, 1, 74), (1, 1, 76), (2, 1, 78), (3, 1, 79), (4, 4, 81), (8, 2, 79), (10, 2, 78), (12, 4, 74)],
            [(0, 2, 78), (2, 2, 79), (4, 2, 81), (6, 2, 79), (8, 4, 78), (12, 4, 76)],
        ],
        "sec-4": [
            [(0, 4, 76), (4, 4, 74), (8, 4, 71), (12, 4, 67)],
            [(0, 4, 72), (4, 4, 71), (8, 8, 67)],
            [(0, 4, 74), (4, 4, 71), (8, 8, 67)],
            [(0, 16, 64)],
        ],
    }

    lead_notes: List[dict] = []
    for mi, m in enumerate(measures):
        sid = m["sectionId"]
        pat_list = lead_patterns[sid]
        pat = pat_list[mi % len(pat_list)]
        for st_step, dur_steps, midi_val in pat:
            lead_notes.append({
                "start": round(m["startTime"] + st_step * step_dur, 4),
                "duration": round(dur_steps * step_dur, 4),
                "midi": midi_val,
                "velocity": 0.9 if sid in ("sec-2", "sec-3") else 0.8,
            })

    total_dur = round(32 * bar_dur, 3)
    analysis = {
        "id": song_id,
        "title": "Neon Lariat（雙吉他示範曲）",
        "artist": "Dual Guitar Studio • DEMO",
        "sourceType": "demo",
        "analysisMode": "demo",
        "bpm": bpm,
        "timeSignature": [4, 4],
        "duration": total_dur,
        "hasAudio": True,
        "hasMinusGuitar": True,
        "hasStems": True,
        "createdAt": datetime.now(timezone.utc).isoformat(),
        "sections": sections,
        "measures": measures,
        "leadNotes": lead_notes,
        "guitarNotes": lead_notes,
        "vocalNotes": [],
    }

    default_cfg = ArrangementConfig(difficulty="full", rhythmStyle="auto", tuning="standard", leadSource="auto")
    score = arrange_from_analysis(analysis, default_cfg)

    # Synthesize backing track (drums + bass + pad) and full mix (+ electric guitars)
    sr = 44100
    n_samples = int((total_dur + 0.5) * sr)
    backing = np.zeros((n_samples, 2), dtype=np.float32)
    guitars = np.zeros((n_samples, 2), dtype=np.float32)

    kick = _synth_drum_hit("kick", sr)
    snare = _synth_drum_hit("snare", sr)
    hat = _synth_drum_hit("hat", sr)

    root_midi_map = {"Em": 40, "C": 36, "G": 43, "D": 38, "Bm": 47, "Am": 45, "B": 47}

    for m in score.measures:
        st_s = int(m.startTime * sr)
        root_m = root_midi_map.get(m.chord, 40)
        # Drums (kick/snare/8th hi-hat except quiet intro/outro)
        if m.energy >= 0.45:
            for step in range(0, 16, 2):
                pos = st_s + int(step * step_dur * sr)
                _add_mono(backing, hat, pos, 0.35, 0.42)
                if step in (0, 6, 8) or (m.energy >= 0.8 and step == 10):
                    _add_mono(backing, kick, pos, 0.72, 0.72)
                if step in (4, 12):
                    _add_mono(backing, snare, pos, 0.65, 0.65)
        else:
            # Soft pulse hi-hat on intro/outro
            for step in (0, 4, 8, 12):
                pos = st_s + int(step * step_dur * sr)
                _add_mono(backing, hat, pos, 0.2, 0.2)

        # Bass guitar playing 8th notes on chord root
        bass_step_inc = 4 if m.energy < 0.45 else 2
        for step in range(0, 16, bass_step_inc):
            pos = st_s + int(step * step_dur * sr)
            b_dur = step_dur * bass_step_inc * 0.92
            t = np.arange(int(b_dur * sr), dtype=np.float32) / sr
            f = _midi_to_hz(root_m)
            wave = (np.sin(2 * np.pi * f * t) * 0.7 + np.sin(4 * np.pi * f * t) * 0.25) * np.exp(-t * 4.5) * 0.34
            _add_mono(backing, wave.astype(np.float32), pos, 0.7, 0.7)

        # Synthesize the demo guitars into the 'guitars' stem (so original.mp3 has full band & minus_guitar.mp3 has no guitar!)
        for ln in m.lead:
            pos = st_s + int(ln.step * step_dur * sr)
            pluck = _synth_pluck(_midi_to_hz(ln.midi), max(0.18, ln.durationSteps * step_dur), sr, overdrive=0.65, brightness=0.72)
            _add_mono(guitars, pluck * 0.28 * ln.velocity, pos, 0.65, 0.95)
        for rn in m.rhythm:
            pos = st_s + int(rn.step * step_dur * sr)
            od = 0.55 if m.energy >= 0.6 else 0.08
            pluck = _synth_pluck(_midi_to_hz(rn.midi), max(0.14, rn.durationSteps * step_dur), sr, overdrive=od, brightness=0.6)
            _add_mono(guitars, pluck * 0.14 * rn.velocity, pos, 0.92, 0.55)

    full_mix = backing + guitars
    for arr, mp3_name in ((full_mix, "original.mp3"), (backing, "minus_guitar.mp3")):
        peak = float(np.max(np.abs(arr)))
        if peak > 0.94:
            arr = arr * (0.94 / peak)
        tmp_wav = song_dir / f"_{mp3_name}.wav"
        sf.write(str(tmp_wav), arr, sr)
        convert_to_browser_mp3(tmp_wav, song_dir / mp3_name)
        tmp_wav.unlink(missing_ok=True)

    return analysis, score
