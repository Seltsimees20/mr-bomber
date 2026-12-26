// A connection between two browsers that finds its own way.
//
// It starts out directly, browser to browser (WebRTC). If the networks in between
// refuse that, or a direct connection breaks down later on, the same conversation
// goes on over the relay (relay/worker.js). Messages are numbered and kept until
// the other side confirms them, so that none gets lost or arrives twice when the
// road changes. The side that called decides which road both of them use.

// --- the direct road ----------------------------------------------------------

const ICE_SERVERS = globalThis.MR_BOMBER_NET?.ice ?? [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
/** How long to collect what the other side needs, so that it fits in one or two letters. */
const COLLECT = 300;

/** Throws where WebRTC does not exist. Some blockers remove it from the browser. */
class DirectRoad {
  constructor(caller, events, onSignal) {
    this.onSignal = onSignal;
    this.closed = false;
    this.outbox = {};
    this.early = [];
    this.queue = Promise.resolve();
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    this.pc = pc;
    // Both sides create the same two channels with fixed numbers, so nothing has to be announced.
    this.messages = pc.createDataChannel('messages', { negotiated: true, id: 0, ordered: true });
    this.fast = pc.createDataChannel('fast', { negotiated: true, id: 1, ordered: false, maxRetransmits: 0 });
    this.fast.binaryType = 'arraybuffer';

    pc.onicecandidate = ({ candidate }) => { if (candidate) this.post({ ice: [candidate.toJSON()] }); };
    pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === 'complete') this.flush(); };
    const opened = () => { if (this.ready && !this.closed) events.onReady(); };
    this.messages.onopen = opened;
    this.fast.onopen = opened;
    this.messages.onclose = () => { if (!this.closed) events.onGone(); };
    this.messages.onmessage = ({ data }) => events.onText(String(data));
    this.fast.onmessage = ({ data }) => events.onFast(data);
    if (caller) this.call(false);
  }

  get ready() {
    return this.messages.readyState === 'open' && this.fast.readyState === 'open';
  }

  /** The route is interrupted, for example because someone went from wifi to mobile. */
  get broken() {
    return ['disconnected', 'failed'].includes(this.pc.connectionState);
  }

  /** Looks for a new route. For the side that called. */
  restart() {
    this.call(true);
  }

  call(iceRestart) {
    this.run(async () => {
      await this.pc.setLocalDescription(await this.pc.createOffer({ iceRestart }));
      this.post({ sdp: this.pc.localDescription.toJSON() });
    });
  }

  post(part) {
    if (part.sdp) this.outbox.sdp = part.sdp;
    if (part.ice) this.outbox.ice = [...(this.outbox.ice ?? []), ...part.ice];
    this.outboxTimer ??= setTimeout(() => this.flush(), COLLECT);
  }

  flush() {
    clearTimeout(this.outboxTimer);
    this.outboxTimer = undefined;
    const signal = this.outbox;
    this.outbox = {};
    if (!this.closed && (signal.sdp || signal.ice)) this.onSignal(signal);
  }

  /** One step at a time: WebRTC does not like being asked two things at once. */
  run(task) {
    this.queue = this.queue.then(task).catch((error) => {
      if (!this.closed) console.warn('Connection step failed', error);
    });
  }

  signal(signal) {
    this.run(async () => {
      if (this.closed) return;
      if (signal.sdp) {
        await this.pc.setRemoteDescription(signal.sdp);
        if (signal.sdp.type === 'offer') {
          await this.pc.setLocalDescription(await this.pc.createAnswer());
          this.post({ sdp: this.pc.localDescription.toJSON() });
        }
        for (const c of this.early.splice(0)) await this.pc.addIceCandidate(c);
      }
      for (const c of signal.ice ?? []) {
        if (this.pc.remoteDescription) await this.pc.addIceCandidate(c);
        else this.early.push(c);
      }
    });
  }

  send(message) {
    if (this.messages.readyState === 'open') this.messages.send(message);
  }

  /** May get lost, never waits. When the line is clogged, skip this one: a newer one is coming. */
  sendFast(data) {
    if (this.fast.readyState === 'open' && this.fast.bufferedAmount < 64 * 1024) this.fast.send(data);
  }

  close() {
    this.closed = true;
    clearTimeout(this.outboxTimer);
    this.pc.close();
  }
}

// --- the road over the relay ------------------------------------------------------

/** An address at the relay's door, see functions/relay.js. */
export function relayUrl(query = {}, socket = false) {
  const url = new URL('relay', location.origin + location.pathname);
  url.search = new URLSearchParams(query).toString();
  if (socket) url.protocol = url.protocol.replace('http', 'ws');
  return url;
}

let relayAnswer = null;

/** Whether this site has a relay. Asks only once, unless there was no answer. */
export function hasRelay() {
  relayAnswer ??= fetch(relayUrl(), { cache: 'no-store' })
    // Without a relay, some hosts answer with a "not found" page, and some with the game itself.
    .then(async (r) => r.ok && /json/.test(r.headers.get('content-type') ?? '') && (await r.json()).relay === true)
    .catch(() => {
      relayAnswer = null;
      return false;
    });
  return relayAnswer;
}

