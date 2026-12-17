from __future__ import annotations

import math
from typing import Dict, List, Optional, Tuple

from .models import ArrangementConfig, ChordMark, MeasureData, SectionData, SongScore, TUNINGS, TabNote

NOTE_NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"]
NOTE_TO_PC = {
    "C": 0, "B#": 0,
    "C#": 1, "Db": 1,
    "D": 2,
    "D#": 3, "Eb": 3,
    "E": 4, "Fb": 4,
    "F": 5, "E#": 5,
    "F#": 6, "Gb": 6,
    "G": 7,
    "G#": 8, "Ab": 8,
    "A": 9,
    "A#": 10, "Bb": 10,
    "B": 11, "Cb": 11,
}

# Open chord templates in standard tuning (string 1..6 -> fret or None)
OPEN_CHORD_SHAPES: Dict[str, List[Optional[int]]] = {
    "C":  [0, 1, 0, 2, 3, None],
    "Cm": [3, 4, 5, 5, 3, None],
    "D":  [2, 3, 2, 0, None, None],
    "Dm": [1, 3, 2, 0, None, None],
    "E":  [0, 0, 1, 2, 2, 0],
    "Em": [0, 0, 0, 2, 2, 0],
    "F":  [1, 1, 2, 3, 3, 1],
    "Fm": [1, 1, 1, 3, 3, 1],
    "G":  [3, 0, 0, 0, 2, 3],
    "Gm": [3, 3, 3, 5, 5, 3],
    "A":  [0, 2, 2, 2, 0, None],
    "Am": [0, 1, 2, 2, 0, None],
    "B":  [2, 4, 4, 4, 2, None],
    "Bm": [2, 3, 4, 4, 2, None],
}


def parse_chord_symbol(chord: str) -> Tuple[Optional[int], str]:
    """Return (root_pitch_class 0..11, quality 'maj'|'min'|'5')."""
    if not chord or chord in ("N", "NC", "-"):
        return None, "maj"
    s = chord.strip()
    if len(s) >= 2 and s[1] in ("#", "b"):
        root_str = s[:2]
        rest = s[2:]
    else:
        root_str = s[:1]
        rest = s[1:]
    pc = NOTE_TO_PC.get(root_str)
    if pc is None:
        return None, "maj"
    if rest.startswith("m") and not rest.startswith("maj"):
        return pc, "min"
    if rest.startswith("5"):
        return pc, "5"
    return pc, "maj"


def clamp_midi_to_guitar(midi: int, tuning_midi: List[int], prefer_lead: bool = True) -> int:
    """Fold out-of-range MIDI notes into comfortable guitar range."""
    low = min(tuning_midi)
    high = max(tuning_midi) + (19 if prefer_lead else 12)
    target_low = (low + 12) if prefer_lead else low
    while midi < target_low and midi + 12 <= high:
        midi += 12
    while midi > high and midi - 12 >= low:
        midi -= 12
    return max(low, min(max(tuning_midi) + 22, midi))


def candidate_positions(midi: int, tuning_midi: List[int], max_fret: int = 20) -> List[Tuple[int, int]]:
    """Return list of (string_1_to_6, fret) positions for a MIDI pitch."""
    positions: List[Tuple[int, int]] = []
    for idx, open_midi in enumerate(tuning_midi):
        fret = midi - open_midi
        if 0 <= fret <= max_fret:
            positions.append((idx + 1, fret))
    return positions


