// Online play: the same round on several computers, over a bad network.

import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { Bot } from '../public/js/engine/bot.js';
import { GameResult } from '../public/js/engine/constants.js';
import { Human } from '../public/js/engine/player.js';
import { Random } from '../public/js/engine/random.js';
import { Terrain } from '../public/js/engine/terrain.js';
import { Link } from '../public/js/net/link.js';
import { PACKET, SAMPLES, VOICE, pack, unpack } from '../public/js/net/voice.js';
import { Online } from '../public/js/online.js';
import { Command, GuestSession, Hand, HostSession } from '../public/js/net/rollback.js';

/** A round with players 0 to humans-1 and then bots. */
function makeRound({ level, seed, humans, bots }) {
  const terrain = new Terrain(level, { random: new Random(seed), cheats: { god: false, noClip: false }, kangaroos: true });
  const hands = [];
  for (let i = 0; i < humans + bots; i++) {
    const hand = i < humans ? new Hand() : null;
    hands.push(hand);
    terrain.addPlayer(hand ? new Human(terrain, i, i, hand) : new Bot(terrain, i, i));
  }
  terrain.addMonsters();
  return { terrain, hands };
}

/** Somebody who presses keys at random, a few frames each. */
function fingers(random) {
  let down = '';
  let left = 0;
  return {
    is: (key) => key === down || (key === 'remote' && down === 'bomb') || (key === 'jump' && down === 'right'),
    next: () => {
      if (left-- > 0) return;
      down = ['up', 'down', 'left', 'right', 'bomb', 'jump', ''][random.next(7)];
      left = random.next(20);
    },
  };
}

/** Packets take `delay` to `delay + jitter` ms, and some never arrive. */
function network(random) {
  const underway = [];
  return {
    send: (now, { delay, jitter, loss }, arrive) => {
      if (random.next(1000) < loss * 1000) return;
      underway.push([now + delay + random.next(jitter + 1), arrive]);
    },
    deliver: (now) => {
      for (let i = 0; i < underway.length; i++) {
        if (underway[i][0] > now) continue;
        underway.splice(i, 1)[0][1]();
        i--;
      }
    },
  };
}

function play({ seed, level, line, guests = 3, bots = 2, frames = 1500, events = () => {} }) {
  const random = new Random(seed);
  const net = network(random);
  const humans = guests + 1;
  const create = () => makeRound({ level, seed, humans, bots });
  let now = 0;
  const people = Array.from({ length: humans }, () => fingers(random));
  const record = [];
  const host = new HostSession({ round: 1, create, mine: [[0, people[0]]] });
  const settle = host.play;
  host.play = function (side, keys, commands) {
    settle.call(this, side, keys, commands);
    if (side === this.base) record.push([[...keys], commands]);
  };
  const others = [];
  for (let i = 1; i < humans; i++) {
    const guest = new GuestSession({
      round: 1,
      create,
      mine: [[i, people[i]]],
      now: () => now + i * 1000, // everybody's clock says something else
      pipe: { ping: line.delay * 2 + line.jitter, sendFast: (data) => net.send(now, line, () => host.receive(i, data)) },
      askForSnapshot: () => {
        guest.asked = true;
        const copy = JSON.parse(JSON.stringify(host.snapshot()));
        net.send(now, { ...line, loss: 0 }, () => guest.loadSnapshot(copy));
      },
    });
    host.addGuest(i, { sendFast: (data) => net.send(now, line, () => guest.receive(data)) }, [i]);
    others.push(guest);
  }
  for (let frame = 0; frame < frames; frame++) {
    now += 1000 / 60;
    net.deliver(now);
    for (const p of people) p.next();
    events(frame, host, others);
    host.tick();
    for (const guest of others) guest.tick();
  }
  // Let the last packets arrive.
  for (let i = 0; i < 200; i++) {
    now += 1000 / 60;
    net.deliver(now);
    host.tick();
    for (const guest of others) guest.tick();
  }
  return { host, others, record, create };
}

const LINES = {
  home: { delay: 4, jitter: 4, loss: 0, levels: [0, 5] },
  country: { delay: 35, jitter: 20, loss: 0.02, levels: [0, 1, 2, 3, 4, 5, 6, 7] },
  bad: { delay: 120, jitter: 120, loss: 0.15, levels: [3, 6, 7] },
};

