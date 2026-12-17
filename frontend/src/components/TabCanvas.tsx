import React, { useCallback, useEffect, useRef } from 'react';
import { DisplayMode, MeasureData, SelectedNoteRef, SongScore, TabNote } from '../types';

interface TabCanvasProps {
  score: SongScore;
  currentTime: number;
  displayMode: DisplayMode;
  editMode: boolean;
  selectedNote: SelectedNoteRef | null;
  loopRange: { startMeasure: number; endMeasure: number } | null;
  onSeekTime: (seconds: number) => void;
  onSelectNote: (ref: SelectedNoteRef | null) => void;
  onAddNote: (measureIndex: number, track: 'lead' | 'rhythm', stringNum: number, step: number) => void;
}

const LOGICAL_W = 1280;
const PAD_X = 28;
const LEFT_LABEL_W = 54;
const HEADER_H = 104;
const RULER_H = 44;
const FOOTER_H = 40;
const STAFF_H = 228;
const STAFF_GAP = 22;

function getLogicalHeight(displayMode: DisplayMode): number {
  const stavesH = displayMode === 'duo' ? STAFF_H * 2 + STAFF_GAP : STAFF_H;
  return HEADER_H + RULER_H + stavesH + FOOTER_H + 16;
}

function getPageStartMeasure(score: SongScore, currentTime: number): { pageStart: number; activeMeasure: number } {
  const measures = score.measures;
  if (!measures.length) return { pageStart: 0, activeMeasure: 0 };

  let active = 0;
  for (let i = 0; i < measures.length; i++) {
    if (currentTime >= measures[i].startTime && currentTime < measures[i].endTime) {
      active = i;
      break;
    }
    if (currentTime >= measures[i].endTime) {
      active = i;
    }
  }
  const pageStart = Math.floor(active / 2) * 2;
  return { pageStart, activeMeasure: active };
}

function pad3(n: number): string {
  return String(n).padStart(3, '0');
}

