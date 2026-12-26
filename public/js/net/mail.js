// Usernames, and letters between them: how two browsers find each other.
//
// All of it goes through several services side by side: the notice board of this
// site's own relay (relay/worker.js) and free public ones. Each of them can be
// down, or lose a letter, without anybody noticing: a letter is sent through all
// of them, again and again, until the other side confirms it. Once two browsers
// are connected (link.js), the game itself never goes through here.

import { hasRelay, relayUrl } from './link.js';

// The tests put their own services here.
const own = globalThis.MR_BOMBER_NET ?? {};
/** Keep a list of names, so they decide who has which. */
const MATCHMAKERS = own.matchmakers ?? ['wss://0.peerjs.com'];
/** These only pass on messages. */
const BROKERS = own.brokers ?? [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://test.mosquitto.org:8081/mqtt',
];
const PREFIX = 'mrbomber/1';

export const NAME_MIN = 3;
export const NAME_MAX = 12;
export const cleanName = (name) => name.normalize('NFC').trim();
export const isValidName = (name) =>
  typeof name === 'string' &&
  [...name].length >= NAME_MIN && [...name].length <= NAME_MAX &&
  /^[\p{L}\p{N}](?:[\p{L}\p{N}_.-]*[\p{L}\p{N}])?$/u.test(name);

const text = new TextEncoder();
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Names ignore upper and lower case. Written as hex, so that names like Jüri work everywhere. */
const addressOf = (name) => `mrbomber-${hex(text.encode(cleanName(name).toLowerCase()))}`;

export const randomId = (bytes = 12) => hex(crypto.getRandomValues(new Uint8Array(bytes)));
const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });

// --- service 1: a PeerJS matchmaker ------------------------------------------

/** The smallest call description there is. The matchmaker passes it on without reading it. */
const EMPTY_CALL = [
  'v=0', 'o=- 1 1 IN IP4 127.0.0.1', 's=-', 't=0 0', 'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
  'c=IN IP4 0.0.0.0', 'a=mid:0', 'a=sctp-port:5000', '',
].join('\r\n');

/** An address belongs to whoever connects first, and is free again when they disconnect. */
class PeerJsOffice {
  constructor(server, events) {
    this.server = server;
    this.events = events;
    this.socket = null;
  }

  open(address, token) {
    this.close();
    const query = new URLSearchParams({ key: 'peerjs', id: address, token, version: '1.5.5' });
    let socket;
    try {
      socket = new WebSocket(`${this.server}/peerjs?${query}`);
    } catch {
      this.events.onState('down');
      return;
    }
    this.socket = socket;
    const giveUp = setTimeout(() => socket.close(), 6000);
    let mine = false;
    const accepted = () => {
      if (mine || this.socket !== socket) return;
      mine = true;
      clearTimeout(giveUp);
      this.heartbeat = setInterval(() => this.post({ type: 'HEARTBEAT' }), 5000);
      this.events.onState('mine');
    };
    // When you come back after a dropped connection, the matchmaker still knows you
    // and says nothing. A refusal always comes at once, so silence means yes.
    socket.onopen = () => setTimeout(accepted, 1500);
    socket.onmessage = ({ data }) => {
      if (this.socket !== socket) return;
      let message;
      try {
        message = JSON.parse(data);
      } catch {
        return;
      }
      const mail = message.payload?.metadata?.mail;
      if (message.type === 'OPEN') accepted();
      else if (message.type === 'ID-TAKEN') {
        clearTimeout(giveUp);
        this.close();
        this.events.onState('taken');
      } else if (message.src && typeof mail === 'string') this.events.onMail(message.src, mail);
    };
    socket.onclose = () => {
      clearTimeout(giveUp);
      if (this.socket !== socket) return;
      this.close();
      this.events.onState('down');
    };
  }

