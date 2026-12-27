// The buttons around and on top of the game. Each one calls the method in
// game.js that the matching key or start flag of the original calls.

import { Feature } from './engine/constants.js';
import { maps } from './engine/maps.js';
import { Terrain } from './engine/terrain.js';
import { SCALE } from './assets.js';
import { MAX_PLAYERS, LobbyScreen, MatchScreen } from './game.js';
import { ACTIONS } from './input.js';
import { drawTerrain } from './render.js';
import { hasRelay } from './net/link.js';
import { NAME_MAX } from './net/mail.js';
import { KEY_PRESETS, TEAM_MODE_NAMES } from './settings.js';

const $ = (id) => document.getElementById(id);
const DRAWER_WIDTH = 364;
const NAME_COLORS = ['#b8326f', '#a31212', '#2f5290', '#1c6b22'];

const LOOKS = ['White boy', 'White girl', 'Red boy', 'Red girl', 'Blue boy', 'Blue girl', 'Green boy', 'Green girl'];

/** el('button', { class: 'key', onclick }, 'text', child) */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else if (value !== undefined && value !== null && value !== false) node.setAttribute(name, value === true ? '' : value);
  }
  node.append(...children.filter((c) => c !== null && c !== undefined));
  return node;
}

/** A picture of the game as an icon. */
function icon(picture, size = 18) {
  const canvas = el('canvas', { width: size * SCALE, height: size * SCALE, 'aria-hidden': 'true' });
  const ctx = canvas.getContext('2d');
  const fit = Math.min(1, size / picture.width, size / picture.height);
  ctx.setTransform(fit, 0, 0, fit,
    ((size - picture.width * fit) / 2) * SCALE, ((size - picture.height * fit) / 2) * SCALE);
  // Clipped: a shrunken picture must not pick up the grid lines around it.
  ctx.beginPath();
  ctx.rect(1, 1, picture.width * SCALE - 2, picture.height * SCALE - 2);
  ctx.clip();
  ctx.imageSmoothingEnabled = fit === 1;
  picture.draw(ctx, 0, 0);
  return canvas;
}

// Icons of the rail on a 12 x 12 grid: x y width height.
const RAIL_ICONS = {
  pause: '2 1 3 10 7 1 3 10',
  play: '3 1 2 10 5 2 2 8 7 3 2 6 9 5 1 2',
  controls: '2 3 8 1 1 4 10 4 0 6 3 4 9 6 3 4',
  sound: '1 4 2 4 3 3 1 6 4 2 1 8 5 1 1 10 7 4 1 4 9 2 1 8',
  mic: '4 0 4 7 2 5 1 3 9 5 1 3 3 8 6 1 5 9 2 2 3 11 6 1',
  muted: '1 4 2 4 3 3 1 6 4 2 1 8 5 1 1 10 7 4 1 1 8 5 1 2 9 4 1 1 7 7 1 1 9 7 1 1',
  online: '4 0 4 1 2 1 2 1 8 1 2 1 1 2 1 2 10 2 1 2 0 4 1 4 11 4 1 4 1 8 1 2 10 8 1 2 2 10 2 1 8 10 2 1 4 11 4 1 1 4 10 1 1 7 10 1 4 1 1 10 7 1 1 10',
  fullscreen: '1 1 4 2 1 1 2 4 7 1 4 2 9 1 2 4 1 9 4 2 1 7 2 4 7 9 4 2 9 7 2 4',
};
function railIcon(name) {
  const n = RAIL_ICONS[name].split(' ').map(Number);
  let path = '';
  for (let i = 0; i < n.length; i += 4) path += `M${n[i]} ${n[i + 1]}h${n[i + 2]}v${n[i + 3]}h${-n[i + 2]}z`;
  if (name === 'controls') path += 'M3 5v1h-1v1h1v1h1v-1h1v-1h-1v-1zM8 5v1h1v-1zM7 7v1h1v-1z';
  return `<svg viewBox="0 0 12 12" aria-hidden="true"><path fill-rule="${name === 'controls' ? 'evenodd' : 'nonzero'}" d="${path}"/></svg>`;
}

const KEY_NAMES = {
  Space: 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
  ControlLeft: 'Left Ctrl', ControlRight: 'Right Ctrl', ShiftLeft: 'Left Shift', ShiftRight: 'Right Shift',
  AltLeft: 'Left Alt', AltRight: 'Right Alt', Enter: 'Enter', Tab: 'Tab', Backspace: 'Backspace',
  Slash: '/', Period: '.', Comma: ',', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']',
  Backslash: '\\', Minus: '-', Equal: '=', Backquote: '`', IntlBackslash: '<',
};
const ARROWS = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' };
/** The microphone, crossed out while it is off. */
const micIcon = (on) => railIcon('mic').replace('</svg>', on ? '</svg>' : '<path fill="#d3222a" d="M0 1l1-1 11 11-1 1z"/></svg>');
const VOICE_MODES = [['all', 'Everybody'], ['team', 'Team'], ['off', 'Off']];

const PANELS = ['online', 'commands', 'controls', 'sound'];

const NAME_STATES = {
  empty: 'You are playing offline. With a username, friends can invite you',
  invalid: '3 to 12 letters or digits',
  checking: 'Checking',
  mine: 'It is yours. Friends can invite you while this page is open',
  taken: 'Somebody is using this name right now. Try another one',
  offline: 'No connection to other players right now. Trying again',
};
const INVITE_STATES = {
  calling: 'Calling',
  asked: 'Has got your invite',
  absent: 'Does not have the game open. Still trying',
  no: 'Said no',
  gone: 'Did not answer',
};

const ACTION_NAMES = { up: 'Up', down: 'Down', left: 'Left', right: 'Right', bomb: 'Bomb', remote: 'Remote', jump: 'Jump, on a kangaroo' };

export class UI {
  constructor({ game, assets, audio, input, settings }) {
    Object.assign(this, { game, assets, audio, input, settings });
    this.panel = null;
    this.layoutMap = null; // what is printed on the keys, where the browser tells
    this.shown = {}; // what `sync` last wrote to the page
    this.knowJump = new Set(); // controllers whose player has been told how a kangaroo jumps
    this.typed = ''; // for IDDQD and IDCLEV1 to 8
    this.toastTimer = 0;
    this.wasPlaying = false;

    game.onPanel = (name) => this.openPanel(name);
    game.online.say = (text) => this.toast(text);
    game.online.changed = () => {
      this.onlineChanged = true;
      this.nameChanged?.();
    };
    this.onlineChanged = true;
    input.onKey = (e) => this.key(e);
    navigator.keyboard?.getLayoutMap?.().then((map) => {
      this.layoutMap = map;
      this.updateKeyNames();
    }).catch(() => {});

    this.wireRail();
    this.wireLobby();
    this.wireTouch();
    this.wireInvitation();
    this.wirePage();
    this.updateKeyNames();
  }

