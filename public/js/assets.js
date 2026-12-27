// Every picture of the game: which part of which sheet. Port of Assets.cs.
//
// The sheets are drawn at twice the size of the original DOS art. All numbers
// here are in DOS pixels (the screen is 320 x 200).

export const SCALE = 2;

const SHEETS = [
  'alpha', 'bonus', 'crayon', 'crayon2', 'draw1', 'draw2', 'feuille', 'foot', 'footanim', 'foret',
  'game', 'kangaroo', 'med', 'med3', 'medc', 'medg', 'menu', 'micro', 'neige1', 'neige2',
  'neige3', 'nuage1', 'nuage2', 'pause', 'soccer', 'soucoupe', 'sprite', 'sprite2', 'sprite3',
  'vic1', 'vic2', 'vic3', 'vic4', 'start',
];

/** One picture: a rectangle of a sheet. */
export class Picture {
  constructor(sheet, x, y, width, height) {
    Object.assign(this, { sheet, x, y, width, height });
  }

  draw(ctx, x, y) {
    const { width: w, height: h } = this;
    ctx.drawImage(
      this.sheet, this.x * SCALE, this.y * SCALE, w * SCALE, h * SCALE,
      x * SCALE, y * SCALE, w * SCALE, h * SCALE,
    );
  }
}

/** A row of pictures. `at` wraps around, so a counter can be passed as it is. */
export class Animation {
  constructor(pictures) {
    this.pictures = pictures;
  }

  get length() {
    return this.pictures.length;
  }

  at(i) {
    return this.pictures[Math.trunc(i) % this.pictures.length];
  }
}

function createCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function loadSheet(name) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Could not load the picture gfx/${name}.webp`));
    img.src = `gfx/${name}.webp`;
  });
}

export async function loadAssets(onProgress = () => {}) {
  const sheets = {};
  let loaded = 0;
  await Promise.all(SHEETS.map(async (name) => {
    sheets[name] = await loadSheet(name);
    onProgress(++loaded / SHEETS.length);
  }));
  return createAssets(sheets);
}

function createAssets(s) {
  const pic = (sheet, x, y, w, h) => new Picture(sheet, x, y, w, h);
  const strip = (sheet, x, y, w, h, count = 1, gap = 0) =>
    Array.from({ length: count }, (_, i) => pic(sheet, x + i * (w + gap), y, w, h));
  const pick = (list, ...indexes) => indexes.map((i) => list[i]);
  const repeat = (item, count) => Array(count).fill(item);
  const anim = (...lists) => new Animation(lists.flat());
  const full = (sheet) => pic(sheet, 0, 0, 320, 200);

  // A sheet with every visible pixel in one colour: blinking players and monsters.
  const tinted = new Map();
  const tint = (sheet, color) => {
    if (!tinted.has(sheet)) tinted.set(sheet, {});
    const cache = tinted.get(sheet);
    if (!cache[color]) {
      const canvas = createCanvas(sheet.width, sheet.height);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(sheet, 0, 0);
      ctx.globalCompositeOperation = 'source-in';
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      cache[color] = canvas;
    }
    return cache[color];
  };
  const tintAnim = (a, color) =>
    new Animation(a.pictures.map((p) => pic(tint(p.sheet, color), p.x, p.y, p.width, p.height)));
  const withTints = (normal) => ({
    normal,
    ghost: normal.map((a) => tintAnim(a, '#fff')),
    red: normal.map((a) => tintAnim(a, '#f00')),
  });

  // --- players: four colours, each a boy and a girl ---
  const players = [];
  const walkFrames = [0, 1, 0, 2];
  const dieFrames = [0, 1, 2, 3, 4, 5, 6, 7];
  for (const color of [0, 2, 3, 1]) {
    for (const girl of [false, true]) {
      const sheet = girl ? s.sprite3 : s.sprite;
      const height = girl ? 26 : 24;
      const animations = [0, 1, 2, 3, 4].map((a) => anim((a === 4 ? dieFrames : walkFrames).map((frame) => {
        let i = frame + a * 3 + color * 20;
        if (color === 3 && frame >= 6) i += 11;
        return pic(sheet, (i % 13) * 24, Math.floor(i / 13) * height, 23, height - 1);
      })));
      players.push(withTints(animations));
    }
  }

  // --- players on a kangaroo, from the DOS game: facing down, right, left and up ---
  const riders = players.map((_, look) => {
    const frames = strip(s.kangaroo, 0, look * 38, 32, 37, 24, 1);
    const looks = withTints([
      ...[0, 3, 6, 9].map((i) => anim(pick(frames, i, i + 1, i, i + 2))),
      anim(frames.slice(12, 16)), anim(frames.slice(16, 20)), anim(frames.slice(20, 24)),
    ]);
    // It ends as a skeleton: a blue one under a boy, a pink one under a girl.
    return { ...looks, hit: strip(s.kangaroo, 0, 304 + (look % 2) * 33, 32, 32, 10, 1) };
  });

  // --- monsters ---
  const monster = (up, left, right, down, die) =>
    withTints([...[up, left, right, down].map((m) => anim(pick(m, 0, 1, 0, 2 % m.length))), anim(die)]);
  const walk2 = strip(s.feuille, 79, 128, 16, 19, 3);
  const walk3 = strip(s.feuille, 42, 148, 16, 18, 5, 1);
  const walk6 = strip(s.feuille, 80, 100, 26, 27, 2, 1);
  const snail = [...strip(s.feuille, 41, 17, 38, 32, 6, 1), ...strip(s.feuille, 41, 50, 38, 32, 6, 1)];
  const monsters = [
    monster(
      strip(s.sprite, 0, 144, 17, 18, 3, 7),
      strip(s.sprite, 72, 144, 17, 18, 3, 7),
      strip(s.sprite, 144, 144, 17, 18, 3, 7),
      [...strip(s.sprite, 216, 144, 17, 18, 2, 7), ...strip(s.sprite, 0, 163, 17, 18, 1, 7)],
      strip(s.sprite, 24, 163, 17, 18, 8, 7),
    ),
    monster(
      strip(s.med3, 89, 56, 32, 32, 3, 1),
      strip(s.med3, 188, 56, 32, 32, 3, 1),
      strip(s.med3, 188, 89, 32, 32, 3, 1),
      strip(s.med3, 89, 89, 32, 32, 3, 1),
      [...strip(s.med3, 89, 122, 32, 32, 4, 1), ...strip(s.med3, 89, 155, 32, 32, 3, 1)],
    ),
    monster(walk2, walk2, walk2, walk2, strip(s.feuille, 127, 128, 16, 19, 6)),
    monster(
      pick(snail, 0, 1, 0), pick(snail, 4, 5, 4), pick(snail, 2, 3, 2), pick(snail, 6, 7, 6),
      pick(snail, 8, 9, 10, 11),
    ),
    monster(walk3, walk3, walk3, walk3, strip(s.feuille, 127, 148, 16, 19, 6, 1)),
    monster(
      strip(s.pause, 0, 158, 23, 21, 3, 1),
      strip(s.pause, 72, 158, 23, 21, 3, 1),
      strip(s.pause, 144, 158, 23, 21, 3, 1),
      [...strip(s.pause, 216, 158, 23, 21, 2, 1), ...strip(s.pause, 0, 179, 23, 21, 1, 1)],
      strip(s.pause, 24, 179, 23, 21, 8, 1),
    ),
    monster(walk6, walk6, walk6, walk6, strip(s.feuille, 134, 100, 26, 27, 4, 1)),
  ];

  // --- things in cells ---
  const fire = strip(s.sprite2, 0, 172, 26, 27, 7, 6);

  // A power-up: its picture on ten glittering backgrounds.
  const powerUp = (x, y, w = 16) => {
    const canvas = createCanvas(160 * SCALE, 16 * SCALE);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(s.bonus, 0, 0);
    // The egg of the kangaroo is wider than a cell, so it is drawn a little smaller.
    const size = 16 * SCALE;
    const height = (size * 16) / w;
    ctx.imageSmoothingQuality = 'high';
    for (let i = 0; i < 10; i++) {
      ctx.drawImage(s.sprite2, x * SCALE, y * SCALE, w * SCALE, size, i * size, (size - height) / 2, size, height);
    }
    return anim(strip(canvas, 0, 0, 16, 16, 10));
  };

  // The wall an apocalypse drops: the wall alone, then in flames.
  const fallingWall = (x, y) => {
    const canvas = createCanvas(26 * 8 * SCALE, 27 * SCALE);
    const ctx = canvas.getContext('2d');
    const wall = pic(s.pause, x, y, 16, 16);
    for (let i = 0; i < 8; i++) {
      wall.draw(ctx, i * 26 + 5, 11);
      if (i > 0) fire[i - 1].draw(ctx, i * 26, 0);
    }
    return anim(strip(canvas, 0, 0, 26, 27, 8));
  };

  const boom = (row) => anim(strip(s.sprite2, 0, 46 + row * 16, 16, 16, 4));
  const cells = {
    bomb: anim(strip(s.sprite2, 0, 16, 16, 16, 4)),
    boomMid: boom(0),
    boomHor: boom(1),
    boomLeftEnd: boom(2),
    boomRightEnd: boom(3),
    boomVert: boom(4),
    boomTopEnd: boom(5),
    boomBottomEnd: boom(6),
    fire: anim(fire),
  };

  // --- levels ---
  const deco = (x, y, delay, ...lists) => ({ x, y, delay, images: anim(...lists) });
  const part = (sheet, x, y, w, h) => deco(x, y, 1, pic(sheet, x, y, w, h));

  const pg = [
    ...strip(s.med3, 69, 23, 16, 16, 9), ...strip(s.med3, 69, 40, 16, 16, 4), ...strip(s.med3, 133, 44, 16, 12, 2),
  ];
  const penguinUp = pick(pg, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 2, 0, 3, 4, 5, 6, 7, 8);
  const penguinLeft = pick(pg, 9, 10, 9, 10, 9, 10, 9, 10, 9, 10, 9, 10, 9, 7, 8, 4, 5, 6);
  const penguinDown = pick(pg, 13, 14, 13, 14, 13, 14, 13, 14, 13, 14, 13, 6, 7, 8, 4, 5);

  const camera = strip(s.footanim, 0, 0, 23, 23, 5, 1);
  const camera2 = strip(s.footanim, 120, 0, 23, 23, 5, 1);
  const fans = strip(s.footanim, 24, 24, 23, 23, 12, 1);
  const fans2 = strip(s.footanim, 0, 48, 23, 23, 8, 1);
  const girls = [72, 105, 138].flatMap((y) => strip(s.footanim, 0, y, 48, 32, 6, 1));
  const cheer = pick(girls, 0, 1, 2, 3, 4, 5, 4, 3, 2, 1);
  const cheer2 = pick(girls, 4, 5);

  const level = (backgrounds, wall, permanentWall, { below = [], above = [], sky = null } = {}) => ({
    backgrounds: anim(backgrounds.map((b) => (b instanceof Picture ? b : full(b)))),
    wall: wall ? anim(strip(s.pause, wall[0], wall[1], 16, 16, 8)) : null,
    permanentWall: fallingWall(...permanentWall),
    below,
    above,
    sky,
  });

  const levels = [
    level([s.neige1, s.neige2, s.neige3], [0, 80], [272, 16], {
      below: [
        ...[9, 26, 43, 114, 162, 194, 258].map((x) => deco(x, 1, 16, penguinUp)),
        ...[33, 50, 104, 151, 168].map((y) => deco(1, y, 16, penguinLeft)),
      ],
      above: [
        deco(232, 57, 1, pic(s.med3, 0, 77, 48, 44)),
        deco(112, 30, 20, strip(s.med3, 0, 136, 32, 49, 2, 1)),
        ...[50, 67, 117, 202].map((x) => deco(x, 188, 16, penguinDown)),
      ],
    }),
    level([0, 200, 400].map((y) => pic(s.game, 0, y, 320, 200)), [0, 128], [256, 16]),
    level([s.foot], [160, 128], [288, 0], { above: [deco(232, 0, 30, strip(s.soucoupe, 0, 133, 88, 36, 2, 144))] }),
    level([s.nuage1, s.nuage2], [0, 96], [256, 0], { sky: pic(s.sprite2, 64, 16, 48, 44) }),
    level([s.foret], [0, 64], [304, 16], {
      above: [
        part(s.feuille, 0, 0, 320, 15), part(s.feuille, 0, 16, 31, 149),
        part(s.feuille, 289, 16, 31, 149), part(s.feuille, 0, 166, 320, 34),
      ],
    }),
    level([s.soccer], [160, 112], [304, 0], {
      below: [
        deco(0, 140, 10, repeat(camera[0], 16), camera),
        deco(299, 24, 10, repeat(camera2[0], 24), camera2),
        deco(2, 0, 16, pick(fans, 0, 1, 0, 2)),
        deco(295, 0, 16, pick(fans, 5, 6, 5, 7)),
        deco(0, 167, 16, fans[11], fans2[1], fans2[0], fans2[1]),
        deco(295, 137, 16, pick(fans2, 3, 4, 3, 5)),
      ],
      above: [deco(20, 168, 12, cheer), deco(100, 168, 12, cheer2), deco(150, 168, 12, cheer2), deco(224, 168, 12, cheer)],
    }),
    level([s.crayon], [0, 112], [304, 0], {
      above: [part(s.crayon2, 0, 0, 50, 200), part(s.crayon2, 270, 0, 50, 200), part(s.crayon2, 0, 0, 320, 10)],
    }),
    level([s.micro], null, [288, 16]),
  ];

  return {
    cells,
    powerUps: [[128, 32], [128, 48], ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((row) => [144, row * 16]), [112, 16, 22]]
      .map((place) => powerUp(...place)),
    levels,
    players,
    riders,
    shadows: strip(s.sprite2, 71, 150, 16, 8, 3, 8),
    monsters,
    alpha: [0, 8, 16, 24, 32, 40].map((y) => strip(s.alpha, 0, y, 8, 6, 44)),
    bigDigits: strip(s.feuille, 80, 83, 15, 16, 11, 1),
    coin: anim(strip(s.med3, 0, 0, 22, 22, 13, 1), strip(s.med3, 0, 23, 22, 22, 3, 1)),
    drawGameIn: pic(s.soucoupe, 96, 48, 78, 36),
    drawGameInNumbers: strip(s.soucoupe, 173, 32, 8, 7, 10),
    lobby: full(s.menu),
    results: [full(s.med), full(s.medc), full(s.medg)], // by team mode
    draw: anim([s.draw1, s.draw2].map(full)),
    victory: anim([s.vic1, s.vic2, s.vic3, s.vic4].map(full)),
    startButton: s.start,
  };
}
