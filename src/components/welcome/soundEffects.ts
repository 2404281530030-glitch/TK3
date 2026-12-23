// Synthesizes the crystalline chime, cyan burst whoosh,
// rising sparkle arpeggio, and warm final chord using Web Audio API.

interface WindowWithWebkitAudio extends Window {
  webkitAudioContext?: typeof AudioContext;
}

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const win = window as WindowWithWebkitAudio;
  const AudioCtx = window.AudioContext ?? win.webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new AudioCtx();
  }
  if (sharedAudioCtx.state === "suspended") {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

function playBellTone(
  ctx: AudioContext,
  freq: number,
  startTime: number,
  duration: number,
  volume = 0.08,
  type: OscillatorType = "sine",
): void {
  const osc = ctx.createOscillator();
  const harmonic = ctx.createOscillator();
  const gain = ctx.createGain();
  const harmonicGain = ctx.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(freq, startTime);

  harmonic.type = "triangle";
  harmonic.frequency.setValueAtTime(freq * 2, startTime);

  gain.gain.setValueAtTime(0.0001, startTime);
  gain.gain.exponentialRampToValueAtTime(volume, startTime + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

  harmonicGain.gain.setValueAtTime(0.0001, startTime);
  harmonicGain.gain.exponentialRampToValueAtTime(volume * 0.25, startTime + 0.015);
  harmonicGain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration * 0.65);

  osc.connect(gain);
  harmonic.connect(harmonicGain);
  gain.connect(ctx.destination);
  harmonicGain.connect(ctx.destination);

  osc.start(startTime);
  harmonic.start(startTime);
  osc.stop(startTime + duration + 0.05);
  harmonic.stop(startTime + duration + 0.05);
}

function playWhoosh(
  ctx: AudioContext,
  startTime: number,
  duration: number,
  startFreq: number,
  endFreq: number,
  volume = 0.09,
): void {
  const bufferSize = Math.max(1, Math.floor(ctx.sampleRate * duration));
  const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < bufferSize; i += 1) {
    data[i] = Math.random() * 2 - 1;
  }

  const noise = ctx.createBufferSource();
  noise.buffer = buffer;

  const filter = ctx.createBiquadFilter();
  filter.type = "bandpass";
  filter.Q.setValueAtTime(2.6, startTime);
  filter.frequency.setValueAtTime(startFreq, startTime);
  filter.frequency.exponentialRampToValueAtTime(endFreq, startTime + duration);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, startTime);
  gain.gain.exponentialRampToValueAtTime(volume, startTime + duration * 0.25);
  gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

  noise.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);

  noise.start(startTime);
  noise.stop(startTime + duration + 0.05);
}

export function playOpeningSequenceAudio(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;

    // 1. Crisp button spark click + cyan burst whoosh (0.0s - 0.9s)
    playBellTone(ctx, 1318.5, now, 0.35, 0.08);
    playBellTone(ctx, 1975.5, now + 0.04, 0.45, 0.05);
    playWhoosh(ctx, now + 0.02, 0.85, 320, 2600, 0.11);

    // 2. Envelope lift & rising crystalline card shimmer (0.95s - 2.2s)
    playWhoosh(ctx, now + 0.9, 1.15, 220, 1450, 0.07);
    const riseNotes = [523.25, 659.25, 783.99, 987.77, 1174.66, 1318.51];
    riseNotes.forEach((freq, idx) => {
      playBellTone(ctx, freq, now + 1.05 + idx * 0.13, 0.85, 0.045);
    });

    // 3. 360-degree spin crystalline chime accent (2.15s)
    playWhoosh(ctx, now + 2.05, 0.65, 500, 2200, 0.06);
    playBellTone(ctx, 1567.98, now + 2.2, 1.1, 0.06);

    // 4. Warm ethereal final chord + twinkling harp bells (2.65s - 4.8s)
    const chord = [261.63, 329.63, 392.0, 493.88, 587.33];
    chord.forEach((freq) => {
      playBellTone(ctx, freq, now + 2.65, 2.5, 0.032, "sine");
    });

    const finaleChimes = [1046.5, 1318.51, 1567.98, 2093.0];
    finaleChimes.forEach((freq, idx) => {
      playBellTone(ctx, freq, now + 2.75 + idx * 0.16, 1.25, 0.04);
    });
  } catch {
    // Ignore audio errors if blocked by browser policy
  }
}

export function playEnterDashboardAudio(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    playBellTone(ctx, 783.99, now, 0.45, 0.06);
    playBellTone(ctx, 1046.5, now + 0.06, 0.65, 0.07);
    playBellTone(ctx, 1567.98, now + 0.12, 0.85, 0.05);
  } catch {
    // Ignore audio errors
  }
}
