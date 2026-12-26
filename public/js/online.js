// Playing with people on other computers.
//
// One browser is the host: it has the lobby, starts the rounds and has the last
// word in them. The others are guests. They find each other by username
// (net/mail.js), connect to each other (net/link.js), and then every browser
// plays the whole round by itself, on the same keys (net/rollback.js).

import { Bot } from './engine/bot.js';
import { GameResult } from './engine/constants.js';
import { maps } from './engine/maps.js';
import { Human } from './engine/player.js';
import { Random } from './engine/random.js';
import { Terrain } from './engine/terrain.js';
import { DrawScreen, LobbyScreen, MAX_PLAYERS, MatchScreen, ResultScreen, VictoryScreen } from './game.js';
import { Link } from './net/link.js';
import { Mailbox, cleanName, isValidName, randomId } from './net/mail.js';
import { GuestSession, Hand, HostSession } from './net/rollback.js';
import { PACKET, VOICE, Voice } from './net/voice.js';
import { TextColor, drawTalking, drawText } from './render.js';
import { TeamMode } from './settings.js';

/** Raise this when an old and a new version can no longer play together. */
const VERSION = 1;
/** Open rooms are announced this often, and forgotten after a longer silence. */
const SHOUT_EVERY = 2000;
const FORGET_AFTER = 7000;
/** How long an invite keeps looking for somebody who may still have to open the page. */
const INVITE_TIME = 90000;
const JOIN_TIME = 20000;

/** Names ignore upper and lower case. */
const keyOf = (name) => name.toLowerCase();
const noController = { is: () => false };

const WHY_NOT = {
  closed: (host) => `${host} has closed that room`,
  full: (host) => `The room of ${host} is full`,
  version: () => 'One of you has an older version of the game. Reload the page on both sides',
  absent: (host) => `${host} does not have the game open`,
  unreachable: (host) => `Could not connect to ${host}`,
  lost: (host) => `Lost the connection to ${host}`,
  kicked: (host) => `${host} has removed you from the room`,
  left: (host) => `${host} has left the game`,
};

/** A round that several browsers play together. `session` does the work. */
export class OnlineMatchScreen extends MatchScreen {
  startRound() {
    const { level, song } = this.round;
    this.terrain = this.round.session.terrain;
    this.game.audio.setSong(maps[level].song ?? song);
  }

  get session() {
    return this.round.session;
  }

  /** Nothing stops for the others while the menu is open. */
  update() {
    this.tick++;
    const { game, session } = this;
    // Without anybody else here yet, the menu does pause.
    if (!this.menu || game.online.together) {
      session.tick();
      game.audio.playAll(session.sounds);
    }
    if (session.over && game.online.hosting) {
      const { result, winner } = session.base.terrain;
      if (result === GameResult.Victory) game.showResults(winner);
      else game.show(new DrawScreen(game));
      return;
    }
    if (this.menu) this.updateMenu();
    else if (game.input.is('menu')) this.pause();
  }

  playerOf(controller) {
    const mine = this.round.mine.find((m) => m.controller === controller);
    return mine && this.terrain.players[mine.number];
  }

  draw(ctx) {
    super.draw(ctx);
    const { online } = this.game;
    this.round.teams.flatMap((team) => team.players).forEach((p, number) => {
      const figure = this.terrain.players[number];
      if (p.who && figure.isAlive && online.isTalking(p.who)) drawTalking(ctx, figure);
    });
    // Which one are you?
    if (this.tick > 240 || this.tick % 40 > 28) return;
    for (const { number, name } of this.round.mine) {
      const { x, y } = this.terrain.players[number];
      drawText(ctx, this.game.assets, x + 16 - name.length * 4, y - 18, name, TextColor.white);
    }
  }
}

