// What players and bots have in common, and the human player.
// Port of AbstractPlayer.cs and Human.cs. The kangaroo is from the DOS game Mr. Boom 3.0
// (P.ASM, where it is called "lapin").

import {
  DX, DY, Dir, Feature, PowerUpType, SKULL_TYPES, SkullType, Sound, TerrainType, reverse,
} from './constants.js';
import { Cell } from './terrain.js';
import { Sprite } from './sprite.js';

const PICK_ONCE = {
  [PowerUpType.RemoteControl]: Feature.RemoteControl,
  [PowerUpType.RollerSkate]: Feature.RollerSkates,
  [PowerUpType.Kick]: Feature.Kick,
};

/** What a kangaroo is doing. */
export const Hop = { None: 0, Up: 1, Far: 2, Off: 3 };
const HOP_TIME = 64;
const OFF_TIME = 32;
const TAKE_OFF = 49; // `hopTime` counts down. It is in the air between these two
const LANDING = 15;
const STOP = 17; // where a jump of two cells stops moving
/** How high it is, by `hopTime` minus LANDING. */
const HEIGHT_FAR = [
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 11, 12, 12, 13, 13, 14, 14, 13, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0, 0, 0,
];
const HEIGHT_UP = [
  2, 4, 5, 7, 8, 10, 11, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 22, 21, 20, 19, 18, 17, 16, 15, 14, 13, 11, 10, 8, 7, 5, 4, 2, 0,
];
/** How high its rider flies when it is hit, by `hopTime`. */
const HEIGHT_OFF = [
  0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 15, 17, 18, 20, 21, 23, 24, 25, 24, 23, 21, 20, 18, 17, 15, 14, 12,
];
const FACING = [Dir.Down, Dir.Right, Dir.Left, Dir.Up]; // by animateIndex

export class Player extends Sprite {
  constructor(terrain, index, team) {
    super(terrain, { kind: 'player', index }, 0, 0, 3);
    this.index = index;
    this.team = team;
    this.features = terrain.startFeatures;
    this.maxBoom = terrain.startMaxFire;
    this.maxBombs = terrain.startMaxBombs;
    this.bombsPlaced = 0;
    this.lives = 0;
    this.bombButton = false;
    this.remoteButton = false;
    this.jumpButton = false;
    this.isRiding = false;
    this.hop = Hop.None;
    this.hopTime = 0; // counts down
    this.hopStop = 0;
    this.detonating = false; // read by the bombs on the next frame
    this.god = false;
  }

  get state() {
    return ['maxBoom', 'maxBombs', 'bombsPlaced', 'lives', 'detonating', 'isRiding', 'hop', 'hopTime', 'hopStop'];
  }

  get bombsLeft() {
    return this.maxBombs - this.bombsPlaced;
  }

  update() {
    if (this.isDie) {
      super.update();
      return;
    }

    if (this.skull === SkullType.Reverse) this.direction = reverse(this.direction);
    this.detonating = this.has(Feature.RemoteControl) && this.remoteButton;
    this.updateKangaroo();
    super.update();

    const { terrain, cellX, cellY } = this;
    const cell = terrain.getCell(cellX, cellY);

    const mayBomb = this.skull !== SkullType.BombsDisable && this.hop === Hop.None;
    if ((this.bombButton || this.skull === SkullType.AutoBomb) && mayBomb) {
      if (cell.type === TerrainType.Free && this.bombsPlaced < this.maxBombs) {
        terrain.putBomb(cellX, cellY, this.maxBoom, this.has(Feature.RemoteControl), this);
        this.bombsPlaced++;
        this.playSound(Sound.PoseBomb);
      }
    }

    if (this.isInAir) return; // over everything

    if (cell.type === TerrainType.PowerUp) this.take(cell.powerUp, cellX, cellY);

    const hit = cell.type === TerrainType.Fire || terrain.isTouchingMonster(this.cellX, this.cellY);
    if (hit && this.unplugin === 0) {
      if (this.lives > 0) {
        this.lives--;
        this.features = 0;
        this.playSound(Sound.Oioi);
        this.unplugin = 165;
        if (this.isRiding) this.startHop(Hop.Off, OFF_TIME); // the kangaroo dies for you
      } else {
        this.kill();
        this.playSound(Sound.PlayerDie);
      }
    }
    if (cell.type === TerrainType.Apocalypse && !this.god) {
      this.kill();
      this.playSound(Sound.PlayerDie);
    }
  }

  kill() {
    super.kill();
    this.isRiding = false;
    this.hop = Hop.None;
  }

  // --- the kangaroo --------------------------------------------------------

  get isInAir() {
    return this.altitude > 0;
  }

  /** Dots above the ground. */
  get altitude() {
    if (this.hop === Hop.None) return 0;
    if (this.hop === Hop.Off) return HEIGHT_OFF[this.hopTime] ?? 0;
    const table = this.hop === Hop.Up ? HEIGHT_UP : HEIGHT_FAR;
    return table[this.hopTime - LANDING] ?? 0;
  }

  /** On its back. It means one more life, and it jumps for joy. */
  mount() {
    this.isRiding = true;
    this.lives++;
    this.startHop(Hop.Up, HOP_TIME);
    this.playSound(Sound.Kangaroo);
  }

  startHop(hop, time) {
    this.hop = hop;
    this.hopTime = time;
  }

  updateKangaroo() {
    if (!this.isRiding) return;
    if (this.hop === Hop.None && this.jumpButton && this.skull !== SkullType.Slow) this.jump();
    if (this.hop === Hop.None) return;

    this.direction = null; // no steps during a jump
    const steps = 1 + Number(this.has(Feature.RollerSkates)) + Number(this.skull === SkullType.Fast);
    for (let i = 0; i < steps && this.hop !== Hop.None; i++) this.stepHop();
  }

