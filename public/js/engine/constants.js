// Shared constants of the game rules. Ported from the C# (UWP) version of
// Mr. Bomber, copyright (c) Timofei Zhakov, GPL-2.0.

export const TerrainType = {
  Free: 0,
  PermanentWall: 1,
  TemporaryWall: 2,
  Bomb: 3,
  PowerUp: 4,
  PowerUpFire: 5,
  Apocalypse: 6,
  Rubber: 7,
  Fire: 8,
};

export const PowerUpType = {
  Banana: 0,
  ExtraBomb: 1,
  ExtraFire: 2,
  Skull: 3,
  Shield: 4,
  Life: 5,
  RemoteControl: 6,
  Kick: 7,
  RollerSkate: 8,
  Clock: 9,
  MultiBomb: 10,
  Kangaroo: 11, // an egg, from the DOS game Mr. Boom
};

export const Feature = {
  MultiBomb: 0x01,
  RemoteControl: 0x02,
  Kick: 0x04,
  RollerSkates: 0x08,
};

export const SkullType = {
  AutoBomb: 0,
  BombsDisable: 1,
  Reverse: 2,
  Fast: 3,
  Slow: 4,
};
export const SKULL_TYPES = 5;

export const GameResult = { None: 0, Victory: 1, Draw: 2 };

// A direction is one of these numbers, or null for "standing still".
export const Dir = { Up: 0, Down: 1, Left: 2, Right: 3 };
export const DX = [0, 0, -1, 1];
export const DY = [-1, 1, 0, 0];
const REVERSE = [1, 0, 3, 2];
export const dirX = (d) => (d === null ? 0 : DX[d]);
export const dirY = (d) => (d === null ? 0 : DY[d]);
export const reverse = (d) => (d === null ? null : REVERSE[d]);

// Bit flags: which sounds a frame of the game wants to play.
export const Sound = {
  Bang: 2 << 0,
  PoseBomb: 2 << 1,
  Sac: 2 << 2,
  Pick: 2 << 3,
  PlayerDie: 2 << 4,
  Oioi: 2 << 5,
  Ai: 2 << 6,
  Addplayer: 2 << 7,
  Victory: 2 << 8,
  Draw: 2 << 9,
  Clock: 2 << 10,
  TimeEnd: 2 << 11,
  Skull: 2 << 12,
  Kangaroo: 2 << 13,
};

// Number of frames in each animation a cell can show. The rules need the
// lengths (a flame ends when its animation ends); the pictures live in assets.js.
export const ANIMATION_LENGTH = {
  bomb: 4,
  boomMid: 4,
  boomHor: 4,
  boomLeftEnd: 4,
  boomRightEnd: 4,
  boomVert: 4,
  boomTopEnd: 4,
  boomBottomEnd: 4,
  fire: 7,
  powerUp: 10,
  wall: 8, // a breakable wall, falling apart
  permanentWall: 8, // the wall an apocalypse drops
};

// Integer division that rounds toward zero, like C#.
export const div = (a, b) => Math.trunc(a / b);
