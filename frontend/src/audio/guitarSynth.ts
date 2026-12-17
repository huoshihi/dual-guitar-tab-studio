import { GuitarTone, MixPreset, SongScore, VolumeBalance } from '../types';

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function makeDistortionCurve(amount: number, asymmetry = 0.12): Float32Array {
  const n = 2048;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    if (amount <= 1.05) {
      curve[i] = x;
    } else {
      curve[i] = Math.tanh(x * amount) * (1 + asymmetry * x);
    }
  }
  return curve;
}

interface ToneProfile {
  leadDrive: number;
  rhythmDrive: number;
  asymmetry: number;
  leadCabFreq: number;
  rhythmCabFreq: number;
  hpFreq: number;
  midFreq: number;
  midGain: number;
  midQ: number;
  presenceFreq: number;
  presenceGain: number;
  delayWet: number;
  delayTime: number;
  delayFeedback: number;
  osc1Type: OscillatorType;
  osc2Type: OscillatorType;
  osc2Ratio: number;
  detuneRatio: number;
  brightMult: number;
  sustainMult: number;
  pickMix: number;
}

const TONE_PROFILES: Record<GuitarTone, ToneProfile> = {
  clean: {
    leadDrive: 1.05,
    rhythmDrive: 1.02,
    asymmetry: 0.04,
    leadCabFreq: 4900,
    rhythmCabFreq: 4300,
    hpFreq: 85,
    midFreq: 950,
    midGain: -1.0,
    midQ: 0.9,
    presenceFreq: 3400,
    presenceGain: 3.0,
    delayWet: 0.08,
    delayTime: 0.19,
    delayFeedback: 0.16,
    osc1Type: 'triangle',
    osc2Type: 'sawtooth',
    osc2Ratio: 0.32,
    detuneRatio: 1.0012,
    brightMult: 6.4,
    sustainMult: 1.25,
    pickMix: 0.28,
  },
  crunch: {
    leadDrive: 2.5,
    rhythmDrive: 2.0,
    asymmetry: 0.14,
    leadCabFreq: 3750,
    rhythmCabFreq: 3150,
    hpFreq: 95,
    midFreq: 1250,
    midGain: 3.2,
    midQ: 1.0,
    presenceFreq: 2800,
    presenceGain: 1.8,
    delayWet: 0.05,
    delayTime: 0.21,
    delayFeedback: 0.12,
    osc1Type: 'sawtooth',
    osc2Type: 'triangle',
    osc2Ratio: 0.6,
    detuneRatio: 1.0018,
    brightMult: 6.8,
    sustainMult: 1.15,
    pickMix: 0.34,
  },
  rock: {
    leadDrive: 4.9,
    rhythmDrive: 3.6,
    asymmetry: 0.15,
    leadCabFreq: 3450,
    rhythmCabFreq: 2700,
    hpFreq: 110,
    midFreq: 1650,
    midGain: 4.5,
    midQ: 1.1,
    presenceFreq: 3100,
    presenceGain: 2.4,
    delayWet: 0.06,
    delayTime: 0.23,
    delayFeedback: 0.15,
    osc1Type: 'sawtooth',
    osc2Type: 'triangle',
    osc2Ratio: 0.65,
    detuneRatio: 1.0022,
    brightMult: 7.6,
    sustainMult: 1.2,
    pickMix: 0.36,
  },
  metal: {
    leadDrive: 9.8,
    rhythmDrive: 8.4,
    asymmetry: 0.22,
    leadCabFreq: 3900,
    rhythmCabFreq: 3200,
    hpFreq: 90,
    midFreq: 760,
    midGain: -4.8,
    midQ: 1.1,
    presenceFreq: 3300,
    presenceGain: 5.2,
    delayWet: 0.04,
    delayTime: 0.18,
    delayFeedback: 0.12,
    osc1Type: 'sawtooth',
    osc2Type: 'square',
    osc2Ratio: 0.45,
    detuneRatio: 1.0032,
    brightMult: 9.0,
    sustainMult: 1.35,
    pickMix: 0.45,
  },
  lead_solo: {
    leadDrive: 6.4,
    rhythmDrive: 3.4,
    asymmetry: 0.16,
    leadCabFreq: 3200,
    rhythmCabFreq: 2650,
    hpFreq: 105,
    midFreq: 1450,
    midGain: 5.0,
    midQ: 1.2,
    presenceFreq: 2900,
    presenceGain: 2.8,
    delayWet: 0.26,
    delayTime: 0.27,
    delayFeedback: 0.34,
    osc1Type: 'sawtooth',
    osc2Type: 'triangle',
    osc2Ratio: 0.72,
    detuneRatio: 1.0028,
    brightMult: 7.4,
    sustainMult: 1.55,
    pickMix: 0.3,
  },
  acoustic: {
    leadDrive: 1.0,
    rhythmDrive: 1.0,
    asymmetry: 0.0,
    leadCabFreq: 5400,
    rhythmCabFreq: 4800,
    hpFreq: 75,
    midFreq: 230,
    midGain: 4.2,
    midQ: 1.2,
    presenceFreq: 2700,
    presenceGain: 3.2,
    delayWet: 0.04,
    delayTime: 0.14,
    delayFeedback: 0.1,
    osc1Type: 'triangle',
    osc2Type: 'sine',
    osc2Ratio: 0.55,
    detuneRatio: 1.0008,
    brightMult: 5.4,
    sustainMult: 1.15,
    pickMix: 0.42,
  },
};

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
 * Real-time Web Audio Electric Guitar Synthesizer + Amp/Cabinet/Delay Chain.
 * Plays Lead & Rhythm TAB notes tightly synced to the HTML5 <audio> clock (or virtual clock for MIDI/GP).
 */
