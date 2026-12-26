// What players and bots have in common, and the human player.
// Port of AbstractPlayer.cs and Human.cs.

import { Dir, Feature, PowerUpType, SKULL_TYPES, SkullType, Sound, TerrainType, reverse } from './constants.js';
import { Cell } from './terrain.js';
import { Sprite } from './sprite.js';

const PICK_ONCE = {
  [PowerUpType.RemoteControl]: Feature.RemoteControl,
  [PowerUpType.RollerSkate]: Feature.RollerSkates,
  [PowerUpType.Kick]: Feature.Kick,
};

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
    this.detonating = false; // read by the bombs on the next frame
    this.god = false;
  }

  get state() {
    return ['maxBoom', 'maxBombs', 'bombsPlaced', 'lives', 'detonating'];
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
    super.update();

    const { terrain, cellX, cellY } = this;
    const cell = terrain.getCell(cellX, cellY);

    if ((this.bombButton || this.skull === SkullType.AutoBomb) && this.skull !== SkullType.BombsDisable) {
      if (cell.type === TerrainType.Free && this.bombsPlaced < this.maxBombs) {
        terrain.putBomb(cellX, cellY, this.maxBoom, this.has(Feature.RemoteControl), this);
        this.bombsPlaced++;
        this.playSound(Sound.PoseBomb);
      }
    }

    if (cell.type === TerrainType.PowerUp) this.take(cell.powerUp, cellX, cellY);

    const hit = cell.type === TerrainType.Fire || terrain.isTouchingMonster(this.cellX, this.cellY);
    if (hit && this.unplugin === 0) {
      if (this.lives > 0) {
        this.lives--;
        this.features = 0;
        this.playSound(Sound.Oioi);
        this.unplugin = 165;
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

    this.god = Boolean(this.terrain.cheats.god);
    if (this.god && this.isAlive) this.unplugin = Math.max(this.unplugin, 2);
    super.update();
  }

  describe() {
    return this.isDie ? 'dead' : `x ${this.x}  y ${this.y}  cell ${this.cellX},${this.cellY}`;
  }
}