  post(message) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  /** A letter travels as a call, in the "metadata" that PeerJS keeps free for programs. */
  send(to, mail) {
    const connectionId = `dc_${randomId(6)}`;
    this.post({
      type: 'OFFER',
      dst: to,
      payload: {
        sdp: { type: 'offer', sdp: EMPTY_CALL }, type: 'data', connectionId, metadata: { mail },
        label: connectionId, reliable: true, serialization: 'json',
      },
    });
  }

  close() {
    clearInterval(this.heartbeat);
    const { socket } = this;
    this.socket = null;
    socket?.close();
  }
}

// --- service 2: something that repeats messages to whoever listens to a topic ---

const CONNECT_TIME = 8000;
const KEEP_ALIVE = 30;

const mqttString = (s) => {
  const bytes = text.encode(s);
  return [bytes.length >> 8, bytes.length & 255, ...bytes];
};

/** A public MQTT broker. Just enough of MQTT 3.1.1: connect, listen, stop listening, publish. */
class MqttBroker {
  constructor(url, onMessage, onClosed) {
    this.open = true;
    this.buffer = [];
    this.asked = new Map();
    this.lastId = 0;
    this.socket = new WebSocket(url, 'mqtt');
    this.socket.binaryType = 'arraybuffer';
    this.ready = new Promise((welcome, refuse) => {
      const giveUp = setTimeout(() => this.close(), CONNECT_TIME);
      this.socket.onopen = () => this.write(0x10, [...mqttString('MQTT'), 4, 2, 0, KEEP_ALIVE * 2, ...mqttString(`mb${randomId(8)}`)]);
      this.socket.onclose = () => {
        this.open = false;
        clearTimeout(giveUp);
        clearInterval(this.ping);
        for (const answer of this.asked.values()) answer(false);
        this.asked.clear();
        refuse(new Error('closed'));
        onClosed();
      };
      this.socket.onmessage = ({ data }) => {
        this.buffer.push(...new Uint8Array(data));
        for (let next = this.take(); next; next = this.take()) {
          const [head, body] = next;
          const type = head >> 4;
          if (type === 2) {
            if (body[1] !== 0) return this.close();
            clearTimeout(giveUp);
            this.ping = setInterval(() => this.write(0xc0, []), KEEP_ALIVE * 1000);
            welcome();
          } else if (type === 9) {
            const id = (body[0] << 8) | body[1];
            this.asked.get(id)?.(body[2] < 128);
            this.asked.delete(id);
          } else if (type === 3) {
            const start = 2 + ((body[0] << 8) | body[1]);
            const id = (head >> 1) & 3 ? 2 : 0;
            onMessage(new TextDecoder().decode(Uint8Array.from(body.slice(2, start))), Uint8Array.from(body.slice(start + id)));
          }
        }
        return undefined;
      };
    });
    this.ready.catch(() => {}); // whoever waits for it hears about it
  }

  /** Takes one whole packet from the buffer. They can arrive split up or glued together. */
  take() {
    let length = 0;
    let at = 1;
    for (let shift = 0; ; shift += 7) {
      if (at >= this.buffer.length) return null;
      const b = this.buffer[at++];
      length |= (b & 127) << shift;
      if (b < 128) break;
    }
    if (this.buffer.length < at + length) return null;
    const packet = this.buffer.splice(0, at + length);
    return [packet[0], packet.slice(at)];
  }

  write(type, body) {
    if (this.socket.readyState !== WebSocket.OPEN) return;
    const head = [type];
    let { length } = body;
    do {
      head.push((length & 127) | (length > 127 ? 128 : 0));
      length >>= 7;
    } while (length > 0);
    this.socket.send(Uint8Array.from([...head, ...body]));
  }

  newId() {
    this.lastId = (this.lastId % 65535) + 1;
    return this.lastId;
  }

  listen(topic) {
    const id = this.newId();
    this.write(0x82, [id >> 8, id & 255, ...mqttString(topic), 0]);
    return new Promise((resolve) => { this.asked.set(id, resolve); });
  }

  leave(topic) {
    const id = this.newId();
    this.write(0xa2, [id >> 8, id & 255, ...mqttString(topic)]);
  }

  publish(topic, payload) {
    this.write(0x30, [...mqttString(topic), ...payload]);
  }