export const TabCanvas: React.FC<TabCanvasProps> = ({
  score,
  currentTime,
  displayMode,
  editMode,
  selectedNote,
  loopRange,
  onSeekTime,
  onSelectNote,
  onAddNote,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const logicalH = getLogicalHeight(displayMode);

  // Compute layout geometry reused by both drawing and click hit-testing
  const getLayout = useCallback(() => {
    const gridLeft = PAD_X + LEFT_LABEL_W;
    const gridW = LOGICAL_W - gridLeft - PAD_X;
    // 2 active measures (each 34.5% of grid) + 1 preview measure (31% of grid)
    const activeW = gridW * 0.345;
    const previewW = gridW - activeW * 2;

    const staves: Array<{ track: 'lead' | 'rhythm'; top: number; height: number }> = [];
    const firstTop = HEADER_H + RULER_H;
    if (displayMode === 'duo') {
      staves.push({ track: 'lead', top: firstTop, height: STAFF_H });
      staves.push({ track: 'rhythm', top: firstTop + STAFF_H + STAFF_GAP, height: STAFF_H });
    } else if (displayMode === 'lead') {
      staves.push({ track: 'lead', top: firstTop, height: STAFF_H });
    } else {
      staves.push({ track: 'rhythm', top: firstTop, height: STAFF_H });
    }

    return {
      gridLeft,
      gridW,
      activeW,
      previewW,
      staves,
      measureRects: [
        { slot: 0, x: gridLeft, w: activeW, isPreview: false },
        { slot: 1, x: gridLeft + activeW, w: activeW, isPreview: false },
        { slot: 2, x: gridLeft + activeW * 2, w: previewW, isPreview: true },
      ],
    };
  }, [displayMode]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== LOGICAL_W * dpr || canvas.height !== logicalH * dpr) {
      canvas.width = LOGICAL_W * dpr;
      canvas.height = logicalH * dpr;
    }

    ctx.save();
    ctx.scale(dpr, dpr);

    // 1. Deep navy card background
    ctx.fillStyle = '#0d1a2c';
    ctx.fillRect(0, 0, LOGICAL_W, logicalH);

    // Subtle top gradient glow
    const bgGrad = ctx.createLinearGradient(0, 0, 0, 140);
    bgGrad.addColorStop(0, '#12243b');
    bgGrad.addColorStop(1, '#0d1a2c');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, LOGICAL_W, 140);

    const { pageStart, activeMeasure } = getPageStartMeasure(score, currentTime);
    const activeM: MeasureData | undefined = score.measures[activeMeasure];
    const layout = getLayout();

    // 2. Header Row 1: Song Title & Metadata
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#eef5ff';
    ctx.font = '700 22px system-ui, -apple-system, "Segoe UI", sans-serif';
    const titleStr = score.title.length > 42 ? score.title.slice(0, 42) + '…' : score.title;
    ctx.fillText(titleStr, PAD_X, 30);

    ctx.fillStyle = '#8aa4c2';
    ctx.font = '500 13px system-ui, -apple-system, sans-serif';
    const tuningText = score.tuningLabels.slice().reverse().join(' ').toUpperCase();
    const metaText = `${Math.round(score.bpm)} BPM  •  ${score.timeSignature[0]}/${score.timeSignature[1]}  •  ${tuningText}`;
    const metaW = ctx.measureText(metaText).width;
    ctx.fillText(metaText, LOGICAL_W - PAD_X - metaW, 30);

    // Header Row 2: Section Banner + Style Pill + Bar Counter
    const secName = activeM?.sectionName || '開場';
    const styleLabel = activeM?.styleLabel || '雙吉他編配';
    ctx.fillStyle = '#56ebce';
    ctx.font = '700 26px system-ui, -apple-system, sans-serif';
    ctx.fillText(secName, PAD_X, 72);
    const secW = ctx.measureText(secName).width;

    // Style badge pill
    const pillX = PAD_X + secW + 14;
    ctx.font = '600 13px system-ui, -apple-system, sans-serif';
    const pillTextW = ctx.measureText(styleLabel).width;
    ctx.fillStyle = '#183047';
    ctx.strokeStyle = '#2b4d6d';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(pillX, 59, pillTextW + 22, 26, 13);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#c6dafa';
    ctx.fillText(styleLabel, pillX + 11, 72);

    // Edit Mode indicator pill
    if (editMode) {
      const ex = pillX + pillTextW + 32;
      ctx.fillStyle = 'rgba(255, 186, 118, 0.16)';
      ctx.strokeStyle = '#ffba76';
      ctx.beginPath();
      ctx.roundRect(ex, 59, 136, 26, 13);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffba76';
      ctx.font = '600 12px system-ui, sans-serif';
      ctx.fillText('✎ 編輯模式：點音符/空格', ex + 10, 72);
    }

    // Right side bar counter
    const totalM = score.measures.length;
    const barCounter = `${pad3(activeMeasure + 1)} / ${pad3(totalM)}  •  右側預覽下一小節`;
    ctx.fillStyle = '#9bb4ce';
    ctx.font = '600 14px ui-monospace, "Cascadia Mono", Consolas, monospace';
    const bcW = ctx.measureText(barCounter).width;
    ctx.fillText(barCounter, LOGICAL_W - PAD_X - bcW, 72);

    // Divider line
    ctx.strokeStyle = '#1d324c';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(PAD_X, HEADER_H - 4);
    ctx.lineTo(LOGICAL_W - PAD_X, HEADER_H - 4);
    ctx.stroke();

    // 3. Chord & Beat Ruler
    const rulerTop = HEADER_H;
    for (const mr of layout.measureRects) {
      const mIdx = pageStart + mr.slot;
      const m = score.measures[mIdx];
      if (!m) continue;

      const isLooped = loopRange && mIdx >= loopRange.startMeasure && mIdx <= loopRange.endMeasure;
      if (isLooped && !mr.isPreview) {
        ctx.fillStyle = 'rgba(86, 235, 206, 0.06)';
        ctx.fillRect(mr.x, rulerTop, mr.w, RULER_H - 4);
      }

      // Measure number
      ctx.fillStyle = mr.isPreview ? '#56708a' : '#80a3c4';
      ctx.font = '600 12px ui-monospace, Consolas, monospace';
      ctx.fillText(pad3(mIdx + 1), mr.x + 8, rulerTop + 13);

      // Chord labels
      const chords = m.chords && m.chords.length > 0 ? m.chords : [{ beat: 0, label: m.chord }];
      for (const cm of chords) {
        if (!cm.label || cm.label === 'N') continue;
        const cx = mr.x + 42 + (cm.beat / Math.max(1, m.beats)) * (mr.w - 48);
        ctx.fillStyle = mr.isPreview ? '#7891ab' : '#f8d299';
        ctx.font = '700 16px system-ui, -apple-system, sans-serif';
        ctx.fillText(cm.label, cx, rulerTop + 14);
      }

      // Beat numbers (1 2 3 4)
      const beatW = mr.w / Math.max(1, m.beats);
      ctx.font = '600 11px ui-monospace, Consolas, monospace';
      ctx.fillStyle = mr.isPreview ? '#475f78' : '#6f8aa6';
      for (let b = 0; b < m.beats; b++) {
        ctx.fillText(String(b + 1), mr.x + b * beatW + 10, rulerTop + 34);
      }
    }

    // 4. Draw each 6-String Staff (Lead & Rhythm)
    for (const st of layout.staves) {
      const isLead = st.track === 'lead';
      const staffColor = isLead ? '#56ebce' : '#ffba76';
      const staffTitle = isLead ? '主電吉他  LEAD' : '副電吉他  RHYTHM';
      const staffSub = isLead ? '旋律・單音' : '和弦・節奏';

      // Staff Card Container
      ctx.fillStyle = '#0f2036';
      ctx.strokeStyle = '#1e3550';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.roundRect(PAD_X, st.top, LOGICAL_W - PAD_X * 2, st.height, 12);
      ctx.fill();
      ctx.stroke();

      // Staff Header inside card
      ctx.fillStyle = staffColor;
      ctx.font = '700 14px system-ui, -apple-system, sans-serif';
      ctx.fillText(staffTitle, PAD_X + 16, st.top + 20);

      ctx.fillStyle = '#89a5c2';
      ctx.font = '500 12px system-ui, -apple-system, sans-serif';
      const subW = ctx.measureText(staffSub).width;
      ctx.fillText(staffSub, LOGICAL_W - PAD_X - 16 - subW, st.top + 20);

      // String Y positions (6 strings, 1 = top high e, 6 = bottom low E)
      const strTop = st.top + 48;
      const strGap = 29;

      // Preview measure dimmed backdrop inside staff
      const prevRect = layout.measureRects[2];
      ctx.fillStyle = 'rgba(7, 15, 26, 0.44)';
      ctx.fillRect(prevRect.x, st.top + 36, prevRect.w, st.height - 44);

      // Left tuning labels (e B G D A E)
      ctx.font = '700 13px ui-monospace, Consolas, monospace';
      ctx.textAlign = 'center';
      for (let s = 0; s < 6; s++) {
        const sy = strTop + s * strGap;
        ctx.fillStyle = '#90acc9';
        ctx.fillText(score.tuningLabels[s] || ['e', 'B', 'G', 'D', 'A', 'E'][s], PAD_X + 28, sy);

        // Horizontal string line
        ctx.strokeStyle = s >= 3 ? '#2c4766' : '#243c58';
        ctx.lineWidth = s >= 3 ? 1.4 : 1.05;
        ctx.beginPath();
        ctx.moveTo(layout.gridLeft, sy);
        ctx.lineTo(LOGICAL_W - PAD_X - 10, sy);
        ctx.stroke();
      }
      ctx.textAlign = 'left';

      // Measure vertical barlines & subtle beat gridlines
      for (const mr of layout.measureRects) {
        const mIdx = pageStart + mr.slot;
        const m = score.measures[mIdx];

        // Bar start line
        ctx.strokeStyle = mr.isPreview ? '#334f6e' : '#4a6b8f';
        ctx.lineWidth = mr.slot === 2 ? 2 : 1.5;
        ctx.beginPath();
        ctx.moveTo(mr.x, strTop - 6);
        ctx.lineTo(mr.x, strTop + 5 * strGap + 6);
        ctx.stroke();

        if (!m) continue;
        const beatW = mr.w / Math.max(1, m.beats);
        ctx.strokeStyle = mr.isPreview ? 'rgba(54, 80, 108, 0.28)' : 'rgba(66, 98, 132, 0.36)';
        ctx.lineWidth = 1;
        for (let b = 1; b < m.beats; b++) {
          const bx = mr.x + b * beatW;
          ctx.beginPath();
          ctx.moveTo(bx, strTop - 2);
          ctx.lineTo(bx, strTop + 5 * strGap + 2);
          ctx.stroke();
        }

        // Draw TAB fret numbers for this measure
        const notes: TabNote[] = isLead ? m.lead : m.rhythm;
        const totalSteps = m.beats * 4;
        const padLeft = 14;
        const usableW = mr.w - padLeft - 10;

        for (const n of notes) {
          const nx = mr.x + padLeft + (n.step / Math.max(1, totalSteps)) * usableW;
          const sIdx = Math.max(0, Math.min(5, n.string - 1));
          const ny = strTop + sIdx * strGap;
          const isSelected =
            editMode &&
            selectedNote &&
            selectedNote.measureIndex === mIdx &&
            selectedNote.track === st.track &&
            selectedNote.noteId === n.id;

          const fretText = String(n.fret);
          const pillW = fretText.length > 1 ? 26 : 19;

          // Dark background mask behind fret number so string line breaks cleanly
          ctx.fillStyle = isSelected ? '#24455d' : mr.isPreview ? '#0b1829' : '#0f2036';
          ctx.beginPath();
          ctx.roundRect(nx - pillW / 2, ny - 10, pillW, 20, 5);
          ctx.fill();

          if (isSelected) {
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 2;
            ctx.stroke();
          }

          // Fret number
          ctx.font = '700 15px ui-monospace, "Cascadia Mono", Consolas, monospace';
          ctx.textAlign = 'center';
          ctx.fillStyle = mr.isPreview
            ? isLead
              ? 'rgba(86, 235, 206, 0.45)'
              : 'rgba(255, 186, 118, 0.45)'
            : staffColor;
          ctx.fillText(fretText, nx, ny + 0.5);

          // Tiny palm mute marker under low string
          if (n.technique === 'pm' && !mr.isPreview) {
            ctx.fillStyle = 'rgba(255, 186, 118, 0.65)';
            ctx.font = '700 9px system-ui, sans-serif';
            ctx.fillText('•', nx, ny + 13);
          }
          ctx.textAlign = 'left';
        }
      }

      // End barline
      ctx.strokeStyle = '#334f6e';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(LOGICAL_W - PAD_X - 10, strTop - 6);
      ctx.lineTo(LOGICAL_W - PAD_X - 10, strTop + 5 * strGap + 6);
      ctx.stroke();
    }

    // 5. Glowing Gold Playhead Bar sweeping across staves
    const activeSlot = activeMeasure - pageStart;
    if (activeM && (activeSlot === 0 || activeSlot === 1)) {
      const mr = layout.measureRects[activeSlot];
      const mDur = Math.max(0.05, activeM.endTime - activeM.startTime);
      const frac = Math.max(0, Math.min(1, (currentTime - activeM.startTime) / mDur));
      const padLeft = 14;
      const usableW = mr.w - padLeft - 10;
      const px = mr.x + padLeft + frac * usableW;

      const beamTop = HEADER_H + RULER_H + 6;
      const beamBottom = logicalH - FOOTER_H - 10;

      // Soft warm gold glow
      const glow = ctx.createLinearGradient(px - 16, 0, px + 16, 0);
      glow.addColorStop(0, 'rgba(248, 210, 153, 0)');
      glow.addColorStop(0.5, 'rgba(248, 210, 153, 0.28)');
      glow.addColorStop(1, 'rgba(248, 210, 153, 0)');
      ctx.fillStyle = glow;
      ctx.fillRect(px - 16, beamTop, 32, beamBottom - beamTop);

      // Sharp gold center line
      ctx.strokeStyle = '#f8d299';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(px, beamTop);
      ctx.lineTo(px, beamBottom);
      ctx.stroke();
    }

    // 6. Score Footer
    const footY = logicalH - 20;
    ctx.fillStyle = '#809bb8';
    ctx.font = '500 12px system-ui, -apple-system, sans-serif';
    ctx.fillText('第 1 弦在上 / 數字為格數 / 同欄一起彈', PAD_X, footY);

    const modeBadge = score.arrangement.difficulty === 'practice' ? 'PRACTICE EDIT' : 'FULL ARRANGEMENT';
    const rightFoot = `${score.artist || '雙吉他練習室'}  •  ${modeBadge}`;
    const rfW = ctx.measureText(rightFoot).width;
    ctx.fillText(rightFoot, LOGICAL_W - PAD_X - rfW, footY);

    ctx.restore();
  }, [score, currentTime, displayMode, editMode, selectedNote, loopRange, logicalH, getLayout]);

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas || !score.measures.length) return;
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * LOGICAL_W;
    const y = ((e.clientY - rect.top) / rect.height) * logicalH;

    const { pageStart } = getPageStartMeasure(score, currentTime);
    const layout = getLayout();

    // Find which measure rect was clicked
    const clickedMr = layout.measureRects.find((mr) => x >= mr.x && x <= mr.x + mr.w);
    if (!clickedMr) return;
    const mIdx = pageStart + clickedMr.slot;
    const m = score.measures[mIdx];
    if (!m) return;

    const padLeft = 14;
    const usableW = clickedMr.w - padLeft - 10;
    const frac = Math.max(0, Math.min(0.995, (x - clickedMr.x - padLeft) / usableW));

    if (!editMode) {
      // Play Mode: click anywhere on TAB to jump directly to that beat!
      const targetTime = m.startTime + frac * (m.endTime - m.startTime);
      onSeekTime(Math.max(0, Math.min(score.duration, targetTime)));
      return;
    }

    // Edit Mode: identify which staff & string & step was clicked
    const clickedStaff = layout.staves.find((st) => y >= st.top + 32 && y <= st.top + st.height);
    if (!clickedStaff) {
      onSelectNote(null);
      return;
    }

    const strTop = clickedStaff.top + 48;
    const strGap = 29;
    const notes = clickedStaff.track === 'lead' ? m.lead : m.rhythm;
    const totalSteps = m.beats * 4;

    // Hit-test existing notes first
    let closestNote: TabNote | null = null;
    let closestDist = 20;
    for (const n of notes) {
      const nx = clickedMr.x + padLeft + (n.step / Math.max(1, totalSteps)) * usableW;
      const ny = strTop + (n.string - 1) * strGap;
      const dist = Math.hypot(x - nx, y - ny);
      if (dist < closestDist) {
        closestDist = dist;
        closestNote = n;
      }
    }

    if (closestNote) {
      onSelectNote({ measureIndex: mIdx, track: clickedStaff.track, noteId: closestNote.id });
    } else {
      // Add new note at nearest string & 16th-note (or 8th-note) step
      const stringNum = Math.max(1, Math.min(6, Math.round((y - strTop) / strGap) + 1));
      const rawStep = Math.round(frac * totalSteps);
      const step = Math.max(0, Math.min(totalSteps - 1, rawStep));
      onAddNote(mIdx, clickedStaff.track, stringNum, step);
    }
  };

  return (
    <div className="canvas-shell">
      <canvas
        ref={canvasRef}
        onClick={handleCanvasClick}
        className={`tab-canvas ${editMode ? 'is-edit' : ''}`}
        style={{ aspectRatio: `${LOGICAL_W} / ${logicalH}` }}
      />
    </div>
  );
};
