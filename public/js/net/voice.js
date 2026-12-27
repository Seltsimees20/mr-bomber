// Voice chat for everybody in a room.
//
// Voices travel in small packets next to the ones of the game (net/link.js), so
// they get through wherever the game does, over the relay too. A guest sends them
// to the host, and the host passes them on. Nothing is recorded or kept.
//
// 40 ms of sound are 640 samples of 4 bits each (IMA ADPCM): 8 KB a second while
// somebody speaks, nothing while nobody does, and every browser can do it.

const RATE = 16000;
export const SAMPLES = 640;
/** The first byte of a voice packet. The game has 1 and 2, see rollback.js. */
export const VOICE = 3;
const HEAD = 7;
export const PACKET = HEAD + SAMPLES / 2;

// --- 16 bits to 4 and back -------------------------------------------------------

const STEPS = [
  7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118,
  130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060,
  1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132,
  7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767,
];
const MOVES = [-1, -1, -1, -1, 2, 4, 6, 8];
const clamp = (x, low, high) => Math.min(high, Math.max(low, x));

/** What a 4-bit code means after `state`: { value, step }. */
function follow(state, code) {
  const size = STEPS[state.step];
  let change = size >> 3;
  if (code & 4) change += size;
  if (code & 2) change += size >> 1;
  if (code & 1) change += size >> 2;
  state.value = clamp(state.value + (code & 8 ? -change : change), -32768, 32767);
  state.step = clamp(state.step + MOVES[code & 7], 0, 88);
}

/** `state` goes on from one packet to the next. Each packet also holds it, so a lost one spoils nothing. */
export function pack(sound, number, state) {
  const v = new DataView(new ArrayBuffer(PACKET));
  v.setUint8(0, VOICE);
  v.setUint16(2, number & 0xffff);
  v.setInt16(4, state.value);
  v.setUint8(6, state.step);
  for (let i = 0; i < SAMPLES; i++) {
    const size = STEPS[state.step];
    const difference = Math.round(clamp(sound[i], -1, 1) * 32767) - state.value;
    const code = (difference < 0 ? 8 : 0) | Math.min(7, Math.floor((Math.abs(difference) * 4) / size));
    follow(state, code);
    const at = HEAD + (i >> 1);
    v.setUint8(at, i & 1 ? v.getUint8(at) | (code << 4) : code);
  }
  return v.buffer;
}

export function unpack(data) {
  const v = new DataView(data);
  const state = { value: v.getInt16(4), step: Math.min(88, v.getUint8(6)) };
  const sound = new Float32Array(SAMPLES);
  for (let i = 0; i < SAMPLES; i++) {
    follow(state, (v.getUint8(HEAD + (i >> 1)) >> (i & 1 ? 4 : 0)) & 15);
    sound[i] = state.value / 32768;
  }
  return { number: v.getUint16(2), sound };
}

// --- the part that runs in the browser's audio thread -------------------------------

