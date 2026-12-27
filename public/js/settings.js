// Everything a player can change. The first group is remembered by the browser;
// the commands below it start fresh on every visit.

export const TeamMode = { Off: 0, Color: 1, Sex: 2 };
export const TEAM_MODE_NAMES = ['Off', 'Colors', 'Boys vs girls'];

// Each action has up to two keys. The names are key positions (KeyboardEvent.code),
// so they are at the same place on every keyboard layout.
export const KEY_PRESETS = {
  // Ctrl is not a good bomb key in a browser: Ctrl+W closes the tab, and
  // Ctrl+arrow switches desktops on a Mac.
  browser: [
    { up: ['KeyW'], down: ['KeyS'], left: ['KeyA'], right: ['KeyD'], bomb: ['Space'], remote: ['KeyE'] },
    {
      up: ['ArrowUp'], down: ['ArrowDown'], left: ['ArrowLeft'], right: ['ArrowRight'],
      bomb: ['Slash', 'ControlRight'], remote: ['Period', 'ShiftRight'],
    },
  ],
  original: [
    { up: ['KeyW'], down: ['KeyS'], left: ['KeyA'], right: ['KeyD'], bomb: ['ControlLeft'], remote: ['ShiftLeft'] },
    {
      up: ['ArrowUp'], down: ['ArrowDown'], left: ['ArrowLeft'], right: ['ArrowRight'],
      bomb: ['ControlRight'], remote: ['ShiftRight'],
    },
  ],
};

const REMEMBERED = {
  username: '', // for playing online
  teamMode: TeamMode.Off,
  keys: KEY_PRESETS.browser,
  touch: 'auto', // on-screen pad: 'auto', 'on' or 'off'
  music: 0.6,
  effects: 0.8,
  muted: false,
  voices: 0.7, // how loud people in an online room are. Not part of `muted`
  voiceMode: 'all', // who hears whom in our own room: 'all', 'team' or 'off'
  talkKey: 'KeyV', // hold it to talk
  microphone: '', // its id in this browser. '': the one the computer uses
  microphoneName: '', // finds it again if the browser has given it a new id
  commandKeys: false, // F1 to F5
};

const COMMANDS = {
  god: false,
  noClip: false,
  monsters: true,
  botView: false,
  level: null, // null: a random level every round
};

const STORE = 'mr-bomber';

export class Settings {
  constructor() {
    Object.assign(this, structuredClone(REMEMBERED), COMMANDS);
    try {
      const saved = JSON.parse(localStorage.getItem(STORE)) ?? {};
      for (const key of Object.keys(REMEMBERED)) {
        if (typeof saved[key] === typeof REMEMBERED[key]) this[key] = saved[key];
      }
    } catch {
      // No storage, or nothing usable in it: the defaults are fine.
    }
    this.readFlags(decodeURIComponent(location.hash.slice(1)));
  }

  save() {
    try {
      localStorage.setItem(STORE, JSON.stringify(Object.fromEntries(Object.keys(REMEMBERED).map((k) => [k, this[k]]))));
    } catch {
      // Private window: the settings last until the page closes.
    }
  }

  /** The start flags of the older versions, for example  #-d --god -l 3  */
  readFlags(text) {
    const flags = text.split(/\s+/);
    if (flags.includes('-d')) this.commandKeys = true;
    if (flags.includes('--god')) this.god = true;
    if (flags.includes('--noclip')) this.noClip = true;
    if (flags.includes('-m')) this.monsters = false;
    if (flags.includes('-z')) this.music = 0;
    const level = Number.parseInt(flags[flags.indexOf('-l') + 1], 10);
    if (flags.includes('-l') && level >= 0 && level < 8) this.level = level;
  }
}
