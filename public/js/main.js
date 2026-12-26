import { Audio } from './audio.js';
import { loadAssets } from './assets.js';
import { Game } from './game.js';
import { Input } from './input.js';
import { Online } from './online.js';
import { drawBotView } from './render.js';
import { Settings } from './settings.js';
import { UI } from './ui.js';

const FRAME = 1000 / 60; // the rules run at 60 frames a second on every screen
const splash = document.getElementById('splash');
const splashText = document.getElementById('splash-text');

const settings = new Settings();
const input = new Input(settings);
const audio = new Audio(settings);

// The game draws on a 640 x 400 canvas. The canvas on the page is a whole number
// of times larger, so every pixel stays sharp and the same size.
const small = document.createElement('canvas');
small.width = 640;
small.height = 400;
const smallCtx = small.getContext('2d', { alpha: false });
const screen = document.getElementById('screen');
const screenCtx = screen.getContext('2d', { alpha: false });

function draw(game) {
  game.draw(smallCtx);
  const pixels = screen.clientWidth * devicePixelRatio;
  const scale = Math.min(5, Math.max(1, Math.ceil(pixels / 640 - 0.05)));
  if (screen.width !== 640 * scale) {
    screen.width = 640 * scale;
    screen.height = 400 * scale;
  }
  screenCtx.imageSmoothingEnabled = false;
  screenCtx.drawImage(small, 0, 0, screen.width, screen.height);
  if (settings.botView && game.terrain) drawBotView(screenCtx, game.terrain, screen.width / 320);
}

function run(game, ui) {
  let last = performance.now();
  let behind = 0;
  const update = () => {
    const now = performance.now();
    // After a pause (another tab, a slow moment) go on from here, do not catch up.
    behind = Math.min(behind + now - last, FRAME * 6);
    last = now;
    while (behind >= FRAME) {
      game.update();
      behind -= FRAME;
    }
  };
  const loop = () => {
    update();
    draw(game);
    ui.sync();
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);

  // Browsers stop the loop in a tab that nobody looks at, and slow down its timers.
  // An online game has to go on for the others. Timers of a worker keep their pace.
  let clock = null;
  setInterval(() => {
    const wanted = document.hidden && game.online.role !== null;
    if (wanted === (clock !== null)) return;
    clock?.terminate();
    clock = wanted ? new Worker(URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${FRAME})`]))) : null;
    if (clock) clock.onmessage = update;
  }, 500);
}

/** The room of an invite link: #join=name.code */
function roomFromLink() {
  const [, name, code] = /^#join=(.+)\.([0-9a-f]+)$/.exec(location.hash) ?? [];
  try {
    return name ? { name: decodeURIComponent(name), code } : null;
  } catch {
    return null;
  }
}

/** The first click also allows the browser to play sound. */
function waitForPlayer() {
  return new Promise((resolve) => {
    const go = (e) => {
      if (e.type === 'keydown' && (e.metaKey || e.ctrlKey || e.altKey)) return;
      removeEventListener('keydown', go, true);
      splash.removeEventListener('click', go);
      resolve();
    };
    addEventListener('keydown', go, true);
    splash.addEventListener('click', go);
  });
}

async function start() {
  const sounds = audio.load();
  const assets = await loadAssets((part) => {
    splashText.textContent = `Loading ${Math.round(part * 100)}%`;
  });
  await document.fonts.load('16px "Mr Boom"').catch(() => {});

  const game = new Game({ assets, audio, input, settings });
  game.online = new Online(game);
  const ui = new UI({ game, assets, audio, input, settings });
  splashText.textContent = matchMedia('(pointer: coarse)').matches ? 'Tap to play' : 'Press any key';
  await waitForPlayer();

  audio.unlock();
  for (const type of ['pointerup', 'keydown', 'touchend']) addEventListener(type, () => audio.unlock());
  splash.remove();
  input.releaseAll();
  game.openTitle();
  ui.show();
  run(game, ui);
  if (settings.username) game.online.setName(settings.username);
  const room = roomFromLink();
  if (room) game.online.join(room.name, room.code);
  addEventListener('hashchange', () => {
    const next = roomFromLink();
    if (next) game.online.join(next.name, next.code);
  });
  window.mrBomber = { game, input, settings, audio, ui }; // for the tests and the curious
  await sounds;
  saveForOffline().catch(() => {}); // the game works without it
}

start().catch((error) => {
  console.error(error);
  splashText.textContent = 'Could not load the game. Reload the page to try again.';
});

/** Saves the game for playing without internet. */
async function saveForOffline() {
  if (!('serviceWorker' in navigator) || !isSecureContext) return;
  await navigator.serviceWorker.register('sw.js');
  const { active } = await navigator.serviceWorker.ready;
  const files = performance.getEntriesByType('resource').map((entry) => entry.name);
  active.postMessage([location.href.split('#')[0], ...files.filter((url) => url.startsWith(location.origin))]);
}