export class DualGuitarSynth {
  private ctx: AudioContext | null = null;
  private masterComp: DynamicsCompressorNode | null = null;

  // Lead amp chain
  private leadGain: GainNode | null = null;
  private leadHp: BiquadFilterNode | null = null;
  private leadDrive: WaveShaperNode | null = null;
  private leadMid: BiquadFilterNode | null = null;
  private leadPresence: BiquadFilterNode | null = null;
  private leadCab: BiquadFilterNode | null = null;
  private leadDelay: DelayNode | null = null;
  private leadDelayFeedback: GainNode | null = null;
  private leadDelayWet: GainNode | null = null;

  // Rhythm amp chain
  private rhythmGain: GainNode | null = null;
  private rhythmHp: BiquadFilterNode | null = null;
  private rhythmDrive: WaveShaperNode | null = null;
  private rhythmMid: BiquadFilterNode | null = null;
  private rhythmCab: BiquadFilterNode | null = null;

  private pickNoiseBuf: AudioBuffer | null = null;
  private tone: GuitarTone = 'rock';
  private mixGains: MixGains = { orig: 0.72, lead: 0.82, rhythm: 0.7 };
  private scheduledKeys = new Set<string>();
  private lastSongTime = -1;

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      this.masterComp = this.ctx.createDynamicsCompressor();
      this.masterComp.threshold.value = -14;
      this.masterComp.knee.value = 18;
      this.masterComp.ratio.value = 4;
      this.masterComp.attack.value = 0.005;
      this.masterComp.release.value = 0.14;
      this.masterComp.connect(this.ctx.destination);

      // Lead amp bus (panned slightly right + stereo delay send)
      const leadPan = this.ctx.createStereoPanner();
      leadPan.pan.value = 0.18;
      this.leadGain = this.ctx.createGain();
      this.leadGain.gain.value = this.mixGains.lead;

      this.leadHp = this.ctx.createBiquadFilter();
      this.leadHp.type = 'highpass';

      this.leadDrive = this.ctx.createWaveShaper();
      this.leadDrive.oversample = '2x';

      this.leadMid = this.ctx.createBiquadFilter();
      this.leadMid.type = 'peaking';

      this.leadPresence = this.ctx.createBiquadFilter();
      this.leadPresence.type = 'peaking';
      this.leadPresence.Q.value = 0.9;

      this.leadCab = this.ctx.createBiquadFilter();
      this.leadCab.type = 'lowpass';
      this.leadCab.Q.value = 1.1;

      // Delay unit for spatial lead tones (Solo Delay, subtle sheen on Clean/Rock)
      this.leadDelay = this.ctx.createDelay(1.0);
      this.leadDelayFeedback = this.ctx.createGain();
      this.leadDelayWet = this.ctx.createGain();
      const delayTone = this.ctx.createBiquadFilter();
      delayTone.type = 'lowpass';
      delayTone.frequency.value = 2400;
      const delayPan = this.ctx.createStereoPanner();
      delayPan.pan.value = -0.25;

