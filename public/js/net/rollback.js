// A round played by several browsers at the same time.
//
// The rules give the same result everywhere for the same keys, so the browsers
// only send each other which keys are down. Nobody waits for that:
//
//  - `base` is the round up to the last frame whose keys are final for everybody.
//  - `view` is what you see: base plus a few frames in which the others are assumed
//    to keep pressing what they pressed last. Your own keys are in it at once.
//
// When the real keys arrive and differ from the assumption, `view` goes back to
// `base` and plays those few frames again, within the same moment.
//
// The host has the last word. A frame is final when everybody's keys for it have
// arrived, or when they are too late. So all screens agree, and one slow player
// does not slow the others down.

import { GameResult, Sound } from '../engine/constants.js';

/** Your keys count this many frames later: hides most of the rewinding. */
const DELAY = 2;
/** So many frames late, and the host goes on without those keys. */
const LATE = 18;
/** So far ahead of the last final frame, and a guest waits. */
const MAX_AHEAD = 45;
const CHECK_EVERY = 60;
/** A sound that moves by up to this many frames in a rewind is not played twice. */
const SAME_SOUND = 6;
const KEYS = { up: 1, down: 2, left: 4, right: 8, bomb: 16, remote: 32, jump: 64 };

/** What can happen to a round from outside. All browsers do it on the same frame. */
export const Command = {
  BlowUp: 1, Clear: 2, Apocalypse: 3, PowerUp: 4, God: 5, NoClip: 6, NoMonsters: 7, Leave: 8, Kangaroos: 9,
};

function run(terrain, [command, value]) {
  switch (command) {
    case Command.BlowUp: terrain.detonateAllWalls(true); break;
    case Command.Clear: terrain.detonateAllWalls(false); break;
    case Command.Apocalypse: terrain.startApocalypse(); break;
    case Command.PowerUp: terrain.giveAll(); break;
    case Command.Kangaroos: terrain.giveKangaroos(); break;
    case Command.God: terrain.cheats.god = value === 1; break;
    case Command.NoClip: terrain.cheats.noClip = value === 1; break;
    case Command.NoMonsters: terrain.monsters = []; break;
    case Command.Leave: terrain.players[value].kill(); break;
    default:
  }
}

/** Stands in for a player's keyboard: holds the keys of the frame that is being played. */
export class Hand {
  bits = 0;

  is(key) {
    return (this.bits & KEYS[key]) !== 0;
  }
}

export const readKeys = (controller) =>
  Object.keys(KEYS).reduce((bits, key) => bits | (controller.is(key) ? KEYS[key] : 0), 0);

/** A number that differs if two browsers do not have the same round. */
function checksum(state) {
  const text = JSON.stringify(state);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  return hash >>> 0;
}

const same = (a, b) => a.every((v, i) => v === b[i]);

class Session {
  /**
   * create(): { terrain, hands }, the same round every time; `hands` has a Hand for every
   * human player and null for bots. `mine`: [player, controller] of everybody at this computer.
   */
  constructor({ round, create, mine }) {
    this.round = round & 255;
    this.mine = mine;
    this.base = create();
    this.view = create();
    this.count = this.base.hands.length;
    this.done = 0; // frames the base has played
    this.frame = 0; // frames the view has played
    this.final = new Map(); // frame -> { keys, commands }, final for everybody
    this.known = Array.from({ length: this.count }, () => new Map()); // frame -> keys
    this.last = new Uint8Array(this.count); // the newest keys known of everybody
    this.used = new Map(); // frame -> the keys the view assumed
    this.dirty = false;
    this.heard = new Map(); // frame -> the sounds that were played for it
    this.sounds = 0; // to play now
    this.held = mine.map(() => 0); // keys pressed since the last frame, even if already released
    this.ticks = 0;
    this.over = false;
    this.rewinds = 0;
    for (const [player] of mine) for (let f = 1; f <= DELAY; f++) this.known[player].set(f, 0);
  }

  get terrain() {
    return this.view.terrain;
  }

  play({ terrain, hands }, keys, commands) {
    for (const command of commands) run(terrain, command);
    hands.forEach((hand, i) => { if (hand) hand.bits = keys[i]; });
    terrain.update();
    if (commands.some(([command]) => command === Command.Leave)) terrain.playSound(Sound.PlayerDie);
  }