  /**
   * The first screen. Resolves to true once the player has a username of their own,
   * and to false for playing offline: then the game does not connect to anything.
   */
  welcome(room) {
    const { settings, audio } = this;
    const { online, installer } = this.game;
    const name = $('username');
    const say = (text, state) => {
      $('username-state').textContent = text;
      $('username-state').dataset.state = state;
    };
    if (room) $('welcome-title').textContent = `${room.name} invites you. Choose a username`;
    $('splash-text').textContent = 'Mr. Bomber';
    $('welcome').hidden = false;
    name.value = settings.username;

    const network = () => {
      const isOut = navigator.onLine === false;
      $('play-offline').classList.toggle('key-main', isOut);
      $('play-online').classList.toggle('key-main', !isOut);
      say(isOut ? 'No internet right now. You can play offline' : '', '');
    };
    network();
    addEventListener('online', network);
    addEventListener('offline', network);
    installer.changed = () => { $('install').hidden = !installer.offer; };
    installer.changed();
    $('install').addEventListener('click', () => installer.install());
    if (navigator.onLine === false) $('play-offline').focus();
    else if (!matchMedia('(pointer: coarse)').matches) name.select();

    return new Promise((resolve) => {
      let asked = false;
      const enter = (withOthers) => {
        this.nameChanged = null;
        installer.changed = () => {}; // the main menu looks for itself
        removeEventListener('online', network);
        removeEventListener('offline', network);
        resolve(withOthers);
      };
      this.nameChanged = () => {
        if (!asked) return;
        const { state } = online.mailbox;
        if (state === 'mine') enter(true);
        else if (state === 'offline') say('No connection to other players right now. Trying again, or play offline', state);
        else say(NAME_STATES[state], state);
      };
      name.addEventListener('input', () => {
        asked = false;
        network();
      });
      $('welcome').addEventListener('submit', (e) => {
        e.preventDefault();
        audio.unlock(); // now, because the browser allows it only during a click or key press
        if (name.value.trim() === '') {
          say('Type a name first, 3 to 12 letters or digits', 'invalid');
          name.focus();
          return;
        }
        asked = true;
        online.setName(name.value);
        this.nameChanged();
      });
      $('play-offline').addEventListener('click', () => {
        audio.unlock();
        online.goOffline();
        enter(false);
      });
    });
  }

  show() {
    $('stage').hidden = false;
    $('rail').hidden = false;
    this.layout();
  }

  // --- page ----------------------------------------------------------------

  wirePage() {
    addEventListener('resize', () => this.layout());
    document.addEventListener('fullscreenchange', () => this.layout());
    addEventListener('gamepadconnected', () => this.devicesChanged());
    addEventListener('gamepaddisconnected', () => this.devicesChanged());
    navigator.mediaDevices?.addEventListener?.('devicechange', () => { this.shown.microphone = undefined; });

    // A clicked button must not keep the focus, or the bomb key would press it again.
    document.addEventListener('click', (e) => {
      if (e.detail > 0) e.target.closest('button')?.blur();
    });
    // Any click works as "press a key" on the result screens.
    $('screen').addEventListener('click', () => this.continue());
    $('continue').addEventListener('click', () => this.continue());

    document.addEventListener('visibilitychange', () => {
      const { screen, online } = this.game;
      if (document.hidden && screen instanceof MatchScreen && !online.together) screen.pause();
      this.audio.suspend(document.hidden);
    });
    addEventListener('beforeunload', (e) => {
      const { screen, online } = this.game;
      if (!(screen instanceof MatchScreen)) return;
      // With Ctrl as a bomb key, Ctrl+W would end the match without asking.
      // And when the host leaves, the match is over for everybody.
      if ((this.input.usesCtrl && !document.fullscreenElement) || (online.hosting && online.together)) e.preventDefault();
    });
  }

  continue() {
    if (this.game.screen?.ready) this.game.screen.next();
  }

  layout() {
    const { clientWidth: width, clientHeight: height } = document.documentElement;
    const upright = width / height < 1.1;
    const short = height < 480;
    const touch = this.touchWanted;
    const docked = this.panel !== null && !upright && width >= 1000;
    const rail = short && touch ? 100 : 64;

    let stageWidth;
    let x;
    let y;
    if (upright) {
      stageWidth = Math.min(width, (height - 64 - (touch ? 230 : 0)) * 1.6);
      x = (width - stageWidth) / 2;
      y = 64;
    } else {
      const room = width - (docked ? DRAWER_WIDTH : 0);
      // Small phone: room on both sides, so the pad does not cover the level.
      stageWidth = Math.min(height * 1.6, room - rail * (short && touch ? 2 : 1));
      x = Math.min((room - stageWidth) / 2, room - rail - stageWidth);
      y = (height - stageWidth / 1.6) / 2;
    }

    const unit = stageWidth / 320;
    const { style, classList } = document.body;
    style.setProperty('--u', `${unit}px`);
    style.setProperty('--stage-x', `${Math.round(x)}px`);
    style.setProperty('--stage-y', `${Math.round(y)}px`);
    style.setProperty('--menu-size', Math.max(2, Math.round((unit * 11) / 8)));
    style.setProperty('--name-size', Math.max(2, Math.floor(unit)));
    this.game.compact = upright && unit < 1.9;
    classList.toggle('upright', upright);
    classList.toggle('docked', docked);
    classList.toggle('tight', !upright && short && touch);
    classList.toggle('compact', this.game.compact);
    classList.toggle('touch', touch);
    this.input.touchVisible = touch;
  }