export class Online {
  constructor(game) {
    this.game = game;
    this.role = null; // 'host', 'joining' or 'guest'
    this.say = () => {}; // shows a line of text to the player
    this.changed = () => {}; // something the Online panel shows has changed

    // host
    this.code = ''; // whoever knows it may join
    this.isOpen = false; // listed for everybody
    this.guests = new Map(); // key -> { key, name, id, link, here }
    this.invites = new Map(); // key -> { name, state }
    this.early = new Map(); // signals that overtook the letter they belong to

    // guest
    this.host = null; // { key, name, code, id, link }
    this.seats = new Map(); // number -> the players at this computer, as in game.roster
    this.lastSeat = 0;
    this.wanted = null; // the room to join once we have a name

    // both
    this.round = null; // the running round
    this.rounds = 0;
    this.invitations = new Map(); // key -> { name, code, id }
    this.rooms = new Map(); // open rooms of others: key -> { name, code, players, playing, seen }
    this.browsing = false;
    this.people = new Map(); // guest: number for voice packets -> { key, name }
    this.hostVoiceMode = 'off'; // guest: what the host has chosen
    this.voice = new Voice({
      settings: game.settings,
      send: (packet) => this.talk(packet),
      say: (text) => this.say(text),
      changed: () => this.changed(),
    });

    this.mailbox = new Mailbox(() => this.mailChanged(), (from, letter) => this.mail(from, letter));
    setInterval(() => this.pulse(), SHOUT_EVERY);
    addEventListener('pagehide', () => this.hangUp());
  }

  get me() {
    return this.mailbox.name;
  }

  get hosting() {
    return this.role === 'host';
  }

  /** Somebody else decides what happens. */
  get isGuest() {
    return this.role === 'guest';
  }

  get session() {
    return this.round?.session ?? null;
  }

  /** Are there other computers in this game? */
  get together() {
    return this.isGuest || (this.hosting && [...this.guests.values()].some((g) => g.here));
  }

  // --- voice chat -------------------------------------------------------------------

  get voiceMode() {
    return this.isGuest ? this.hostVoiceMode : this.game.settings.voiceMode;
  }

  /** Only teams that play together have something to say to each other alone. */
  hears(speaker, listener) {
    const { round } = this;
    if (this.voiceMode === 'off') return false;
    if (this.voiceMode !== 'team' || !round || round.teamMode === TeamMode.Off) return true;
    const teams = (key) => round.teams.flatMap((team, i) => (team.players.some((p) => p.who === key) ? [i] : []));
    const theirs = teams(speaker);
    const ours = teams(listener);
    // People who only watch are among themselves.
    return theirs.length === 0 ? ours.length === 0 : theirs.some((team) => ours.includes(team));
  }

  isTalking(key) {
    return this.voice.isTalking(key === keyOf(this.me) ? '' : key);
  }

  /** Everybody else in the room: { key, name, link (only the host has all of them) } */
  get others() {
    if (this.hosting) return [...this.guests.values()].filter((g) => g.here);
    return [...this.people.values()].filter((p) => p.key !== keyOf(this.me));
  }

  /** What we say. */
  talk(packet) {
    if (this.isGuest) this.host.link.sendFast(packet);
    else if (this.hosting) this.spread(0, keyOf(this.me), packet);
  }

  /** The host passes on what somebody says to everybody who may hear it. */
  spread(number, speaker, packet) {
    new DataView(packet).setUint8(1, number);
    for (const guest of this.guests.values()) {
      if (guest.here && guest.key !== speaker && this.hears(speaker, guest.key)) guest.link.sendFast(packet);
    }
  }

  /** A packet of the game or a voice. */
  receive(from, data) {
    if (new DataView(data).getUint8(0) !== VOICE) {
      this.round?.session.receive(...(from ? [from.key, data] : [data]));
      return;
    }
    if (data.byteLength !== PACKET) return;
    if (from) {
      // A voice is 25 packets a second. Nobody needs to flood the others.
      const now = performance.now();
      from.allowance = Math.min(50, from.allowance + (now - from.counted) * 0.035) - 1;
      from.counted = now;
      if (from.allowance < 0) {
        from.allowance = 0;
        return;
      }
      this.spread(from.number, from.key, data);
      if (this.hears(from.key, keyOf(this.me))) this.voice.play(from.number, from.key, data);
      return;
    }
    const number = new DataView(data).getUint8(1);
    const person = this.people.get(number);
    if (person) this.voice.play(number, person.key, data);
  }

  setVoiceMode(mode) {
    const { settings } = this.game;
    settings.voiceMode = mode;
    settings.save();
    this.changed();
  }

  // --- names and letters ------------------------------------------------------

  setName(name) {
    const { settings } = this.game;
    this.mailbox.claim(name);
    settings.username = isValidName(this.me) ? this.me : '';
    settings.save();
  }

  /** No username, no connections. The name is remembered for the next time. */
  goOffline() {
    this.leave();
    this.mailbox.claim('');
  }