  /** The commands of a frame that is not final yet. Only the host knows them in advance. */
  commandsOf() {
    return [];
  }

  keysOf(frame) {
    const final = this.final.get(frame);
    if (final) return final.keys;
    return this.last.map((last, player) => this.known[player].get(frame) ?? last);
  }

  feelMine() {
    this.mine.forEach(([, controller], i) => { this.held[i] |= readKeys(controller); });
  }

  /** My keys of the next frame. They are played DELAY frames later. */
  readMine() {
    this.mine.forEach(([player, controller], i) => {
      this.known[player].set(this.frame + 1 + DELAY, this.held[i]);
      this.last[player] = this.held[i];
      this.held[i] = 0;
    });
  }

  stepView() {
    const frame = this.frame + 1;
    const again = this.heard.has(frame);
    const keys = this.keysOf(frame);
    this.used.set(frame, keys);
    this.play(this.view, keys, this.final.get(frame)?.commands ?? this.commandsOf(frame));
    this.frame = frame;

    // A rewind can bring up something new, like a bomb somebody else placed a moment ago.
    let { sounds } = this.view.terrain;
    if (again) for (let f = frame - SAME_SOUND; f <= frame + SAME_SOUND; f++) sounds &= ~(this.heard.get(f) ?? 0);
    this.sounds |= sounds;
    this.heard.set(frame, (this.heard.get(frame) ?? 0) | sounds);
  }

  /** Plays the frames on `base` that have become final. */
  advance(limit = 60) {
    for (let i = 0; i < limit && !this.over; i++) {
      const frame = this.done + 1;
      const final = this.final.get(frame);
      if (!final) break;
      this.play(this.base, final.keys, final.commands);
      this.done = frame;
      const used = this.used.get(frame);
      if (!used || !same(used, final.keys) || (final.commands.length > 0 && !this.foresaw(frame))) this.dirty = true;
      this.used.delete(frame);
      for (const known of this.known) known.delete(frame);
      this.heard.delete(frame - SAME_SOUND);
      this.check(frame);
      if (this.base.terrain.result !== GameResult.None) this.over = true;
    }
  }

  foresaw() {
    return false;
  }

  /** Rewinds the view if something came out differently than it assumed. */
  mend() {
    if (this.frame < this.done) {
      this.frame = this.done;
      this.dirty = true;
    }
    if (!this.dirty) return;
    this.dirty = false;
    this.rewinds++;
    const sprites = [...this.view.terrain.sprites()];
    const before = sprites.map((s) => [s.x + s.slideX, s.y + s.slideY]);
    const until = this.frame;
    this.view.terrain.load(this.base.terrain.save());
    this.frame = this.done;
    while (this.frame < until) this.stepView();
    // Others do not jump to where they really are, they slide there. You are never moved.
    sprites.forEach((s, i) => {
      const dx = before[i][0] - s.x;
      const dy = before[i][1] - s.y;
      const mine = this.mine.some(([player]) => this.view.terrain.players[player] === s);
      const slide = !mine && Math.abs(dx) + Math.abs(dy) <= 40;
      s.slideX = slide ? dx : 0;
      s.slideY = slide ? dy : 0;
    });
  }

  settle() {
    for (const s of this.view.terrain.sprites()) {
      s.slideX = Math.abs(s.slideX) < 0.6 ? 0 : s.slideX * 0.8;
      s.slideY = Math.abs(s.slideY) < 0.6 ? 0 : s.slideY * 0.8;
    }
  }
}

// --- packets ----------------------------------------------------------------------
//
// Lost packets are not sent again. Every packet simply holds everything that the
// other side has not confirmed yet, so the next one makes up for it.

const FROM_HOST = 1;
const FROM_GUEST = 2;
const HOST_HEAD = 24;
const GUEST_HEAD = 11;
const MOST_FRAMES = 60;

export class HostSession extends Session {
  constructor(options) {
    super(options);
    this.guests = new Map(); // id -> { pipe, players, got, ack }
    this.planned = new Map(); // frame -> commands
    this.checks = [0, 0];
  }

  /** `players`: the numbers of the players at the guest's computer. None: a guest who watches. */
  addGuest(id, pipe, players) {
    // Somebody who comes in the middle starts from a `snapshot`.
    this.guests.set(id, { pipe, players, got: players.length > 0 ? DELAY : Infinity, ack: this.done });
    for (const player of players) for (let f = 1; f <= DELAY; f++) this.known[player].set(f, 0);
  }