// People who press keys at random do not live long, so nobody can die at first.
const longer = (frame, host) => {
  if (frame === 10) host.command(Command.God, 1);
  if (frame === 900) host.command(Command.God, 0);
};

for (const [name, line] of Object.entries(LINES)) {
  test(`everybody sees the same round (${name})`, () => {
    for (const level of line.levels) {
      const { host, others, record, create } = play({ seed: 50 + level, level, line, events: longer });
      assert.ok(record.length > 900);
      // The host's round is what the rules make of the final keys.
      const straight = create();
      for (const [keys, commands] of record) host.play(straight, keys, commands);
      assert.deepEqual(host.base.terrain.save(), straight.terrain.save());
      for (const guest of others) {
        assert.ok(!guest.asked, 'a round came out differently');
        assert.ok(host.done - guest.done < 40, `guest is at ${guest.done}, host at ${host.done}`);
      }
    }
  });
}

test('commands, a guest who leaves, and one who comes in the middle', () => {
  const commands = { 10: [Command.God, 1], 50: [Command.Kangaroos], 100: [Command.PowerUp], 200: [Command.BlowUp], 700: [Command.God, 0], 800: [Command.NoMonsters], 900: [Command.Apocalypse] };
  let watcher;
  const { host, others } = play({
    seed: 7, level: 2, line: LINES.country, frames: 1400,
    events: (frame, h, guests) => {
      if (commands[frame]) h.command(...commands[frame]);
      if (frame === 600) h.removeGuest(2);
      if (frame === 650) {
        const [first] = guests;
        let last = [];
        watcher = new GuestSession({ round: 1, create: () => makeRound({ level: 2, seed: 7, humans: 4, bots: 2 }), mine: [], now: first.now, pipe: { sendFast: (data) => { last = [data]; } }, askForSnapshot: () => { watcher.asked = true; } });
        const { tick } = watcher;
        watcher.tick = () => {
          tick.call(watcher);
          for (const data of last) h.receive('watcher', data);
        };
        h.addGuest('watcher', { sendFast: (data) => watcher.receive(data) }, []);
        watcher.loadSnapshot(JSON.parse(JSON.stringify(h.snapshot())));
        guests.push(watcher);
      }
    },
  });
  const [first, gone, third, late] = others;
  assert.ok(host.base.terrain.players[2].isDie);
  assert.equal(host.base.terrain.monsters.length, 0);
  assert.ok(gone.done < 700);
  for (const guest of [first, third, late]) {
    assert.ok(!guest.asked);
    assert.ok(host.done - guest.done < 40);
  }
});

test('a guest whose round came out differently gets a fresh copy', () => {
  const { host, others } = play({
    seed: 9, level: 0, line: LINES.country, guests: 1, bots: 3, frames: 900,
    events: (frame, h, [guest]) => {
      longer(frame, h);
      if (frame === 300) guest.base.terrain.players[1].maxBombs = 7;
    },
  });
  assert.ok(others[0].asked);
  assert.ok(host.done - others[0].done < 40);
  assert.equal(others[0].base.terrain.players[1].maxBombs, host.base.terrain.players[1].maxBombs);
});

test('a round ends for everybody on the same frame', () => {
  const { host, others } = play({
    seed: 3, level: 1, line: LINES.country, frames: 4500, events: (frame, h) => { if (frame === 60) h.command(Command.Apocalypse); },
  });
  assert.notEqual(host.base.terrain.result, GameResult.None);
  for (const guest of others) assert.deepEqual([guest.over, guest.done, guest.base.terrain.winner], [true, host.done, host.base.terrain.winner]);
});