def optimize_lead_fingering(
    notes: List[dict],
    tuning_midi: List[int],
    max_fret: int = 19,
    prefer_mid_neck: bool = True,
) -> List[Tuple[int, int]]:
    """
    Viterbi dynamic programming optimizer mapping sequential MIDI notes to ergonomic
    (string, fret) guitar positions minimizing hand jumps and awkward strings.
    """
    if not notes:
        return []

    cand_lists: List[List[Tuple[int, int]]] = []
    for n in notes:
        midi = clamp_midi_to_guitar(int(round(n["midi"])), tuning_midi, prefer_lead=True)
        cands = candidate_positions(midi, tuning_midi, max_fret=max_fret)
        if not cands:
            # Fallback to nearest fret on string 1 or 6
            if midi > tuning_midi[0] + max_fret:
                cands = [(1, max_fret)]
            else:
                cands = [(6, 0)]
        cand_lists.append(cands)

    def unary_cost(s: int, f: int) -> float:
        cost = 0.0
        # Prefer strings 1-4 for lead melodies
        if s >= 5:
            cost += 1.8 * (s - 4)
        # Prefer comfortable mid-neck position (frets 5-14 for lead)
        if prefer_mid_neck:
            ideal = 8.5
            cost += 0.16 * abs(f - ideal)
            if f == 0:
                cost += 0.6  # open strings slightly less expressive for rock lead
            if f > 17:
                cost += 0.8 * (f - 17)
        else:
            cost += 0.15 * f
        return cost

    def trans_cost(prev: Tuple[int, int], curr: Tuple[int, int], dt_steps: float) -> float:
        s1, f1 = prev
        s2, f2 = curr
        if f1 == 0 or f2 == 0:
            fret_dist = abs(f2 - f1) * 0.25
        else:
            fret_dist = abs(f2 - f1)
        string_dist = abs(s2 - s1)
        # Fast transitions penalize large hand shifts much more heavily
        speed_weight = 1.8 if dt_steps <= 1.5 else (1.2 if dt_steps <= 3 else 0.7)
        stretch_penalty = 0.0
        if fret_dist > 4:
            stretch_penalty = (fret_dist - 4) * 1.4 * speed_weight
        return fret_dist * 0.65 * speed_weight + string_dist * 0.55 + stretch_penalty

    n_count = len(cand_lists)
    dp: List[List[float]] = []
    back: List[List[int]] = []

    dp.append([unary_cost(s, f) for (s, f) in cand_lists[0]])
    back.append([-1] * len(cand_lists[0]))

    for i in range(1, n_count):
        dt = max(0.5, float(notes[i].get("globalStep", i * 2) - notes[i - 1].get("globalStep", (i - 1) * 2)))
        row_cost: List[float] = []
        row_back: List[int] = []
        for curr in cand_lists[i]:
            uc = unary_cost(curr[0], curr[1])
            best_c = math.inf
            best_j = 0
            for j, prev in enumerate(cand_lists[i - 1]):
                c = dp[i - 1][j] + trans_cost(prev, curr, dt) + uc
                if c < best_c:
                    best_c = c
                    best_j = j
            row_cost.append(best_c)
            row_back.append(best_j)
        dp.append(row_cost)
        back.append(row_back)

    # Backtrack
    best_last = min(range(len(dp[-1])), key=lambda j: dp[-1][j])
    result: List[Tuple[int, int]] = [(1, 0)] * n_count
    idx = best_last
    for i in range(n_count - 1, -1, -1):
        result[i] = cand_lists[i][idx]
        idx = back[i][idx]
    return result


def build_power_chord_voicing(root_pc: int, tuning_midi: List[int], is_drop_d: bool = False) -> List[Tuple[int, int, int]]:
    """
    Build a classic rock power chord voicing [(string, fret, midi), ...] low-to-high.
    Prefers frets 0..8 on string 6 or string 5.
    """
    low_e = tuning_midi[5]
    a_str = tuning_midi[4]
    d_str = tuning_midi[3]
    g_str = tuning_midi[2]

    fret6 = (root_pc - (low_e % 12)) % 12
    fret5 = (root_pc - (a_str % 12)) % 12

    # Choose between string 6 root (if fret <= 7) and string 5 root
    use_str6 = fret6 <= 7 or fret6 <= fret5
    if use_str6:
        if is_drop_d:
            # Drop D one-finger power chord: same fret on strings 6, 5, 4
            return [
                (6, fret6, low_e + fret6),
                (5, fret6, a_str + fret6),
                (4, fret6, d_str + fret6),
            ]
        return [
            (6, fret6, low_e + fret6),
            (5, fret6 + 2, a_str + fret6 + 2),
            (4, fret6 + 2, d_str + fret6 + 2),
        ]
    else:
        return [
            (5, fret5, a_str + fret5),
            (4, fret5 + 2, d_str + fret5 + 2),
            (3, fret5 + 2, g_str + fret5 + 2),
        ]