  close() {
    this.write(0xe0, []);
    this.socket.close();
  }
}

/** The notice board of this site's own relay: class Board in relay/worker.js. */
class BoardBroker {
  constructor(onMessage, onClosed) {
    this.open = true;
    this.asked = new Map();
    let refuse;
    this.ready = new Promise((welcome, no) => {
      refuse = no;
      hasRelay().then((yes) => {
        if (!yes || !this.open) return this.fail();
        this.socket = new WebSocket(relayUrl({}, true));
        this.socket.binaryType = 'arraybuffer';
        this.socket.onopen = () => {
          this.ping = setInterval(() => this.write('ping'), KEEP_ALIVE * 1000);
          welcome();
        };
        this.socket.onclose = () => this.fail();
        this.socket.onmessage = ({ data }) => {
          if (typeof data === 'string') {
            this.asked.get(data)?.(true);
            this.asked.delete(data);
            return;
          }
          const bytes = new Uint8Array(data);
          onMessage(new TextDecoder().decode(bytes.subarray(1, 1 + bytes[0])), bytes.slice(1 + bytes[0]));
        };
        return undefined;
      });
    });
    this.ready.catch(() => {});
    this.fail = () => {
      if (!this.open) return;
      this.open = false;
      clearInterval(this.ping);
      for (const answer of this.asked.values()) answer(false);
      this.asked.clear();
      refuse(new Error('closed'));
      onClosed();
    };
  }

  write(data) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(data);
  }

  listen(topic) {
    this.write(`+${topic}`);
    return new Promise((resolve) => { this.asked.set(`+${topic}`, resolve); });
  }

  leave(topic) {
    this.write(`-${topic}`);
  }

  publish(topic, payload) {
    const name = text.encode(topic);
    this.write(Uint8Array.from([name.length, ...name, ...payload]));
  }

  close() {
    if (this.socket) this.socket.close();
    else this.fail();
  }
}

// Anybody can listen in on a public broker, so topics are hashed and messages are
// encrypted with a key made from the receiver's address.
const boxes = new Map();
function boxFor(address) {
  if (!boxes.has(address)) {
    if (boxes.size > 200) boxes.clear();
    boxes.set(address, (async () => {
      const hash = async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', text.encode(s)));
      const key = await crypto.subtle.importKey('raw', await hash(`key:${address}`), 'AES-GCM', false, ['encrypt', 'decrypt']);
      return { topic: `${PREFIX}/${hex((await hash(`topic:${address}`)).slice(0, 16))}`, key };
    })());
  }
  return boxes.get(address);
}

const ANSWER_TIME = 1200;
const ASK_AGAIN = 500;
/** How long an unused connection stays open, for the next name somebody types. */
const LINGER = 20000;

/** Nobody keeps a list here: a name is claimed by asking on its topic "is anyone here?" */
class PubSubOffice {
  constructor(makeBroker, events) {
    this.makeBroker = makeBroker;
    this.events = events;
    this.broker = null;
    this.box = null;
    this.state = 'closed';
    this.run = 0; // counts up, so that a slow answer to an old question is ignored
    this.topics = new Map(); // public topics somebody here listens to: topic -> callback
  }

  async open(address, token) {
    this.close();
    clearTimeout(this.linger);
    const run = ++this.run;
    const current = () => run === this.run;
    this.address = address;
    this.session = token;
    this.state = 'asking';
    try {
      const box = await boxFor(address);
      if (!current()) return;
      const broker = this.connect();
      await broker.ready;
      if (!current()) return;
      this.box = box;
      for (const topic of this.topics.keys()) broker.listen(topic);
      if (!(await Promise.race([broker.listen(box.topic), wait(CONNECT_TIME)]))) throw new Error('no answer');
      // Nobody answering means the name is free. Ask twice, since messages can get lost.
      for (const pause of [ASK_AGAIN, ANSWER_TIME - ASK_AGAIN]) {
        if (!current()) return;
        this.post(address, { k: 'who', session: token });
        await wait(pause);
      }
      if (!current()) return;
      this.state = 'mine';
      this.events.onState('mine');
    } catch {
      if (current()) this.down();
    }
  }