      this.leadHp.connect(this.leadDrive);
      this.leadDrive.connect(this.leadMid);
      this.leadMid.connect(this.leadPresence);
      this.leadPresence.connect(this.leadCab);

      // Dry path
      this.leadCab.connect(this.leadGain);
      this.leadGain.connect(leadPan);
      leadPan.connect(this.masterComp);

      // Wet delay send path
      this.leadCab.connect(this.leadDelay);
      this.leadDelay.connect(delayTone);
      delayTone.connect(this.leadDelayFeedback);
      this.leadDelayFeedback.connect(this.leadDelay);
      delayTone.connect(this.leadDelayWet);
      this.leadDelayWet.connect(delayPan);
      delayPan.connect(this.masterComp);

      // Rhythm amp bus (panned slightly left)
      const rhythmPan = this.ctx.createStereoPanner();
      rhythmPan.pan.value = -0.18;
      this.rhythmGain = this.ctx.createGain();
      this.rhythmGain.gain.value = this.mixGains.rhythm;

      this.rhythmHp = this.ctx.createBiquadFilter();
      this.rhythmHp.type = 'highpass';

      this.rhythmDrive = this.ctx.createWaveShaper();
      this.rhythmDrive.oversample = '2x';

      this.rhythmMid = this.ctx.createBiquadFilter();
      this.rhythmMid.type = 'peaking';

      this.rhythmCab = this.ctx.createBiquadFilter();
      this.rhythmCab.type = 'lowpass';
      this.rhythmCab.Q.value = 0.9;

      this.rhythmHp.connect(this.rhythmDrive);
      this.rhythmDrive.connect(this.rhythmMid);
      this.rhythmMid.connect(this.rhythmCab);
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
    if (
      !this.ctx ||
      !this.leadDrive ||
      !this.rhythmDrive ||
      !this.leadCab ||
      !this.rhythmCab ||
      !this.leadHp ||
      !this.rhythmHp ||
      !this.leadMid ||
      !this.rhythmMid ||
      !this.leadPresence ||
      !this.leadDelay ||
      !this.leadDelayFeedback ||
      !this.leadDelayWet
    ) {
      return;
    }

    const p = TONE_PROFILES[this.tone] || TONE_PROFILES.rock;
    const now = this.ctx.currentTime;

    this.leadHp.frequency.setTargetAtTime(p.hpFreq, now, 0.02);
    this.rhythmHp.frequency.setTargetAtTime(p.hpFreq, now, 0.02);

    this.leadDrive.curve = makeDistortionCurve(p.leadDrive, p.asymmetry) as Float32Array<ArrayBuffer>;
    this.rhythmDrive.curve = makeDistortionCurve(p.rhythmDrive, p.asymmetry) as Float32Array<ArrayBuffer>;

    this.leadMid.frequency.setTargetAtTime(p.midFreq, now, 0.02);
    this.leadMid.gain.setTargetAtTime(p.midGain, now, 0.02);
    this.leadMid.Q.setTargetAtTime(p.midQ, now, 0.02);

    this.rhythmMid.frequency.setTargetAtTime(p.midFreq, now, 0.02);
    this.rhythmMid.gain.setTargetAtTime(p.midGain * 0.75, now, 0.02);
    this.rhythmMid.Q.setTargetAtTime(p.midQ, now, 0.02);

    this.leadPresence.frequency.setTargetAtTime(p.presenceFreq, now, 0.02);
    this.leadPresence.gain.setTargetAtTime(p.presenceGain, now, 0.02);

    this.leadCab.frequency.setTargetAtTime(p.leadCabFreq, now, 0.02);
    this.rhythmCab.frequency.setTargetAtTime(p.rhythmCabFreq, now, 0.02);

    this.leadDelay.delayTime.setTargetAtTime(p.delayTime, now, 0.03);
    this.leadDelayFeedback.gain.setTargetAtTime(p.delayFeedback, now, 0.02);
    this.leadDelayWet.gain.setTargetAtTime(p.delayWet * Math.max(0.25, this.mixGains.lead), now, 0.02);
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
      if (this.leadDelayWet) {
        const p = TONE_PROFILES[this.tone] || TONE_PROFILES.rock;
        this.leadDelayWet.gain.setTargetAtTime(p.delayWet * gains.lead, now, 0.02);
      }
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