test('a connection changes from direct to the relay without losing a message', async () => {
  let clock = 0;
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  mock.method(performance, 'now', () => clock);
  const pass = async (ms) => {
    for (let i = 0; i < ms / 50; i++) {
      clock += 50;
      mock.timers.tick(50);
      await Promise.resolve();
    }
  };

  /** Both ends of a road. `cut` is a road that swallows everything without telling anybody. */
  const road = () => {
    const ends = [{}, {}];
    const state = { cut: false, ends };
    ends.forEach((end, i) => {
      const deliver = (kind, data) => {
        if (state.cut) return;
        setTimeout(() => ends[1 - i].events?.[kind](data), 20);
      };
      Object.assign(end, { ready: false, broken: false, send: (d) => deliver('onText', d), sendFast: (d) => deliver('onFast', d), signal() {}, restart() {}, close() {} });
    });
    state.open = () => ends.forEach((end) => { end.ready = true; end.events.onReady(); });
    return state;
  };
  const direct = road();
  const relay = road();
  const got = [[], []];
  const closed = [];
  const links = [0, 1].map((i) => new Link(i === 0, 'room', {
    onSignal: (signal) => setTimeout(() => links[1 - i].signal(signal), 20),
    onOpen: () => {},
    onMessage: (m) => got[i].push(m),
    onFast: () => {},
    onClose: (why) => closed.push(why),
  }, {
    direct: (caller, events) => Object.assign(direct.ends[i], { events }),
    hasRelay: async () => true,
    relay: (room, side, events) => {
      Object.assign(relay.ends[i], { events });
      if (relay.ends.every((end) => end.events)) setTimeout(relay.open, 20);
      return relay.ends[i];
    },
  }));

  direct.open();
  await pass(500);
  assert.equal(links[0].viaRelay, false);
  for (let n = 0; n < 40; n++) {
    if (n === 10) direct.cut = true;
    links[0].send(n);
    links[1].send(100 + n);
    await pass(300);
  }
  await pass(2000);
  assert.deepEqual([links[0].viaRelay, links[1].viaRelay], [true, true]);
  assert.deepEqual(got[1], Array.from({ length: 40 }, (_, n) => n));
  assert.deepEqual(got[0], Array.from({ length: 40 }, (_, n) => 100 + n));
  assert.deepEqual(closed, []);

  relay.cut = true;
  await pass(16000);
  assert.deepEqual(closed, ['lost', 'lost']);
  mock.timers.reset();
  mock.restoreAll();
});

test('a voice survives its small packets, and lost ones do not spoil the rest', () => {
  // Something like a vowel: a tone with overtones that swells.
  const all = Float32Array.from({ length: SAMPLES * 12 }, (_, i) => {
    const t = i / 16000;
    return 0.3 * Math.sin(2 * Math.PI * 3 * t) ** 2 * (Math.sin(2 * Math.PI * 180 * t) + 0.5 * Math.sin(2 * Math.PI * 720 * t) + 0.2 * Math.sin(2 * Math.PI * 2500 * t));
  });
  const state = { value: 0, step: 0 };
  for (let n = 0; n < 12; n++) {
    const sound = all.subarray(n * SAMPLES, (n + 1) * SAMPLES);
    const packet = pack(sound, 65530 + n, state);
    assert.equal(packet.byteLength, PACKET);
    assert.equal(new DataView(packet).getUint8(0), VOICE);
    if (n % 3 === 1) continue; // lost: the next one stands on its own
    const back = unpack(packet);
    assert.equal(back.number, (65530 + n) & 0xffff);
    let noise = 0;
    let signal = 0;
    sound.forEach((s, i) => {
      noise += (s - back.sound[i]) ** 2;
      signal += s * s;
    });
    if (n > 0) assert.ok(10 * Math.log10(signal / noise) > 20, `packet ${n}: ${10 * Math.log10(signal / noise)} dB`);
  }
  // As loud as it gets, and rubbish.
  unpack(pack(new Float32Array(SAMPLES).map((_, i) => (i % 9 < 4 ? 5 : -5)), 1, { value: 0, step: 88 }));
  assert.ok(unpack(new Uint8Array(PACKET).fill(255).buffer).sound.every((s) => s >= -1 && s <= 1));
});

test('who hears whom', () => {
  const round = (teamMode, ...teams) => ({ teamMode, teams: teams.map((keys) => ({ players: keys.map((who) => ({ who })) })) });
  const hears = (voiceMode, r, a, b) => Online.prototype.hears.call({ voiceMode, round: r }, a, b);
  const match = round(1, ['jaan', 'mari'], ['kati', null], ['jaan']);
  assert.equal(hears('all', match, 'jaan', 'kati'), true);
  assert.equal(hears('off', null, 'jaan', 'kati'), false);
  assert.equal(hears('team', null, 'jaan', 'kati'), true); // in the lobby
  assert.equal(hears('team', match, 'jaan', 'mari'), true);
  assert.equal(hears('team', match, 'jaan', 'kati'), false);
  assert.equal(hears('team', match, 'juri', 'jaan'), false); // only watches
  assert.equal(hears('team', match, 'juri', 'bob'), true);
  assert.equal(hears('team', round(0, ['jaan'], ['kati']), 'jaan', 'kati'), true); // no teams
});