  removeGuest(id) {
    const guest = this.guests.get(id);
    if (!guest) return;
    this.guests.delete(id);
    for (const player of guest.players) {
      this.last[player] = 0;
      this.known[player].clear();
      this.command(Command.Leave, player);
    }
  }

  command(command, value = 0) {
    const frame = this.frame + 1;
    this.planned.set(frame, [...(this.planned.get(frame) ?? []), [command, value]]);
  }

  commandsOf(frame) {
    return this.planned.get(frame) ?? [];
  }

  foresaw() {
    return true;
  }

  check(frame) {
    if (frame % CHECK_EVERY === 0) this.checks = [frame, checksum(this.base.terrain.save())];
  }

  receive(id, data) {
    const guest = this.guests.get(id);
    const v = new DataView(data);
    if (!guest || v.getUint8(0) !== FROM_GUEST || v.getUint8(1) !== this.round) return;
    guest.ack = Math.max(guest.ack, v.getUint32(2));
    const first = v.getUint32(6);
    const count = v.getUint8(10);
    const per = guest.players.length;
    for (let i = 0; i < count; i++) {
      const frame = first + i;
      if (frame <= guest.got) continue;
      guest.players.forEach((player, j) => {
        const keys = v.getUint8(GUEST_HEAD + i * per + j) & 127;
        this.last[player] = keys;
        if (frame <= this.done) return; // too late for that frame, but it is what they press now
        this.known[player].set(frame, keys);
        const used = this.used.get(frame);
        if (used && used[player] !== keys) this.dirty = true;
      });
      guest.got = frame;
    }
  }

  /** One frame. To be called 60 times a second. */
  tick() {
    this.sounds = 0;
    this.ticks++;
    if (!this.over) {
      this.feelMine();
      this.readMine();
      // Settle what can be settled.
      const slowest = Math.min(this.frame, ...[...this.guests.values()].map((g) => g.got));
      const until = Math.max(slowest, this.frame - LATE);
      for (let frame = this.done + 1; frame <= until; frame++) {
        this.final.set(frame, { keys: this.keysOf(frame), commands: this.commandsOf(frame) });
        this.planned.delete(frame);
      }
      this.advance();
      this.mend();
      if (!this.over) this.stepView();
      this.settle();
    }
    for (const guest of this.guests.values()) {
      if (this.ticks % (guest.pipe.viaRelay ? 3 : 2) === 0) guest.pipe.sendFast(this.packet(guest));
    }
    const oldest = Math.min(this.done, ...[...this.guests.values()].map((g) => g.ack));
    for (const frame of this.final.keys()) {
      if (frame > oldest) break;
      this.final.delete(frame);
    }
  }

  packet(guest) {
    const first = guest.ack + 1;
    const count = Math.max(0, Math.min(this.done - guest.ack, MOST_FRAMES));
    const commands = [];
    for (let i = 0; i < count; i++) for (const c of this.final.get(first + i).commands) commands.push([i, ...c]);
    const v = new DataView(new ArrayBuffer(HOST_HEAD + count * this.count + commands.length * 3));
    v.setUint8(0, FROM_HOST);
    v.setUint8(1, this.round);
    v.setUint32(2, this.frame);
    v.setUint32(6, first);
    v.setUint8(10, count);
    v.setUint32(11, guest.got === Infinity ? 0 : guest.got);
    v.setUint32(15, this.checks[0]);
    v.setUint32(19, this.checks[1]);
    v.setUint8(23, commands.length);
    let at = HOST_HEAD;
    for (let i = 0; i < count; i++) for (const keys of this.final.get(first + i).keys) v.setUint8(at++, keys);
    for (const command of commands) for (const byte of command) v.setUint8(at++, byte);
    return v.buffer;
  }

  /** For a guest whose round has come out differently. Should never be needed. */
  snapshot() {
    return { round: this.round, frame: this.done, state: this.base.terrain.save() };
  }
}

export class GuestSession extends Session {
  /** pipe: { sendFast, viaRelay, ping }; askForSnapshot(): see HostSession.snapshot */
  constructor(options) {
    super(options);
    this.pipe = options.pipe;
    this.askForSnapshot = options.askForSnapshot;
    this.now = options.now ?? (() => performance.now());
    this.ack = 0; // final keys have arrived up to this frame, without a gap
    this.hostGot = DELAY;
    this.leads = []; // how far the host is ahead of our clock, by the last packets
    this.checks = new Map();
    this.askedAt = -Infinity;
    this.waiting = false;
  }