  mailChanged() {
    const { state } = this.mailbox;
    if (state === 'mine') this.hasName = true;
    else if (state === 'taken' && this.hasName) {
      // Rare: two people took it at the same moment, and the other one was first.
      this.hasName = false;
      this.say(`Somebody else is using the name ${this.me}. Choose another one under Online`);
    }
    if (this.wanted) this.goOn();
    this.changed();
  }

  /** On the way to a room, and it takes a username of our own to get there. */
  goOn() {
    const { state } = this.mailbox;
    const { name, code } = this.wanted;
    if (state === 'mine') {
      this.wanted = null;
      this.join(name, code);
    } else if (state !== 'checking' && !this.asked) {
      this.asked = true;
      this.game.onPanel('online');
    }
  }

  mail(from, letter) {
    const key = keyOf(from);
    switch (letter.t) {
      case 'invite':
        if (typeof letter.code !== 'string' || this.role === 'guest') break;
        this.invitations.set(key, { name: from, code: letter.code });
        break;
      case 'invite-no':
        if (this.invites.has(key)) this.invites.get(key).state = 'no';
        break;
      case 'join':
        this.letIn(from, letter);
        break;
      case 'rtc':
        this.signal(key, letter);
        break;
      case 'no':
        if (this.role === 'joining' && letter.id === this.host.id) this.leave(letter.why);
        break;
      default:
    }
    this.changed();
  }

  /** For whoever this letter's connection belongs to. */
  signal(key, { id, s }) {
    if (typeof s !== 'object' || s === null) return;
    const link = this.host?.id === id ? this.host.link : [...this.guests.values()].find((g) => g.id === id && g.key === key)?.link;
    if (link) {
      link.signal(s);
      return;
    }
    this.early.set(id, [...(this.early.get(id) ?? []), s]);
    if (this.early.size > 20) this.early.delete(this.early.keys().next().value);
  }

  pulse() {
    if (this.hosting && this.isOpen) {
      this.mailbox.shout('rooms', {
        host: this.me, code: this.code, players: this.game.roster.filter((p) => p.controller || p.guest).length,
        playing: this.round !== null, v: VERSION,
      });
    }
    const before = this.rooms.size;
    for (const [key, room] of this.rooms) if (performance.now() - room.seen > FORGET_AFTER) this.rooms.delete(key);
    if (this.rooms.size !== before) this.changed();
  }

  /** Listens for open rooms, while the player looks at the list. */
  browse(on) {
    if (on === this.browsing) return;
    this.browsing = on;
    this.rooms.clear();
    if (!on) {
      this.mailbox.unlisten('rooms');
      return;
    }
    this.mailbox.listen('rooms', ({ host, code, players, playing, v }) => {
      if (!isValidName(host) || typeof code !== 'string' || v !== VERSION || keyOf(host) === keyOf(this.me)) return;
      this.rooms.set(keyOf(host), { name: host, code, players: Number(players) || 0, playing: playing === true, seen: performance.now() });
      this.changed();
    });
  }

  // --- host ----------------------------------------------------------------------

  /** Opens a room for whoever gets its code. */
  openRoom() {
    if (this.hosting) return;
    this.leave();
    this.role = 'host';
    this.code = randomId(8);
    if (!(this.game.screen instanceof LobbyScreen)) this.game.openLobby();
    this.changed();
  }

  setOpen(open) {
    if (open) this.openRoom();
    this.isOpen = open;
    if (open) this.pulse();
    this.changed();
  }

  get inviteLink() {
    this.openRoom();
    const url = new URL(location.href);
    url.hash = `join=${encodeURIComponent(this.me)}.${this.code}`;
    return url.href;
  }

  async invite(name) {
    const friend = cleanName(name);
    const key = keyOf(friend);
    if (!isValidName(friend)) return this.say('A username has 3 to 12 letters or digits');
    if (key === keyOf(this.me)) return this.say('That is you');
    if (this.guests.get(key)?.here) return this.say(`${friend} is already here`);
    this.openRoom();
    const invite = { name: friend, state: 'calling' };
    this.invites.set(key, invite);
    this.changed();
    const set = (state) => {
      if (this.invites.get(key) !== invite || invite.state === 'no') return;
      invite.state = state;
      this.changed();
    };
    const slow = setTimeout(() => set('absent'), 5000);
    const arrived = await this.mailbox.send(friend, { t: 'invite', code: this.code }, INVITE_TIME);
    clearTimeout(slow);
    set(arrived ? 'asked' : 'gone');
    return undefined;
  }