/* eslint-disable no-undef */
function audioThread(RATE, SAMPLES) {
  /** From one sample rate to another, with a filter that keeps out what does not fit. */
  class Resampler {
    constructor(from, to) {
      const PHASES = 128;
      const cut = Math.min(1, to / from) * 0.94;
      const half = Math.ceil(10 / cut);
      this.every = from / to;
      this.size = half * 2;
      this.table = Array.from({ length: PHASES }, (_, p) => {
        const row = new Float32Array(this.size);
        let sum = 0;
        for (let i = 0; i < this.size; i++) {
          const x = i - half + 1 - p / PHASES;
          const wave = x === 0 ? 1 : Math.sin(Math.PI * cut * x) / (Math.PI * cut * x);
          row[i] = wave * Math.max(0, 0.5 + 0.5 * Math.cos((Math.PI * x) / half));
          sum += row[i];
        }
        return row.map((h) => h / sum);
      });
      this.past = new Float32Array(this.size * 2); // written twice, so that it can always be read in one go
      this.at = 0;
      this.due = 0;
    }

    /** Takes one sample, and calls `out` with every new one that is due. */
    feed(sample, out) {
      const { past, size } = this;
      past[this.at] = past[this.at + size] = sample;
      this.at = (this.at + 1) % size;
      while (this.due < 1) {
        const row = this.table[Math.floor(this.due * this.table.length)];
        let sum = 0;
        for (let i = 0; i < size; i++) sum += past[this.at + i] * row[i];
        out(sum);
        this.due += this.every;
      }
      this.due -= 1;
    }
  }

  /** From the microphone: 40 ms at a time. */
  registerProcessor('ear', class extends AudioWorkletProcessor {
    constructor() {
      super();
      this.resampler = new Resampler(sampleRate, RATE);
      this.sound = new Float32Array(SAMPLES);
      this.count = 0;
      this.keep = (sample) => {
        this.sound[this.count++] = sample;
        if (this.count < SAMPLES) return;
        this.port.postMessage(this.sound);
        this.count = 0;
      };
      this.port.onmessage = () => { this.isClosed = true; };
    }

    process([channels]) {
      if (channels.length === 0) return !this.isClosed;
      for (let i = 0; i < channels[0].length; i++) {
        let sum = 0;
        for (const channel of channels) sum += channel[i];
        this.resampler.feed(sum / channels.length, this.keep);
      }
      return !this.isClosed;
    }
  });

  // How much sound to have ready before starting: evens out packets that come late.
  const READY = 3;
  const MOST = 12;

  /** To the speakers: everybody who talks, mixed. */
  registerProcessor('mouth', class extends AudioWorkletProcessor {
    constructor() {
      super();
      this.people = new Map();
      this.port.onmessage = ({ data: { id, sound } }) => {
        if (!this.people.has(id)) {
          const person = { queue: [], at: 0, playing: false, waited: 0, last: 0, ready: [], resampler: new Resampler(RATE, sampleRate) };
          person.push = (sample) => person.ready.push(sample);
          this.people.set(id, person);
        }
        const { queue } = this.people.get(id);
        queue.push(sound);
        if (queue.length > MOST) queue.splice(0, queue.length - READY); // too far behind
      };
    }

    next(person) {
      while (person.ready.length === 0) {
        const [sound] = person.queue;
        if (sound) {
          person.last = sound[person.at++];
          if (person.at === SAMPLES) {
            person.queue.shift();
            person.at = 0;
          }
        } else {
          person.last *= 0.97; // the end, or a gap: no click
          if (Math.abs(person.last) < 0.0005) person.playing = false;
        }
        person.resampler.feed(person.last, person.push);
      }
      return person.ready.shift();
    }

    process(_, [[left, right]]) {
      for (const person of this.people.values()) {
        if (!person.playing) {
          if (person.queue.length === 0) continue;
          // The rest of something very short does not wait forever.
          person.waited += left.length / sampleRate;
          if (person.queue.length < READY && person.waited < 0.2) continue;
          person.playing = true;
        }
        person.waited = 0;
        for (let i = 0; i < left.length; i++) left[i] += this.next(person);
      }
      right?.set(left);
      return true;
    }
  });
}
/* eslint-enable no-undef */

// --- voice chat -----------------------------------------------------------------------

/** After the last loud moment, the microphone stays open this long: words have quiet ends. */
const HOLD = 12;
/** And it hears a little of what came before the first one. */
const BEFORE = 3;
const QUIETEST = 0.006;
/** Somebody counts as talking this long after their last packet. */
const TALKING = 250;
/** A short press of the key, on the way to a secret word, does not ask for the microphone. */
const PRESS = 250;

const MICROPHONE_ERRORS = {
  NotAllowedError: 'The browser does not let the game use the microphone. Allow it next to the address, then try again',
  NotFoundError: 'No microphone found',
};

export class Voice {
  /**
   * send(packet) takes what we say. say(text) shows a line to the player. `changed`: the
   * microphone went on or off.
   */
  constructor({ settings, send, say, changed }) {
    Object.assign(this, { settings, send, say, changed });
    this.context = null;
    this.stream = null; // of the microphone, once the browser has allowed it
    this.isOn = false; // the button
    this.isHeld = false; // the key
    this.heldSince = 0;
    this.active = false; // in a room where people may talk
    this.testing = false; // from the Sound panel, also without a room. Nobody hears it
    this.level = 0; // how loud the microphone is
    this.loudAt = -Infinity; // when it was last loud enough for the others to hear it
    this.choices = 0; // how often we have changed the microphone
    this.asking = false;
    this.muted = new Set(); // people we do not want to hear
    this.talked = new Map(); // key -> when their last packet came. '' is us
    this.numbers = new Map(); // speaker -> number of their last packet
    this.before = [];
    this.number = 0; // of our next packet. Never starts over: the others would take it for an old one
    this.reset();
  }

  reset() {
    this.level = 0;
    this.state = { value: 0, step: 0 };
    this.noise = 0.01;
    this.hold = 0;
  }