  check(frame) {
    if (frame % CHECK_EVERY !== 0) return;
    this.checks.set(frame, checksum(this.base.terrain.save()));
    this.checks.delete(frame - CHECK_EVERY * 10);
  }

  receive(data) {
    const v = new DataView(data);
    if (v.getUint8(0) !== FROM_HOST || v.getUint8(1) !== this.round) return;
    const first = v.getUint32(6);
    const count = v.getUint8(10);
    const commandCount = v.getUint8(23);
    this.hostGot = Math.max(this.hostGot, v.getUint32(11));

    let at = HOST_HEAD + count * this.count;
    const commands = new Map();
    for (let i = 0; i < commandCount; i++, at += 3) {
      const frame = first + v.getUint8(at);
      commands.set(frame, [...(commands.get(frame) ?? []), [v.getUint8(at + 1), v.getUint8(at + 2)]]);
    }
    for (let i = 0; i < count; i++) {
      const frame = first + i;
      if (frame <= this.done || this.final.has(frame)) continue;
      const keys = new Uint8Array(data, HOST_HEAD + i * this.count, this.count).slice();
      this.final.set(frame, { keys, commands: commands.get(frame) ?? [] });
    }
    while (this.ack < this.done || this.final.has(this.ack + 1)) this.ack++;
    const newest = this.final.get(this.ack);
    if (newest) {
      newest.keys.forEach((keys, player) => {
        if (!this.mine.some(([m]) => m === player)) this.last[player] = keys;
      });
    }

    // Where the host is now: a late packet says less than a quick one, so the largest counts.
    const travel = ((this.pipe.ping ?? 60) / 2) * 0.06;
    this.leads.push(v.getUint32(2) + travel - this.now() * 0.06);
    if (this.leads.length > 90) this.leads.shift();

    const checked = this.checks.get(v.getUint32(15));
    if (checked !== undefined && checked !== v.getUint32(19) && this.now() - this.askedAt > 2000) {
      this.askedAt = this.now();
      console.warn('This round came out differently than at the host. Getting a fresh copy.');
      this.askForSnapshot();
    }
  }

  loadSnapshot({ round, frame, state }) {
    if (round !== this.round || frame < this.done) return;
    this.base.terrain.load(state);
    this.done = frame;
    this.ack = Math.max(this.ack, frame);
    this.checks.clear();
    this.dirty = true;
  }

  tick() {
    this.sounds = 0;
    this.ticks++;
    this.feelMine();
    this.advance();
    for (const frame of this.final.keys()) if (frame <= this.done) this.final.delete(frame);
    if (!this.over) {
      this.mend();
      // Keep pace with the host: a step more or less now and then.
      let steps = 1;
      if (this.leads.length > 0) {
        const behind = this.now() * 0.06 + Math.max(...this.leads) - this.frame;
        if (behind > 30) steps = 12;
        else if (behind > 2.5) steps = 2;
        else if (behind < -2.5) steps = 0;
      }
      this.waiting = this.frame - this.done > MAX_AHEAD;
      for (let i = 0; i < steps && this.frame - this.done <= MAX_AHEAD; i++) {
        this.feelMine();
        this.readMine();
        this.stepView();
      }
      this.settle();
    }
    if (this.ticks % (this.pipe.viaRelay ? 3 : 2) === 0) this.pipe.sendFast(this.packet());
  }

  packet() {
    const newest = this.over ? this.done : this.frame + DELAY;
    const first = Math.max(this.hostGot + 1, this.done + 1, newest - MOST_FRAMES + 1);
    const count = Math.max(0, newest - first + 1);
    const v = new DataView(new ArrayBuffer(GUEST_HEAD + count * this.mine.length));
    v.setUint8(0, FROM_GUEST);
    v.setUint8(1, this.round);
    v.setUint32(2, this.ack);
    v.setUint32(6, first);
    v.setUint8(10, count);
    let at = GUEST_HEAD;
    for (let i = 0; i < count; i++) {
      for (const [player] of this.mine) v.setUint8(at++, this.known[player].get(first + i) ?? this.last[player]);
    }
    return v.buffer;
  }
}