  letIn(name, { id, code, v, s }) {
    if (typeof id !== 'string' || !/^[a-z0-9]{16,40}$/.test(id)) return;
    const no = (why) => this.mailbox.send(name, { t: 'no', id, why });
    if (v !== VERSION) return no('version');
    if (!this.hosting || code !== this.code) return no('closed');
    const key = keyOf(name);
    if (this.guests.has(key)) this.gone(this.guests.get(key), ''); // back after reloading the page
    if (this.guests.size >= MAX_PLAYERS) return no('full');

    let number = 1; // for voice packets
    while ([...this.guests.values()].some((g) => g.number === number)) number++;
    this.voice.forget(number);
    const guest = { key, name, id, number, here: false, link: null, allowance: 50, counted: 0 };
    guest.link = new Link(false, id, {
      onSignal: (signal) => this.mailbox.send(name, { t: 'rtc', id, s: signal }),
      onOpen: () => this.welcome(guest),
      onMessage: (message) => this.hear(guest, message),
      onFast: (data) => this.receive(guest, data),
      onClose: () => this.gone(guest, guest.here ? `${name} has left` : ''),
    });
    this.guests.set(key, guest);
    this.signal(key, { id, s });
    for (const signal of this.early.get(id) ?? []) guest.link.signal(signal);
    this.early.delete(id);
    return undefined;
  }

  welcome(guest) {
    guest.here = true;
    this.invites.delete(guest.key);
    this.say(`${guest.name} is here`);
    guest.link.send(this.lobbyState());
    if (this.round) {
      const { session, mine, ...round } = this.round;
      guest.link.send({ t: 'round', watch: true, ...round });
      session.addGuest(guest.key, guest.link, []);
      guest.link.send({ t: 'copy', ...session.snapshot() });
    }
    this.changed();
  }

  gone(guest, text) {
    if (this.guests.get(guest.key) !== guest) return;
    this.guests.delete(guest.key);
    guest.link.close();
    this.game.roster = this.game.roster.filter((p) => p.guest !== guest.key);
    this.round?.session.removeGuest(guest.key);
    if (text) this.say(text);
    this.changed();
  }

  kick(key) {
    const guest = this.guests.get(key);
    guest?.link.send({ t: 'bye' });
    // Give the message a moment to arrive.
    if (guest) setTimeout(() => this.gone(guest, ''), 200);
  }

  /** What a guest asks for. */
  hear(guest, message) {
    const { game } = this;
    const player = game.roster.find((p) => p.guest === guest.key && p.seat === message.seat);
    let name = String(message.name ?? '').toLowerCase().replace(/[^a-z0-9!.:/()?-]/g, '').slice(0, 4);
    switch (message.t) {
      case 'sit':
        if (player || !Number.isInteger(message.seat)) break;
        // Two people at two computers can come with the same name.
        if (!name || game.roster.some((p) => p.name === name)) name = game.freeName();
        if (game.addPlayer({ controller: null, guest: guest.key, user: guest.name, seat: message.seat, name })) {
          game.audio.play('addplayer');
        } else {
          guest.link.send({ t: 'full', seat: message.seat });
        }
        break;
      case 'stand':
        if (player) game.roster.splice(game.roster.indexOf(player), 1);
        break;
      case 'name':
        if (player && name) player.name = name;
        break;
      case 'copy':
        if (this.round) guest.link.send({ t: 'copy', ...this.round.session.snapshot() });
        break;
      default:
    }
  }

  tellAll(message) {
    for (const guest of this.guests.values()) if (guest.here) guest.link.send(message);
  }

  lobbyState() {
    const { roster, settings } = this.game;
    return {
      t: 'lobby',
      teamMode: settings.teamMode,
      voice: settings.voiceMode,
      people: [{ number: 0, name: this.me }, ...this.others.map(({ number, name }) => ({ number, name }))],
      players: roster.map((p) => ({
        name: p.name, seat: p.seat ?? 0, who: p.controller ? keyOf(this.me) : p.guest ?? null, user: p.controller ? this.me : p.user,
      })),
    };
  }

  /** Every frame. */
  update() {
    const inRoom = this.hosting || this.isGuest;
    this.voice.setActive(inRoom && this.voiceMode !== 'off');
    if (inRoom) this.voice.press(this.game.input.talkDown, performance.now());
    if (!this.hosting) return;
    const state = this.lobbyState();
    const text = JSON.stringify(state);
    if (text === this.lastLobby) return;
    this.lastLobby = text;
    this.tellAll(state);
  }

