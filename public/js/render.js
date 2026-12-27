// Draws a round and the game's letters. Port of AbstractGameScreen.Draw and
// Sprite.Draw. All positions are in DOS pixels (320 x 200).

import { SCALE } from './assets.js';
import { Hop } from './engine/player.js';

const LETTERS = 'abcdefghijklmnopqrstuvwxyz0123456789!.-:/()?';

/** Colours of `drawText`: rows of the letter sheet. */
export const TextColor = { yellow: 0, white: 1, pink: 2, red: 3, blue: 4, green: 5 };

export function drawText(ctx, assets, x, y, text, color) {
  for (let i = 0; i < text.length; i++) {
    const letter = LETTERS.indexOf(text[i]);
    if (letter !== -1) assets.alpha[color][letter].draw(ctx, x + i * 8, y);
  }
}

function cellImage(assets, level, cell) {
  if (cell.image === 'powerUp') return assets.powerUps[cell.powerUp];
  return level[cell.image] ?? assets.cells[cell.image];
}

const CROUCH = 4;
const JUMP = 5;
const THROWN = 6;
const SKELETON = [27, 24, 21, 18, 16, 14, 11, 8, 5]; // `hopTime` at which the next picture comes

/** What lies on the ground under a kangaroo: its shadow, or what is left of it. */
function drawUnder(ctx, assets, sprite) {
  if (!sprite.isRiding || sprite.hop === Hop.None) return;
  const x = sprite.x + Math.round(sprite.slideX);
  const y = sprite.y + Math.round(sprite.slideY);
  if (sprite.hop === Hop.Off) {
    const i = SKELETON.filter((time) => sprite.hopTime <= time).length;
    assets.riders[sprite.look.index].hit[i].draw(ctx, x, y - 11);
  } else if (sprite.altitude > 0) {
    assets.shadows[Math.min(2, Math.trunc(sprite.altitude / 6))].draw(ctx, x + 8, y + 8);
  }
}

/** Which row of pictures, and which picture of it. */
function riderPose({ hop, hopTime, animateIndex, frameIndex }) {
  if (hop === Hop.None) return [animateIndex, Math.trunc(frameIndex / 20)];
  if (hop === Hop.Off) return [THROWN, animateIndex];
  if (hopTime > 57 || hopTime < 7) return [CROUCH, animateIndex];
  if (hopTime > 49 || hopTime < 15) return [animateIndex, 0];
  return [JUMP, animateIndex];
}

function drawSprite(ctx, assets, sprite) {
  const looks = sprite.look.kind === 'player' ? assets.players : assets.monsters;
  const look = sprite.isRiding ? assets.riders[sprite.look.index] : looks[sprite.look.index];
  const { blinking } = sprite;
  const [animateIndex, frame] = sprite.isRiding
    ? riderPose(sprite) : [sprite.animateIndex, Math.trunc(sprite.frameIndex / 20)];
  if (sprite.isDie && frame >= look.normal[4].length) return; // gone

  let animation = look.normal[animateIndex];
  if (sprite.unplugin > 0 && blinking % 30 < 15) animation = look.ghost[animateIndex];
  if (sprite.skullTimer > 0 && blinking % 30 > 15) animation = look.red[animateIndex];

  const picture = animation.at(frame);
  picture.draw(
    ctx,
    sprite.x + Math.round(sprite.slideX) + 16 - (picture.width >> 1),
    sprite.y + Math.round(sprite.slideY) + 16 - picture.height - (sprite.altitude ?? 0),
  );
}

const SPEAKER = [
  '...##....',
  '..###..#.',
  '#####.#.#',
  '#####...#',
  '#####.#.#',
  '..###..#.',
  '...##....',
];

/** Over the head of somebody who is talking in the voice chat. */
export function drawTalking(ctx, sprite) {
  const x = sprite.x + Math.round(sprite.slideX) + 12;
  const y = sprite.y + Math.round(sprite.slideY) - 18 - (sprite.isRiding ? 14 + sprite.altitude : 0);
  for (const [color, grow] of [['#2a1840', 1], ['#7dff8a', 0]]) {
    ctx.fillStyle = color;
    SPEAKER.forEach((row, dy) => [...row].forEach((dot, dx) => {
      if (dot === '#') ctx.fillRect((x + dx - grow) * SCALE, (y + dy - grow) * SCALE, (1 + 2 * grow) * SCALE, (1 + 2 * grow) * SCALE);
    }));
  }
}

