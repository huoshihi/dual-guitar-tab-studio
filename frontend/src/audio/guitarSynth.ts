import { GuitarTone, MixPreset, SongScore, VolumeBalance } from '../types';

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function makeDistortionCurve(amount: number): Float32Array {
  const n = 2048;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    // Soft asymmetric tube-style overdrive
    curve[i] = Math.tanh(x * amount) * (1 + 0.12 * x);
  }
  return curve;
}

export interface MixGains {
  orig: number;
  lead: number;
  rhythm: number;
}

export function computeMixGains(mix: MixPreset, balance: VolumeBalance, hasAudio: boolean): MixGains {
  let orig = 0;
  let lead = 0;
  let rhythm = 0;

  const balOrig = balance === 'orig' ? 0.92 : balance === 'balanced' ? 0.72 : 0.44;
  const balGtr = balance === 'orig' ? 0.56 : balance === 'balanced' ? 0.88 : 1.15;

  switch (mix) {
    case 'orig_duo':
      orig = balOrig;
      lead = balGtr * 0.92;
      rhythm = balGtr * 0.78;
      break;
    case 'orig_lead':
      orig = balOrig;
      lead = balGtr;
      break;
    case 'orig_rhythm':
      orig = balOrig;
      rhythm = balGtr * 0.9;
      break;
    case 'only_orig':
      orig = 0.95;
      break;
    case 'only_duo':
      lead = balance === 'orig' ? 0.82 : balance === 'guitar' ? 1.05 : 0.95;
      rhythm = balance === 'orig' ? 0.95 : balance === 'guitar' ? 0.8 : 0.85;
      break;
    case 'only_lead':
      lead = 1.0;
      break;
    case 'only_rhythm':
      rhythm = 0.96;
      break;
  }

  if (!hasAudio) {
    orig = 0;
  }
  return { orig, lead, rhythm };
}

/**
 * Real-time Web Audio Electric Guitar Synthesizer + Look-Ahead Scheduler.
 * Plays Lead & Rhythm TAB notes tightly synced to the HTML5 <audio> clock (or virtual clock for MIDI/GP).
 */
export class DualGuitarSynth {
  private ctx: AudioContext | null = null;
  private masterComp: DynamicsCompressorNode | null = null;
  private leadGain: GainNode | null = null;
  private rhythmGain: GainNode | null = null;
  private leadDrive: WaveShaperNode | null = null;
  private rhythmDrive: WaveShaperNode | null = null;
  private leadCab: BiquadFilterNode | null = null;
  private rhythmCab: BiquadFilterNode | null = null;
  private pickNoiseBuf: AudioBuffer | null = null;

  private tone: GuitarTone = 'rock';
  private mixGains: MixGains = { orig: 0.72, lead: 0.82, rhythm: 0.7 };
  private scheduledKeys = new Set<string>();
  private lastSongTime = -1;

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      this.masterComp = this.ctx.createDynamicsCompressor();
      this.masterComp.threshold.value = -14;
      this.masterComp.knee.value = 18;
      this.masterComp.ratio.value = 4;
      this.masterComp.attack.value = 0.005;
      this.masterComp.release.value = 0.14;
      this.masterComp.connect(this.ctx.destination);

      // Lead bus (panned slightly right for studio stereo separation)
      const leadPan = this.ctx.createStereoPanner();
      leadPan.pan.value = 0.18;
      this.leadGain = this.ctx.createGain();
      this.leadGain.gain.value = this.mixGains.lead;

      this.leadDrive = this.ctx.createWaveShaper();
      this.leadDrive.oversample = '2x';
      this.leadCab = this.ctx.createBiquadFilter();
      this.leadCab.type = 'lowpass';
      this.leadCab.Q.value = 1.2;

      const leadMid = this.ctx.createBiquadFilter();
      leadMid.type = 'peaking';
      leadMid.frequency.value = 1550;
      leadMid.Q.value = 1.0;
      leadMid.gain.value = 3.5;

      this.leadDrive.connect(leadMid);
      leadMid.connect(this.leadCab);
      this.leadCab.connect(this.leadGain);
      this.leadGain.connect(leadPan);
      leadPan.connect(this.masterComp);