def build_full_chord_voicing(chord_label: str, tuning_midi: List[int], tuning_key: str) -> List[Tuple[int, int, int]]:
    """Return playable 4-6 string chord voicing [(string, fret, midi), ...] sorted low-to-high string."""
    root_pc, quality = parse_chord_symbol(chord_label)
    if root_pc is None:
        return []

    if tuning_key == "standard":
        key = NOTE_NAMES[root_pc] + ("m" if quality == "min" else "")
        if key in OPEN_CHORD_SHAPES:
            shape = OPEN_CHORD_SHAPES[key]
            out = []
            for s_idx in range(5, -1, -1):  # 6 -> 1
                f = shape[s_idx]
                if f is not None:
                    out.append((s_idx + 1, f, tuning_midi[s_idx] + f))
            return out

    # Movable E-shape or A-shape barre chord for any tuning
    low_e = tuning_midi[5]
    a_str = tuning_midi[4]
    fret6 = (root_pc - (low_e % 12)) % 12
    fret5 = (root_pc - (a_str % 12)) % 12

    if fret6 <= 5 and tuning_key != "drop_d":
        # E-shape barre
        third_offset = 0 if quality == "min" else 1
        frets = [fret6, fret6, fret6 + third_offset, fret6 + 2, fret6 + 2, fret6]  # strings 1..6
        return [(s_idx + 1, frets[s_idx], tuning_midi[s_idx] + frets[s_idx]) for s_idx in range(5, -1, -1)]
    else:
        # A-shape barre on strings 5..1
        third_offset = 1 if quality == "min" else 2
        frets = [fret5, fret5 + third_offset, fret5 + 2, fret5 + 2, fret5, None]  # strings 1..6
        out = []
        for s_idx in range(4, -1, -1):
            f = frets[s_idx]
            if f is not None:
                out.append((s_idx + 1, f, tuning_midi[s_idx] + f))
        return out


def generate_rhythm_measure(
    measure_idx: int,
    chords: List[ChordMark],
    fallback_chord: str,
    style: str,
    energy: float,
    difficulty: str,
    tuning_midi: List[int],
    tuning_key: str,
    beats: int = 4,
) -> Tuple[List[TabNote], str]:
    """Generate rhythm guitar TAB notes for one measure and return (notes, style_label)."""
    total_steps = beats * 4
    effective_style = style
    if style == "auto":
        if energy < 0.38:
            effective_style = "arpeggio"
        elif energy < 0.65:
            effective_style = "strum"
        else:
            effective_style = "power"

    style_label_map = {
        "arpeggio": "清音分解",
        "strum": "節奏刷弦",
        "power": "強力五和弦",
    }
    style_label = style_label_map.get(effective_style, "節奏刷弦")

    # Determine chord spans within the measure
    spans: List[Tuple[int, int, str]] = []
    if chords and len(chords) > 1:
        sorted_c = sorted(chords, key=lambda c: c.beat)
        for idx, cm in enumerate(sorted_c):
            st = max(0, min(total_steps - 1, int(round(cm.beat * 4))))
            ed = total_steps if idx + 1 == len(sorted_c) else max(st + 1, int(round(sorted_c[idx + 1].beat * 4)))
            spans.append((st, ed, cm.label))
    else:
        lbl = chords[0].label if chords else fallback_chord
        spans.append((0, total_steps, lbl))

    notes: List[TabNote] = []
    nid = 0
    is_drop_d = tuning_key == "drop_d"

    for st_step, ed_step, chord_lbl in spans:
        root_pc, quality = parse_chord_symbol(chord_lbl)
        if root_pc is None:
            continue

        if effective_style == "power":
            voicing = build_power_chord_voicing(root_pc, tuning_midi, is_drop_d=is_drop_d)
            # J-Rock driving 8th-note pattern (root-only palm mute + full power chord accents)
            step_inc = 2 if difficulty == "full" else 2
            for step in range(st_step, ed_step, step_inc):
                beat_pos = step % 4
                is_accent = (step % 4 == 0) or (step % 8 == 6)
                if difficulty == "practice" and not is_accent and (step % 4 == 2) and energy < 0.8:
                    # Slightly sparser groove in practice mode
                    active_notes = voicing[:2]
                    tech = "pm"
                    vel = 0.68
                elif is_accent:
                    active_notes = voicing
                    tech = ""
                    vel = 0.88
                else:
                    active_notes = voicing[:2]
                    tech = "pm"
                    vel = 0.66
                for (s, f, m) in active_notes:
                    notes.append(TabNote(
                        id=f"r-{measure_idx}-{nid}",
                        step=step,
                        durationSteps=2,
                        string=s,
                        fret=f,
                        midi=m,
                        velocity=vel,
                        technique=tech,
                    ))
                    nid += 1

        elif effective_style == "arpeggio":
            voicing = build_full_chord_voicing(chord_lbl, tuning_midi, tuning_key)
            if not voicing:
                continue
            # Pick 4-note clean arpeggio sequence (low -> mid -> high -> mid)
            if len(voicing) >= 4:
                seq = [voicing[0], voicing[1], voicing[2], voicing[3], voicing[2], voicing[1], voicing[3], voicing[2]]
            else:
                seq = [voicing[i % len(voicing)] for i in range(8)]
            step_inc = 2
            for idx_s, step in enumerate(range(st_step, ed_step, step_inc)):
                s, f, m = seq[idx_s % len(seq)]
                notes.append(TabNote(
                    id=f"r-{measure_idx}-{nid}",
                    step=step,
                    durationSteps=3,
                    string=s,
                    fret=f,
                    midi=m,
                    velocity=0.78 if step % 4 == 0 else 0.65,
                    technique="",
                ))
                nid += 1

        else:  # strum
            voicing = build_full_chord_voicing(chord_lbl, tuning_midi, tuning_key)
            if not voicing:
                continue
            # Rock/Pop strumming pattern on 16th grid: 0, 4, 6, 10, 12, 14
            pattern = [0, 4, 8, 12] if difficulty == "practice" else [0, 4, 6, 10, 12, 14]
            for step in pattern:
                if st_step <= step < ed_step:
                    is_down = step in (0, 4, 8, 12)
                    subset = voicing if is_down else voicing[max(0, len(voicing) - 3):]
                    for (s, f, m) in subset:
                        notes.append(TabNote(
                            id=f"r-{measure_idx}-{nid}",
                            step=step,
                            durationSteps=2 if not is_down else 4,
                            string=s,
                            fret=f,
                            midi=m,
                            velocity=0.84 if is_down else 0.68,
                            technique="",
                        ))
                        nid += 1

    return notes, style_label


