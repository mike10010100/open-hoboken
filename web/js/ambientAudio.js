/**
 * Open Hoboken Phase 4: Generative Hoboken Ambient Soundscape (`AmbientAudio`)
 *
 * Lightweight zero-asset Web Audio API synthesizer offering 4 calm Hoboken moods
 * (Hudson Waterfront Dusk, Washington St Walk, Castle Point Observatory, Subterranean PATH Hum).
 * Starts muted by default and only initializes AudioContext on explicit user click.
 */

export const AUDIO_TRACKS = {
  waterfront: {
    label: 'Hudson Waterfront Dusk',
    chords: [
      [220.0, 277.18, 329.63, 415.3], // Amaj7
      [196.0, 246.94, 293.66, 369.99], // Gmaj7
      [174.61, 220.0, 261.63, 329.63], // Fmaj7
      [164.81, 196.0, 246.94, 293.66], // Em7
    ],
    tempoMs: 4200,
    wave: 'sine',
    breeze: true,
  },
  washington: {
    label: 'Washington St Walk',
    chords: [
      [261.63, 329.63, 392.0, 493.88], // Cmaj7
      [220.0, 261.63, 329.63, 392.0],  // Am7
      [174.61, 220.0, 261.63, 329.63], // Fmaj7
      [196.0, 246.94, 293.66, 349.23], // G7
    ],
    tempoMs: 2600,
    wave: 'triangle',
    breeze: false,
  },
  castle: {
    label: 'Castle Point Observatory',
    chords: [
      [293.66, 369.99, 440.0, 554.37], // Dmaj7
      [246.94, 293.66, 369.99, 440.0], // Bm7
      [196.0, 246.94, 293.66, 369.99], // Gmaj7
      [220.0, 277.18, 329.63, 440.0],  // A
    ],
    tempoMs: 4800,
    wave: 'sine',
    breeze: true,
  },
  subsurface: {
    label: 'Subterranean PATH Hum',
    chords: [
      [98.0, 146.83, 196.0, 293.66],   // G open fifth
      [87.31, 130.81, 174.61, 261.63], // F open fifth
      [82.41, 123.47, 164.81, 246.94], // E open fifth
      [110.0, 164.81, 220.0, 329.63],  // A open fifth
    ],
    tempoMs: 5400,
    wave: 'sine',
    breeze: false,
  },
};

export class AmbientAudio {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.breezeGain = null;
    this.playing = false;
    this.trackKey = 'waterfront';
    this.volume = 0.25;
    this.timer = null;
    this.step = 0;
  }

  _ensureCtx() {
    if (this.ctx) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.volume;
    this.masterGain.connect(this.ctx.destination);

    // Subtle low-passed Hudson river breeze noise
    const bufSize = this.ctx.sampleRate * 2;
    const buf = this.ctx.createBuffer(1, bufSize, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < bufSize; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 1.4;
    }
    const noise = this.ctx.createBufferSource();
    noise.buffer = buf;
    noise.loop = true;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 340;
    this.breezeGain = this.ctx.createGain();
    this.breezeGain.gain.value = 0;
    noise.connect(filter);
    filter.connect(this.breezeGain);
    this.breezeGain.connect(this.masterGain);
    noise.start();
  }

  _playChord() {
    if (!this.ctx || !this.playing) return;
    const tr = AUDIO_TRACKS[this.trackKey] || AUDIO_TRACKS.waterfront;
    const notes = tr.chords[this.step % tr.chords.length];
    this.step++;

    const now = this.ctx.currentTime;
    const dur = tr.tempoMs / 1000;
    if (this.breezeGain) {
      this.breezeGain.gain.setTargetAtTime(tr.breeze ? 0.14 : 0.02, now, 0.8);
    }

    notes.forEach((freq, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = tr.wave;
      osc.frequency.setValueAtTime(freq, now + idx * 0.12);

      const peak = 0.085 / Math.sqrt(notes.length);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.12);
      gain.gain.linearRampToValueAtTime(peak, now + idx * 0.12 + 0.55);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur + 0.9);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now + idx * 0.12);
      osc.stop(now + dur + 1.0);
    });
  }

  start() {
    this._ensureCtx();
    if (!this.ctx) return false;
    if (this.ctx.state === 'suspended') this.ctx.resume();
    this.playing = true;
    this._schedule();
    return true;
  }

  _schedule() {
    if (this.timer) clearInterval(this.timer);
    if (!this.playing) return;
    const tr = AUDIO_TRACKS[this.trackKey] || AUDIO_TRACKS.waterfront;
    this._playChord();
    this.timer = setInterval(() => this._playChord(), tr.tempoMs);
  }

  stop() {
    this.playing = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.breezeGain && this.ctx) {
      this.breezeGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.2);
    }
  }

  toggle() {
    if (this.playing) {
      this.stop();
      return false;
    }
    return this.start();
  }

  setTrack(key) {
    if (!AUDIO_TRACKS[key]) return;
    this.trackKey = key;
    if (this.playing) this._schedule();
  }

  setVolume(v) {
    this.volume = Math.max(0, Math.min(0.8, v));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.1);
    }
  }
}
