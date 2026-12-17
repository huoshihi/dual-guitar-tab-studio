import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Edit3,
  Guitar,
  Library,
  Loader2,
  Pause,
  Play,
  Plus,
  Repeat,
  SlidersHorizontal,
  Sparkles,
  Volume2,
} from 'lucide-react';
import {
  deleteSongApi,
  fetchHealth,
  fetchSong,
  fetchSongs,
  getAudioUrl,
  rearrangeSongApi,
  saveSongScore,
} from './api';
import { computeMixGains, DualGuitarSynth } from './audio/guitarSynth';
import { ImportModal } from './components/ImportModal';
import { LibraryDrawer } from './components/LibraryDrawer';
import { NoteEditorBar } from './components/NoteEditorBar';
import { TabCanvas } from './components/TabCanvas';
import {
  ArrangementConfig,
  BackingMode,
  DisplayMode,
  GUITAR_TONE_PRESETS,
  GuitarTone,
  HealthInfo,
  MixPreset,
  SelectedNoteRef,
  SongScore,
  SongSummary,
  TabNote,
  VolumeBalance,
} from './types';

const SPEED_OPTIONS = [0.5, 0.65, 0.75, 0.85, 1];

const MIX_LABELS: Record<MixPreset, string> = {
  orig_lead: '原曲＋主吉他',
  orig_rhythm: '原曲＋副吉他',
  orig_duo: '原曲＋雙吉他',
  only_orig: '只聽原曲',
  only_duo: '只聽雙吉他',
  only_lead: '只聽主吉他',
  only_rhythm: '只聽副吉他',
};

const MIX_HINTS: Record<MixPreset, string> = {
  orig_duo: '先聽兩把吉他怎麼配合，再切換單一聲部跟彈。',
  orig_lead: '跟著青綠色主吉他旋律一起練，熟悉把位與指法。',
  orig_rhythm: '跟著橘黃色副吉他穩定抓和弦拍點與悶音節奏。',
  only_orig: '純聽原曲（或切換消吉他伴奏），檢驗自己跟拍穩定度。',
  only_duo: '只聽雙吉他合成示範，把兩把吉他的交織聽得更清楚。',
  only_lead: '單獨聽主吉他示範，方便慢速拆解旋律與 Solo。',
  only_rhythm: '單獨聽副吉他示範，專注練習刷弦與五和弦切換。',
};

function fmtTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function fmtSpeed(sp: number): string {
  return sp === 1 ? '1×' : `${String(sp).replace(/^0/, '')}×`;
}

