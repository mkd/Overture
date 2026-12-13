const SOUND_KEY = 'overture_sound_v1';

let sharedCtx: AudioContext | null = null;
let noiseBuffer: AudioBuffer | null = null;

export function isSoundEnabled(): boolean {
  try {
    return localStorage.getItem(SOUND_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setSoundEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(SOUND_KEY, enabled ? 'on' : 'off');
  } catch {
    // ignore storage errors
  }
}

function getAudioContext(): AudioContext | null {
  try {
    if (typeof window === 'undefined') return null;
    if (!sharedCtx) {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      sharedCtx = new Ctor();
    }
    if (sharedCtx.state === 'suspended') {
      void sharedCtx.resume().catch(() => {});
    }
    return sharedCtx;
  } catch {
    return null;
  }
}

function getNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (noiseBuffer && noiseBuffer.sampleRate === ctx.sampleRate) {
    return noiseBuffer;
  }
  const length = Math.floor(ctx.sampleRate * 0.08);
  const buf = ctx.createBuffer(1, length, ctx.sampleRate);
  const channel = buf.getChannelData(0);
  for (let i = 0; i < length; i++) {
    channel[i] = (Math.random() * 2 - 1) * Math.exp(-i / (length * 0.25));
  }
  noiseBuffer = buf;
  return buf;
}

function playWoodTap(ctx: AudioContext, delaySec = 0, cutoffHz = 950, baseFreq = 185, gainLevel = 0.14): void {
  const now = ctx.currentTime + delaySec;

  // Damped wooden body thud
  const osc = ctx.createOscillator();
  const oscGain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(baseFreq, now);
  osc.frequency.exponentialRampToValueAtTime(Math.max(55, baseFreq * 0.45), now + 0.045);

  oscGain.gain.setValueAtTime(gainLevel, now);
  oscGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);
  osc.connect(oscGain);
  oscGain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.06);

  // Subtle short board surface transient
  const noise = ctx.createBufferSource();
  noise.buffer = getNoiseBuffer(ctx);
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(cutoffHz, now);
  const nGain = ctx.createGain();
  nGain.gain.setValueAtTime(gainLevel * 0.55, now);
  nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.04);

  noise.connect(filter);
  filter.connect(nGain);
  nGain.connect(ctx.destination);
  noise.start(now);
  noise.stop(now + 0.05);
}

function playTone(
  ctx: AudioContext,
  freq: number,
  delaySec: number,
  durationSec: number,
  gainLevel: number,
  type: OscillatorType = 'sine'
): void {
  const now = ctx.currentTime + delaySec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(gainLevel, now + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + durationSec + 0.02);
}

export function playMoveSound(san?: string): void {
  if (!isSoundEnabled()) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const isCapture = Boolean(san && san.includes('x'));
    const isCheck = Boolean(san && (san.includes('+') || san.includes('#')));

    if (isCapture) {
      playWoodTap(ctx, 0, 1250, 165, 0.16);
      playWoodTap(ctx, 0.024, 900, 130, 0.11);
    } else {
      playWoodTap(ctx, 0, 920, 190, 0.13);
    }

    if (isCheck) {
      playTone(ctx, 680, 0.02, 0.12, 0.045, 'triangle');
    }
  } catch {
    // ignore audio failure
  }
}

export function playNavTickSound(): void {
  if (!isSoundEnabled()) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    playWoodTap(ctx, 0, 760, 210, 0.075);
  } catch {
    // ignore audio failure
  }
}

export function playErrorSound(): void {
  if (!isSoundEnabled()) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    playTone(ctx, 165, 0, 0.075, 0.07, 'triangle');
    playTone(ctx, 128, 0.06, 0.095, 0.065, 'triangle');
  } catch {
    // ignore
  }
}

export function playLineCompleteSound(): void {
  if (!isSoundEnabled()) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    playTone(ctx, 523.25, 0.02, 0.18, 0.055, 'sine');
    playTone(ctx, 783.99, 0.09, 0.24, 0.06, 'sine');
  } catch {
    // ignore
  }
}

export function playSessionCompleteSound(): void {
  if (!isSoundEnabled()) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    playTone(ctx, 523.25, 0.02, 0.24, 0.055, 'sine');
    playTone(ctx, 659.25, 0.11, 0.26, 0.055, 'sine');
    playTone(ctx, 783.99, 0.2, 0.36, 0.065, 'sine');
  } catch {
    // ignore
  }
}
