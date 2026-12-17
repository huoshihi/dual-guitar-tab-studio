from __future__ import annotations

from typing import Dict, List, Literal, Optional
from pydantic import BaseModel, Field


TUNINGS: Dict[str, dict] = {
    "standard": {
        "name": "Standard (E A D G B E)",
        "shortName": "E A D G B E",
        "labels": ["e", "B", "G", "D", "A", "E"],  # string 1 (top) -> string 6 (bottom)
        "midi": [64, 59, 55, 50, 45, 40],
    },
    "drop_d": {
        "name": "Drop D (D A D G B E)",
        "shortName": "D A D G B E",
        "labels": ["e", "B", "G", "D", "A", "D"],
        "midi": [64, 59, 55, 50, 45, 38],
    },
    "half_down": {
        "name": "Eb Standard (半音降)",
        "shortName": "Eb Ab Db Gb Bb Eb",
        "labels": ["eb", "Bb", "Gb", "Db", "Ab", "Eb"],
        "midi": [63, 58, 54, 49, 44, 39],
    },
}


class ArrangementConfig(BaseModel):
    difficulty: Literal["practice", "full"] = "practice"
    rhythmStyle: Literal["auto", "power", "strum", "arpeggio"] = "auto"
    tuning: Literal["standard", "drop_d", "half_down"] = "standard"
    leadSource: Literal["auto", "guitar", "vocals"] = "auto"


class TabNote(BaseModel):
    id: str
    step: int  # 0..15 (16th-note grid slot within measure)
    durationSteps: int = 2
    string: int  # 1..6 (1 = highest string e, 6 = lowest string E)
    fret: int  # 0..24
    midi: int
    velocity: float = 0.85
    technique: str = ""  # "", "pm", "h", "p", "s", "b"


class ChordMark(BaseModel):
    beat: float
    label: str


class MeasureData(BaseModel):
    index: int
    startTime: float
    endTime: float
    beats: int = 4
    chord: str = "N"
    chords: List[ChordMark] = Field(default_factory=list)
    sectionId: str = "sec-0"
    sectionName: str = "開場"
    styleLabel: str = "節奏分解"
    energy: float = 0.5
    lead: List[TabNote] = Field(default_factory=list)
    rhythm: List[TabNote] = Field(default_factory=list)


class SectionData(BaseModel):
    id: str
    name: str
    styleLabel: str
    startMeasure: int
    endMeasure: int


class SongScore(BaseModel):
    id: str
    title: str
    artist: str = "自動編配"
    sourceType: Literal["audio", "youtube", "midi", "gp", "demo"] = "audio"
    analysisMode: Literal["fast", "accurate", "midi", "gp", "demo"] = "fast"
    bpm: float = 120.0
    timeSignature: List[int] = Field(default_factory=lambda: [4, 4])
    duration: float = 0.0
    tuning: Literal["standard", "drop_d", "half_down"] = "standard"
    tuningLabels: List[str] = Field(default_factory=lambda: ["e", "B", "G", "D", "A", "E"])
    tuningMidi: List[int] = Field(default_factory=lambda: [64, 59, 55, 50, 45, 40])
    arrangement: ArrangementConfig = Field(default_factory=ArrangementConfig)
    hasAudio: bool = True
    hasMinusGuitar: bool = False
    hasStems: bool = False
    createdAt: str = ""
    sections: List[SectionData] = Field(default_factory=list)
    measures: List[MeasureData] = Field(default_factory=list)


class SongSummary(BaseModel):
    id: str
    title: str
    artist: str
    sourceType: str
    analysisMode: str
    bpm: float
    duration: float
    measureCount: int
    hasAudio: bool
    hasMinusGuitar: bool
    createdAt: str


class JobStatus(BaseModel):
    jobId: str
    status: Literal["queued", "running", "completed", "failed"] = "queued"
    progress: int = 0
    stage: str = "準備中..."
    songId: Optional[str] = None
    error: Optional[str] = None


class YouTubeImportRequest(BaseModel):
    url: str
    mode: Literal["fast", "accurate"] = "fast"
    difficulty: Literal["practice", "full"] = "practice"
    rhythmStyle: Literal["auto", "power", "strum", "arpeggio"] = "auto"
    tuning: Literal["standard", "drop_d", "half_down"] = "standard"
    title: Optional[str] = None