export default function App() {
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [songs, setSongs] = useState<SongSummary[]>([]);
  const [score, setScore] = useState<SongScore | null>(null);
  const [loadingSong, setLoadingSong] = useState(true);
  const [rearranging, setRearranging] = useState(false);

  // Player state
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [speed, setSpeed] = useState<number>(1);
  const [loopMode, setLoopMode] = useState<'none' | 'section' | 'two_bars'>('none');
  const [mixPreset, setMixPreset] = useState<MixPreset>('orig_duo');
  const [volumeBalance, setVolumeBalance] = useState<VolumeBalance>('balanced');
  const [displayMode, setDisplayMode] = useState<DisplayMode>('duo');
  const [backingMode, setBackingMode] = useState<BackingMode>('original');
  const [tone, setTone] = useState<GuitarTone>(() => {
    try {
      const saved = window.localStorage.getItem('dual-guitar-tone') as GuitarTone | null;
      if (saved && GUITAR_TONE_PRESETS.some((p) => p.id === saved)) return saved;
    } catch {
      // ignore
    }
    return 'rock';
  });
  const [switchingTrack, setSwitchingTrack] = useState(false);

  // Panels & modals
  const [importOpen, setImportOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [arrangePanelOpen, setArrangePanelOpen] = useState(false);

  // Editor state
  const [editMode, setEditMode] = useState(false);
  const [selectedNote, setSelectedNote] = useState<SelectedNoteRef | null>(null);
  const [undoStack, setUndoStack] = useState<SongScore[]>([]);
  const [dirty, setDirty] = useState(false);
  const [savingScore, setSavingScore] = useState(false);

  // Refs for smooth 60fps audio/synth sync
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const synthRef = useRef<DualGuitarSynth | null>(null);
  const isPlayingRef = useRef(false);
  const currentTimeRef = useRef(0);
  const speedRef = useRef(1);
  const scoreRef = useRef<SongScore | null>(null);
  const loopModeRef = useRef<'none' | 'section' | 'two_bars'>('none');
  const loopBoundsRef = useRef<{ start: number; end: number; startMeasure: number; endMeasure: number } | null>(null);

  if (!synthRef.current) {
    synthRef.current = new DualGuitarSynth();
  }

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);
  useEffect(() => {
    speedRef.current = speed;
    if (audioRef.current) {
      audioRef.current.playbackRate = speed;
      (audioRef.current as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = true;
    }
  }, [speed]);
  useEffect(() => {
    scoreRef.current = score;
  }, [score]);
  useEffect(() => {
    loopModeRef.current = loopMode;
  }, [loopMode]);

  // Apply guitar tone & mix gains
  const mixGains = useMemo(
    () => computeMixGains(mixPreset, volumeBalance, Boolean(score?.hasAudio)),
    [mixPreset, volumeBalance, score?.hasAudio]
  );

  useEffect(() => {
    synthRef.current?.setTone(tone);
    try {
      window.localStorage.setItem('dual-guitar-tone', tone);
    } catch {
      // ignore
    }
  }, [tone]);

  const handleSelectTone = (nextTone: GuitarTone) => {
    setTone(nextTone);
    synthRef.current?.setTone(nextTone);
    if (!isPlayingRef.current) {
      synthRef.current?.previewToneRiff();
    }
  };

  useEffect(() => {
    synthRef.current?.setMixGains(mixGains);
    if (audioRef.current) {
      audioRef.current.volume = Math.max(0, Math.min(1, mixGains.orig));
    }
  }, [mixGains]);

  // Load health & initial library
  const refreshLibrary = useCallback(async (selectId?: string) => {
    const list = await fetchSongs();
    setSongs(list);
    const targetId = selectId || (list.length > 0 ? list[0].id : null);
    if (targetId) {
      setLoadingSong(true);
      try {
        const s = await fetchSong(targetId);
        setScore(s);
        setCurrentTime(0);
        currentTimeRef.current = 0;
        setIsPlaying(false);
        setLoopMode('none');
        setBackingMode('original');
        setSelectedNote(null);
        setUndoStack([]);
        setDirty(false);
        // Default to only_duo when audio-less MIDI/GP is loaded
        if (!s.hasAudio) {
          setMixPreset('only_duo');
        } else {
          setMixPreset('orig_duo');
        }
      } finally {
        setLoadingSong(false);
      }
    } else {
      setScore(null);
      setLoadingSong(false);
    }
  }, []);

  useEffect(() => {
    fetchHealth().then(setHealth).catch(() => null);
    // Poll briefly if backend is still generating built-in demo on first boot
    let cancelled = false;
    const initLoad = async () => {
      for (let attempt = 0; attempt < 8; attempt++) {
        try {
          const list = await fetchSongs();
          if (cancelled) return;
          if (list.length > 0 || attempt >= 5) {
            await refreshLibrary(list[0]?.id);
            return;
          }
        } catch {
          // backend starting up
        }
        await new Promise((r) => setTimeout(r, 700));
      }
      if (!cancelled) setLoadingSong(false);
    };
    void initLoad();
    return () => {
      cancelled = true;
    };
  }, [refreshLibrary]);

  // Active measure & section calculation
  const activeMeasureIndex = useMemo(() => {
    if (!score || !score.measures.length) return 0;
    for (let i = 0; i < score.measures.length; i++) {
      if (currentTime >= score.measures[i].startTime && currentTime < score.measures[i].endTime) {
        return i;
      }
      if (currentTime >= score.measures[i].endTime && i === score.measures.length - 1) {
        return i;
      }
    }
    return 0;
  }, [score, currentTime]);

  const activeSectionId = score?.measures[activeMeasureIndex]?.sectionId || score?.sections[0]?.id || 'sec-0';

  // Compute current loop range when loop mode is enabled
  const activeLoopRange = useMemo(() => {
    if (!score || !score.measures.length || loopMode === 'none') return null;
    if (loopMode === 'section') {
      const sec = score.sections.find((s) => s.id === activeSectionId) || score.sections[0];
      if (!sec) return null;
      const stM = score.measures[sec.startMeasure];
      const edM = score.measures[sec.endMeasure];
      if (!stM || !edM) return null;
      return { start: stM.startTime, end: edM.endTime, startMeasure: sec.startMeasure, endMeasure: sec.endMeasure };
    }
    // two_bars: lock to the current 2-measure page
    const pageStart = Math.floor(activeMeasureIndex / 2) * 2;
    const pageEnd = Math.min(score.measures.length - 1, pageStart + 1);
    const stM = score.measures[pageStart];
    const edM = score.measures[pageEnd];
    if (!stM || !edM) return null;
    return { start: stM.startTime, end: edM.endTime, startMeasure: pageStart, endMeasure: pageEnd };
  }, [score, loopMode, activeSectionId, activeMeasureIndex]);

  useEffect(() => {
    loopBoundsRef.current = activeLoopRange;
  }, [activeLoopRange]);

  // Synchronized audio source URL
  const audioSrc = useMemo(() => {
    if (!score || !score.hasAudio) return '';
    const track = backingMode === 'minus_guitar' && score.hasMinusGuitar ? 'minus_guitar' : 'original';
    return getAudioUrl(score.id, track);
  }, [score, backingMode]);

  // Switch audio track cleanly (preserving time & playing state)
  const handleSwitchBacking = (next: BackingMode) => {
    if (next === backingMode || !score?.hasMinusGuitar) return;
    const prevTime = currentTimeRef.current;
    const wasPlaying = isPlayingRef.current;
    setSwitchingTrack(true);
    setBackingMode(next);
    window.setTimeout(() => {
      const a = audioRef.current;
      if (a) {
        const onReady = () => {
          a.currentTime = Math.min(prevTime, a.duration || prevTime);
          a.playbackRate = speedRef.current;
          a.volume = Math.max(0, Math.min(1, mixGains.orig));
          if (wasPlaying) void a.play();
          setSwitchingTrack(false);
          a.removeEventListener('canplay', onReady);
        };
        a.addEventListener('canplay', onReady);
        a.load();
      } else {
        setSwitchingTrack(false);
      }
    }, 20);
  };

  // Seek helper
  const seekTo = useCallback((seconds: number) => {
    const s = scoreRef.current;
    if (!s) return;
    const clamped = Math.max(0, Math.min(s.duration, seconds));
    currentTimeRef.current = clamped;
    setCurrentTime(clamped);
    synthRef.current?.resetSchedule();
    if (audioRef.current && s.hasAudio) {
      audioRef.current.currentTime = clamped;
    }
  }, []);

  // Play / Pause toggle
  const togglePlay = useCallback(() => {
    const s = scoreRef.current;
    if (!s) return;

    if (isPlayingRef.current) {
      setIsPlaying(false);
      if (audioRef.current && s.hasAudio) {
        audioRef.current.pause();
      }
      return;
    }

    if (currentTimeRef.current >= s.duration - 0.1) {
      seekTo(0);
    }
    synthRef.current?.resetSchedule();
    if (audioRef.current && s.hasAudio) {
      audioRef.current.playbackRate = speedRef.current;
      audioRef.current.volume = Math.max(0, Math.min(1, mixGains.orig));
      audioRef.current.currentTime = currentTimeRef.current;
      void audioRef.current.play().catch(() => null);
    }
    setIsPlaying(true);
  }, [mixGains.orig, seekTo]);

  // Keyboard Space to play/pause
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') return;
        if (importOpen || libraryOpen) return;
        e.preventDefault();
        togglePlay();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [togglePlay, importOpen, libraryOpen]);

  // 60fps Master Clock + Loop + Web Audio Synth Scheduler
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    let lastPerf = performance.now();

    const tick = (now: number) => {
      const s = scoreRef.current;
      if (!s || !isPlayingRef.current) return;

      const dtSec = (now - lastPerf) / 1000;
      lastPerf = now;

      let t = currentTimeRef.current;
      const audio = audioRef.current;

      if (s.hasAudio && audio && !audio.paused) {
        t = audio.currentTime;
      } else if (!s.hasAudio) {
        t = t + dtSec * speedRef.current;
      }

      // Check loop wrap
      const bounds = loopBoundsRef.current;
      if (loopModeRef.current !== 'none' && bounds && t >= bounds.end - 0.03) {
        t = bounds.start;
        synthRef.current?.resetSchedule();
        if (s.hasAudio && audio) {
          audio.currentTime = t;
        }
      } else if (t >= s.duration) {
        t = s.duration;
        currentTimeRef.current = t;
        setCurrentTime(t);
        setIsPlaying(false);
        if (s.hasAudio && audio) audio.pause();
        return;
      }

      currentTimeRef.current = t;
      setCurrentTime(t);

      // Schedule guitar TAB notes via Web Audio synth
      synthRef.current?.scheduleWindow(s, t, speedRef.current, 0.11);

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlaying]);

  // Jump bars & sections
  const jumpSection = (secId: string) => {
    if (!score) return;
    const sec = score.sections.find((x) => x.id === secId);
    if (!sec) return;
    const m = score.measures[sec.startMeasure];
    if (m) seekTo(m.startTime);
  };

  const stepTwoBars = (delta: number) => {
    if (!score || !score.measures.length) return;
    const pageStart = Math.floor(activeMeasureIndex / 2) * 2;
    const nextIdx = Math.max(0, Math.min(score.measures.length - 1, pageStart + delta));
    const m = score.measures[nextIdx];
    if (m) seekTo(m.startTime);
  };

  // Live re-arrangement without re-running AI
  const handleRearrange = async (patch: Partial<ArrangementConfig>) => {
    if (!score || rearranging) return;
    const nextCfg: ArrangementConfig = { ...score.arrangement, ...patch };
    setRearranging(true);
    try {
      const updated = await rearrangeSongApi(score.id, nextCfg);
      setScore(updated);
      setSelectedNote(null);
      setUndoStack([]);
      setDirty(false);
      synthRef.current?.resetSchedule();
    } catch (err) {
      window.alert(err instanceof Error ? err.message : '重新編配失敗');
    } finally {
      setRearranging(false);
    }
  };

  // Inline TAB Editing helpers
  const mutateScore = (mutator: (draft: SongScore) => void) => {
    if (!score) return;
    const prevSnapshot = structuredClone(score);
    const draft = structuredClone(score);
    mutator(draft);
    setUndoStack((prev) => [...prev.slice(-24), prevSnapshot]);
    setScore(draft);
    setDirty(true);
    synthRef.current?.resetSchedule();
  };

  const handleAddNote = (measureIndex: number, track: 'lead' | 'rhythm', stringNum: number, step: number) => {
    if (!score) return;
    const openMidi = score.tuningMidi[stringNum - 1] ?? 64;
    const defaultFret = track === 'lead' ? 7 : 0;
    const newId = `ed-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const newNote: TabNote = {
      id: newId,
      step,
      durationSteps: 2,
      string: stringNum,
      fret: defaultFret,
      midi: openMidi + defaultFret,
      velocity: 0.85,
      technique: '',
    };
    mutateScore((draft) => {
      const m = draft.measures[measureIndex];
      if (!m) return;
      m[track].push(newNote);
      m[track].sort((a, b) => a.step - b.step || a.string - b.string);
    });
    setSelectedNote({ measureIndex, track, noteId: newId });
    synthRef.current?.previewNote(newNote.midi, track);
  };

  const handleUpdateNote = (ref: SelectedNoteRef, patch: Partial<TabNote>) => {
    if (!score) return;
    let previewMidi: number | null = null;
    let previewTech = '';
    mutateScore((draft) => {
      const m = draft.measures[ref.measureIndex];
      const n = m?.[ref.track].find((x) => x.id === ref.noteId);
      if (!n) return;
      Object.assign(n, patch);
      const openMidi = draft.tuningMidi[n.string - 1] ?? 64;
      n.midi = openMidi + n.fret;
      previewMidi = n.midi;
      previewTech = n.technique;
    });
    if (previewMidi !== null) {
      synthRef.current?.previewNote(previewMidi, ref.track, previewTech);
    }
  };

  const handleShiftOctave = (ref: SelectedNoteRef, semitones: number) => {
    if (!score) return;
    let previewMidi: number | null = null;
    mutateScore((draft) => {
      const m = draft.measures[ref.measureIndex];
      const n = m?.[ref.track].find((x) => x.id === ref.noteId);
      if (!n) return;
      const targetMidi = n.midi + semitones;
      // Find closest valid (string, fret) for targetMidi
      let bestS = n.string;
      let bestF = n.fret;
      let bestCost = 999;
      for (let s = 1; s <= 6; s++) {
        const f = targetMidi - draft.tuningMidi[s - 1];
        if (f >= 0 && f <= 22) {
          const cost = Math.abs(f - n.fret) + Math.abs(s - n.string) * 1.2;
          if (cost < bestCost) {
            bestCost = cost;
            bestS = s;
            bestF = f;
          }
        }
      }
      n.string = bestS;
      n.fret = bestF;
      n.midi = draft.tuningMidi[bestS - 1] + bestF;
      previewMidi = n.midi;
    });
    if (previewMidi !== null) {
      synthRef.current?.previewNote(previewMidi, ref.track);
    }
  };

  const handleDeleteNote = (ref: SelectedNoteRef) => {
    mutateScore((draft) => {
      const m = draft.measures[ref.measureIndex];
      if (!m) return;
      m[ref.track] = m[ref.track].filter((x) => x.id !== ref.noteId);
    });
    setSelectedNote(null);
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setScore(prev);
    setSelectedNote(null);
    setDirty(true);
  };

  const handleSaveScore = async () => {
    if (!score || !dirty) return;
    setSavingScore(true);
    try {
      await saveSongScore(score.id, score);
      setDirty(false);
    } catch (err) {
      window.alert(err instanceof Error ? err.message : '儲存失敗');
    } finally {
      setSavingScore(false);
    }
  };

  const showBalanceRow = !['only_orig', 'only_lead', 'only_rhythm'].includes(mixPreset);

  const statusText = useMemo(() => {
    if (switchingTrack) return '切換音軌中…';
    const playTxt = isPlaying ? '播放中' : '已暫停';
    return `${MIX_LABELS[mixPreset]} · ${playTxt} · ${fmtSpeed(speed)}`;
  }, [switchingTrack, mixPreset, isPlaying, speed]);

  return (
    <div className="app-root">
      {/* Hidden HTML5 Audio element synced with Canvas & Web Audio Synth */}
      {audioSrc && (
        <audio
          ref={audioRef}
          src={audioSrc}
          preload="auto"
          onEnded={() => setIsPlaying(false)}
        />
      )}

      <div className="studio-container">
        {/* Compact Studio Header */}
        <header className="studio-topbar">
          <div className="brand-area">
            <div className="brand-logo">
              <Guitar size={20} />
            </div>
            <div>
              <h1>雙吉他練習室</h1>
              <span className="brand-sub">AI 自動扒譜 · 同步雙 TAB · 即時混音</span>
            </div>
          </div>

          <div className="topbar-actions">
            <button type="button" className="top-btn" onClick={() => setLibraryOpen(true)}>
              <Library size={15} />
              <span>曲庫 ({songs.length})</span>
            </button>

            <button
              type="button"
              className={`top-btn ${arrangePanelOpen ? 'is-active' : ''}`}
              disabled={!score}
              onClick={() => setArrangePanelOpen((v) => !v)}
            >
              <SlidersHorizontal size={15} />
              <span>編配與音色</span>
            </button>

            <button
              type="button"
              className={`top-btn ${editMode ? 'is-edit-active' : ''}`}
              disabled={!score}
              onClick={() => {
                setEditMode((v) => !v);
                setSelectedNote(null);
              }}
            >
              <Edit3 size={15} />
              <span>{editMode ? '完成編輯' : '編輯譜面'}</span>
            </button>

            <button type="button" className="top-btn primary" onClick={() => setImportOpen(true)}>
              <Plus size={16} />
              <span>匯入音樂</span>
            </button>
          </div>
        </header>

        {/* Collapsible Live Arrangement & Tone Bar */}
        {arrangePanelOpen && score && (
          <section className="arrange-bar">
            <div className="arrange-item">
              <label>難度</label>
              <div className="seg-group">
                <button
                  type="button"
                  disabled={rearranging}
                  className={score.arrangement.difficulty === 'practice' ? 'is-active' : ''}
                  onClick={() => handleRearrange({ difficulty: 'practice' })}
                >
                  簡化練習版
                </button>
                <button
                  type="button"
                  disabled={rearranging}
                  className={score.arrangement.difficulty === 'full' ? 'is-active' : ''}
                  onClick={() => handleRearrange({ difficulty: 'full' })}
                >
                  標準完整版
                </button>
              </div>
            </div>

            <div className="arrange-item">
              <label>副吉他風格</label>
              <select
                value={score.arrangement.rhythmStyle}
                disabled={rearranging}
                onChange={(e) => handleRearrange({ rhythmStyle: e.target.value as ArrangementConfig['rhythmStyle'] })}
              >
                <option value="auto">自動隨段落變化</option>
                <option value="power">強力五和弦</option>
                <option value="strum">刷弦和弦</option>
                <option value="arpeggio">清音分解</option>
              </select>
            </div>

            <div className="arrange-item">
              <label>調弦</label>
              <select
                value={score.arrangement.tuning}
                disabled={rearranging}
                onChange={(e) => handleRearrange({ tuning: e.target.value as ArrangementConfig['tuning'] })}
              >
                <option value="standard">Standard (E A D G B E)</option>
                <option value="drop_d">Drop D (D A D G B E)</option>
                <option value="half_down">降半音 (Eb)</option>
              </select>
            </div>

            {score.hasStems && (
              <div className="arrange-item">
                <label>主吉他來源</label>
                <select
                  value={score.arrangement.leadSource}
                  disabled={rearranging}
                  onChange={(e) => handleRearrange({ leadSource: e.target.value as ArrangementConfig['leadSource'] })}
                >
                  <option value="auto">自動偵測</option>
                  <option value="guitar">AI 吉他分軌</option>
                  <option value="vocals">AI 人聲旋律</option>
                </select>
              </div>
            )}

            <div className="arrange-item">
              <label>吉他音色</label>
              <select value={tone} onChange={(e) => handleSelectTone(e.target.value as GuitarTone)}>
                {GUITAR_TONE_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>

            {rearranging && (
              <div className="rearrange-spin">
                <Loader2 size={15} className="spin" /> 重新計算把位...
              </div>
            )}
          </section>
        )}

        {/* Main Content */}
        {loadingSong ? (
          <div className="empty-state">
            <Loader2 size={32} className="spin" />
            <p>正在載入雙吉他練習室與示範曲...</p>
          </div>
        ) : !score ? (
          <div className="empty-state">
            <Guitar size={44} className="empty-icon" />
            <h2>丟一首歌進來，馬上生成雙吉他 TAB 練習室</h2>
            <p>支援 MP3 / WAV / M4A / FLAC、MIDI、Guitar Pro 或 YouTube 連結</p>
            <button type="button" className="btn-primary" onClick={() => setImportOpen(true)}>
              <Plus size={16} /> 匯入第一首歌
            </button>
          </div>
        ) : (
          <>
            {/* Interactive 6-String Dual TAB Canvas */}
            <TabCanvas
              score={score}
              currentTime={currentTime}
              displayMode={displayMode}
              editMode={editMode}
              selectedNote={selectedNote}
              loopRange={
                activeLoopRange
                  ? { startMeasure: activeLoopRange.startMeasure, endMeasure: activeLoopRange.endMeasure }
                  : null
              }
              onSeekTime={seekTo}
              onSelectNote={setSelectedNote}
              onAddNote={handleAddNote}
            />

            {/* Inline TAB Note Editor Strip */}
            {editMode && (
              <NoteEditorBar
                score={score}
                selected={selectedNote}
                dirty={dirty}
                canUndo={undoStack.length > 0}
                saving={savingScore}
                onUpdateNote={handleUpdateNote}
                onShiftOctave={handleShiftOctave}
                onDeleteNote={handleDeleteNote}
                onUndo={handleUndo}
                onSave={handleSaveScore}
              />
            )}

            {/* Transport Row 1: Play + Seek Slider */}
            <div className="transport-row">
              <button type="button" className="play-btn" onClick={togglePlay}>
                {isPlaying ? <Pause size={16} /> : <Play size={16} />}
                <span>{isPlaying ? '暫停' : '播放'}</span>
              </button>

              <span className="time-label">{fmtTime(currentTime)}</span>

              <input
                type="range"
                className="seek-slider"
                min={0}
                max={Math.max(0.1, score.duration)}
                step={0.01}
                value={Math.min(currentTime, score.duration)}
                onChange={(e) => seekTo(Number(e.target.value))}
              />

              <span className="time-label">{fmtTime(score.duration)}</span>
            </div>

            {/* Transport Row 2: Section, Prev/Next 2 Bars, Speed, Loop Toggles */}
            <div className="nav-row">
              <select
                className="ctrl-select"
                aria-label="段落"
                value={activeSectionId}
                onChange={(e) => jumpSection(e.target.value)}
              >
                {score.sections.map((sec) => (
                  <option key={sec.id} value={sec.id}>
                    {sec.name}
                  </option>
                ))}
              </select>

              <button type="button" className="ctrl-btn" onClick={() => stepTwoBars(-2)}>
                上兩小節
              </button>
              <button type="button" className="ctrl-btn" onClick={() => stepTwoBars(2)}>
                下兩小節
              </button>

              <select
                className="ctrl-select speed-select"
                aria-label="速度"
                value={speed}
                onChange={(e) => setSpeed(Number(e.target.value))}
              >
                {SPEED_OPTIONS.map((sp) => (
                  <option key={sp} value={sp}>
                    {fmtSpeed(sp)}
                  </option>
                ))}
              </select>

              <button
                type="button"
                className={`ctrl-btn ${loopMode === 'section' ? 'is-loop-active' : ''}`}
                onClick={() => setLoopMode((m) => (m === 'section' ? 'none' : 'section'))}
              >
                <Repeat size={14} /> 循環本段
              </button>

              <button
                type="button"
                className={`ctrl-btn ${loopMode === 'two_bars' ? 'is-loop-active' : ''}`}
                onClick={() => setLoopMode((m) => (m === 'two_bars' ? 'none' : 'two_bars'))}
              >
                <Repeat size={14} /> 循環兩小節
              </button>
            </div>

            {/* Playback Mix & Display Panel (Reference Studio Card) */}
            <section className="panel">
              <div className="panel-head">
                <div className="panel-title-wrap">
                  <span className="panel-title">播放組合</span>
                  {score.hasMinusGuitar && score.hasAudio && (
                    <div className="backing-toggle">
                      <button
                        type="button"
                        className={backingMode === 'original' ? 'is-active' : ''}
                        onClick={() => handleSwitchBacking('original')}
                      >
                        完整原曲
                      </button>
                      <button
                        type="button"
                        className={backingMode === 'minus_guitar' ? 'is-active' : ''}
                        onClick={() => handleSwitchBacking('minus_guitar')}
                      >
                        <Sparkles size={12} /> 消吉他伴奏
                      </button>
                    </div>
                  )}
                </div>
                <span className="status-readout" role="status">
                  {statusText}
                </span>
              </div>

              {/* 7 Mix Preset Grid matching Reference Layout */}
              <div className="mix-grid">
                <button
                  type="button"
                  disabled={!score.hasAudio}
                  className={`mix-btn ${mixPreset === 'orig_lead' ? 'is-lead-active' : ''}`}
                  onClick={() => setMixPreset('orig_lead')}
                >
                  原曲＋主吉他
                </button>
                <button
                  type="button"
                  disabled={!score.hasAudio}
                  className={`mix-btn ${mixPreset === 'orig_rhythm' ? 'is-rhythm-active' : ''}`}
                  onClick={() => setMixPreset('orig_rhythm')}
                >
                  原曲＋副吉他
                </button>
                <button
                  type="button"
                  disabled={!score.hasAudio}
                  className={`mix-btn span-2 ${mixPreset === 'orig_duo' ? 'is-combined-active' : ''}`}
                  onClick={() => setMixPreset('orig_duo')}
                >
                  原曲＋雙吉他
                </button>

                <button
                  type="button"
                  disabled={!score.hasAudio}
                  className={`mix-btn ${mixPreset === 'only_orig' ? 'is-combined-active' : ''}`}
                  onClick={() => setMixPreset('only_orig')}
                >
                  只聽原曲
                </button>
                <button
                  type="button"
                  className={`mix-btn ${mixPreset === 'only_duo' ? 'is-combined-active' : ''}`}
                  onClick={() => setMixPreset('only_duo')}
                >
                  只聽雙吉他
                </button>
                <button
                  type="button"
                  className={`mix-btn ${mixPreset === 'only_lead' ? 'is-lead-active' : ''}`}
                  onClick={() => setMixPreset('only_lead')}
                >
                  只聽主吉他
                </button>
                <button
                  type="button"
                  className={`mix-btn ${mixPreset === 'only_rhythm' ? 'is-rhythm-active' : ''}`}
                  onClick={() => setMixPreset('only_rhythm')}
                >
                  只聽副吉他
                </button>
              </div>

              {/* Volume Balance (auto-hides on isolated single track) */}
              {showBalanceRow && (
                <div className="choice-row">
                  <span className="choice-label">音量比重</span>
                  <div className="choice-pills">
                    {(
                      [
                        ['orig', '原曲為主'],
                        ['balanced', '均衡'],
                        ['guitar', '吉他突出'],
                      ] as const
                    ).map(([val, label]) => (
                      <button
                        key={val}
                        type="button"
                        className={`choice-pill ${volumeBalance === val ? 'is-active' : ''}`}
                        onClick={() => setVolumeBalance(val)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Display TAB Mode */}
              <div className="choice-row">
                <span className="choice-label">顯示譜面</span>
                <div className="choice-pills">
                  {(
                    [
                      ['duo', '雙吉他譜'],
                      ['lead', '主吉他譜'],
                      ['rhythm', '副吉他譜'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      className={`choice-pill ${displayMode === val ? 'is-active' : ''}`}
                      onClick={() => setDisplayMode(val)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Electric Guitar Amp / Tone Selector */}
              <div className="choice-row tone-row">
                <div className="choice-label-col">
                  <span className="choice-label">電吉他音色</span>
                  <button
                    type="button"
                    className="audition-btn"
                    title="試聽目前電吉他音色"
                    onClick={() => synthRef.current?.previewToneRiff()}
                  >
                    <Volume2 size={12} /> 試聽
                  </button>
                </div>
                <div className="tone-pills">
                  {GUITAR_TONE_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      title={preset.shortDesc}
                      className={`choice-pill tone-pill ${tone === preset.id ? 'is-tone-active' : ''}`}
                      onClick={() => handleSelectTone(preset.id)}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Dynamic Contextual Hint */}
              <div className="panel-hint">
                {MIX_HINTS[mixPreset]}　目前音色：{GUITAR_TONE_PRESETS.find((p) => p.id === tone)?.label}（
                {GUITAR_TONE_PRESETS.find((p) => p.id === tone)?.shortDesc}）
              </div>
            </section>

            {/* Footer Tips */}
            <footer className="studio-footer">
              <p>
                原曲保留錄音裡的所有樂器（使用 AI 精準模式時可切換「消吉他伴奏」）。主、副吉他示範音軌為 Web Audio
                依目前 TAB 即時合成，修改譜面格數後會立即反映新音高。
              </p>
              <p>
                空白鍵可播放／暫停，點譜面直接跳拍。第 1 弦在上，直排數字一起彈，右側淡化區塊為下一小節預覽。
              </p>
            </footer>
          </>
        )}
      </div>

      {/* Modals */}
      <ImportModal
        open={importOpen}
        health={health}
        onClose={() => setImportOpen(false)}
        onCompleted={(newSongId) => {
          setImportOpen(false);
          void refreshLibrary(newSongId);
        }}
      />

      <LibraryDrawer
        open={libraryOpen}
        songs={songs}
        currentSongId={score?.id || null}
        onClose={() => setLibraryOpen(false)}
        onSelect={(id) => void refreshLibrary(id)}
        onDelete={async (id) => {
          await deleteSongApi(id);
          await refreshLibrary(score?.id === id ? undefined : score?.id);
        }}
        onOpenImport={() => setImportOpen(true)}
      />
    </div>
  );
}