  /** In a room, and allowed to talk there? */
  setActive(active) {
    if (active === this.active) return;
    this.active = active;
    if (active) this.unlock();
    else this.stop();
  }

  stop() {
    this.isOn = false;
    this.isHeld = false;
    this.talked.clear();
    this.numbers.clear();
    if (!this.testing) {
      this.close();
      this.context?.suspend().catch(() => {});
    }
    this.changed();
  }

  /** Lets go of the microphone. */
  close() {
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.source?.disconnect();
    this.source = null;
    this.ear?.port.postMessage('close');
    this.ear?.disconnect();
    this.ear = null;
    this.before = [];
    this.reset();
  }

  /** Browsers allow sound only after a click or key press, so this is called on every one. */
  unlock() {
    if (!this.active && !this.testing) return;
    if (this.context) {
      if (this.context.state !== 'running') this.context.resume().catch(() => {});
      return;
    }
    const Context = window.AudioContext ?? window.webkitAudioContext;
    if (!Context || !window.AudioWorkletNode) return;
    // Its own, because the one of the game rests while its page is hidden.
    const context = new Context();
    this.context = context;
    this.loudness = context.createGain();
    // Several people at once, or somebody who shouts, must not crackle.
    const limiter = new DynamicsCompressorNode(context, { threshold: -10, knee: 6, ratio: 12, attack: 0.003, release: 0.15 });
    this.loudness.connect(limiter).connect(context.destination);
    this.applyVolume();
    const code = URL.createObjectURL(new Blob([`(${audioThread})(${RATE}, ${SAMPLES})`], { type: 'text/javascript' }));
    this.ready = context.audioWorklet.addModule(code).then(() => {
      this.mouth = new AudioWorkletNode(context, 'mouth', { numberOfInputs: 0, outputChannelCount: [2] });
      this.mouth.connect(this.loudness);
    });
    this.ready.catch((error) => console.warn('No voice chat in this browser', error));
    context.resume().catch(() => {});
  }

  applyVolume() {
    const { voices } = this.settings;
    if (this.loudness) this.loudness.gain.value = voices * voices * 2;
  }

  // --- our own voice ---

  async toggle() {
    if (this.isOn) {
      this.isOn = false;
      this.changed();
      return;
    }
    this.isOn = true;
    this.changed();
    if (!(await this.listen())) this.isOn = false;
    this.changed();
  }

  /** Every frame: is the key for talking down? */
  press(down, now) {
    if (!this.active) return;
    if (!down) {
      this.isHeld = false;
      this.heldSince = 0;
      return;
    }
    this.heldSince ||= now;
    if (this.stream) this.isHeld = true;
    else if (!this.asking && now - this.heldSince > PRESS) this.listen();
  }

  // --- which microphone ---

  /** All that are there: [{ id, name }]. null: the browser tells them only once we may listen. */
  async microphones() {
    const devices = await navigator.mediaDevices?.enumerateDevices?.().catch(() => []) ?? [];
    const inputs = devices.filter((d) => d.kind === 'audioinput');
    if (inputs.some((d) => !d.label)) return null;
    return inputs
      // Chrome has the one that the computer uses twice, the second time under these ids.
      .filter((d) => !['default', 'communications'].includes(d.deviceId))
      .map((d) => ({ id: d.deviceId, name: d.label.replace(/ \([0-9a-f]{4}:[0-9a-f]{4}\)$/, '') }));
  }

  /** '' is the one the computer uses. Changes at once if we are talking. */
  async choose({ id, name }) {
    this.settings.microphone = id;
    this.settings.microphoneName = name;
    this.settings.save();
    this.choices++;
    if (this.stream) {
      this.close();
      if (!(await this.listen())) {
        this.isOn = false;
        this.testing = false;
      }
    }
    this.changed();
  }

  /** Listens to show how loud it is, without sending anything. */
  async test(on) {
    if (on === this.testing) return;
    this.testing = on;
    if (on) {
      this.openedForTest = !this.stream;
      this.changed();
      if (!(await this.listen())) this.testing = false;
    }
    if (!this.testing && this.openedForTest && !this.isOn && !this.isHeld) {
      this.close();
      if (!this.active) this.context?.suspend().catch(() => {});
    }
    this.changed();
  }

