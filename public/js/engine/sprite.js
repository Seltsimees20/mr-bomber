// Everything that walks: what players, bots and monsters have in common, and the
// monsters. Port of Sprite.cs, AbstractMonster.cs and BasicMonster.cs.

import {
  DX, DY, Dir, Feature, PowerUpType, SkullType, Sound, TerrainType, dirX, dirY, div,
} from './constants.js';
import { Action, Delay, Repeater, Sequence, Status } from './behavior-tree.js';

const STEPS = [0, 0, 0, 1, 2, 4]; // steps per frame for speed 3, 4 and 5

/** Everything that changes during a round, for `save` and `load`. */
const STATE = [
  'x', 'y', 'direction', 'frameIndex', 'animateIndex', 'isDie', 'features', 'skull', 'skullTimer', 'unplugin', 'blinking',
];

export class Sprite {
  constructor(terrain, look, x, y, speed) {
    this.terrain = terrain;
    this.look = look; // which pictures to draw: { kind: 'player' | 'monster', index }
    this.x = x;
    this.y = y;
    this.defaultSpeed = speed;
    this.direction = null;
    this.frameIndex = 0;
    this.animateIndex = 0; // 0 down, 1 right, 2 left, 3 up, 4 dying
    this.isDie = false;
    this.features = 0;
    this.skull = null;
    this.skullTimer = 0;
    this.unplugin = 0; // frames left during which nothing can hurt it
    this.blinking = 0;
    this.sounds = 0;
    this.slideX = 0; // online play: how far from its real place it is drawn
    this.slideY = 0;
  }

  /** More fields of a subclass. */
  get state() {
    return [];
  }

  save() {
    const values = [...STATE, ...this.state].map((field) => this[field]);
    this.tree?.save(values);
    return values;
  }

  load(values) {
    const from = [...values];
    for (const field of [...STATE, ...this.state]) this[field] = from.shift();
    this.tree?.load(from);
  }

  get isAlive() {
    return !this.isDie;
  }

  get cellX() {
    return (this.x + 8) >> 4;
  }

  get cellY() {
    return (this.y + 8) >> 4;
  }

  /** Over the flames, on a kangaroo that jumps. */
  get isInAir() {
    return false;
  }

  has(feature) {
    return (this.features & feature) !== 0;
  }

  canWalk(x, y) {
    return this.terrain.isWalkable(x, y);
  }

  get speed() {
    if (this.skull === SkullType.Slow) return 1;
    if (this.skull === SkullType.Fast) return 5;
    return this.has(Feature.RollerSkates) ? 4 : this.defaultSpeed;
  }

  update() {
    this.sounds = 0;

    if (this.isDie) {
      this.frameIndex += 4;
      this.animateIndex = 4;
      this.skullTimer = 0;
      this.skull = null;
      return;
    }

    this.blinking++;
    const { speed } = this; // before the skull wears off, as in the original

    if (this.skullTimer > 0) this.skullTimer--;
    else this.skull = null;
    if (this.unplugin > 0) this.unplugin--;

    const cell = this.terrain.getCell(this.cellX, this.cellY);
    if (cell.type === TerrainType.Bomb && cell.offsetX === 0 && cell.offsetY === 0 && !this.isInAir) {
      cell.deltaX = 0;
      cell.deltaY = 0;
    }

    if (this.direction === null) {
      this.frameIndex = 0;
      return;
    }

    this.frameIndex++;
    let steps = STEPS[speed];
    if (speed === 1) steps = this.frameIndex % 3 === 0 ? 1 : 0;
    if (speed === 2) steps = this.frameIndex % 2 === 0 ? 1 : 0;
    for (let i = 0; i < steps; i++) this.step(cell);
  }

  step(cell) {
    switch (this.direction) {
      case Dir.Up:
        this.animateIndex = 3;
        this.moveY(-1, cell);
        break;
      case Dir.Down:
        this.animateIndex = 0;
        this.moveY(1, cell);
        break;
      case Dir.Left:
        this.animateIndex = 2;
        this.moveX(-1, cell);
        break;
      case Dir.Right:
        this.animateIndex = 1;
        this.moveX(1, cell);
        break;
    }
  }

