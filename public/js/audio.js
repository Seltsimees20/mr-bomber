// Sound effects and music. Browsers keep a page silent until the first click or
// key press; `unlock` is called on that.

import { Sound } from './engine/constants.js';

const EFFECTS = {
  [Sound.Bang]: 'bang',
  [Sound.PoseBomb]: 'posebomb',
  [Sound.Sac]: 'sac',
  [Sound.Pick]: 'pick',
  [Sound.PlayerDie]: 'player_die',
  [Sound.Oioi]: 'oioi',
  [Sound.Ai]: 'ai',
  [Sound.Addplayer]: 'addplayer',
  [Sound.Victory]: 'victory',
  [Sound.Draw]: 'draw',
  [Sound.Clock]: 'clock',
  [Sound.Skull]: 'skull',
  [Sound.Kangaroo]: 'kangaroo',
};
const NAMES = [...Object.values(EFFECTS), 'addbot'];

export const SONGS = ['anar11', 'chipmunk', 'chiptune', 'deadfeel', 'drop', 'external', 'matkamie', 'unreeeal'];

export class Audio {
  constructor(settings) {
    this.settings = settings;
    this.context = null;
    this.files = Object.fromEntries(NAMES.map((name) => [name, null]));
    this.buffers = {};
    this.song = null;
    this.element = null;
    this.songUrls = new Map();
  }

  /** Downloads the effects. They are decoded once sound is allowed. */
  load() {
    return Promise.all(NAMES.map(async (name) => {
      try {
        const response = await fetch(`sound/${name}.wav`);
        if (response.ok) this.files[name] = await response.arrayBuffer();
        if (this.context) await this.decode(name);
      } catch {
        // The game is playable without this sound.
      }
    }));
  }

  async decode(name) {
    const file = this.files[name];
    if (!file) return;
    this.files[name] = null;
    this.buffers[name] = await this.context.decodeAudioData(file);
  }

  unlock() {
    if (this.context) {
      if (this.context.state !== 'running') this.context.resume().catch(() => {});
      if (this.element?.paused && this.audible) this.element.play().catch(() => {});
      return;
    }
    const Context = window.AudioContext ?? window.webkitAudioContext;
    if (!Context) return;
    this.context = new Context();
    this.effectsGain = this.context.createGain();
    this.effectsGain.connect(this.context.destination);
    this.musicGain = this.context.createGain();
    this.musicGain.connect(this.context.destination);
    this.element = document.createElement('audio');
    this.element.loop = true;
    this.context.createMediaElementSource(this.element).connect(this.musicGain);
    this.applyVolume();
    for (const name of NAMES) this.decode(name).catch(() => {});
    this.context.resume().catch(() => {});
    this.startSong();
  }

  get audible() {
    return !this.settings.muted && this.settings.music > 0;
  }

  applyVolume() {
    if (!this.context) return;
    const { muted, music, effects } = this.settings;
    // Squared: the steps of the slider then sound even.
    this.musicGain.gain.value = muted ? 0 : music * music * 0.8;
    this.effectsGain.gain.value = muted ? 0 : effects * effects;
    if (!this.audible) this.element.pause();
    else if (this.element.src && this.element.paused) this.element.play().catch(() => {});
    else if (!this.element.src) this.startSong();
  }

  play(name) {
    const buffer = this.buffers[name];
    if (!buffer || this.context.state !== 'running') return;
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.effectsGain);
    source.start();
  }

  /** `sounds`: the bit flags a round collected during one frame. */
  playAll(sounds) {
    if (sounds === 0) return;
    for (const flag of Object.keys(EFFECTS)) if (sounds & flag) this.play(EFFECTS[flag]);
  }

  setSong(index) {
    this.song = SONGS[index];
    this.startSong();
  }

  async startSong() {
    const { song, element } = this;
    if (!song || !element || !this.audible) return;
    let url = this.songUrls.get(song);
    if (!url) {
      try {
        // As a whole file, so the offline copy can serve it too.
        const response = await fetch(`music/${song}.mp3`);
        if (!response.ok) return;
        url = URL.createObjectURL(new Blob([await response.arrayBuffer()], { type: 'audio/mpeg' }));
        this.songUrls.set(song, url);
      } catch {
        return;
      }
    }
    if (this.song !== song || !this.audible) return; // changed while loading
    if (element.dataset.song !== song) {
      element.dataset.song = song;
      element.src = url;
    }
    element.play().catch(() => {});
  }

  suspend(hidden) {
    if (!this.context) return;
    if (hidden) this.context.suspend().catch(() => {});
    else this.context.resume().catch(() => {});
    if (hidden) this.element.pause();
    else if (this.audible && this.element.src) this.element.play().catch(() => {});
  }
}
