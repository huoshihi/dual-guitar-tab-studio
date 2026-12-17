import {
  ArrangementConfig,
  DifficultyMode,
  HealthInfo,
  JobStatus,
  RhythmStyle,
  SongScore,
  SongSummary,
  TuningKey,
} from './types';

async function handleJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const body = await res.json();
      if (body?.detail) msg = String(body.detail);
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export async function fetchHealth(): Promise<HealthInfo> {
  const res = await fetch('/api/health');
  return handleJson<HealthInfo>(res);
}

export async function fetchSongs(): Promise<SongSummary[]> {
  const res = await fetch('/api/songs');
  return handleJson<SongSummary[]>(res);
}

export async function fetchSong(songId: string): Promise<SongScore> {
  const res = await fetch(`/api/songs/${encodeURIComponent(songId)}`);
  return handleJson<SongScore>(res);
}

export async function deleteSongApi(songId: string): Promise<void> {
  const res = await fetch(`/api/songs/${encodeURIComponent(songId)}`, { method: 'DELETE' });
  await handleJson<{ ok: boolean }>(res);
}

export async function saveSongScore(songId: string, score: SongScore): Promise<SongScore> {
  const res = await fetch(`/api/songs/${encodeURIComponent(songId)}/score`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(score),
  });
  return handleJson<SongScore>(res);
}

export async function rearrangeSongApi(songId: string, config: ArrangementConfig): Promise<SongScore> {
  const res = await fetch(`/api/songs/${encodeURIComponent(songId)}/rearrange`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  });
  return handleJson<SongScore>(res);
}

export async function importFileApi(params: {
  file: File;
  mode: 'fast' | 'accurate';
  difficulty: DifficultyMode;
  rhythmStyle: RhythmStyle;
  tuning: TuningKey;
  title?: string;
}): Promise<JobStatus> {
  const fd = new FormData();
  fd.append('file', params.file);
  fd.append('mode', params.mode);
  fd.append('difficulty', params.difficulty);
  fd.append('rhythmStyle', params.rhythmStyle);
  fd.append('tuning', params.tuning);
  if (params.title) fd.append('title', params.title);

  const res = await fetch('/api/import/file', {
    method: 'POST',
    body: fd,
  });
  return handleJson<JobStatus>(res);
}

export async function importYoutubeApi(params: {
  url: string;
  mode: 'fast' | 'accurate';
  difficulty: DifficultyMode;
  rhythmStyle: RhythmStyle;
  tuning: TuningKey;
  title?: string;
}): Promise<JobStatus> {
  const res = await fetch('/api/import/youtube', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return handleJson<JobStatus>(res);
}

export async function fetchJob(jobId: string): Promise<JobStatus> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`);
  return handleJson<JobStatus>(res);
}

export function getAudioUrl(songId: string, track: 'original' | 'minus_guitar'): string {
  return `/api/songs/${encodeURIComponent(songId)}/audio/${track}`;
}