  async open() {
    const get = (id) => navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, ...(id && { deviceId: { exact: id } }) },
    });
    const { settings } = this;
    if (!settings.microphone) return get();
    try {
      return await get(settings.microphone);
    } catch (error) {
      if (!['OverconstrainedError', 'NotFoundError'].includes(error.name)) throw error;
    }
    // Not there. Some browsers give new ids now and then, so look for the name.
    const stream = await get();
    const same = (await this.microphones())?.find((m) => m.name === settings.microphoneName);
    if (!same) {
      this.say(`${settings.microphoneName} is not connected. Using the default microphone`);
      return stream;
    }
    stream.getTracks().forEach((track) => track.stop());
    settings.microphone = same.id;
    settings.save();
    return get(same.id);
  }

  /** Asks for the microphone, if that has not happened yet. */
  async listen() {
    if (this.stream) return true;
    if (this.asking) return false;
    this.unlock();
    if (!navigator.mediaDevices?.getUserMedia || !this.context || !this.ready) {
      this.say('This browser has no voice chat here');
      return false;
    }
    this.asking = true;
    try {
      let stream;
      let choice;
      do { // again if another one was picked while the browser was busy with this one
        stream?.getTracks().forEach((track) => track.stop());
        choice = this.choices;
        stream = await this.open();
      } while (choice !== this.choices);
      await this.ready;
      if (!this.active && !this.testing) {
        stream.getTracks().forEach((track) => track.stop());
        return false;
      }
      this.stream = stream;
      const ear = new AudioWorkletNode(this.context, 'ear', { numberOfOutputs: 1 });
      this.ear = ear;
      ear.port.onmessage = ({ data }) => this.hear(data);
      this.source = this.context.createMediaStreamSource(stream);
      this.source.connect(ear);
      ear.connect(this.context.destination); // silent, but some browsers only run what leads somewhere
      stream.getAudioTracks()[0].addEventListener('ended', () => {
        if (this.stream !== stream) return;
        this.close();
        this.isOn = false;
        this.testing = false;
        this.say('The microphone is gone');
        this.changed();
      });
      return true;
    } catch (error) {
      this.say(MICROPHONE_ERRORS[error.name] ?? 'Could not switch on the microphone. Maybe another program is using it');
      return false;
    } finally {
      this.asking = false;
    }
  }

  /** 40 ms from the microphone. Sends them if we are talking. */
  hear(sound) {
    let sum = 0;
    for (const s of sound) sum += s * s;
    const level = Math.sqrt(sum / sound.length);
    // The noise of the room: follows quiet moments at once and loud ones very slowly.
    this.noise = level < this.noise ? level * 0.3 + this.noise * 0.7 : Math.min(0.05, this.noise * 1.004 + 0.00001);

    this.level = Math.max(level, this.level * 0.8);
    const isLoud = level > Math.max(QUIETEST, this.noise * 2.5);
    if (isLoud) this.loudAt = performance.now();

    if (this.isHeld) this.hold = 3;
    else if (!this.isOn) this.hold = Math.min(this.hold, 0);
    else if (isLoud) this.hold = HOLD;

    if (this.hold <= 0) {
      this.before.push(sound.slice());
      if (this.before.length > BEFORE) this.before.shift();
      return;
    }
    this.hold--;
    const all = this.isOn ? [...this.before, sound] : [sound];
    this.before = [];
    for (const part of all) this.send(pack(part, this.number++, this.state));
    this.talked.set('', performance.now());
  }

  // --- the others ---

  /** `speaker` is a number for the packets, `key` the person. */
  play(speaker, key, data) {
    if (data.byteLength !== PACKET || !this.active) return;
    this.talked.set(key, performance.now());
    if (this.muted.has(key)) return;
    const { number, sound } = unpack(data);
    const last = this.numbers.get(speaker);
    const step = last === undefined ? 1 : (number - last + 0x10000) & 0xffff;
    if (step === 0 || step > 0xff00) return; // twice, or out of order
    this.numbers.set(speaker, number);
    // One or two packets got lost in the middle: their time passes with what there is, only quieter.
    if (step <= 3) for (let i = 1; i < step; i++) this.mouth?.port.postMessage({ id: speaker, sound: sound.map((s) => s * 0.4) });
    this.mouth?.port.postMessage({ id: speaker, sound });
  }

  /** Somebody new has this number now. */
  forget(speaker) {
    this.numbers.delete(speaker);
  }

  setMuted(key, muted) {
    if (muted) this.muted.add(key);
    else this.muted.delete(key);
    this.changed();
  }

  /** '' asks about ourselves. */
  isTalking(key) {
    return performance.now() - (this.talked.get(key) ?? -Infinity) < TALKING;
  }
}