def arrange_from_analysis(analysis: dict, config: ArrangementConfig) -> SongScore:
    """
    Build a complete SongScore from intermediate analysis.json + ArrangementConfig.
    Runs in <50ms so the user can interactively switch difficulty, rhythm style, tuning, or lead source.
    """
    tuning_info = TUNINGS.get(config.tuning, TUNINGS["standard"])
    tuning_midi: List[int] = tuning_info["midi"]
    tuning_labels: List[str] = tuning_info["labels"]

    raw_measures: List[dict] = analysis.get("measures", [])
    raw_sections: List[dict] = analysis.get("sections", [])
    beats_per_measure = int(analysis.get("timeSignature", [4, 4])[0])
    steps_per_measure = beats_per_measure * 4

    # Pick lead source note stream
    lead_pool = analysis.get("leadNotes", [])
    if config.leadSource == "guitar" and analysis.get("guitarNotes"):
        lead_pool = analysis["guitarNotes"]
    elif config.leadSource == "vocals" and analysis.get("vocalNotes"):
        lead_pool = analysis["vocalNotes"]
    elif config.leadSource == "auto":
        # Prefer guitar stem notes if sufficiently populated, otherwise default leadNotes
        g_notes = analysis.get("guitarNotes", [])
        v_notes = analysis.get("vocalNotes", [])
        if g_notes and len(g_notes) >= max(24, len(raw_measures) * 1.2):
            lead_pool = g_notes
        elif v_notes and len(v_notes) > len(lead_pool):
            lead_pool = v_notes

    # Map raw lead notes (in seconds) onto quantized measure/step slots
    quantized_lead: List[dict] = []
    if raw_measures and lead_pool:
        m_idx = 0
        num_m = len(raw_measures)
        for rn in sorted(lead_pool, key=lambda x: x["start"]):
            t = float(rn["start"])
            while m_idx + 1 < num_m and t >= float(raw_measures[m_idx]["endTime"]):
                m_idx += 1
            m = raw_measures[m_idx]
            m_start = float(m["startTime"])
            m_dur = max(0.1, float(m["endTime"]) - m_start)
            if t < m_start - 0.15 or t > float(m["endTime"]) + 0.05:
                continue
            rel = max(0.0, min(0.999, (t - m_start) / m_dur))
            # Practice mode snaps to 8th-note grid (0, 2, 4, ... 14); Full mode keeps 16th grid
            if config.difficulty == "practice":
                step = int(round(rel * (steps_per_measure / 2))) * 2
            else:
                step = int(round(rel * steps_per_measure))
            if step >= steps_per_measure:
                if m_idx + 1 < num_m:
                    target_m = m_idx + 1
                    step = 0
                else:
                    target_m = m_idx
                    step = steps_per_measure - (2 if config.difficulty == "practice" else 1)
            else:
                target_m = m_idx

            dur_sec = max(0.06, float(rn.get("duration", 0.25)))
            dur_steps = max(1, min(steps_per_measure - step, int(round((dur_sec / m_dur) * steps_per_measure))))
            if config.difficulty == "practice":
                dur_steps = max(2, dur_steps)

            quantized_lead.append({
                "measure": target_m,
                "step": step,
                "globalStep": target_m * steps_per_measure + step,
                "durationSteps": dur_steps,
                "midi": int(round(rn["midi"])),
                "velocity": float(rn.get("velocity", 0.85)),
                "technique": rn.get("technique", ""),
                "fixedString": rn.get("string"),
                "fixedFret": rn.get("fret"),
            })

    # Deduplicate simultaneous steps (keep highest-velocity / highest-pitch note for clean single-note lead)
    # Unless source is Guitar Pro with explicit multi-note chords
    is_gp_source = analysis.get("sourceType") == "gp"
    deduped_lead: List[dict] = []
    if is_gp_source:
        seen_sf = set()
        for q in quantized_lead:
            key = (q["measure"], q["step"], q.get("fixedString"), q.get("fixedFret"))
            if key not in seen_sf:
                seen_sf.add(key)
                deduped_lead.append(q)
    else:
        by_slot: Dict[Tuple[int, int], dict] = {}
        for q in quantized_lead:
            key = (q["measure"], q["step"])
            prev = by_slot.get(key)
            if prev is None or q["velocity"] > prev["velocity"] or (
                abs(q["velocity"] - prev["velocity"]) < 0.05 and q["midi"] > prev["midi"]
            ):
                by_slot[key] = q
        deduped_lead = [by_slot[k] for k in sorted(by_slot.keys())]

        # In practice mode, thin overly dense rapid runs (keep max ~6 notes per measure)
        if config.difficulty == "practice":
            thinned: List[dict] = []
            per_m_count: Dict[int, int] = {}
            for q in deduped_lead:
                mi = q["measure"]
                # Always keep strong beats (0, 4, 8, 12) and limit offbeats
                is_strong = q["step"] % 4 == 0
                cnt = per_m_count.get(mi, 0)
                if is_strong or cnt < 6:
                    thinned.append(q)
                    per_m_count[mi] = cnt + 1
            deduped_lead = thinned

    # Optimize lead guitar fretboard fingering via Viterbi (preserve native GP frets if present)
    if deduped_lead and not is_gp_source:
        positions = optimize_lead_fingering(
            deduped_lead,
            tuning_midi,
            max_fret=15 if config.difficulty == "practice" else 20,
            prefer_mid_neck=True,
        )
    else:
        positions = []
        for q in deduped_lead:
            if q.get("fixedString") is not None and q.get("fixedFret") is not None:
                positions.append((int(q["fixedString"]), int(q["fixedFret"])))
            else:
                cands = candidate_positions(clamp_midi_to_guitar(q["midi"], tuning_midi), tuning_midi)
                positions.append(cands[0] if cands else (1, 0))

    # Group lead TabNotes per measure
    lead_by_measure: Dict[int, List[TabNote]] = {i: [] for i in range(len(raw_measures))}
    for idx, (q, (s, f)) in enumerate(zip(deduped_lead, positions)):
        actual_midi = tuning_midi[s - 1] + f
        lead_by_measure[q["measure"]].append(TabNote(
            id=f"l-{q['measure']}-{idx}",
            step=q["step"],
            durationSteps=q["durationSteps"],
            string=s,
            fret=f,
            midi=actual_midi,
            velocity=round(q["velocity"], 2),
            technique=q.get("technique", ""),
        ))

    # Check if GP/MIDI provided explicit rhythm notes we should preserve when style == "auto"
    explicit_rhythm_by_m: Dict[int, List[TabNote]] = {}
    if analysis.get("rhythmNotes") and config.rhythmStyle == "auto":
        for idx, rn in enumerate(analysis["rhythmNotes"]):
            mi = int(rn.get("measure", 0))
            if 0 <= mi < len(raw_measures):
                s = int(rn.get("string", 5))
                f = int(rn.get("fret", 0))
                s = max(1, min(6, s))
                f = max(0, min(24, f))
                explicit_rhythm_by_m.setdefault(mi, []).append(TabNote(
                    id=f"r-{mi}-{idx}",
                    step=int(rn.get("step", 0)) % steps_per_measure,
                    durationSteps=max(1, int(rn.get("durationSteps", 2))),
                    string=s,
                    fret=f,
                    midi=tuning_midi[s - 1] + f,
                    velocity=round(float(rn.get("velocity", 0.8)), 2),
                    technique=rn.get("technique", ""),
                ))

    # Build measures & update section style labels
    measures_out: List[MeasureData] = []
    section_styles: Dict[str, str] = {}

    for m in raw_measures:
        mi = int(m["index"])
        chord_marks = [ChordMark(beat=float(c["beat"]), label=str(c["label"])) for c in m.get("chords", [])]
        main_chord = m.get("chord") or (chord_marks[0].label if chord_marks else "N")
        energy = float(m.get("energy", 0.5))

        if mi in explicit_rhythm_by_m and explicit_rhythm_by_m[mi]:
            rhythm_notes = explicit_rhythm_by_m[mi]
            style_lbl = m.get("styleLabel", "原譜編配")
        else:
            rhythm_notes, style_lbl = generate_rhythm_measure(
                measure_idx=mi,
                chords=chord_marks,
                fallback_chord=main_chord,
                style=config.rhythmStyle,
                energy=energy,
                difficulty=config.difficulty,
                tuning_midi=tuning_midi,
                tuning_key=config.tuning,
                beats=beats_per_measure,
            )

        lead_notes = lead_by_measure.get(mi, [])
        # If this measure is a dense lead solo, reflect it in style label
        if len(lead_notes) >= 9 and energy >= 0.65:
            style_lbl = "十六分音符" if config.difficulty == "full" else "主奏旋律"

        sec_id = m.get("sectionId", "sec-0")
        sec_name = m.get("sectionName", "開場")
        section_styles.setdefault(sec_id, style_lbl)

        measures_out.append(MeasureData(
            index=mi,
            startTime=round(float(m["startTime"]), 4),
            endTime=round(float(m["endTime"]), 4),
            beats=beats_per_measure,
            chord=main_chord,
            chords=chord_marks if chord_marks else [ChordMark(beat=0.0, label=main_chord)],
            sectionId=sec_id,
            sectionName=sec_name,
            styleLabel=style_lbl,
            energy=round(energy, 3),
            lead=lead_notes,
            rhythm=rhythm_notes,
        ))

    sections_out: List[SectionData] = []
    for s in raw_sections:
        sid = s["id"]
        sections_out.append(SectionData(
            id=sid,
            name=s["name"],
            styleLabel=section_styles.get(sid, s.get("styleLabel", "節奏編配")),
            startMeasure=int(s["startMeasure"]),
            endMeasure=int(s["endMeasure"]),
        ))

    return SongScore(
        id=analysis["id"],
        title=analysis.get("title", "未命名歌曲"),
        artist=analysis.get("artist", "自動編配"),
        sourceType=analysis.get("sourceType", "audio"),
        analysisMode=analysis.get("analysisMode", "fast"),
        bpm=round(float(analysis.get("bpm", 120.0)), 1),
        timeSignature=analysis.get("timeSignature", [4, 4]),
        duration=round(float(analysis.get("duration", 0.0)), 3),
        tuning=config.tuning,
        tuningLabels=tuning_labels,
        tuningMidi=tuning_midi,
        arrangement=config,
        hasAudio=bool(analysis.get("hasAudio", True)),
        hasMinusGuitar=bool(analysis.get("hasMinusGuitar", False)),
        hasStems=bool(analysis.get("hasStems", False)),
        createdAt=analysis.get("createdAt", ""),
        sections=sections_out,
        measures=measures_out,
    )