const RETRY = [300, 1000, 2000, 3000];
const CLOGGED = 4 * 1024;

/** A WebSocket to the address the page came from: it gets through wherever the page itself does. */
class RelayRoad {
  constructor(room, side, events) {
    this.address = relayUrl({ room, side }, true);
    this.events = events;
    this.ready = false;
    this.closed = false;
    this.tries = 0;
    this.connect();
  }

  connect() {
    const socket = new WebSocket(this.address);
    this.socket = socket;
    socket.binaryType = 'arraybuffer';
    socket.onmessage = ({ data }) => {
      if (this.closed) return;
      if (typeof data !== 'string') this.events.onFast(data);
      else if (data !== 'together') this.events.onText(data);
      else {
        this.tries = 0;
        this.ready = true;
        this.events.onReady();
      }
    };
    socket.onclose = () => {
      this.ready = false;
      if (!this.closed) this.timer = setTimeout(() => this.connect(), RETRY[Math.min(this.tries++, RETRY.length - 1)]);
    };
  }

  send(message) {
    if (this.socket.readyState === WebSocket.OPEN) this.socket.send(message);
  }

  sendFast(data) {
    if (this.socket.readyState === WebSocket.OPEN && this.socket.bufferedAmount < CLOGGED) this.socket.send(data);
  }

  close() {
    this.closed = true;
    this.ready = false;
    clearTimeout(this.timer);
    this.socket.close();
  }
}

// --- the link ---------------------------------------------------------------------

const CONNECT_TIME = 20000;
/** How long a direct connection may take before the relay joins in. */
const HEAD_START = 3500;
const LOOK_EVERY = 1000;
/** Every second look also sends a ping, so this much silence means that something is wrong. */
const QUIET = 4500;
const SILENCE = 14000;
/** Time between two attempts to repair a direct connection. */
const REPAIR_EVERY = 6000;

/** Where a link gets its roads from. The tests bring their own. */
const REAL_ROADS = {
  direct(...details) {
    if (globalThis.MR_BOMBER_NET?.noDirect) return null;
    try {
      return new DirectRoad(...details);
    } catch (error) {
      console.warn('No direct connections in this browser', error);
      return null;
    }
  },
  hasRelay,
  relay: (...details) => new RelayRoad(...details),
};

export class Link {
  /**
   * `room` names the meeting point at the relay. Both sides must know it, and nobody else.
   * events: onSignal(signal) goes by mail; onOpen(); onMessage(message); onFast(data);
   * onClose('unreachable' never got through, 'lost' went silent, 'closed' hung up)
   */
  constructor(caller, room, events, roads = REAL_ROADS) {
    this.caller = caller;
    this.room = room;
    this.events = events;
    this.roads = roads;
    this.ping = null; // round trip in ms, once measured
    this.relay = null;
    this.road = null; // the road in use
    this.pick = 0; // how many times the caller has picked one
    this.opened = false;
    this.closed = false;
    this.startedAt = performance.now();
    this.heard = this.startedAt; // the other side was last heard at all
    this.heardOnRoad = this.startedAt; // and on the road in use
    this.sent = 0;
    this.received = 0;
    this.unconfirmed = [];
    this.looks = 0;
    this.repairedAt = -Infinity;
    this.detourSince = null; // since when the relay is standing in for a direct connection
    this.askedForRelay = false;
    this.direct = roads.direct(caller, this.listen(() => this.direct), (signal) => events.onSignal(signal));
    this.pulse = setInterval(() => this.look(), LOOK_EVERY);
    this.headStart = setTimeout(() => { if (!this.opened) this.takeRelay(true); }, HEAD_START);
    // Not from inside the constructor: the owner does not have this link yet.
    if (!this.direct) queueMicrotask(() => this.takeRelay(true));
  }

  /** Whether everything goes through the relay at the moment. */
  get viaRelay() {
    return this.road !== null && this.road === this.relay;
  }

  signal(signal) {
    if (this.closed) return;
    if (signal.relay) this.takeRelay(false);
    if (signal.sdp || signal.ice) this.direct?.signal(signal);
  }

  listen(road) {
    return {
      onReady: () => this.ready(road()),
      onText: (message) => {
        if (this.closed) return;
        this.hear(road());
        this.read(road(), message);
      },
      onFast: (data) => {
        if (this.closed) return;
        this.hear(road());
        try {
          this.events.onFast(data);
        } catch (error) {
          console.warn('Ignored a broken packet', error);
        }
      },
      onGone: () => {
        const gone = road();
        if (gone === this.direct) this.direct = null;
        if (gone === this.road) this.end('closed');
      },
    };
  }

  hear(road) {
    this.heard = performance.now();
    if (road === this.road) this.heardOnRoad = this.heard;
  }

  // --- which road ---

