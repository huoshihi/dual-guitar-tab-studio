import React, { useEffect, useRef, useState } from 'react';
import { Cpu, FileAudio, Link2, Loader2, Sparkles, Upload, X, Zap } from 'lucide-react';
import { fetchJob, importFileApi, importYoutubeApi } from '../api';
import { DifficultyMode, HealthInfo, JobStatus, RhythmStyle, TuningKey } from '../types';

interface ImportModalProps {
  open: boolean;
  health: HealthInfo | null;
  onClose: () => void;
  onCompleted: (songId: string) => void;
}

export const ImportModal: React.FC<ImportModalProps> = ({ open, health, onClose, onCompleted }) => {
  const [tab, setTab] = useState<'file' | 'youtube'>('file');
  const [file, setFile] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [ytUrl, setYtUrl] = useState('');
  const [title, setTitle] = useState('');
  const [mode, setMode] = useState<'fast' | 'accurate'>(health?.gpu.cuda ? 'accurate' : 'fast');
  const [difficulty, setDifficulty] = useState<DifficultyMode>('practice');
  const [rhythmStyle, setRhythmStyle] = useState<RhythmStyle>('auto');
  const [tuning, setTuning] = useState<TuningKey>('standard');

  const [job, setJob] = useState<JobStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (health?.gpu.cuda) {
      setMode('accurate');
    }
  }, [health?.gpu.cuda]);

  useEffect(() => {
    if (!job || job.status === 'completed' || job.status === 'failed') return;
    const timer = window.setInterval(async () => {
      try {
        const latest = await fetchJob(job.jobId);
        setJob(latest);
        if (latest.status === 'completed' && latest.songId) {
          window.clearInterval(timer);
          setSubmitting(false);
          onCompleted(latest.songId);
          setJob(null);
          setFile(null);
          setYtUrl('');
          setTitle('');
        } else if (latest.status === 'failed') {
          window.clearInterval(timer);
          setSubmitting(false);
          setError(latest.error || '分析過程發生錯誤');
        }
      } catch (err) {
        window.clearInterval(timer);
        setSubmitting(false);
        setError(err instanceof Error ? err.message : '輪詢任務失敗');
      }
    }, 900);
    return () => window.clearInterval(timer);
  }, [job, onCompleted]);

  if (!open) return null;

  const isScoreFile = file ? /\.(mid|midi|gp|gp3|gp4|gp5)$/i.test(file.name) : false;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (tab === 'file') {
        if (!file) {
          setError('請先選擇或拖曳一個音檔、MIDI 或 Guitar Pro 檔案');
          setSubmitting(false);
          return;
        }
        const j = await importFileApi({
          file,
          mode,
          difficulty,
          rhythmStyle,
          tuning,
          title: title.trim() || undefined,
        });
        setJob(j);
      } else {
        if (!ytUrl.trim()) {
          setError('請貼上 YouTube 影片網址');
          setSubmitting(false);
          return;
        }
        const j = await importYoutubeApi({
          url: ytUrl.trim(),
          mode,
          difficulty,
          rhythmStyle,
          tuning,
          title: title.trim() || undefined,
        });
        setJob(j);
      }
    } catch (err) {
      setSubmitting(false);
      setError(err instanceof Error ? err.message : '匯入失敗');
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const f = e.dataTransfer.files?.[0];
    if (f) {
      setFile(f);
      if (!title) setTitle(f.name.replace(/\.[^.]+$/, ''));
    }
  };

  return (
    <div className="modal-backdrop" onClick={() => !submitting && onClose()}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2>匯入音樂自動生成雙吉他譜</h2>
            <p>支援 MP3 / WAV / M4A / FLAC、MIDI、Guitar Pro (.gp3/.gp4/.gp5/.gp) 或 YouTube 連結</p>
          </div>
          <button type="button" className="icon-btn" disabled={submitting} onClick={onClose}>
            <X size={20} />
          </button>
        </div>

        <div className="modal-tabs">
          <button
            type="button"
            className={`tab-pill ${tab === 'file' ? 'is-active' : ''}`}
            disabled={submitting}
            onClick={() => setTab('file')}
          >
            <Upload size={15} /> 上傳本地檔案
          </button>
          <button
            type="button"
            className={`tab-pill ${tab === 'youtube' ? 'is-active' : ''}`}
            disabled={submitting}
            onClick={() => setTab('youtube')}
          >
            <Link2 size={15} /> 貼上 YouTube 連結
          </button>
        </div>

        <form onSubmit={handleSubmit} className="modal-body">
          {tab === 'file' ? (
            <div
              className={`dropzone ${dragOver ? 'is-drag' : ''} ${file ? 'has-file' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={handleDrop}
              onClick={() => !submitting && fileInputRef.current?.click()}
            >
              <input
                ref={fileInputRef}
                type="file"
                hidden
                accept=".mp3,.wav,.m4a,.flac,.ogg,.aac,.webm,.mid,.midi,.gp,.gp3,.gp4,.gp5"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) {
                    setFile(f);
                    if (!title) setTitle(f.name.replace(/\.[^.]+$/, ''));
                  }
                }}
              />
              <FileAudio size={34} className="drop-icon" />
              {file ? (
                <>
                  <strong>{file.name}</strong>
                  <span>
                    {(file.size / 1024 / 1024).toFixed(2)} MB · {isScoreFile ? '譜檔直接轉換' : '音訊自動扒譜'}（點擊可更換）
                  </span>
                </>
              ) : (
                <>
                  <strong>拖曳音樂或譜檔到這裡，或點擊選擇檔案</strong>
                  <span>支援 MP3, WAV, M4A, FLAC, MIDI (.mid), Guitar Pro (.gp3/.gp4/.gp5/.gp)</span>
                </>
              )}
            </div>
          ) : (
            <div className="field-group">
              <label>YouTube 網址</label>
              <input
                type="url"
                placeholder="https://www.youtube.com/watch?v=..."
                value={ytUrl}
                disabled={submitting}
                onChange={(e) => setYtUrl(e.target.value)}
                required
              />
            </div>
          )}

          <div className="field-group">
            <label>歌曲顯示名稱（選填，留空會自動抓取檔名或影片標題）</label>
            <input
              type="text"
              placeholder="例如：ダブルラリアット / 雙吉他練習"
              value={title}
              disabled={submitting}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          {!isScoreFile && (
            <div className="field-group">
              <label>扒譜引擎模式</label>
              <div className="mode-grid">
                <button
                  type="button"
                  disabled={submitting}
                  className={`mode-card ${mode === 'accurate' ? 'is-selected' : ''}`}
                  onClick={() => setMode('accurate')}
                >
                  <div className="mode-head">
                    <Sparkles size={16} />
                    <span>精準模式（Demucs AI 六軌分離）</span>
                    {health?.gpu.cuda && <em className="gpu-tag">GPU 加速</em>}
                  </div>
                  <p>先分離獨立吉他／人聲／鼓貝斯，扒譜更準，並自動產出「原曲消吉他」伴奏！</p>
                </button>

                <button
                  type="button"
                  disabled={submitting}
                  className={`mode-card ${mode === 'fast' ? 'is-selected' : ''}`}
                  onClick={() => setMode('fast')}
                >
                  <div className="mode-head">
                    <Zap size={16} />
                    <span>快速模式（約 10–15 秒）</span>
                  </div>
                  <p>輕量訊號和聲分離＋和弦與旋律追蹤，適合快速預覽練琴。</p>
                </button>
              </div>
              {health && (
                <div className="hw-note">
                  <Cpu size={13} /> 偵測硬體：{health.gpu.cuda ? `${health.gpu.deviceName} (CUDA 就緒)` : 'CPU 模式'}
                </div>
              )}
            </div>
          )}

          <div className="options-row">
            <div className="field-group">
              <label>難度編配</label>
              <select value={difficulty} disabled={submitting} onChange={(e) => setDifficulty(e.target.value as DifficultyMode)}>
                <option value="practice">簡化練習版（好跟彈）</option>
                <option value="full">標準完整版（保留 16 分音符）</option>
              </select>
            </div>

            <div className="field-group">
              <label>副吉他風格</label>
              <select value={rhythmStyle} disabled={submitting} onChange={(e) => setRhythmStyle(e.target.value as RhythmStyle)}>
                <option value="auto">自動隨段落變化（推薦）</option>
                <option value="power">強力五和弦 Power Chord</option>
                <option value="strum">開放／封閉刷弦</option>
                <option value="arpeggio">清音分解 Arpeggio</option>
              </select>
            </div>

            <div className="field-group">
              <label>吉他調弦</label>
              <select value={tuning} disabled={submitting} onChange={(e) => setTuning(e.target.value as TuningKey)}>
                <option value="standard">Standard (E A D G B E)</option>
                <option value="drop_d">Drop D (D A D G B E)</option>
                <option value="half_down">降半音 (Eb Standard)</option>
              </select>
            </div>
          </div>

          {job && (
            <div className="progress-box">
              <div className="progress-top">
                <span className="progress-stage">
                  <Loader2 size={15} className="spin" /> {job.stage}
                </span>
                <span className="progress-pct">{job.progress}%</span>
              </div>
              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${job.progress}%` }} />
              </div>
            </div>
          )}

          {error && <div className="error-box">{error}</div>}

          <div className="modal-actions">
            <button type="button" className="btn-secondary" disabled={submitting} onClick={onClose}>
              取消
            </button>
            <button type="submit" className="btn-primary" disabled={submitting}>
              {submitting ? '分析生成中...' : '開始自動生成 TAB 譜'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