  connect() {
    if (this.broker?.open) return this.broker;
    const broker = this.makeBroker(
      (topic, payload) => this.receive(topic, payload),
      () => {
        if (this.broker !== broker) return;
        this.broker = null;
        if (this.state !== 'closed') this.down();
      },
    );
    this.broker = broker;
    return broker;
  }

  down() {
    this.close();
    const { broker } = this;
    this.broker = null;
    broker?.close();
    this.events.onState('down');
  }

  async post(to, note) {
    const { topic, key } = await boxFor(to);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, text.encode(JSON.stringify(note)));
    this.broker?.publish(topic, new Uint8Array([...iv, ...new Uint8Array(sealed)]));
  }

  async receive(topic, payload) {
    if (this.topics.has(topic)) {
      this.topics.get(topic)(new TextDecoder().decode(payload));
      return;
    }
    const { box, run } = this;
    if (!box || box.topic !== topic) return;
    let note;
    try {
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: payload.slice(0, 12) }, box.key, payload.slice(12));
      note = JSON.parse(new TextDecoder().decode(plain));
    } catch {
      return;
    }
    if (run !== this.run) return;
    if (note.k === 'mail') this.events.onMail(note.from, note.body);
    else if (note.session === this.session) return;
    else if (note.k === 'here') {
      if (this.state !== 'asking') return;
      this.close();
      this.events.onState('taken');
    } else if (this.state === 'mine' || this.session < note.session) {
      // Two people asking at the same moment: the lower session wins, so exactly one gets it.
      this.post(this.address, { k: 'here', session: this.session });
    }
  }

  send(to, body) {
    this.post(to, { k: 'mail', from: this.address, body });
  }

  /** Public notices, for the list of open rooms. */
  listen(topic, callback) {
    this.topics.set(topic, callback);
    if (this.state !== 'closed') this.broker?.listen(topic); // if it is not open yet, `open` does it
  }

  unlisten(topic) {
    this.topics.delete(topic);
    this.broker?.leave(topic);
  }

  shout(topic, notice) {
    if (this.state === 'mine') this.broker?.publish(topic, text.encode(notice));
  }

  close() {
    this.run++;
    this.state = 'closed';
    if (this.box) this.broker?.leave(this.box.topic);
    this.box = null;
    clearTimeout(this.linger);
    this.linger = setTimeout(() => {
      const { broker } = this;
      this.broker = null;
      broker?.close();
    }, LINGER);
  }
}

// --- one service, kept connected ------------------------------------------------

/** Waits between attempts. The public services are free, so do not hammer them. */
const RETRY_DOWN = [500, 1500, 3000, 6000, 10000, 20000, 60000];
const RETRY_TAKEN = [4000, 4000, 8000, 15000, 30000, 60000];
/** Waits before sending a letter once more. The last one repeats until the sender gives up. */
const RESEND = [700, 1300, 2000, 2000, 3000, 5000];
const ECHO_TIME = 5000;
const step = (list, i) => list[Math.min(i, list.length - 1)];

class Line {
  constructor(name, makeOffice, changed, onLetter) {
    this.name = name;
    this.on = false;
    this.answer = null; // the latest answer about the name: 'mine', 'taken' or 'down'
    this.echo = null; // ms a letter to ourselves took, or 'waiting' or 'lost'
    this.tries = 0;
    this.claim = null;
    this.probe = null;
    this.changed = changed;
    this.office = makeOffice({
      onMail: (from, body) => {
        let letter;
        try {
          letter = JSON.parse(body);
        } catch {
          return;
        }
        if (typeof letter !== 'object' || letter === null) return;
        if ('echo' in letter) this.echoed(letter.echo);
        else onLetter(this, from, letter);
      },
      onState: (state) => {
        if (!this.claim) return;
        if (state !== this.answer) this.tries = 0;
        this.answer = state;
        if (state === 'mine') this.test();
        else this.echo = null;
        if (state === 'down') this.again(step(RETRY_DOWN, this.tries++));
        changed();
      },
    });
  }