  /** Play a short signature Em rock arpeggio/chord riff so the user can audition the selected tone immediately. */
  public previewToneRiff(): void {
    const ctx = this.ensureContext();
    const now = ctx.currentTime + 0.02;
    // Quick 4-note guitar phrase (E4 -> B4 -> D5 -> E5) + low E5 power chord
    const riff = [
      { midi: 64, t: 0.0, dur: 0.28, track: 'lead' as const },
      { midi: 71, t: 0.13, dur: 0.28, track: 'lead' as const },
      { midi: 74, t: 0.26, dur: 0.28, track: 'lead' as const },
      { midi: 76, t: 0.39, dur: 0.65, track: 'lead' as const },
      { midi: 40, t: 0.0, dur: 0.75, track: 'rhythm' as const },
      { midi: 47, t: 0.01, dur: 0.75, track: 'rhythm' as const },
      { midi: 52, t: 0.02, dur: 0.75, track: 'rhythm' as const },
    ];
    for (const r of riff) {
      this.triggerPluck(ctx, r.midi, now + r.t, r.dur, 0.88, r.track, '');
    }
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
    const bus = track === 'lead' ? this.leadHp : this.rhythmHp;
    if (!bus) return;

    const p = TONE_PROFILES[this.tone] || TONE_PROFILES.rock;
    const isPm = technique === 'pm';
    const freq = midiToHz(midi);
    const dur = isPm
      ? Math.min(0.18, Math.max(0.08, durationSec * 0.52))
      : Math.min(2.5, Math.max(0.14, durationSec * p.sustainMult));

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    osc1.type = p.osc1Type;
    osc2.type = p.osc2Type;
    osc1.frequency.setValueAtTime(freq, when);
    osc2.frequency.setValueAtTime(freq * p.detuneRatio, when);

    const oscMix = ctx.createGain();
    const osc2Gain = ctx.createGain();
    osc2Gain.gain.value = p.osc2Ratio;

    const stringFilter = ctx.createBiquadFilter();
    stringFilter.type = 'lowpass';
    const peakCutoff = isPm ? 920 : Math.min(6200, freq * p.brightMult);
    const tailCutoff = isPm ? 320 : Math.min(2100, freq * 2.7);
    stringFilter.frequency.setValueAtTime(peakCutoff, when);
    stringFilter.frequency.exponentialRampToValueAtTime(Math.max(180, tailCutoff), when + dur * 0.85);
    stringFilter.Q.value = track === 'lead' ? 1.4 : 0.85;

    const env = ctx.createGain();
    const driveGainComp = this.tone === 'metal' ? 0.76 : this.tone === 'clean' || this.tone === 'acoustic' ? 1.12 : 1.0;
    const baseVol = (track === 'lead' ? 0.24 : 0.14) * driveGainComp * Math.max(0.25, Math.min(1.0, velocity));
    env.gain.setValueAtTime(0.0001, when);
    env.gain.linearRampToValueAtTime(baseVol, when + 0.005);
    env.gain.exponentialRampToValueAtTime(Math.max(0.0005, baseVol * (isPm ? 0.04 : 0.3)), when + dur * 0.72);
    env.gain.exponentialRampToValueAtTime(0.0001, when + dur + 0.05);

    osc1.connect(oscMix);
    osc2.connect(osc2Gain);
    osc2Gain.connect(oscMix);
    oscMix.connect(stringFilter);
    stringFilter.connect(env);
    env.connect(bus);

    if (this.pickNoiseBuf) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.pickNoiseBuf;
      const nFilter = ctx.createBiquadFilter();
      nFilter.type = 'bandpass';
      nFilter.frequency.value = isPm ? 1050 : this.tone === 'acoustic' ? 3200 : 2700;
      nFilter.Q.value = 1.1;
      const nGain = ctx.createGain();
      nGain.gain.value = baseVol * (isPm ? p.pickMix * 1.3 : p.pickMix);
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
              const strumOffset = (6 - n.string) * 0.005;
              this.triggerPluck(ctx, n.midi, nowCtx + dtReal + strumOffset, durReal, n.velocity, 'rhythm', n.technique);
            }
          }
        }
      }
    }

    if (this.scheduledKeys.size > 400) {
      this.scheduledKeys.clear();
    }
  }
}