  moveY(delta, cell) {
    if (this.x % 16 !== 0) {
      this.alignX(delta);
      return;
    }
    const newY = delta < 0 ? div(this.y + delta, 16) : div(this.y, 16) + 1;
    const { cellX, cellY } = this;
    if (this.canWalk(cellX, newY)) this.y += delta;
    if (newY === cellY && cell.type === TerrainType.Bomb) {
      this.y += delta; // walking off the bomb you stand on
    } else {
      const bomb = this.terrain.getCell(cellX, newY);
      if (bomb.type === TerrainType.Bomb && this.has(Feature.Kick) && bomb.deltaX === 0) bomb.deltaY = delta * 2;
    }
  }

  moveX(delta, cell) {
    if (this.y % 16 !== 0) {
      this.alignY(delta);
      return;
    }
    const newX = delta < 0 ? div(this.x + delta, 16) : div(this.x, 16) + 1;
    const { cellX, cellY } = this;
    if (this.canWalk(newX, cellY)) this.x += delta;
    if (newX === cellX && cell.type === TerrainType.Bomb) {
      this.x += delta;
    } else {
      const bomb = this.terrain.getCell(newX, cellY);
      if (bomb.type === TerrainType.Bomb && this.has(Feature.Kick) && bomb.deltaY === 0) bomb.deltaX = delta * 2;
    }
  }

  // Slides around the corner when you press against a wall next to an opening.
  alignX(deltaY) {
    if (this.canWalk(div(this.x - 1, 16), this.cellY + deltaY)) this.x--;
    else if (this.canWalk(div(this.x + 16, 16), this.cellY + deltaY)) this.x++;
  }

  alignY(deltaX) {
    if (this.canWalk(this.cellX + deltaX, div(this.y - 1, 16))) this.y--;
    else if (this.canWalk(this.cellX + deltaX, div(this.y + 16, 16))) this.y++;
  }

  setSkull(type) {
    this.playSound(Sound.Skull);
    this.skullTimer = 600;
    this.skull = type;
  }

  kill() {
    this.isDie = true;
    this.direction = null;
    this.frameIndex = 0;
    this.unplugin = 0;
  }

  playSound(sound) {
    this.sounds |= sound;
  }

  describe() {
    return '';
  }
}

export class Monster extends Sprite {
  constructor(terrain, data, x, y) {
    super(terrain, { kind: 'monster', index: data.type }, x, y, data.speed);
    this.lives = data.lives - 1;
    if (data.slowStart) this.unplugin = 120;
    this.tree = new Sequence('Monster', [
      new Delay(data.slowStart ? 120 : 0),
      new Repeater(
        new Sequence('Wander', [
          new Action('ChooseDirection', () => this.chooseDirection()),
          new Action('Walk', () => this.walk()),
          new Delay(data.waitAfterTurn, 'Think'),
        ]),
      ),
    ]);
  }

  get state() {
    return ['lives'];
  }

  update() {
    this.tree.update();
    super.update();
    if (this.isDie) return;

    const { terrain, cellX, cellY } = this;
    const { type } = terrain.getCell(cellX, cellY);
    if (type === TerrainType.Fire && this.unplugin === 0) {
      this.playSound(Sound.Ai);
      if (this.lives > 0) {
        this.lives--;
        this.unplugin = 165;
      } else {
        this.kill();
        terrain.setCell(cellX, cellY, terrain.createPowerUp(PowerUpType.Life));
      }
    }
    if (type === TerrainType.Apocalypse) {
      this.kill();
      this.playSound(Sound.Ai);
    }
  }

  chooseDirection() {
    for (let i = 0; ; i++) {
      const dir = this.terrain.random.next(4);
      if (this.isOpen(DX[dir], DY[dir])) {
        this.direction = dir;
        return Status.Success;
      }
      if (i >= 32) {
        this.direction = null;
        return Status.Failure;
      }
    }
  }

  walk() {
    const atCell = this.x % 16 === 0 && this.y % 16 === 0;
    if ((atCell && this.terrain.random.next(16) === 0) || !this.isOpen(dirX(this.direction), dirY(this.direction))) {
      this.direction = null;
      return Status.Success;
    }
    return Status.Running;
  }

  isOpen(dx, dy) {
    const { type } = this.terrain.getCell(div(this.x + dx * 8 + 8 + dx, 16), div(this.y + dy * 8 + 8 + dy, 16));
    return type === TerrainType.Free || type === TerrainType.PowerUpFire || type === TerrainType.PowerUp;
  }
}
