// Keyboards, gamepads and the on-screen pad. Port of Controller.cs.
//
// Every controller answers `is('bomb')` and so on. After `reset()` a key that is
// still held counts as released until it is pressed again, so the press that
// closes one screen does not act on the next one.

const Key = {
  up: 1, down: 2, left: 4, right: 8, bomb: 16, remote: 32,
  start: 64, continue: 128, menu: 256, back: 512, addBot: 1024, jump: 2048,
};
export const ACTIONS = ['up', 'down', 'left', 'right', 'bomb', 'remote', 'jump'];

class Controller {
  constructor(id, name) {
    this.id = id;
    this.name = name;
    this.state = 0;
    this.mask = -1;
  }

  is(key) {
    return (this.state & Key[key]) !== 0;
  }

  reset() {
    this.mask = ~this.read();
    this.state = 0;
  }

  update() {
    const now = this.read();
    this.mask |= ~now;
    this.state = now & this.mask;
  }

  /** Can someone play with it? */
  get canPlay() {
    return true;
  }
}

/** One half of the keyboard. */
class KeyboardPlayer extends Controller {
  constructor(input, index) {
    super(`keyboard${index + 1}`, `Keyboard ${index + 1}`);
    this.input = input;
    this.index = index;
  }

  get keys() {
    return this.input.settings.keys[this.index];
  }

  read() {
    let state = 0;
    for (const action of ACTIONS) {
      if (this.keys[action].some((code) => this.input.isDown(code))) state |= Key[action];
    }
    return state;
  }
}

/** Enter, Esc, P and B: they belong to no player. */
class SystemKeys extends Controller {
  constructor(input) {
    super('system', 'Keyboard');
    this.input = input;
  }

  get canPlay() {
    return false;
  }

  read() {
    const { input } = this;
    const down = (code) => input.isDown(code) && !input.isPlayerKey(code) && code !== input.settings.talkKey;
    let state = 0;
    if (down('Enter') || down('NumpadEnter')) state |= Key.start;
    if (down('Escape')) state |= Key.menu | Key.back;
    if (down('KeyP')) state |= Key.menu;
    if (down('KeyB')) state |= Key.addBot;
    if (input.anyDown) state |= Key.continue;
    return state;
  }
}

const DEAD_ZONE = 0.5;

class Gamepad extends Controller {
  constructor(index) {
    super(`gamepad${index + 1}`, `Gamepad ${index + 1}`);
    this.index = index;
  }

  get pad() {
    return navigator.getGamepads?.()[this.index] ?? null;
  }

  get canPlay() {
    return this.pad?.connected ?? false;
  }

  read() {
    const { pad } = this;
    if (!pad) return 0;
    const pressed = (button) => pad.buttons[button]?.pressed ?? false;
    const [x = 0, y = 0] = pad.axes;
    let state = 0;
    if (y < -DEAD_ZONE || pressed(12)) state |= Key.up;
    if (y > DEAD_ZONE || pressed(13)) state |= Key.down;
    if (x < -DEAD_ZONE || pressed(14)) state |= Key.left;
    if (x > DEAD_ZONE || pressed(15)) state |= Key.right;
    if (pressed(0)) state |= Key.bomb;
    if (pressed(1)) state |= Key.remote | Key.back | Key.addBot;
    if (pressed(2) || pressed(3)) state |= Key.jump;
    if (pressed(9)) state |= Key.menu;
    if ([0, 1, 2, 3].some(pressed)) state |= Key.continue;
    return state;
  }
}

/** The on-screen pad. The page calls `set`. */
class TouchPad extends Controller {
  constructor(input) {
    super('touch', 'Touch');
    this.input = input;
    this.held = new Set();
    this.tapped = new Set();
  }

  get canPlay() {
    return this.input.touchVisible;
  }

  set(key, down) {
    if (down) {
      if (!this.held.has(key)) this.tapped.add(key);
      this.held.add(key);
    } else {
      this.held.delete(key);
    }
  }

  /** Only one direction at a time. */
  steer(direction) {
    for (const key of ['up', 'down', 'left', 'right']) this.set(key, key === direction);
  }

  read() {
    let state = 0;
    for (const key of this.held) state |= Key[key];
    for (const key of this.tapped) state |= Key[key];
    return state;
  }

  update() {
    super.update();
    this.tapped.clear();
  }
}

export class Input {
  constructor(settings) {
    this.settings = settings;
    this.down = new Set();
    this.tapped = new Set(); // pressed since the last frame, even if already released
    this.touchVisible = false;
    this.capture = null; // gets the next key instead of the game: changing a key
    this.onKey = () => {};

    this.keyboards = [new KeyboardPlayer(this, 0), new KeyboardPlayer(this, 1)];
    this.touch = new TouchPad(this);
    this.gamepads = [0, 1, 2, 3].map((i) => new Gamepad(i));
    this.controllers = [...this.keyboards, ...this.gamepads, this.touch, new SystemKeys(this)];

    addEventListener('keydown', (e) => this.keyDown(e));
    addEventListener('keyup', (e) => this.down.delete(e.code));
    addEventListener('blur', () => this.releaseAll());
  }

  keyDown(e) {
    if (this.capture) {
      e.preventDefault();
      if (!e.repeat) this.capture(e.code);
      return;
    }
    const target = e.target instanceof Element ? e.target : null;
    if (target?.closest('input')) return;
    // Someone who walks through the page with Tab presses buttons with these.
    if (target?.closest('button') && ['Enter', 'NumpadEnter', 'Space'].includes(e.code)) return;
    if (e.metaKey || e.altKey) return;
    // Leave Ctrl+R, Ctrl+T and so on to the browser, unless Ctrl is a game key.
    if (e.ctrlKey && !this.isPlayerKey('ControlLeft') && !this.isPlayerKey('ControlRight')) return;
    if (this.isPlayerKey(e.code)) e.preventDefault();
    if (e.repeat) return;
    this.down.add(e.code);
    this.tapped.add(e.code);
    this.onKey(e);
  }

  isDown(code) {
    return this.down.has(code) || this.tapped.has(code);
  }

  /** Talking to the others is not "press any key". */
  get anyDown() {
    return [...this.down, ...this.tapped].some((code) => code !== this.settings.talkKey);
  }

  /** Is the key for talking in an online room down? */
  get talkDown() {
    const { talkKey } = this.settings;
    return this.isDown(talkKey) && !this.isPlayerKey(talkKey);
  }

  isPlayerKey(code) {
    return this.settings.keys.some((keys) => ACTIONS.some((action) => keys[action].includes(code)));
  }

  get usesCtrl() {
    return this.isPlayerKey('ControlLeft') || this.isPlayerKey('ControlRight');
  }

  releaseAll() {
    this.down.clear();
    this.tapped.clear();
    this.touch.held.clear();
    this.touch.tapped.clear();
  }

  update() {
    for (const controller of this.controllers) controller.update();
    this.tapped.clear();
  }

  reset() {
    for (const controller of this.controllers) controller.reset();
  }

  /** Is this key down on any controller? */
  is(key) {
    return this.controllers.some((controller) => controller.is(key));
  }

  /** Controllers someone can play with right now. */
  get playable() {
    return this.controllers.filter((controller) => controller.canPlay);
  }
}
