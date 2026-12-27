// What the browser version adds to the rules, and the files of the site.

import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { PowerUpType, TerrainType } from '../public/js/engine/constants.js';
import { Hop, Human } from '../public/js/engine/player.js';
import { Cell, Terrain } from '../public/js/engine/terrain.js';
import { makeTeams } from '../public/js/game.js';
import { TeamMode, addMissingKeys } from '../public/js/settings.js';

const site = new URL('../public/', import.meta.url);
const keys = (...down) => ({ is: (key) => down.includes(key) });

function roundWith(cheats, controller) {
  const terrain = new Terrain(1, { cheats });
  const player = new Human(terrain, 0, 0, controller);
  terrain.addPlayer(player);
  player.x = 16;
  player.y = 16;
  return { terrain, player };
}

test('god mode: a bomb on your own cell does not hurt', () => {
  for (const god of [false, true]) {
    const { terrain, player } = roundWith({ god }, keys('bomb'));
    for (let i = 0; i < 300; i++) terrain.update();
    assert.equal(player.isAlive, god);
  }
});

test('walk through walls: breakable walls only', () => {
  for (const noClip of [false, true]) {
    const { terrain, player } = roundWith({ noClip }, keys('right'));
    for (let i = 0; i < 600; i++) terrain.update();
    // Row 1 of this level is walls from 3 to 15, then the solid border at 18.
    assert.equal(player.cellX, noClip ? 17 : 2);
  }
});

test('the wall commands work in the middle of a round', () => {
  const { terrain } = roundWith({}, keys());
  const walls = () => terrain.data.filter((c) => c.type === TerrainType.TemporaryWall).length;
  assert.ok(walls() > 50);
  terrain.detonateAllWalls(false);
  assert.equal(walls(), 0);
});

// --- the kangaroo ---

/** Somebody on a kangaroo in the top left corner, who presses `hand.down`. Right of them are free cells. */
function rider(row = '#*  - #           #') {
  const hand = { down: [], is: (key) => hand.down.includes(key) };
  const { terrain, player } = roundWith({}, hand);
  const types = { '#': TerrainType.PermanentWall, '-': TerrainType.TemporaryWall };
  [...row].forEach((letter, x) => terrain.setCell(x, 1, new Cell(types[letter] ?? TerrainType.Free)));
  player.mount();
  const run = (frames) => { for (let i = 0; i < frames; i++) terrain.update(); };
  run(70);
  return { terrain, player, hand, run };
}

test('an egg: a kangaroo and one more life, and a second one is of no use', () => {
  const { terrain, player } = roundWith({}, keys());
  for (const life of [1, 1]) {
    terrain.setCell(1, 1, terrain.createPowerUp(PowerUpType.Kangaroo));
    for (let i = 0; i < 70; i++) terrain.update();
    assert.deepEqual([player.isRiding, player.lives, player.x], [true, life, 16]);
  }
  assert.equal(terrain.getCell(1, 1).type, TerrainType.Free);
});

test('a jump goes two cells ahead, over walls too', () => {
  const { player, hand, run } = rider('#*- # -#          #');
  hand.down = ['right', 'jump'];
  run(65);
  assert.deepEqual([player.cellX, player.x % 16], [3, 0]); // over the breakable wall
  run(65);
  assert.deepEqual([player.cellX, player.x % 16], [5, 0]); // over the solid one
  run(200);
  assert.equal(player.cellX, 5); // no place to land behind the next: up and down
  assert.equal(player.isRiding, true);
});

test('who runs towards a wall jumps when standing in front of it', () => {
  const { player, hand, run } = rider('#*   -            #');
  hand.down = ['right'];
  run(45); // between two cells, just before the wall
  hand.down = ['right', 'jump'];
  run(80);
  assert.equal(player.cellX, 6);
});