  /** The next round of a match with guests, or with a room that guests can still come to. */
  newRound(level, song) {
    const { settings, teams, teamMode } = this.game;
    this.rounds++;
    const round = {
      number: this.rounds,
      level,
      song,
      seed: Math.floor(Math.random() * 0x7fffffff),
      monsters: settings.monsters,
      cheats: { god: settings.god, noClip: settings.noClip },
      teamMode,
      teams: teams.map((team) => ({
        victories: team.victories,
        players: team.players.map(({ name, index, controller, guest, seat = 0 }) => ({
          name, index, seat,
          // Whoever has left is played by a bot from now on, until they come back.
          who: controller ? keyOf(this.me) : this.guests.get(guest)?.here ? guest : null,
        })),
      })),
    };
    const order = round.teams.flatMap((team) => team.players);
    const own = teams.flatMap((team) => team.players);
    const mine = order.flatMap((p, number) => (own[number].controller ? [{ number, name: p.name, controller: own[number].controller }] : []));
    this.tellAll({ t: 'round', ...round });
    this.play(round, mine, (options) => new HostSession(options));
    for (const guest of this.guests.values()) {
      if (!guest.here) continue;
      this.round.session.addGuest(guest.key, guest.link, order.flatMap((p, number) => (p.who === guest.key ? [number] : [])));
    }
  }

  /** No, thanks. */
  decline(name) {
    this.invitations.delete(keyOf(name));
    this.mailbox.send(name, { t: 'invite-no' });
    this.changed();
  }

  // --- guest -----------------------------------------------------------------------

  /** Joins the room of `name`. Without a username of our own, as soon as there is one. */
  async join(name, code) {
    const key = keyOf(name);
    this.invitations.delete(key);
    if (key === keyOf(this.me)) {
      this.say('That is your own room');
      return;
    }
    if (this.mailbox.state !== 'mine') {
      this.wanted = { name, code };
      this.asked = false;
      this.goOn();
      this.changed();
      return;
    }
    this.leave();
    const id = randomId(12);
    const host = { key, name, code, id, link: null };
    this.role = 'joining';
    this.host = host;
    let first = true;
    const current = () => this.host === host;
    host.link = new Link(true, id, {
      onSignal: async (s) => {
        const letter = first ? { t: 'join', id, code, v: VERSION, s } : { t: 'rtc', id, s };
        const isFirst = first;
        first = false;
        const arrived = await this.mailbox.send(name, letter, JOIN_TIME);
        if (!arrived && isFirst && current() && this.role === 'joining') this.leave('absent');
      },
      onOpen: () => { if (current()) this.arrive(); },
      onMessage: (message) => { if (current()) this.obey(message); },
      onFast: (data) => { if (current()) this.receive(null, data); },
      onClose: (why) => { if (current()) this.leave(why === 'closed' ? 'left' : why); },
    });
    this.changed();
  }

  arrive() {
    const { game } = this;
    this.role = 'guest';
    // Everybody who was in our own lobby comes along.
    const here = game.roster.filter((p) => p.controller);
    this.alone = here;
    game.roster = [];
    this.seats.clear();
    this.lastSeat = 0;
    game.openLobby();
    if (here.length === 0) game.screen.join();
    for (const { controller, name } of here) this.sit(controller, name);
    this.changed();
  }

  /** Asks the host for a place for somebody at this computer. */
  sit(controller, name) {
    const seat = ++this.lastSeat;
    this.seats.set(seat, { controller, name, seat, guest: keyOf(this.me), user: this.me });
    this.host.link.send({ t: 'sit', seat, name });
  }

  stand(player) {
    this.seats.delete(player.seat);
    this.host.link.send({ t: 'stand', seat: player.seat });
  }

  rename(player) {
    if (this.isGuest && player.controller) this.host.link.send({ t: 'name', seat: player.seat, name: player.name });
  }