  again(delay) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { if (this.claim) this.office.open(...this.claim); }, delay);
  }

  start(address, token) {
    this.stop();
    this.on = true;
    this.claim = [address, token];
    this.office.open(address, token);
  }

  stop() {
    clearTimeout(this.timer);
    clearTimeout(this.probe?.timer);
    this.probe = null;
    this.on = false;
    this.answer = null;
    this.echo = null;
    this.tries = 0;
    if (this.claim) this.office.close();
    this.claim = null;
  }

  send(to, letter) {
    if (this.answer === 'mine') this.office.send(to, JSON.stringify(letter));
  }

  /** Sends a letter to ourselves. With `repair`, connects anew when it does not come back. */
  test(repair = false) {
    if (!this.claim) return;
    if (this.answer === 'down') this.again(0);
    if (this.answer !== 'mine') return;
    const worked = typeof this.echo === 'number';
    clearTimeout(this.probe?.timer);
    const probe = { nonce: randomId(6), sent: performance.now() };
    probe.timer = setTimeout(() => {
      if (this.probe !== probe) return;
      this.probe = null;
      this.echo = 'lost';
      if (repair && worked) this.again(0);
      this.changed();
    }, repair ? ECHO_TIME / 2 : ECHO_TIME);
    this.probe = probe;
    if (!worked) this.echo = 'waiting';
    this.send(this.claim[0], { echo: probe.nonce });
  }

  echoed(nonce) {
    if (this.probe?.nonce !== nonce) return;
    clearTimeout(this.probe.timer);
    this.echo = Math.round(performance.now() - this.probe.sent);
    this.probe = null;
    this.changed();
  }
}

/** Identifies this tab, so that reloading the page gives you your own name back right away. */
function tabToken(fresh = false) {
  try {
    const known = sessionStorage.getItem('mr-bomber-tab');
    if (known && !fresh) return known;
    const token = randomId(16);
    sessionStorage.setItem('mr-bomber-tab', token);
    return token;
  } catch {
    return randomId(16);
  }
}

// --- the mailbox ------------------------------------------------------------------

