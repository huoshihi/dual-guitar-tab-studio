import React, { useEffect } from 'react';
import { ArrowDown, ArrowUp, RotateCcw, Save, Trash2 } from 'lucide-react';
import { SelectedNoteRef, SongScore, TabNote } from '../types';

interface NoteEditorBarProps {
  score: SongScore;
  selected: SelectedNoteRef | null;
  dirty: boolean;
  canUndo: boolean;
  saving: boolean;
  onUpdateNote: (ref: SelectedNoteRef, patch: Partial<TabNote>) => void;
  onShiftOctave: (ref: SelectedNoteRef, semitones: number) => void;
  onDeleteNote: (ref: SelectedNoteRef) => void;
  onUndo: () => void;
  onSave: () => void;
}

export const NoteEditorBar: React.FC<NoteEditorBarProps> = ({
  score,
  selected,
  dirty,
  canUndo,
  saving,
  onUpdateNote,
  onShiftOctave,
  onDeleteNote,
  onUndo,
  onSave,
}) => {
  const note: TabNote | null = selected
    ? (score.measures[selected.measureIndex]?.[selected.track] || []).find((n) => n.id === selected.noteId) || null
    : null;

  // Keyboard shortcuts while editing a selected note
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'SELECT') return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && canUndo) {
        e.preventDefault();
        onUndo();
        return;
      }
      if (!selected || !note) return;

      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        onDeleteNote(selected);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (e.shiftKey) onShiftOctave(selected, 12);
        else onUpdateNote(selected, { fret: Math.min(24, note.fret + 1) });
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (e.shiftKey) onShiftOctave(selected, -12);
        else onUpdateNote(selected, { fret: Math.max(0, note.fret - 1) });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected, note, canUndo, onUndo, onDeleteNote, onShiftOctave, onUpdateNote]);

  return (
    <div className="editor-bar">
      <div className="editor-left">
        {note && selected ? (
          <>
            <span className={`editor-badge ${selected.track}`}>
              {selected.track === 'lead' ? '主吉他' : '副吉他'} · 第 {selected.measureIndex + 1} 小節
            </span>

            <label className="editor-ctrl">
              <span>弦</span>
              <select
                value={note.string}
                onChange={(e) => onUpdateNote(selected, { string: Number(e.target.value) })}
              >
                {[1, 2, 3, 4, 5, 6].map((s) => (
                  <option key={s} value={s}>
                    第 {s} 弦 ({score.tuningLabels[s - 1]})
                  </option>
                ))}
              </select>
            </label>

            <label className="editor-ctrl">
              <span>格數</span>
              <div className="stepper">
                <button type="button" onClick={() => onUpdateNote(selected, { fret: Math.max(0, note.fret - 1) })}>
                  −
                </button>
                <span className="stepper-val">{note.fret}</span>
                <button type="button" onClick={() => onUpdateNote(selected, { fret: Math.min(24, note.fret + 1) })}>
                  +
                </button>
              </div>
            </label>

            <button type="button" className="mini-btn" title="高八度 (Shift+↑)" onClick={() => onShiftOctave(selected, 12)}>
              <ArrowUp size={14} /> +8度
            </button>
            <button type="button" className="mini-btn" title="低八度 (Shift+↓)" onClick={() => onShiftOctave(selected, -12)}>
              <ArrowDown size={14} /> -8度
            </button>

            <button
              type="button"
              className={`mini-btn ${note.technique === 'pm' ? 'is-active' : ''}`}
              onClick={() => onUpdateNote(selected, { technique: note.technique === 'pm' ? '' : 'pm' })}
            >
              悶音 P.M.
            </button>

            <button type="button" className="mini-btn danger" onClick={() => onDeleteNote(selected)}>
              <Trash2 size={14} /> 刪除
            </button>
          </>
        ) : (
          <span className="editor-hint">
            點選譜面上的<strong>數字</strong>可修改格數／移八度／刪除；點選<strong>弦線空白處</strong>可直接新增音符（方向鍵 ↑↓ 調格數、Delete 刪除）。
          </span>
        )}
      </div>

      <div className="editor-right">
        <button type="button" className="mini-btn" disabled={!canUndo} onClick={onUndo}>
          <RotateCcw size={14} /> 復原
        </button>
        <button type="button" className={`mini-btn ${dirty ? 'save-ready' : ''}`} disabled={!dirty || saving} onClick={onSave}>
          <Save size={14} /> {saving ? '儲存中...' : dirty ? '儲存譜面' : '已儲存'}
        </button>
      </div>
    </div>
  );
};
