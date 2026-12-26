// Replays matches of the original C# game. For each one, original-matches.json
// has a checksum over the complete state of every frame: all cells, bombs,
// flames, players, bots and monsters. One pixel or one random number off, and
// the checksum is a different one.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Bot } from '../public/js/engine/bot.js';
import { TerrainType } from '../public/js/engine/constants.js';
import { maps } from '../public/js/engine/maps.js';
import { Human } from '../public/js/engine/player.js';
import { Random } from '../public/js/engine/random.js';
import { Terrain } from '../public/js/engine/terrain.js';

const matches = JSON.parse(readFileSync(new URL('original-matches.json', import.meta.url)));

/** A player that presses random keys, the same ones as in the C# run. */
class RandomKeys {
  constructor(seed) {
    this.random = new Random(seed);
    this.left = 0;
    this.keys = new Set();
  }

  tick() {
    if (this.left-- > 0) return;
    this.left = this.random.range(4, 40);
    this.keys = new Set([['up', 'down', 'left', 'right', 'none'][this.random.next(5)]]);
    if (this.random.next(4) === 0) this.keys.add('bomb');
    if (this.random.next(5) === 0) this.keys.add('remote');
  }

  is(key) {
    return this.keys.has(key);
  }
}

function describe(terrain, frame) {
  const cells = terrain.data.map((c) => {
    let text = `${c.type}${c.image ?? ''}${c.index},`;
    if (c.type === TerrainType.Bomb) {
      text += `b${[c.countdown, c.maxBoom, c.offsetX, c.offsetY, c.deltaX, c.deltaY, Number(c.remote)]};`;
    }
    if (c.type === TerrainType.PowerUp) text += `p${c.powerUp};`;
    return text;
  });
  const sprites = [...terrain.sprites()].map((s) => {
    const state = [
      s.x, s.y, s.isAlive ? s.direction ?? -1 : -1, s.animateIndex, s.frameIndex, s.features, s.skull ?? -1,
      s.unplugin, Number(s.isDie),
    ];
    if (s.maxBombs !== undefined) state.push(s.maxBoom, s.maxBombs, s.bombsPlaced, s.lives);
    return `${state};`;
  });
  const { timeLeft, sounds, result, winner } = terrain;
  return `${frame} ${timeLeft} ${sounds} ${result} ${winner}|${cells.join('')}|${sprites.join('')}\n`;
}

for (const { level, seed, players, frames, end } of matches) {
  test(`${maps[level].name}, match ${seed}: ${players} players, ${frames} frames`, () => {
    const terrain = new Terrain(level, { random: new Random(seed * 100 + level) });
    const humans = [];
    for (let i = 0; i < players; i++) {
      const team = seed % 4 === 0 ? Math.trunc(i / 2) : i;
      if (i < seed % 3) {
        humans.push(new RandomKeys(seed * 7 + i));
        terrain.addPlayer(new Human(terrain, i, team, humans[i]));
      } else {
        terrain.addPlayer(new Bot(terrain, i, team));
      }
    }
    terrain.addMonsters();

    const hash = createHash('sha256');
    let frame = 0;
    for (; terrain.result === 0; frame++) {
      // The commands F1, F2, F3 and F5, each in some of the matches.
      if (seed % 5 === 0 && frame === 600) terrain.detonateAllWalls(true);
      if (seed % 5 === 1 && frame === 900) terrain.detonateAllWalls(false);
      if (seed % 5 === 2 && frame === 1200) terrain.startApocalypse();
      if (seed % 5 === 3 && frame === 300) terrain.giveAll();
      for (const human of humans) human.tick();
      terrain.update();
      hash.update(describe(terrain, frame));
    }
    assert.equal(frame, frames);
    assert.equal(hash.digest('hex').slice(0, 16), end);
  });
}