  /** What the host says. */
  obey(message) {
    const { game } = this;
    switch (message.t) {
      case 'lobby':
        this.hostTeamMode = message.teamMode;
        this.setPeople(message);
        game.roster = message.players.map((p) => {
          const own = p.who === keyOf(this.me) && this.seats.get(p.seat);
          if (own) own.name = p.name;
          return own || { controller: null, guest: p.who, user: p.user, seat: p.seat, name: p.name };
        });
        break;
      case 'full':
        this.seats.delete(message.seat);
        this.say('All 8 places are taken. You can watch');
        break;
      case 'round': {
        const { t, watch, ...round } = message;
        game.teams = round.teams;
        game.teamMode = round.teamMode;
        const order = round.teams.flatMap((team) => team.players);
        const mine = order.flatMap((p, number) => (p.who === keyOf(this.me) && !watch
          ? [{ number, name: p.name, controller: this.seats.get(p.seat)?.controller ?? noController }] : []));
        this.play(round, mine, (options) => new GuestSession({
          ...options, pipe: this.host.link, askForSnapshot: () => this.host.link.send({ t: 'copy' }),
        }));
        if (mine.length === 0) {
          this.say(`You are watching. You play from the next ${order.some((p) => p.who === keyOf(this.me)) ? 'round' : 'match'}`);
        }
        break;
      }
      case 'copy':
        this.round?.session.loadSnapshot(message);
        break;
      case 'show':
        this.round = null;
        message.victories?.forEach((victories, i) => { game.teams[i].victories = victories; });
        if (message.screen === 'results') game.show(new ResultScreen(game, message.winner));
        else if (message.screen === 'victory') game.show(new VictoryScreen(game, game.teams[message.winner]));
        else if (message.screen === 'draw') game.show(new DrawScreen(game));
        else game.openLobby();
        break;
      case 'bye':
        this.leave('kicked');
        break;
      default:
    }
    this.changed();
  }

  setPeople({ people = [], voice = 'off' }) {
    if (this.hostVoiceMode !== voice && this.voice.isOn && voice === 'off') this.say(`${this.host.name} has switched voice chat off`);
    this.hostVoiceMode = voice;
    const before = this.people;
    this.people = new Map(people.map(({ number, name }) => [number, { key: keyOf(name), name }]));
    for (const [number, { key }] of this.people) if (before.get(number)?.key !== key) this.voice.forget(number);
  }

  /**
   * Ends whatever is going on with others: closes our own room, or leaves somebody else's.
   * `why` is shown to the player.
   */
  leave(why) {
    const { game, role, host } = this;
    if (role === null) return;
    this.hangUp();
    this.role = null;
    this.host = null;
    this.isOpen = false;
    this.guests.clear();
    this.invites.clear();
    this.people.clear();
    this.hostVoiceMode = 'off';
    this.voice.setActive(false);
    this.round = null;
    this.lastLobby = '';
    if (role === 'guest') {
      game.roster = this.alone;
      game.openLobby();
    } else if (role === 'host') {
      game.roster = game.roster.filter((p) => !p.guest);
      if (game.screen instanceof OnlineMatchScreen) game.openLobby();
    }
    if (why) this.say(WHY_NOT[why]?.(host.name) ?? `Could not join ${host.name}`);
    this.changed();
  }

  hangUp() {
    this.host?.link.close();
    for (const guest of this.guests.values()) guest.link.close();
  }

  // --- the round, for both ------------------------------------------------------------

  play(round, mine, makeSession) {
    const { game } = this;
    const order = round.teams.flatMap((team, number) => team.players.map((p) => ({ ...p, team: number })));
    const session = makeSession({
      round: round.number,
      mine: mine.map(({ number, controller }) => [number, {
        is: (key) => !game.screen.menu && controller.is(key),
      }]),
      create: () => {
        const terrain = new Terrain(round.level, { random: new Random(round.seed), cheats: { ...round.cheats } });
        const hands = order.map((p) => (p.who === null ? null : new Hand()));
        order.forEach((p, i) => {
          terrain.addPlayer(hands[i] ? new Human(terrain, p.index, p.team, hands[i]) : new Bot(terrain, p.index, p.team));
        });
        if (round.monsters) terrain.addMonsters();
        return { terrain, hands };
      },
    });
    this.round = { ...round, mine, session };
    game.show(new OnlineMatchScreen(game, this.round));
  }

  /** The host shows another screen, so the guests do too. */
  shown(screen) {
    if (!this.hosting || screen instanceof MatchScreen) return;
    this.round = null;
    if (screen.name === 'title') {
      this.leave();
      return;
    }
    const { teams } = this.game;
    this.tellAll({
      t: 'show',
      screen: screen.name,
      winner: screen.name === 'victory' ? teams.indexOf(screen.team) : screen.winner,
      victories: screen.name === 'lobby' ? undefined : teams.map((team) => team.victories),
    });
  }
}