function drawTime(ctx, assets, terrain) {
  const { timeLeft, apocalypseSpeed, maxApocalypse } = terrain;
  const drawInStart = 60 * 30 - apocalypseSpeed * (maxApocalypse + 5);

  if (timeLeft > 30 * 60) {
    const seconds = Math.trunc((timeLeft - 30 * 60) / 60);
    const text = `${Math.trunc(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    let x = 270;
    for (const c of text) {
      const digit = '0123456789:'.indexOf(c);
      assets.bigDigits[digit].draw(ctx, x, 182);
      x += digit === 10 ? 9 : 14;
    }
  } else if (timeLeft < drawInStart) {
    // "Draw game in 05 seconds" slides in from the top.
    const sign = assets.drawGameIn;
    const y = Math.min(20, drawInStart - timeLeft - sign.height);
    sign.draw(ctx, 30, y);
    const left = Math.max(0, Math.trunc((timeLeft + apocalypseSpeed * maxApocalypse) / 60));
    assets.drawGameInNumbers[Math.trunc(left / 10) % 10].draw(ctx, 72, y + 15);
    assets.drawGameInNumbers[left % 10].draw(ctx, 80, y + 15);
  }
}

export function drawTerrain(ctx, assets, terrain, tick) {
  const level = assets.levels[terrain.level];

  if (level.sky) {
    const { width, height } = level.sky;
    const wrap = width * (Math.trunc(320 / width) + 2);
    for (let y = 0; y < 5; y++) {
      for (let x = 0; x < 8; x++) {
        const shift = Math.trunc(tick / 2) + x * width + Math.trunc((y * height) / 2);
        level.sky.draw(ctx, wrap - (shift % wrap) - width, y * height);
      }
    }
  }

  level.backgrounds.at(tick / 20).draw(ctx, 0, 0);
  for (const d of level.below) d.images.at(tick / d.delay).draw(ctx, d.x, d.y);

  for (let y = 0; y < terrain.height; y++) {
    for (let x = 0; x < terrain.width; x++) {
      const cell = terrain.getCell(x, y);
      if (!cell.image) continue;
      const picture = cellImage(assets, level, cell)?.at(Math.max(0, cell.index));
      picture?.draw(ctx, x * 16 + 16 - (picture.width >> 1) + cell.offsetX, y * 16 + 16 - picture.height + cell.offsetY);
    }
  }

  const sprites = [...terrain.sprites()].sort((a, b) => a.y - b.y);
  for (const sprite of sprites) drawUnder(ctx, assets, sprite);
  for (const sprite of sprites) drawSprite(ctx, assets, sprite);

  for (const d of level.above) d.images.at(tick / d.delay).draw(ctx, d.x, d.y);
  drawTime(ctx, assets, terrain);
}

/** F4: when each cell will burn, D for danger, on the enlarged canvas. */
export function drawBotView(ctx, terrain, scale) {
  const bots = terrain.players.filter((p) => p.isAlive && p.describeCell);
  if (bots.length === 0) return;
  ctx.save();
  ctx.font = `700 ${5 * scale}px ui-monospace, Menlo, Consolas, monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = scale;
  ctx.strokeStyle = 'rgb(27 18 48 / 0.85)';
  ctx.fillStyle = '#fff';
  for (let y = 1; y < terrain.height - 1; y++) {
    for (let x = 1; x < terrain.width - 1; x++) {
      const notes = [...new Set(bots.map((b) => b.describeCell(x, y)).filter(Boolean))];
      notes.forEach((note, i) => {
        const cy = (y * 16 + 8 + (i - (notes.length - 1) / 2) * 5) * scale;
        ctx.strokeText(note, (x * 16 + 16) * scale, cy);
        ctx.fillText(note, (x * 16 + 16) * scale, cy);
      });
    }
  }
  ctx.restore();
}
