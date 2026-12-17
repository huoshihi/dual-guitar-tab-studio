export type DifficultyMode = 'practice' | 'full';
export type RhythmStyle = 'auto' | 'power' | 'strum' | 'arpeggio';
export type TuningKey = 'standard' | 'drop_d' | 'half_down';
export type LeadSource = 'auto' | 'guitar' | 'vocals';
export type GuitarTone = 'clean' | 'crunch' | 'rock' | 'metal' | 'acoustic' | 'lead_solo';

export interface GuitarTonePreset {
  id: GuitarTone;
  label: string;
  shortDesc: string;
}

export const GUITAR_TONE_PRESETS: GuitarTonePreset[] = [
  { id: 'clean', label: '清音 Clean', shortDesc: '清澈明亮，適合分解和弦與前奏' },
  { id: 'crunch', label: '微破音 Crunch', shortDesc: '溫暖真空管微破音，流行／藍調搖滾' },
  { id: 'rock', label: '日搖破音', shortDesc: '俐落中頻穿透，適合日系搖滾主副吉他' },
  { id: 'metal', label: '重金屬 Metal', shortDesc: '高增益猛烈破音，厚實低頻與緊實悶音' },
  { id: 'lead_solo', label: 'Solo 延遲', shortDesc: '飽滿延音搭配立體聲 Delay 空間感' },
  { id: 'acoustic', label: '木吉他', shortDesc: '溫暖木質共鳴撥弦音色' },
];

export type MixPreset =
  | 'orig_lead'
  | 'orig_rhythm'
  | 'orig_duo'
  | 'only_orig'
  | 'only_duo'
  | 'only_lead'
  | 'only_rhythm';

export type VolumeBalance = 'orig' | 'balanced' | 'guitar';
export type DisplayMode = 'duo' | 'lead' | 'rhythm';
export type BackingMode = 'original' | 'minus_guitar';

export interface ArrangementConfig {
  difficulty: DifficultyMode;
  rhythmStyle: RhythmStyle;
  tuning: TuningKey;
  leadSource: LeadSource;
}

export interface TabNote {
  id: string;
  step: number;
  durationSteps: number;
  string: number; // 1..6 (1 = high e, 6 = low E)
  fret: number; // 0..24
  midi: number;
  velocity: number;
  technique: string; // "", "pm", "h", "p", "s", "b"
}

export interface ChordMark {
  beat: number;
  label: string;
}

export interface MeasureData {
  index: number;
  startTime: number;
  endTime: number;
  beats: number;
  chord: string;
  chords: ChordMark[];
  sectionId: string;
  sectionName: string;
  styleLabel: string;
  energy: number;
  lead: TabNote[];
  rhythm: TabNote[];
}

export interface SectionData {
  id: string;
  name: string;
  styleLabel: string;
  startMeasure: number;
  endMeasure: number;
}

export interface SongScore {
  id: string;
  title: string;
  artist: string;
  sourceType: 'audio' | 'youtube' | 'midi' | 'gp' | 'demo';
  analysisMode: 'fast' | 'accurate' | 'midi' | 'gp' | 'demo';
  bpm: number;
  timeSignature: number[];
  duration: number;
  tuning: TuningKey;
  tuningLabels: string[];
  tuningMidi: number[];
  arrangement: ArrangementConfig;
  hasAudio: boolean;
  hasMinusGuitar: boolean;
  hasStems: boolean;
  createdAt: string;
  sections: SectionData[];
  measures: MeasureData[];
}

export interface SongSummary {
  id: string;
  title: string;
  artist: string;
  sourceType: string;
  analysisMode: string;
  bpm: number;
  duration: number;
  measureCount: number;
  hasAudio: boolean;
  hasMinusGuitar: boolean;
  createdAt: string;
}

export interface JobStatus {
  jobId: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  progress: number;
  stage: string;
  songId?: string | null;
  error?: string | null;
}

export interface HealthInfo {
  ok: boolean;
  gpu: {
    cuda: boolean;
    deviceName: string;
  };
}

export interface SelectedNoteRef {
  measureIndex: number;
  track: 'lead' | 'rhythm';
  noteId: string;
}