  stepHop() {
    this.hopTime--;
    if (this.hopTime > 0) {
      if (this.hop !== Hop.Far || this.hopTime >= TAKE_OFF || this.hopTime < this.hopStop) return;
      this.x += DX[FACING[this.animateIndex]];
      this.y += DY[FACING[this.animateIndex]];
      return;
    }
    if (this.hop === Hop.Off) this.isRiding = false;
    this.hop = Hop.None;
    // The apocalypse was quicker.
    if (!this.god && this.terrain.getCell(this.cellX, this.cellY).type === TerrainType.PermanentWall) {
      this.kill();
      this.playSound(Sound.PlayerDie);
    }
  }

  /** Two cells ahead over anything, if there is a place to land. Otherwise straight up. */
  jump() {
    const { terrain, cellX, cellY } = this;
    if (this.direction !== null) this.animateIndex = FACING.indexOf(this.direction);
    const dir = FACING[this.animateIndex];
    const [dx, dy] = [DX[dir], DY[dir]];
    const offX = this.x - cellX * 16;
    const offY = this.y - cellY * 16;
    const ahead = offX * dx + offY * dy; // how far we are over the middle of our cell, in the direction of the jump
    const aside = dx === 0 ? Math.sign(offX) : Math.sign(offY);
    const isFree = (n, side = 0) => terrain.isWalkable(
      cellX + dx * n + (dx === 0 ? side : 0), cellY + dy * n + (dy === 0 ? side : 0),
    );

    let hop = Hop.Up;
    if (terrain.inside(cellX + dx * 2, cellY + dy * 2)) {
      const canStart = isFree(1) || ahead === 0; // over a wall only from the middle of the cell before it
      if (canStart && isFree(2) && isFree(2, aside)) hop = Hop.Far;
      // While you still walk, wait for the right place instead of jumping on the spot.
      else if ((!canStart || isFree(2)) && this.direction !== null) return;
    }
    this.hopStop = STOP + (isFree(3) ? 0 : Math.max(0, ahead)); // not into what comes after that
    this.startHop(hop, HOP_TIME);
    this.playSound(Sound.Kangaroo);
  }

  take(powerUp, x, y) {
    const { terrain } = this;
    let useful = true;

    switch (powerUp) {
      case PowerUpType.ExtraFire:
        this.maxBoom++;
        break;
      case PowerUpType.ExtraBomb:
        this.maxBombs++;
        break;
      case PowerUpType.RemoteControl:
      case PowerUpType.RollerSkate:
      case PowerUpType.Kick:
        useful = !this.has(PICK_ONCE[powerUp]);
        this.features |= PICK_ONCE[powerUp];
        break;
      case PowerUpType.Life:
        this.lives++;
        break;
      case PowerUpType.Shield:
        this.unplugin = 600;
        break;
      case PowerUpType.Banana: // sets off every bomb
        for (let by = 0; by < terrain.height; by++) {
          for (let bx = 0; bx < terrain.width; bx++) {
            if (terrain.getCell(bx, by).type === TerrainType.Bomb) terrain.detonateBomb(bx, by);
          }
        }
        break;
      case PowerUpType.Clock:
        useful = terrain.timeLeft > 31 * 60 + terrain.maxApocalypse * terrain.apocalypseSpeed;
        if (useful) {
          terrain.timeLeft += 60 * 60;
          this.playSound(Sound.Clock);
        }
        break;
      case PowerUpType.Skull:
        this.setSkull(terrain.random.next(SKULL_TYPES));
        break;
      case PowerUpType.Kangaroo:
        useful = !this.isRiding;
        if (useful) {
          // From the middle of the cell, so that both fit in between the walls.
          if (Math.abs(this.x - x * 16) > 3 || Math.abs(this.y - y * 16) > 3) return;
          this.mount();
        }
        break;
      default:
        return;
    }

    if (useful) {
      terrain.setCell(x, y, new Cell(TerrainType.Free));
      this.playSound(Sound.Pick);
    } else {
      terrain.setCell(x, y, new Cell(TerrainType.PowerUpFire, {
        image: 'fire', index: 0, delay: 6, next: new Cell(TerrainType.Free),
      }));
      this.playSound(Sound.Sac);
    }
  }

  giveAll() {
    this.features |= Feature.RemoteControl | Feature.Kick;
    this.setSkull(SkullType.Fast);
  }
}

export class Human extends Player {
  /** `controller.is(key)` says whether a key of this player is down. */
  constructor(terrain, index, team, controller) {
    super(terrain, index, team);
    this.controller = controller;
  }

  // The "walk through walls" command: breakable walls and bombs do not stop you.
  canWalk(x, y) {
    if (super.canWalk(x, y)) return true;
    if (!this.terrain.cheats.noClip) return false;
    const { type } = this.terrain.getCell(x, y);
    return type === TerrainType.TemporaryWall || type === TerrainType.Bomb;
  }

  update() {
    const { controller } = this;
    this.direction = null;
    if (controller.is('up')) this.direction = Dir.Up;
    else if (controller.is('left')) this.direction = Dir.Left;
    else if (controller.is('right')) this.direction = Dir.Right;
    else if (controller.is('down')) this.direction = Dir.Down;
    this.bombButton = controller.is('bomb');
    this.remoteButton = controller.is('remote');
    this.jumpButton = controller.is('jump');

    this.god = Boolean(this.terrain.cheats.god);
    if (this.god && this.isAlive) this.unplugin = Math.max(this.unplugin, 2);
    super.update();
  }

  describe() {
    return this.isDie ? 'dead' : `x ${this.x}  y ${this.y}  cell ${this.cellX},${this.cellY}`;
  }
}