      // Rhythm bus (panned slightly left)
      const rhythmPan = this.ctx.createStereoPanner();
      rhythmPan.pan.value = -0.18;
      this.rhythmGain = this.ctx.createGain();
      this.rhythmGain.gain.value = this.mixGains.rhythm;

      this.rhythmDrive = this.ctx.createWaveShaper();
      this.rhythmDrive.oversample = '2x';
      this.rhythmCab = this.ctx.createBiquadFilter();
      this.rhythmCab.type = 'lowpass';
      this.rhythmCab.Q.value = 0.9;

      this.rhythmDrive.connect(this.rhythmCab);
      this.rhythmCab.connect(this.rhythmGain);
      this.rhythmGain.connect(rhythmPan);
      rhythmPan.connect(this.masterComp);

      // Short pick attack noise buffer (25ms)
      const len = Math.floor(this.ctx.sampleRate * 0.025);
      this.pickNoiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = this.pickNoiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.28));
      }

      this.applyToneSettings();
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private applyToneSettings(): void {
    if (!this.leadDrive || !this.rhythmDrive || !this.leadCab || !this.rhythmCab) return;
    if (this.tone === 'rock') {
      this.leadDrive.curve = makeDistortionCurve(4.6) as Float32Array<ArrayBuffer>;
      this.rhythmDrive.curve = makeDistortionCurve(3.4) as Float32Array<ArrayBuffer>;
      this.leadCab.frequency.value = 3400;
      this.rhythmCab.frequency.value = 2650;
    } else {
      this.leadDrive.curve = makeDistortionCurve(1.15) as Float32Array<ArrayBuffer>;
      this.rhythmDrive.curve = makeDistortionCurve(1.08) as Float32Array<ArrayBuffer>;
      this.leadCab.frequency.value = 4600;
      this.rhythmCab.frequency.value = 3900;
    }
  }

  public setTone(tone: GuitarTone): void {
    this.tone = tone;
    this.applyToneSettings();
  }

  public setMixGains(gains: MixGains): void {
    this.mixGains = gains;
    if (this.ctx && this.leadGain && this.rhythmGain) {
      const now = this.ctx.currentTime;
      this.leadGain.gain.setTargetAtTime(gains.lead, now, 0.02);
      this.rhythmGain.gain.setTargetAtTime(gains.rhythm, now, 0.02);
    }
  }

  public resetSchedule(): void {
    this.scheduledKeys.clear();
    this.lastSongTime = -1;
  }

  public previewNote(midi: number, track: 'lead' | 'rhythm' = 'lead', technique = ''): void {
    const ctx = this.ensureContext();
    this.triggerPluck(ctx, midi, ctx.currentTime + 0.005, 0.45, 0.9, track, technique);
  }

  private triggerPluck(
    ctx: AudioContext,
    midi: number,
    when: number,
    durationSec: number,
    velocity: number,
    track: 'lead' | 'rhythm',
    technique: string
  ): void {
    const bus = track === 'lead' ? this.leadDrive : this.rhythmDrive;
    if (!bus) return;

    const isPm = technique === 'pm';
    const freq = midiToHz(midi);
    const dur = isPm ? Math.min(0.18, Math.max(0.08, durationSec * 0.55)) : Math.min(2.2, Math.max(0.14, durationSec * 1.15));

    // Dual detuned electric guitar oscillators (saw + triangle blend -> rich magnetic pickup harmonics)
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc2.type = 'triangle';
    osc1.frequency.setValueAtTime(freq, when);
    osc2.frequency.setValueAtTime(freq * 1.0018, when);

    const oscMix = ctx.createGain();
    const osc2Gain = ctx.createGain();
    osc2Gain.gain.value = 0.65;

    // Dynamic string brightness filter (bright on pick attack, warms as string rings)
    const stringFilter = ctx.createBiquadFilter();
    stringFilter.type = 'lowpass';
    const peakCutoff = isPm ? 900 : Math.min(5800, freq * (this.tone === 'rock' ? 7.5 : 6.2));
    const tailCutoff = isPm ? 320 : Math.min(1800, freq * 2.6);
    stringFilter.frequency.setValueAtTime(peakCutoff, when);
    stringFilter.frequency.exponentialRampToValueAtTime(Math.max(180, tailCutoff), when + dur * 0.85);
    stringFilter.Q.value = track === 'lead' ? 1.4 : 0.8;

    // Amplitude envelope
    const env = ctx.createGain();
    const baseVol = (track === 'lead' ? 0.24 : 0.14) * Math.max(0.25, Math.min(1.0, velocity));
    env.gain.setValueAtTime(0.0001, when);
    env.gain.linearRampToValueAtTime(baseVol, when + 0.006);
    env.gain.exponentialRampToValueAtTime(Math.max(0.0005, baseVol * (isPm ? 0.04 : 0.28)), when + dur * 0.72);
    env.gain.exponentialRampToValueAtTime(0.0001, when + dur + 0.04);

    osc1.connect(oscMix);
    osc2.connect(osc2Gain);
    osc2Gain.connect(oscMix);
    oscMix.connect(stringFilter);
    stringFilter.connect(env);
    env.connect(bus);

    // Subtle pick click transient
    if (this.pickNoiseBuf) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.pickNoiseBuf;
      const nFilter = ctx.createBiquadFilter();
      nFilter.type = 'bandpass';
      nFilter.frequency.value = isPm ? 1100 : 2800;
      nFilter.Q.value = 1.1;
      const nGain = ctx.createGain();
      nGain.gain.value = baseVol * (isPm ? 0.48 : 0.32);
      noise.connect(nFilter);
      nFilter.connect(nGain);
      nGain.connect(bus);
      noise.start(when);
      noise.stop(when + 0.028);
    }

    osc1.start(when);
    osc2.start(when);
    osc1.stop(when + dur + 0.06);
    osc2.stop(when + dur + 0.06);
  }

  /**
   * Called every ~25ms while playing to schedule upcoming Lead & Rhythm TAB notes.
   */
  public scheduleWindow(score: SongScore, songTime: number, playbackRate: number, lookAheadSec = 0.11): void {
    if (this.mixGains.lead <= 0.005 && this.mixGains.rhythm <= 0.005) {
      this.lastSongTime = songTime;
      return;
    }

    const ctx = this.ensureContext();
    // Detect jumps / loop wrap-arounds
    if (this.lastSongTime >= 0 && (songTime < this.lastSongTime - 0.04 || songTime - this.lastSongTime > 0.45)) {
      this.scheduledKeys.clear();
    }
    this.lastSongTime = songTime;

    const windowEnd = songTime + lookAheadSec * playbackRate;
    const nowCtx = ctx.currentTime;

    for (const m of score.measures) {
      if (m.endTime < songTime - 0.05) continue;
      if (m.startTime > windowEnd + 0.05) break;

      const mDur = Math.max(0.1, m.endTime - m.startTime);
      const totalSteps = m.beats * 4;
      const stepDur = mDur / totalSteps;

      if (this.mixGains.lead > 0.005) {
        for (const n of m.lead) {
          const noteTime = m.startTime + n.step * stepDur;
          if (noteTime >= songTime - 0.02 && noteTime < windowEnd) {
            const key = `L:${m.index}:${n.id}`;
            if (!this.scheduledKeys.has(key)) {
              this.scheduledKeys.add(key);
              const dtReal = Math.max(0, (noteTime - songTime) / playbackRate);
              const durReal = (n.durationSteps * stepDur) / playbackRate;
              this.triggerPluck(ctx, n.midi, nowCtx + dtReal, durReal, n.velocity, 'lead', n.technique);
            }
          }
        }
      }

      if (this.mixGains.rhythm > 0.005) {
        for (const n of m.rhythm) {
          const noteTime = m.startTime + n.step * stepDur;
          if (noteTime >= songTime - 0.02 && noteTime < windowEnd) {
            const key = `R:${m.index}:${n.id}`;
            if (!this.scheduledKeys.has(key)) {
              this.scheduledKeys.add(key);
              const dtReal = Math.max(0, (noteTime - songTime) / playbackRate);
              const durReal = (n.durationSteps * stepDur) / playbackRate;
              // Slight micro-strum stagger (6ms per string) for realistic chords
              const strumOffset = (6 - n.string) * 0.005;
              this.triggerPluck(ctx, n.midi, nowCtx + dtReal + strumOffset, durReal, n.velocity, 'rhythm', n.technique);
            }
          }
        }
      }
    }

    // Keep scheduled set bounded
    if (this.scheduledKeys.size > 400) {
      this.scheduledKeys.clear();
    }
  }
}
