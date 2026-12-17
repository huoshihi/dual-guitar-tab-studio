import React from 'react';
import { Library, Music2, Plus, Trash2, X } from 'lucide-react';
import { SongSummary } from '../types';

interface LibraryDrawerProps {
  open: boolean;
  songs: SongSummary[];
  currentSongId: string | null;
  onClose: () => void;
  onSelect: (songId: string) => void;
  onDelete: (songId: string) => void;
  onOpenImport: () => void;
}

function fmtDur(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function modeLabel(mode: string): string {
  switch (mode) {
    case 'accurate':
      return 'AI 分軌';
    case 'fast':
      return '快速分析';
    case 'midi':
      return 'MIDI';
    case 'gp':
      return 'Guitar Pro';
    case 'demo':
      return '示範曲';
    default:
      return mode;
  }
}

export const LibraryDrawer: React.FC<LibraryDrawerProps> = ({
  open,
  songs,
  currentSongId,
  onClose,
  onSelect,
  onDelete,
  onOpenImport,
}) => {
  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="drawer-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="drawer-title">
            <Library size={20} />
            <h2>本地曲庫 ({songs.length})</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={20} />
          </button>
        </div>

        <div className="drawer-toolbar">
          <button
            type="button"
            className="btn-primary full-w"
            onClick={() => {
              onClose();
              onOpenImport();
            }}
          >
            <Plus size={16} /> 匯入新歌曲（音檔 / MIDI / GP / YouTube）
          </button>
        </div>

        <div className="song-list">
          {songs.length === 0 ? (
            <div className="empty-lib">尚未有歌曲，點擊上方按鈕匯入第一首歌吧！</div>
          ) : (
            songs.map((s) => {
              const active = s.id === currentSongId;
              return (
                <div
                  key={s.id}
                  className={`song-item ${active ? 'is-active' : ''}`}
                  onClick={() => {
                    onSelect(s.id);
                    onClose();
                  }}
                >
                  <div className="song-item-icon">
                    <Music2 size={18} />
                  </div>
                  <div className="song-item-info">
                    <div className="song-item-title">{s.title}</div>
                    <div className="song-item-meta">
                      <span className={`badge-mode m-${s.analysisMode}`}>{modeLabel(s.analysisMode)}</span>
                      <span>{Math.round(s.bpm)} BPM</span>
                      <span>{s.measureCount} 小節</span>
                      <span>{fmtDur(s.duration)}</span>
                      {s.hasMinusGuitar && <span className="badge-minus">含消吉他軌</span>}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="icon-btn danger-hover"
                    title="刪除此曲"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (window.confirm(`確定要刪除「${s.title}」嗎？`)) {
                        onDelete(s.id);
                      }
                    }}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