test('flames pass under a kangaroo in the air', () => {
  for (const jumps of [false, true]) {
    const { terrain, player, hand, run } = rider('#*#               #');
    terrain.setCell(1, 2, new Cell(TerrainType.PermanentWall)); // so it goes up and down
    terrain.putBomb(1, 1, 1, false, null);
    terrain.getCell(1, 1).countdown = 20;
    hand.down = jumps ? ['jump'] : [];
    run(1);
    hand.down = [];
    run(80);
    assert.equal(player.isRiding, jumps);
    assert.equal(player.isAlive, true); // without the jump, the kangaroo died instead
    assert.equal(player.lives, jumps ? 1 : 0);
  }
});

test('after a hit you are on your own feet again', () => {
  const { terrain, player, hand, run } = rider();
  terrain.detonateBomb(2, 1);
  hand.down = ['right'];
  terrain.putBomb(1, 1, 1, false, null);
  terrain.detonateBomb(1, 1);
  run(1);
  assert.equal(player.hop, Hop.Off);
  run(60);
  assert.deepEqual([player.isRiding, player.hop, player.lives, player.isAlive], [false, Hop.None, 0, true]);
  assert.ok(player.x > 16);
});

test('keys that were saved before there was a jump key', () => {
  const old = () => ({ up: ['KeyW'], down: ['KeyS'], left: ['KeyA'], right: ['KeyD'], bomb: ['Space'], remote: ['KeyE'] });
  const saved = [old(), { ...old(), bomb: ['Comma'] }];
  addMissingKeys(saved);
  assert.deepEqual(saved.map((k) => k.jump), [['KeyQ'], []]);
});

test('teams', () => {
  const sizes = (count, mode) => makeTeams(Array.from({ length: count }, (_, i) => i), mode).map((t) => t.players.join(''));
  assert.deepEqual(sizes(3, TeamMode.Off), ['0', '1', '2']);
  assert.deepEqual(sizes(5, TeamMode.Color), ['01', '23', '4']);
  assert.deepEqual(sizes(2, TeamMode.Color), ['0', '1']);
  assert.deepEqual(sizes(5, TeamMode.Sex), ['024', '13']);
});

test('every file the page asks for exists, in the same upper and lower case', () => {
  const names = new Set(readdirSync(site, { recursive: true }).map((f) => f.replaceAll('\\', '/')));
  const html = readFileSync(new URL('index.html', site), 'utf8');
  const css = readFileSync(new URL('style.css', site), 'utf8');
  const manifest = JSON.parse(readFileSync(new URL('manifest.webmanifest', site), 'utf8'));
  const assets = readFileSync(new URL('js/assets.js', site), 'utf8');
  const audio = readFileSync(new URL('js/audio.js', site), 'utf8');
  const quoted = (text) => [...text.matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1]);

  const wanted = [
    ...[...html.matchAll(/(?:src|href)="([^":]+)"/g)].map((m) => m[1]),
    ...[...css.matchAll(/url\("([^"]+)"\)/g)].map((m) => m[1]),
    ...manifest.icons.map((i) => i.src),
    ...quoted(assets.match(/SHEETS = \[([^\]]+)\]/)[1]).map((n) => `gfx/${n}.webp`),
    ...quoted(audio.match(/SONGS = \[([^\]]+)\]/)[1]).map((n) => `music/${n}.mp3`),
    ...quoted(audio.match(/EFFECTS = \{([^}]+)\}/)[1]).map((n) => `sound/${n}.wav`),
    'sound/addbot.wav',
  ];
  assert.ok(wanted.length > 60);
  assert.deepEqual(wanted.filter((f) => !names.has(f)), []);

  for (const file of names) {
    if (!file.endsWith('.js') || !file.startsWith('js/')) continue;
    const url = new URL(file, site);
    for (const [, path] of readFileSync(url, 'utf8').matchAll(/from '(\.[^']+)'/g)) {
      assert.ok(existsSync(new URL(path, url)), `${file} imports ${path}`);
    }
  }
});