export class Mailbox {
  constructor(onChange, onMail) {
    this.name = '';
    this.onChange = onChange;
    this.onMail = onMail;
    this.taken = false; // stays on while we keep asking, so that the answer does not flicker
    this.tries = 0;
    this.unconfirmed = new Map();
    this.delivered = new Set();
    this.token = tabToken();
    this.watchForCopies();

    const line = (name, makeOffice) =>
      new Line(name, makeOffice, () => this.changed(), (from, address, letter) => this.receive(from, address, letter));
    this.matchmakers = MATCHMAKERS.map((url) => line('PeerJS', (events) => new PeerJsOffice(url, events)));
    this.boards = [
      line('This site', (events) => new PubSubOffice((...args) => new BoardBroker(...args), events)),
      ...BROKERS.map((url) => line(new URL(url).hostname.split('.').at(-2), (events) => new PubSubOffice((...args) => new MqttBroker(url, ...args), events))),
    ];
    this.lines = [...this.matchmakers, ...this.boards];

    // A phone that was asleep, or a laptop that changed networks, may hold dead connections.
    const wake = () => { for (const l of this.lines) l.test(true); };
    document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });
    addEventListener('online', wake);
  }

  /** 'empty', 'invalid', 'checking', 'mine', 'taken' or 'offline' */
  get state() {
    if (!this.name) return 'empty';
    if (!isValidName(this.name)) return 'invalid';
    if (this.taken) return 'taken';
    // A matchmaker's word is enough, or that of this site's own board.
    if ([...this.matchmakers, this.boards[0]].some((l) => l.answer === 'mine')) return 'mine';
    if (this.lines.some((l) => l.answer === null)) return 'checking';
    return this.lines.some((l) => l.answer === 'mine') ? 'mine' : 'offline';
  }

  /** How each service is doing, for the connection check. */
  get routes() {
    return this.lines.filter((l) => l.on).map(({ name, answer, echo }) => ({
      name, echo, state: answer === 'mine' ? 'up' : answer === 'down' ? 'down' : 'asking',
    }));
  }

  /** Checks a name and, if it is free, holds on to it. */
  claim(name) {
    const clean = cleanName(name);
    if (clean === this.name) return;
    this.stop();
    this.name = clean;
    if (isValidName(clean)) this.ask();
    this.onChange();
  }

  ask() {
    for (const line of this.lines) line.start(addressOf(this.name), this.token);
  }

  stop() {
    clearTimeout(this.timer);
    this.taken = false;
    this.tries = 0;
    for (const line of this.lines) line.stop();
    for (const settle of [...this.unconfirmed.values()]) settle(false);
  }

  changed() {
    if (this.lines.some((l) => l.answer === 'taken')) {
      // Someone has it. Let go of it everywhere, then keep asking: a name can look taken
      // for a moment after a crash, or its owner may leave.
      this.taken = true;
      for (const line of this.lines) line.stop();
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.ask(), step(RETRY_TAKEN, this.tries++));
    } else if (this.taken && this.lines.every((l) => l.on && l.answer !== null)) {
      this.taken = false;
      this.tries = 0;
    }
    this.onChange();
  }

  /** A duplicated browser tab starts with a copy of this tab's token, and must get its own. */
  watchForCopies() {
    if (typeof BroadcastChannel === 'undefined') return;
    const tabs = new BroadcastChannel('mr-bomber-tab');
    tabs.onmessage = ({ data }) => {
      if (data?.token !== this.token) return;
      if (data.k === 'hello') tabs.postMessage({ k: 'mine', token: this.token });
      else if (data.k === 'mine') {
        this.token = tabToken(true);
        const { name } = this;
        this.name = '';
        this.claim(name);
      }
    };
    tabs.postMessage({ k: 'hello', token: this.token });
  }

  /**
   * Sends a letter through every service, and again until the other side confirms it.
   * Resolves to false when that has not happened after `patience` milliseconds.
   */
  send(to, body, patience = 9000) {
    const id = randomId(8);
    const address = addressOf(to);
    const started = performance.now();
    return new Promise((resolve) => {
      let timer;
      const settle = (arrived) => {
        clearTimeout(timer);
        this.unconfirmed.delete(id);
        resolve(arrived);
      };
      const attempt = (n) => {
        if (performance.now() - started >= patience) {
          settle(false);
          return;
        }
        for (const line of this.lines) line.send(address, { id, from: this.name, body });
        timer = setTimeout(() => attempt(n + 1), step(RESEND, n));
      };
      this.unconfirmed.set(id, settle);
      attempt(0);
    });
  }

  receive(line, address, letter) {
    if ('ack' in letter) {
      this.unconfirmed.get(letter.ack)?.(true);
      return;
    }
    const { id, from, body } = letter;
    if (typeof id !== 'string' || !isValidName(from) || addressOf(from) !== address) return;
    // Confirm every copy, the same way it came: the last confirmation may have got lost.
    line.send(address, { ack: id });
    if (this.delivered.has(id)) return;
    this.delivered.add(id);
    if (this.delivered.size > 500) this.delivered.delete(this.delivered.values().next().value);
    if (typeof body === 'object' && body !== null) this.onMail(from, body);
  }

  // Public notices: open rooms that anybody can join.

  listen(topic, callback) {
    for (const { office } of this.boards) office.listen(`${PREFIX}/${topic}`, (notice) => {
      try {
        callback(JSON.parse(notice));
      } catch {
        // not one of ours
      }
    });
  }

  unlisten(topic) {
    for (const { office } of this.boards) office.unlisten(`${PREFIX}/${topic}`);
  }

  shout(topic, notice) {
    for (const { office } of this.boards) office.shout(`${PREFIX}/${topic}`, JSON.stringify(notice));
  }
}