  takeRelay(tell) {
    if (this.closed) return;
    if (tell && !this.askedForRelay) {
      this.askedForRelay = true;
      this.events.onSignal({ relay: true });
    }
    if (this.relay) return;
    this.roads.hasRelay().then((yes) => {
      if (!yes || this.closed || this.relay) return;
      this.relay = this.roads.relay(this.room, this.caller ? 'guest' : 'host', this.listen(() => this.relay));
    });
  }

  leaveRelay() {
    this.relay?.close();
    this.relay = null;
    this.askedForRelay = false;
    this.detourSince = null;
  }

  ready(road) {
    if (this.closed || !this.caller) return;
    // Directly is better. The relay only counts while there is nothing else.
    const needed = !this.road || road === this.road || road === this.direct || this.isRoadQuiet;
    if (!needed) return;
    this.road = road;
    this.heardOnRoad = performance.now(); // from now on it has to prove itself
    road.send(`>${++this.pick} ${this.received}`);
    this.resend();
  }

  /** Both sides are on this road now. */
  settle(road) {
    if (road === this.direct) this.leaveRelay();
    else this.detourSince ??= performance.now();
    if (this.opened) return;
    this.opened = true;
    clearTimeout(this.headStart);
    this.sendPing();
    this.events.onOpen();
  }

  get isRoadQuiet() {
    return performance.now() - this.heardOnRoad > QUIET;
  }

  look() {
    const now = performance.now();
    if (!this.opened) {
      if (now - this.startedAt > CONNECT_TIME) this.end('unreachable');
      return;
    }
    if (this.looks++ % 2 === 0) this.sendPing();
    if (now - this.heard > SILENCE) {
      this.end('lost');
      return;
    }

    const { direct, relay } = this;
    if (this.road === direct) {
      if (this.isRoadQuiet) {
        if (relay?.ready) this.ready(relay);
        else this.takeRelay(true);
      } else if (relay && this.looks % 10 === 0) this.leaveRelay(); // all is well again
    } else if (direct && this.detourSince !== null && now - this.detourSince > CONNECT_TIME) {
      // It has had its chance. From now on it is the relay.
      this.direct = null;
      direct.close();
      return;
    }
    // If the route broke (wifi to mobile, say), look for a new one.
    if (this.caller && direct?.broken && now - this.repairedAt > REPAIR_EVERY) {
      this.repairedAt = now;
      direct.restart();
    }
  }

  // --- what goes over it ---
  //
  //   #n text    message number n
  //   ?time n    ping, and "I have got everything up to message n"
  //   !time n    the answer to it
  //   >pick n    from the caller: we use this road from now on
  //   <pick n    the answer to it
  //   x          goodbye

  read(road, message) {
    const rest = message.slice(1);
    const space = rest.indexOf(' ');
    const first = rest.slice(0, space);
    const second = rest.slice(space + 1);
    switch (message[0]) {
      case '#': {
        const n = Number(first);
        if (n !== this.received + 1) return; // a repeat
        this.received = n;
        try {
          this.events.onMessage(JSON.parse(second));
        } catch (error) {
          console.warn('Ignored a broken message', error);
        }
        break;
      }
      case '?':
        this.confirmed(Number(second));
        road.send(`!${first} ${this.received}`);
        break;
      case '!':
        this.confirmed(Number(second));
        this.ping = Math.round(performance.now() - Number(first));
        break;
      case '>': {
        const pick = Number(first);
        if (pick <= this.pick) return; // the caller has changed its mind since
        this.pick = pick;
        this.road = road;
        this.heardOnRoad = this.heard;
        this.confirmed(Number(second));
        road.send(`<${pick} ${this.received}`);
        this.resend();
        this.settle(road);
        break;
      }
      case '<':
        this.confirmed(Number(second));
        if (Number(first) === this.pick) this.settle(road);
        break;
      case 'x':
        this.end('closed');
        break;
      default:
    }
  }

  confirmed(n) {
    this.unconfirmed = this.unconfirmed.filter((m) => m.n > n);
  }

  resend() {
    for (const m of this.unconfirmed) this.road?.send(m.text);
  }

  sendPing() {
    this.road?.send(`?${performance.now()} ${this.received}`);
  }

  /** Arrives, and in order. */
  send(message) {
    if (this.closed) return;
    const m = { n: ++this.sent, text: `#${this.sent} ${JSON.stringify(message)}` };
    this.unconfirmed.push(m);
    if (this.road?.ready) this.road.send(m.text);
  }

  /** May get lost. */
  sendFast(data) {
    if (this.road?.ready) this.road.sendFast(data);
  }

  end(why) {
    if (this.closed) return;
    const { opened } = this;
    this.shut();
    this.events.onClose(opened ? why : 'unreachable');
  }

  close() {
    if (this.closed) return;
    this.road?.send('x');
    this.shut();
  }

  shut() {
    this.closed = true;
    clearInterval(this.pulse);
    clearTimeout(this.headStart);
    // Let a goodbye still go out.
    setTimeout(() => {
      this.direct?.close();
      this.relay?.close();
    }, 100);
  }
}