  toast(text) {
    const toast = $('toast');
    toast.textContent = text;
    toast.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => toast.classList.remove('show'), 1200 + text.length * 45);
  }

  // --- every frame: show what changed ---------------------------------------

  /** Calls `write` only when `value` is not what it was. */
  when(name, value, write) {
    if (this.shown[name] === value) return;
    this.shown[name] = value;
    write(value);
  }

  sync() {
    const { game, settings } = this;
    const { screen, online } = game;
    const inLobby = screen instanceof LobbyScreen;
    const inMatch = screen instanceof MatchScreen;

    this.when('menu', screen.menu, (menu) => this.renderMenu(menu));
    if (screen.menu) this.syncMenu(screen.menu);

    this.when('lobby', inLobby && !screen.menu, (on) => { $('lobby').hidden = !on; });
    if (inLobby) this.syncLobby(screen);

    const waits = online.isGuest && (inMatch ? online.session?.waiting : !inLobby && screen.tick > 120);
    this.when('waits', Boolean(waits), (on) => { $('continue').disabled = on; });
    this.when('continue', waits ? `Waiting for ${online.host.name}` : screen.ready ? screen.buttonText : '', (text) => {
      $('continue').hidden = text === '';
      $('continue').textContent = text;
    });

    this.when('pause', inMatch ? (screen.paused ? 'play' : 'pause') : inLobby ? 'pause' : '', (state) => {
      const button = $('rail-pause');
      button.disabled = state === '';
      button.innerHTML = railIcon(state || 'pause');
      const label = state === 'play' ? 'Resume' : inLobby || online.together ? 'Menu' : 'Pause';
      button.setAttribute('aria-label', label);
      button.title = `${label} (Esc)`;
    });
    this.when('muted', settings.muted, (on) => { $('rail-sound').innerHTML = railIcon(on ? 'muted' : 'sound'); });

    const playing = inMatch && !screen.paused;
    this.when('touch', Boolean(this.touchWanted && playing && screen.playerOf(this.input.touch)), (on) => {
      $('touch').hidden = !on;
      if (!on) this.input.touch.held.clear();
    });
    if (playing) {
      this.syncTouch();
      this.explainKangaroo();
    }
    this.when('guest', online.isGuest, () => { if (this.panel === 'commands') this.refreshPanel(); });
    if (this.onlineChanged) this.syncOnline();
    this.syncPings();
    this.syncVoices();
    if (this.panel === 'sound') this.syncMicrophone();

    const botView = settings.botView && game.terrain;
    this.when('botView', Boolean(botView), (on) => { $('bot-view').hidden = !on; });
    if (botView) $('bot-view').textContent = game.terrain.players.map((p) => `${LOOKS[p.index]}: ${p.describe()}`).join('\n');
  }

  renderMenu(menu) {
    const box = $('menu');
    box.hidden = menu === null;
    this.shown.menuState = undefined;
    if (!menu) {
      box.replaceChildren();
      return;
    }
    this.menuBomb = el('canvas', { width: 32, height: 32, 'aria-hidden': 'true' });
    box.replaceChildren(...menu.items.map((item, i) => el('button', {
      onclick: () => menu.enter(i),
      onpointerenter: (e) => { if (e.pointerType === 'mouse') menu.select(i); },
    }, item.label())));
  }

  syncMenu(menu) {
    // Menus and buttons share these: opening the drawer from the title, for example.
    if ($('menu').children.length !== menu.items.length) this.renderMenu(menu);
    const state = `${menu.selected}|${menu.items.map((item) => item.label()).join('|')}`;
    this.when('menuState', state, () => {
      [...$('menu').children].forEach((button, i) => {
        button.textContent = menu.items[i].label();
        button.classList.toggle('selected', i === menu.selected);
        if (i === menu.selected) button.append(this.menuBomb);
      });
    });
    const ctx = this.menuBomb.getContext('2d');
    ctx.clearRect(0, 0, 32, 32);
    this.assets.cells.bomb.at(this.game.screen.tick / 16).draw(ctx, 0, 0);
  }

  // --- rail ----------------------------------------------------------------

  wireRail() {
    const { game } = this;
    $('rail-online').innerHTML = railIcon('online');
    $('rail-controls').innerHTML = railIcon('controls');
    $('rail-fullscreen').innerHTML = railIcon('fullscreen');
    $('rail-commands').append(icon(this.assets.cells.bomb.at(0), 16));
    $('rail-commands').firstChild.style.width = '32px';

    $('rail-pause').addEventListener('click', () => this.togglePause());
    for (const name of PANELS) {
      $(`rail-${name}`).addEventListener('click', () => this.openPanel(this.panel === name ? null : name));
    }
    $('rail-fullscreen').hidden = !document.fullscreenEnabled;
    $('rail-fullscreen').addEventListener('click', () => this.toggleFullscreen());
    for (const id of ['rail-mic', 'lobby-mic']) $(id).addEventListener('click', () => game.online.voice.toggle());
    $('drawer-close').addEventListener('click', () => this.openPanel(null));
    this.game = game;
  }

  togglePause() {
    const { screen } = this.game;
    if (screen instanceof MatchScreen) {
      if (screen.paused) screen.resume();
      else screen.pause();
    } else if (screen instanceof LobbyScreen) {
      if (screen.menu) screen.closeMenu();
      else screen.openMenu();
    }
  }

  async toggleFullscreen() {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      return;
    }
    try {
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    } catch {
      this.toast('This browser does not allow full screen here');
      return;
    }
    // Chrome and Edge: Esc and Ctrl+W now belong to the game (hold Esc to leave).
    navigator.keyboard?.lock?.().catch(() => {});
    screen.orientation?.lock?.('landscape').catch(() => {});
  }

  // --- lobby ---------------------------------------------------------------

  get lobby() {
    return this.game.screen instanceof LobbyScreen ? this.game.screen : null;
  }

  wireLobby() {
    $('join').addEventListener('click', () => this.joinFromPage());
    $('add-bot').addEventListener('click', () => this.lobby?.addBot());
    $('start').addEventListener('click', () => this.lobby?.start());
    $('go-online').addEventListener('click', () => this.openPanel(this.panel === 'online' ? null : 'online'));
    $('team-mode').append(el('span', {}, 'Teams'), ...TEAM_MODE_NAMES.map((name, mode) => el('button', {
      role: 'radio', onclick: () => this.game.setTeamMode(mode),
    }, name)));
  }

  joinFromPage() {
    if (this.lobby && !this.lobby.join()) {
      this.toast(this.game.roster.length >= MAX_PLAYERS && this.game.roster.every((p) => p.controller || p.guest)
        ? 'All 8 places are taken'
        : 'No free controls. Connect a gamepad, or add a bot');
    }
  }

  syncLobby(lobby) {
    const { online } = this.game;
    const { isGuest } = online;
    this.when('lobbyGuest', isGuest ? online.host.name : '', (host) => {
      $('team-mode').querySelectorAll('button').forEach((b) => { b.disabled = host !== ''; });
      $('start').disabled = host !== '';
      $('start').firstChild.textContent = host ? `Waiting for ${host}` : 'Start';
      $('start').lastChild.hidden = host !== '';
    });
    this.when('teamMode', isGuest ? online.hostTeamMode : this.settings.teamMode, (mode) => {
      $('team-mode').querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-checked', String(i === mode)));
    });
    const { players } = lobby;
    const full = players.length >= MAX_PLAYERS;
    this.when('noBots', full || isGuest, (on) => { $('add-bot').disabled = on; });
    // Names are left out: the player may be typing one.
    const state = players.map((p) => p.controller?.id ?? p.user ?? 'bot').join() + this.game.compact + isGuest;
    this.when('players', state, () => this.renderBoards(lobby));
    players.forEach((player, i) => {
      const name = $('boards').children[i].firstChild;
      if (name !== document.activeElement && name.value !== player.name) name.value = player.name;
    });
  }

  renderBoards(lobby) {
    const { players } = lobby;
    const typing = [...$('boards').children].findIndex((board) => board.contains(document.activeElement));
    const { online } = this.game;
    $('boards').replaceChildren(...Array.from({ length: MAX_PLAYERS }, (_, i) => {
      const style = `--col:${i % 4};--row:${Math.floor(i / 4)};--color:${NAME_COLORS[i >> 1]}`;
      const player = players[i];
      if (!player) {
        return el('button', { class: 'board board-empty', style, 'aria-label': `Join, place ${i + 1}`, onclick: () => this.joinFromPage() });
      }
      const isTheirs = !player.controller && (player.guest || online.isGuest);
      return el('div', { class: 'board', style },
        el('input', {
          value: player.name, disabled: Boolean(isTheirs), maxlength: 4, spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', 'aria-label': `Name of player ${i + 1}`,
          oninput: (e) => {
            e.target.value = e.target.value.toLowerCase().replace(/[^a-z0-9!.:/()?-]/g, '');
            player.name = e.target.value;
            online.rename(player);
          },
          onblur: (e) => {
            player.name = e.target.value || (player.controller ? this.game.freeName() : 'bot');
            e.target.value = player.name;
            online.rename(player);
          },
          onkeydown: (e) => { if (e.key === 'Enter' || e.key === 'Escape') e.target.blur(); },
        }),
        player.controller
          ? el('button', { class: 'control', title: 'Change controls', onclick: () => this.lobby?.changeController(i) }, this.controllerName(player.controller))
          : player.user
            ? el('button', {
              class: 'control user', 'data-user': player.guest, 'aria-label': `Mute ${player.user}`,
              onclick: () => online.voice.setMuted(player.guest, !online.voice.muted.has(player.guest)),
            }, player.user)
            : el('span', { class: 'control bot' }, 'Computer'),
        lobby.mayRemove(i)
          ? el('button', { class: 'key remove', 'aria-label': `Remove ${player.name}`, onclick: () => this.lobby?.remove(i) }, 'x')
          : null);
    }));
    if (typing !== -1) $('boards').children[typing].querySelector('input:enabled')?.focus();
  }

  /** What a player looks for: the keys, not "Keyboard 1". */
  controllerName(controller) {
    if (!controller.keys) return controller.name;
    const { up, left, down, right } = controller.keys;
    const names = [up, left, down, right].map((codes) => this.keyName(codes[0]));
    if (up[0] === 'ArrowUp' && down[0] === 'ArrowDown') return 'Arrows';
    return names.every((n) => n.length === 1) ? names.join('') : controller.name;
  }

  devicesChanged() {
    if (this.panel === 'controls') this.openPanel('controls');
  }

  // --- on-screen pad ---------------------------------------------------------

  get touchWanted() {
    const { touch } = this.settings;
    return touch === 'on' || (touch === 'auto' && matchMedia('(pointer: coarse)').matches);
  }

  wireTouch() {
    const { touch } = this.input;
    const pad = $('pad');
    let finger = null;
    const steer = (e) => {
      const box = pad.getBoundingClientRect();
      const x = (e.clientX - box.left) / box.width - 0.5;
      const y = (e.clientY - box.top) / box.height - 0.5;
      let direction = null;
      if (Math.hypot(x, y) > 0.09) {
        if (Math.abs(x) > Math.abs(y)) direction = x < 0 ? 'left' : 'right';
        else direction = y < 0 ? 'up' : 'down';
      }
      touch.steer(direction);
      for (const arrow of pad.children) arrow.classList.toggle('down', arrow.dataset.dir === direction);
    };
    const release = (e) => {
      if (e.pointerId !== finger) return;
      finger = null;
      touch.steer(null);
      for (const arrow of pad.children) arrow.classList.remove('down');
    };
    pad.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      finger = e.pointerId;
      pad.setPointerCapture(finger);
      steer(e);
    });
    pad.addEventListener('pointermove', (e) => { if (e.pointerId === finger) steer(e); });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) pad.addEventListener(type, release);

    for (const [id, key] of [['touch-bomb', 'bomb'], ['touch-remote', 'remote'], ['touch-jump', 'jump']]) {
      const button = $(id);
      const set = (down) => {
        touch.set(key, down);
        button.classList.toggle('down', down);
      };
      button.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        button.setPointerCapture(e.pointerId);
        set(true);
      });
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) button.addEventListener(type, () => set(false));
    }
    $('touch').addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /** The first time somebody at this computer sits on one. */
  explainKangaroo() {
    const { input, game } = this;
    const buttons = [];
    for (const controller of input.playable) {
      if (this.knowJump.has(controller.id) || !game.screen.playerOf(controller)?.isRiding) continue;
      this.knowJump.add(controller.id);
      const keys = controller.keys?.jump;
      if (!keys) buttons.push(controller === input.touch ? 'Jump' : 'X');
      else if (keys.length > 0) buttons.push(`the ${this.keyNames(keys)} key`);
      else this.toast('Choose a key for jumping in Controls');
    }
    if (buttons.length > 0) this.toast(`A kangaroo! Press ${buttons.join(' or ')} to go over walls and flames`);
  }

  syncTouch() {
    const me = this.game.screen.playerOf(this.input.touch);
    if (!me) return;
    this.when('bombs', me.isAlive ? Math.max(0, me.bombsLeft) : 0, (n) => { $('touch-bombs').textContent = n === 1 ? '1 left' : `${n} left`; });
    this.when('remote', me.isAlive && me.has(Feature.RemoteControl), (on) => { $('touch-remote').disabled = !on; });
    this.when('jump', me.isAlive && me.isRiding, (on) => { $('touch-jump').hidden = !on; });
  }

  // --- drawer --------------------------------------------------------------

  openPanel(name) {
    const { screen } = this.game;
    this.panel = name;
    this.input.capture = null;
    if (name !== 'sound') this.game.online.voice.test(false);
    $('drawer').hidden = name === null;
    for (const p of PANELS) $(`rail-${p}`).setAttribute('aria-expanded', p === name);
    if (name) {
      const body = $('drawer-body');
      const scroll = $('drawer-title').textContent.toLowerCase() === name ? body.scrollTop : 0;
      $('drawer-title').textContent = name;
      body.replaceChildren(...this[`${name}Panel`]());
      body.scrollTop = scroll;
    }
    this.game.online.browse(name === 'online');
    this.layout();
    // Where the drawer covers the game, the game waits.
    if (screen instanceof MatchScreen && !this.game.online.together && !document.body.classList.contains('docked')) {
      if (name && !screen.paused) {
        screen.pause();
        this.wasPlaying = true;
      } else if (!name && this.wasPlaying && screen.paused) {
        screen.resume();
      }
    }
    if (!name) this.wasPlaying = false;
  }

  refreshPanel() {
    if (this.panel) this.openPanel(this.panel);
  }

  /** Runs a command. In a drawer that covers the game, closes it to show the effect. */
  command(run, text) {
    if (!this.mayCommand()) return;
    if (!this.game.terrain) {
      this.toast('Start a match first');
      return;
    }
    run();
    if (text) this.toast(text);
    if (this.wasPlaying) this.openPanel(null);
  }

  mayCommand() {
    const { game } = this;
    if (!game.mayCommand) this.toast(`Only ${game.online.host.name} can do that in this room`);
    return game.mayCommand;
  }

  commandsPanel() {
    const { game, settings, assets } = this;
    const theirs = !game.mayCommand;
    const { cells, powerUps, levels, players, monsters } = assets;
    const button = (picture, name, hint, key, props) => el('button', { class: 'key command', ...props },
      icon(picture), el('span', {}, name, hint ? el('small', {}, hint) : null), key ? el('kbd', {}, key) : null);
    const toggle = (setting, picture, name, hint, key, change) => button(picture, name, hint, key, {
      'aria-pressed': String(settings[setting]),
      disabled: theirs && Boolean(change),
      onclick: () => {
        if (change) change(!settings[setting]);
        else settings[setting] = !settings[setting];
        settings.save();
        this.refreshPanel();
      },
    });

    const now = (run, text) => ({ disabled: theirs, onclick: () => this.command(run, text) });

    return [
      theirs ? el('p', {}, `You are in the room of ${game.online.host.name}, who has the commands here.`) : '',
      el('h3', {}, 'Do it now'),
      el('div', { class: 'commands' },
        button(cells.fire.at(3), 'Blow up all walls', 'Power-ups drop out of them', 'F1', now(() => game.blowUpWalls())),
        button(levels[1].wall.at(4), 'Clear all walls', 'Nothing drops out', 'F2', now(() => game.clearWalls())),
        button(levels[1].permanentWall.at(3), 'Start the apocalypse', 'Walls close in, 2 seconds from now', 'F3', now(() => game.startApocalypse(), 'Here it comes')),
        button(powerUps[8].at(0), 'Power everyone up', 'Remote control, kick and 10 seconds of speed', 'F5', now(() => game.powerUpEveryone())),
        button(assets.riders[0].normal[1].at(0), 'Kangaroos for everyone', `One more life, and ${this.keyNames(settings.keys[0].jump) || 'a key'} jumps over walls`, null, now(() => game.kangaroosForEveryone()))),
      el('h3', {}, 'Switches'),
      el('div', { class: 'commands' },
        toggle('god', powerUps[4].at(0), 'God mode', 'Nothing can kill people. Bots stay mortal', 'iddqd', (on) => game.setGod(on)),
        toggle('noClip', players[0].ghost[0].at(0), 'Walk through walls', 'And over bombs. Solid walls still stop you', null, (on) => game.setNoClip(on)),
        toggle('monsters', monsters[0].normal[0].at(0), 'Monsters', 'They fill the places without a player', null, (on) => game.setMonsters(on)),
        toggle('kangaroos', powerUps[11].at(0), 'Kangaroos', 'Their eggs are behind walls, from the next round on', null, (on) => { settings.kangaroos = on; }),
        toggle('botView', players[7].normal[0].at(0), 'Show what bots think', 'Danger map and their plans', 'F4'),
        toggle('commandKeys', cells.bomb.at(0), 'F1 to F5 on the keyboard', 'Off: the browser keeps these keys', null)),
      el('h3', {}, 'Level'),
      el('div', { class: 'levels', role: 'radiogroup', 'aria-label': 'Level' },
        el('button', { class: 'random', role: 'radio', disabled: theirs, 'aria-checked': String(settings.level === null), onclick: () => this.pickLevel(null) },
          el('b', {}, '?'), el('span', {}, 'Random')),
        ...maps.map((map, i) => el('button', { role: 'radio', disabled: theirs, 'aria-checked': String(settings.level === i), onclick: () => this.pickLevel(i) },
          this.levelPicture(i), el('span', {}, map.name)))),
      el('p', {}, 'Picking a level starts it at once and keeps it for the next rounds. Or type idclev and a number from 1 to 8.'),
    ];
  }

  pickLevel(level) {
    this.game.setLevel(level);
    this.refreshPanel();
    if (this.wasPlaying) this.openPanel(null);
  }

  levelPicture(level) {
    this.levelPictures ??= [];
    if (!this.levelPictures[level]) {
      const big = el('canvas', { width: 640, height: 400 });
      const terrain = new Terrain(level);
      terrain.timeLeft = 30 * 60; // no clock
      drawTerrain(big.getContext('2d'), this.assets, terrain, 0);
      const canvas = el('canvas', { width: 200, height: 125 });
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#5b8fd6';
      ctx.fillRect(0, 0, 200, 125);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(big, 0, 0, 200, 125);
      this.levelPictures[level] = canvas;
    }
    return this.levelPictures[level];
  }

  // --- online -----------------------------------------------------------------

  wireInvitation() {
    const answer = (yes) => {
      const { online } = this.game;
      const [invitation] = online.invitations.values();
      if (!invitation) return;
      if (yes) online.join(invitation.name, invitation.code);
      else online.decline(invitation.name);
    };
    $('invitation-yes').addEventListener('click', () => answer(true));
    $('invitation-no').addEventListener('click', () => answer(false));
  }

  onlinePanel() {
    const { settings } = this;
    const { online } = this.game;
    const input = (props) => el('input', {
      class: 'text', maxlength: NAME_MAX, spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', ...props,
    });
    const form = (run, ...children) => el('form', {
      onsubmit: (e) => {
        e.preventDefault();
        run();
      },
    }, ...children);

    const name = input({ value: online.me || settings.username, 'aria-label': 'Your username' });
    let typing;
    const claim = () => {
      clearTimeout(typing);
      online.setName(name.value);
    };
    // Wait for a pause, so that not every letter is looked up as a name of its own.
    name.addEventListener('input', () => {
      clearTimeout(typing);
      typing = setTimeout(claim, 700);
    });
    name.addEventListener('blur', () => { if (name.value !== online.me && name.value !== settings.username) claim(); });

    const friend = input({ placeholder: 'Their username', 'aria-label': 'Username of a friend' });
    const invite = () => {
      if (friend.value.trim()) online.invite(friend.value);
      friend.value = '';
    };

    this.online = {
      name,
      friend,
      connect: el('button', { class: 'key' }, 'Go online'),
      nameState: el('p', { class: 'name-state', role: 'status' }),
      play: el('div', {}),
      invites: el('ul', { class: 'people' }),
      open: el('button', { class: 'key command', onclick: () => online.setOpen(!online.isOpen) },
        el('span', {}, 'Open room', el('small', {}, 'Anybody can find it in their list and join'))),
      people: el('div', {}),
      voices: el('div', {}),
      rooms: el('div', {}),
      check: el('ul', { class: 'people' }),
    };
    const { connect, nameState, play, invites, open, people, voices, rooms, check } = this.online;
    this.online.host = el('div', {},
      el('h3', {}, 'Invite a friend'),
      form(invite, friend, el('button', { class: 'key' }, 'Invite')),
      invites,
      el('div', { class: 'commands' },
        el('button', { class: 'key command', onclick: () => this.copyLink() },
          el('span', {}, 'Copy invite link', el('small', {}, 'Whoever opens it is in your room'))),
        open));
    for (const part of ['nameState', 'play', 'invites', 'people', 'voiceChat', 'rooms', 'check']) this.shown[part] = undefined;
    this.onlineChanged = true;
    return [
      el('h3', {}, 'Your username'),
      form(claim, name, connect),
      nameState, play, this.online.host, people, voices, rooms,
      el('details', { ontoggle: () => { this.onlineChanged = true; } }, el('summary', {}, 'Connection check'), check),
    ];
  }

  /** Only we stop hearing them. */
  muteButton({ key, name }) {
    const { voice } = this.game.online;
    const isMuted = voice.muted.has(key);
    return el('button', {
      class: 'key key-small mute', 'data-mute': key, 'aria-pressed': String(isMuted), 'aria-label': `${isMuted ? 'Unmute' : 'Mute'} ${name}`,
      onclick: () => voice.setMuted(key, !isMuted),
    }, isMuted ? 'Muted' : 'Mute');
  }

  async copyLink() {
    const link = this.game.online.inviteLink;
    try {
      await navigator.clipboard.writeText(link);
      this.toast('Invite link copied');
    } catch {
      prompt('Copy this link:', link); // the browser does not let us
    }
  }

  /** Something about playing online has changed. */
  syncOnline() {
    this.onlineChanged = false;
    const { online } = this.game;
    const { role, mailbox } = online;
    const [invitation] = online.invitations.values();
    this.when('invitation', invitation?.name ?? '', (name) => {
      $('invitation').hidden = name === '';
      $('invitation-text').textContent = `${name} invites you to play`;
      if (name) this.audio.play('addplayer');
    });
    // In somebody's room now: show it, if the drawer is in the way.
    this.when('role', role, () => {
      if (role === 'guest' && this.panel === 'online' && !document.body.classList.contains('docked')) this.openPanel(null);
    });
    if (this.panel !== 'online') return;

    const { name, connect, nameState, play, host, invites, open, people, voices, rooms, check } = this.online;
    const { state } = mailbox;
    const ready = state === 'mine' || role !== null;
    name.disabled = role !== null;
    connect.hidden = state !== 'empty';
    this.when('nameState', online.wanted ? `Choose a username, and you are in the room of ${online.wanted.name}` : NAME_STATES[state], (text) => {
      nameState.textContent = text;
    });
    nameState.dataset.state = state;

    this.when('play', role === 'joining' || role === 'guest' ? `${role} ${online.host.name}` : '', () => {
      const text = { joining: 'Connecting to', guest: 'You are in the room of' }[role];
      play.replaceChildren(...(text ? [
        el('h3', {}, `${text} ${online.host.name}`),
        role === 'guest' ? el('p', { 'data-user': online.host.key, class: 'link-state' }) : '',
        el('div', { class: 'row' }, el('button', { class: 'key', onclick: () => online.leave() }, role === 'guest' ? 'Leave the room' : 'Cancel')),
      ] : []));
    });

    host.hidden = !ready || role === 'joining' || role === 'guest';
    open.setAttribute('aria-pressed', String(online.isOpen));
    const asked = [...online.invites.values()];
    this.when('invites', JSON.stringify(asked), () => {
      invites.replaceChildren(...asked.map((i) => el('li', {}, el('b', {}, i.name), el('small', {}, INVITE_STATES[i.state]))));
    });

    const guests = [...online.guests.values()];
    const muted = [...online.voice.muted].join();
    this.when('people', role === 'host' ? guests.map((g) => g.key + g.here).join() + muted + online.voiceMode || 'nobody' : '', (text) => {
      people.replaceChildren(...(text ? [
        el('h3', {}, 'In your room'),
        guests.length
          ? el('ul', { class: 'people' }, ...guests.map((g) => el('li', {},
            el('b', {}, g.name), el('small', { 'data-user': g.key, class: 'link-state' }, 'Connecting'),
            el('span', { class: 'buttons' },
              online.voiceMode === 'off' ? '' : this.muteButton(g),
              el('button', { class: 'key key-small', onclick: () => online.kick(g.key) }, 'Remove')))))
          : el('p', {}, 'Nobody yet. You can start and play against bots: friends come in when they are ready.'),
        el('div', { class: 'row' }, el('button', { class: 'key', onclick: () => online.leave() }, 'Close the room')),
      ] : []));
    });

    const { voice, voiceMode } = online;
    const others = role === 'guest' ? online.others : [];
    const talk = { mode: voiceMode, others: others.map((p) => p.name), on: voice.isOn, muted: [...voice.muted], role };
    this.when('voiceChat', role === 'host' || role === 'guest' ? JSON.stringify(talk) : '', (text) => {
      const key = this.keyName(this.settings.talkKey);
      voices.replaceChildren(...(text ? [
        el('h3', {}, 'Voice chat'),
        role === 'host' ? el('div', { class: 'segments', role: 'radiogroup', 'aria-label': 'Who hears whom' },
          ...VOICE_MODES.map(([mode, name]) => el('button', {
            role: 'radio', 'aria-checked': String(voiceMode === mode), onclick: () => online.setVoiceMode(mode),
          }, name))) : '',
        el('p', {}, {
          all: `Click the microphone to talk, or hold ${key}. Everybody in the room hears you.`,
          team: `Click the microphone to talk, or hold ${key}. During a match with teams, only your own team hears you.`,
          off: role === 'host' ? 'Nobody can talk.' : `${online.host.name} has switched it off.`,
        }[voiceMode]),
        role === 'guest' && voiceMode !== 'off' && others.length
          ? el('ul', { class: 'people' }, ...others.map((p) => el('li', {}, el('b', {}, p.name), this.muteButton(p)))) : '',
        voiceMode !== 'off' ? el('div', { class: 'row' }, el('button', { class: 'key', onclick: () => this.openPanel('sound') }, 'Microphone settings')) : '',
      ] : []));
    });

    const list = [...online.rooms].map(([key, r]) => ({ key, name: r.name, code: r.code, players: r.players, playing: r.playing }));
    this.when('rooms', ready && role === null ? JSON.stringify(list) : '', (text) => {
      rooms.replaceChildren(...(text ? [
        el('h3', {}, 'Open rooms'),
        list.length
          ? el('ul', { class: 'people' }, ...list.map((r) => el('li', {},
            el('b', {}, r.name), el('small', {}, `${r.players} of ${MAX_PLAYERS} players${r.playing ? ', playing' : ''}`),
            el('button', { class: 'key key-small', onclick: () => online.join(r.name, r.code) }, 'Join'))))
          : el('p', {}, 'No open rooms right now.'),
      ] : []));
    });

    if (check.parentNode.open) {
      hasRelay().then((relay) => {
        const lines = mailbox.routes.filter((r) => relay || r.name !== 'This site').map((r) => [r.name, r.state === 'down' ? 'No answer' : typeof r.echo === 'number' ? `Works, ${r.echo} ms` : 'Asking']);
        lines.push(['Relay', relay ? 'On, for networks that block direct connections' : 'This site has none']);
        this.when('check', JSON.stringify(lines), () => {
          check.replaceChildren(...lines.map(([service, text]) => el('li', {}, el('b', {}, service), el('small', {}, text))));
        });
      });
    }
  }

  /** Voice chat: the microphone button, and who is talking. */
  syncVoices() {
    const { online } = this.game;
    const { voice } = online;
    this.when('voices', voice.active, (on) => {
      $('rail-mic').hidden = !on;
      this.layout();
    });
    this.when('lobbyMic', online.role === 'host' || online.isGuest, (inRoom) => { $('go-online').hidden = inRoom; });
    $('lobby-mic').hidden = !voice.active;
    this.when('mic', `${voice.isOn}${voice.isHeld}${this.settings.talkKey}`, () => {
      const on = voice.isOn || voice.isHeld;
      const label = `${voice.isOn ? 'Switch the microphone off' : 'Switch the microphone on'}, or hold ${this.keyName(this.settings.talkKey)} to talk`;
      $('rail-mic').innerHTML = micIcon(on);
      $('rail-mic').title = label;
      $('rail-mic').setAttribute('aria-label', label);
      for (const id of ['rail-mic', 'lobby-mic']) $(id).setAttribute('aria-pressed', String(on));
      $('lobby-mic').firstChild.textContent = voice.isOn ? 'Mic on' : 'Mic';
      $('lobby-mic').lastChild.textContent = this.keyName(this.settings.talkKey);
    });
    if (!voice.active) {
      this.when('talking', '', () => { $('talking').hidden = true; });
      return;
    }

    const weTalk = voice.isTalking('');
    this.when('weTalk', weTalk, (on) => { for (const id of ['rail-mic', 'lobby-mic']) $(id).classList.toggle('talks', on); });
    const talking = online.others.filter((p) => voice.isTalking(p.key) && !voice.muted.has(p.key));
    this.when('talking', talking.map((p) => p.key).join(), () => {
      $('talking').hidden = talking.length === 0;
      $('talking').replaceChildren(...talking.map((p) => el('li', {}, p.name)));
    });
    // The boards of the lobby and the lists of the Online panel.
    for (const node of document.querySelectorAll('.board .user, .mute')) {
      const key = node.dataset.user ?? node.dataset.mute;
      node.classList.toggle('talks', voice.isTalking(key) && !voice.muted.has(key));
      node.classList.toggle('muted', voice.muted.has(key));
    }
  }

  /** How long the way to the others is. Changes all the time, so only the text does. */
  syncPings() {
    const { online } = this.game;
    if (online.role === null || this.game.screen.tick % 30 !== 0) return;
    const links = new Map([...online.guests.values()].filter((g) => g.here).map((g) => [g.key, g.link]));
    if (online.isGuest) links.set(online.host.key, online.host.link);
    document.querySelectorAll('[data-user]').forEach((node) => {
      const link = links.get(node.dataset.user);
      if (!link || link.ping === null) return;
      if (node.matches('.link-state')) {
        node.textContent = `${link.viaRelay ? 'Over the relay' : 'Connected directly'}, ${link.ping} ms`;
      } else {
        node.title = `${link.ping} ms`;
      }
    });
  }

  controlsPanel() {
    const { settings, input } = this;
    const keyMap = (keys, player) => el('div', { class: 'key-map' }, ...ACTIONS.map((action) => {
      const button = el('button', { class: `key ${action}`, onclick: () => this.changeKey(player, action, button) },
        el('small', {}, ACTION_NAMES[action]), ARROWS[keys[action][0]] ?? (this.keyNames(keys[action]) || 'None'));
      return button;
    }));
    const preset = (name, text) => el('button', {
      class: 'key', 'aria-pressed': String(JSON.stringify(settings.keys) === JSON.stringify(KEY_PRESETS[name])),
      onclick: () => {
        settings.keys = structuredClone(KEY_PRESETS[name]);
        this.keysChanged();
      },
    }, text);
    const pads = input.gamepads.filter((g) => g.pad);
    const talk = el('button', { class: 'key', onclick: () => this.changeTalkKey(talk) },
      input.isPlayerKey(settings.talkKey) ? 'None' : this.keyName(settings.talkKey));

    return [
      el('h3', {}, 'Keyboard 1'),
      keyMap(settings.keys[0], 0),
      el('h3', {}, 'Keyboard 2'),
      keyMap(settings.keys[1], 1),
      el('p', {}, 'Click a key above, then press the key you want. Esc cancels.'),
      el('div', { class: 'row' }, preset('browser', 'Browser keys'), preset('original', 'Original keys')),
      el('p', {}, 'The original keys use Ctrl for bombs. Use full screen with them: in a window, Ctrl+W closes the tab and Ctrl+arrow switches desktops on a Mac.'),
      el('h3', {}, 'Everyone'),
      el('dl', {},
        el('dt', {}, 'Enter'), el('dd', {}, 'Start the match'),
        el('dt', {}, 'Esc or P'), el('dd', {}, 'Pause and menu'),
        el('dt', {}, 'B'), el('dd', {}, 'Add a bot in the lobby')),
      el('h3', {}, 'Voice chat'),
      el('p', {}, 'Hold this key in an online room to talk to the others:'),
      el('div', { class: 'row' }, talk),
      el('h3', {}, 'Gamepads'),
      pads.length
        ? el('p', {}, ...pads.flatMap((g) => [`${g.name}: ${g.pad.id.replace(/\s*\(.*$/, '')}`, el('br')]))
        : el('p', {}, 'None found. Connect one and press a button on it.'),
      el('dl', {},
        el('dt', {}, 'Stick, D-pad'), el('dd', {}, 'Move'),
        el('dt', {}, 'A'), el('dd', {}, 'Join, bomb'),
        el('dt', {}, 'B'), el('dd', {}, 'Remote control. Add a bot in the lobby'),
        el('dt', {}, 'X or Y'), el('dd', {}, 'Jump, on a kangaroo'),
        el('dt', {}, 'Start'), el('dd', {}, 'Pause and menu')),
      el('h3', {}, 'Buttons on the screen'),
      el('div', { class: 'segments', role: 'radiogroup', 'aria-label': 'Buttons on the screen' },
        ...[['auto', 'On touch screens'], ['on', 'Always'], ['off', 'Never']].map(([value, text]) => el('button', {
          role: 'radio', 'aria-checked': String(settings.touch === value),
          onclick: () => {
            settings.touch = value;
            settings.save();
            this.refreshPanel();
          },
        }, text))),
    ];
  }

  changeKey(player, action, button) {
    this.refreshButton?.();
    button.classList.add('down');
    button.lastChild.textContent = 'Press a key';
    const { settings, input } = this;
    this.refreshButton = () => {
      this.refreshButton = null;
      input.capture = null;
      this.keysChanged();
    };
    input.capture = (code) => {
      if (code !== 'Escape') {
        const old = settings.keys[player][action];
        // The key had another job: that one takes over the old key.
        for (const keys of settings.keys) {
          for (const a of ACTIONS) {
            if (keys[a].includes(code)) keys[a] = keys[a].length > 1 ? keys[a].filter((c) => c !== code) : old;
          }
        }
        settings.keys[player][action] = [code];
      }
      this.refreshButton();
    };
  }

  changeTalkKey(button) {
    this.refreshButton?.();
    button.classList.add('down');
    button.textContent = 'Press a key';
    this.refreshButton = () => {
      this.refreshButton = null;
      this.input.capture = null;
      this.keysChanged();
    };
    this.input.capture = (code) => {
      if (code !== 'Escape') this.settings.talkKey = code;
      this.refreshButton();
    };
  }

  keysChanged() {
    this.settings.save();
    this.input.releaseAll();
    this.updateKeyNames();
    this.refreshPanel();
  }

  keyName(code) {
    if (KEY_NAMES[code]?.length > 1) return KEY_NAMES[code];
    const printed = this.layoutMap?.get(code);
    if (printed) return printed.toUpperCase();
    return KEY_NAMES[code] ?? code.replace(/^(Key|Digit)/, '').replace(/^Numpad/, 'Num ');
  }

  keyNames(codes) {
    return codes.map((code) => this.keyName(code)).join(' or ');
  }

  updateKeyNames() {
    const [one, two] = this.settings.keys;
    $('join-key').textContent = this.keyName(one.bomb[0]);
    this.shown.players = undefined;
    const line = (name, keys) =>
      `${name}: ${[keys.up, keys.left, keys.down, keys.right].map((c) => this.keyName(c[0])).join(' ')} - move  ` +
      `${this.keyNames(keys.bomb)} - bomb  ${this.keyNames(keys.remote)} - remote control  ` +
      `${keys.jump.length ? `${this.keyNames(keys.jump)} - jump with a kangaroo   ` : ' '}`;
    this.game.helpText = (
      'welcome to mr.bomber!!!   join with your bomb key or a click on a board.   ' +
      'press the bomb key again or enter to start.   ' +
      line('keyboard 1', one) + line('keyboard 2', two) +
      'gamepad: d-pad or left stick - move  a - bomb  b - remote control  x - jump with a kangaroo   ' +
      'nobody joined?  start shows a match of 8 bots.   '
    ).toLowerCase();
  }

  soundPanel() {
    const { settings, audio } = this;
    const slider = (setting, name, sample) => {
      const output = el('output', {}, String(Math.round(settings[setting] * 100)));
      return el('label', { class: 'slider' }, name, el('input', {
        type: 'range', min: 0, max: 100, value: Math.round(settings[setting] * 100),
        oninput: (e) => {
          settings[setting] = e.target.value / 100;
          output.textContent = e.target.value;
          audio.applyVolume();
          this.game.online.voice.applyVolume();
          settings.save();
        },
        onchange: () => { if (sample) audio.play(sample); },
      }), output);
    };
    return [
      slider('music', 'Music'),
      slider('effects', 'Effects', 'bang'),
      slider('voices', 'Voices'),
      el('div', { class: 'row' }, el('button', {
        class: 'key', 'aria-pressed': String(settings.muted),
        onclick: () => {
          settings.muted = !settings.muted;
          audio.applyVolume();
          settings.save();
          this.refreshPanel();
        },
      }, 'Mute the game')),
      el('p', {}, 'Voices are the people in an online room. You hear them even when the game is muted.'),
      el('h3', {}, 'Microphone'),
      ...this.microphonePart(),
    ];
  }

  /** Which microphone the voice chat uses, and whether it hears anything. */
  microphonePart() {
    const { voice } = this.game.online;
    if (!navigator.mediaDevices?.getUserMedia) return [el('p', {}, 'This browser has no voice chat here.')];
    this.microphone = {
      list: el('div', { class: 'segments list', role: 'radiogroup', 'aria-label': 'Microphone' }),
      level: el('div', { class: 'level', 'aria-hidden': 'true' }, el('i', {})),
      test: el('button', { class: 'key', onclick: () => voice.test(!voice.testing) }),
      hint: el('p', {}),
    };
    this.shown.microphone = undefined;
    const { list, level, test, hint } = this.microphone;
    return [list, level, el('div', { class: 'row' }, test), hint];
  }

  syncMicrophone() {
    const { voice } = this.game.online;
    if (!this.microphone) return;
    this.when('microphone', `${voice.testing}${voice.isOn}${voice.stream?.id}${this.settings.microphone}`, () => this.listMicrophones());
    if (!voice.stream) return;
    // From -60 dB, a quiet room, to -10 dB, somebody who shouts.
    const loud = Math.min(1, Math.max(0, (20 * Math.log10(voice.level + 1e-6) + 60) / 50));
    this.microphone.level.firstChild.style.transform = `scaleX(${loud.toFixed(3)})`;
    this.microphone.level.classList.toggle('talks', performance.now() - voice.loudAt < 480);
  }

  async listMicrophones() {
    const { settings } = this;
    const { voice } = this.game.online;
    const { list, level, test, hint } = this.microphone;
    const found = await voice.microphones();
    // Some browsers keep the names to themselves again once the microphone is off.
    if (found) this.microphones = found;
    const all = this.microphones ?? [];
    const chosen = all.find((m) => m.id === settings.microphone) ?? all.find((m) => m.name === settings.microphoneName);
    const choices = [{ id: '', name: 'Default' }, ...all];
    if (settings.microphone && !chosen) {
      choices.push({ id: settings.microphone, name: settings.microphoneName, note: found ? 'Not connected' : '' });
    }
    const now = settings.microphone && (chosen?.id ?? settings.microphone);
    list.hidden = choices.length === 1;
    list.replaceChildren(...choices.map(({ id, name, note }) => el('button', {
      role: 'radio', 'aria-checked': String(id === now), onclick: () => voice.choose({ id, name: id && name }),
    }, name, note ? el('small', {}, note) : null)));
    const none = found?.length === 0 && !voice.stream;
    level.hidden = !voice.stream;
    test.hidden = none || (voice.isOn && !voice.testing); // while it is on, the bar moves anyway
    test.textContent = voice.testing ? 'Stop the test' : list.hidden ? 'Choose a microphone' : 'Test the microphone';
    hint.textContent = none ? 'No microphone found. Connect one and it shows up here.'
      : voice.stream ? 'Say something. The bar is green when others would hear you.'
        : list.hidden ? 'For the voice chat in online rooms. The browser asks for permission first.'
          : 'For the voice chat in online rooms.';
  }

  // --- commands from the keyboard ---------------------------------------------

  key(e) {
    const { game, settings } = this;
    if (e.code === 'Escape' && this.panel) {
      this.input.releaseAll();
      this.openPanel(null);
      return;
    }

    const functionKeys = {
      F1: () => game.blowUpWalls(),
      F2: () => game.clearWalls(),
      F3: () => game.startApocalypse(),
      F4: () => { settings.botView = !settings.botView; },
      F5: () => game.powerUpEveryone(),
    };
    if (settings.commandKeys && functionKeys[e.code]) {
      e.preventDefault();
      if (e.code === 'F4' || this.mayCommand()) functionKeys[e.code]();
      this.refreshPanel();
      return;
    }

    // The secret words of the first web version.
    this.typed = (this.typed + e.key.toLowerCase()).slice(-7);
    if (this.typed.endsWith('iddqd') && this.mayCommand()) {
      game.setGod(!settings.god);
      this.toast(settings.god ? 'God mode on' : 'God mode off');
      this.refreshPanel();
    }
    const level = /idclev([1-8])$/.exec(this.typed);
    if (level && this.mayCommand()) {
      game.setLevel(level[1] - 1);
      this.toast(`Level: ${maps[level[1] - 1].name}`);
      this.refreshPanel();
    }
  }
}
