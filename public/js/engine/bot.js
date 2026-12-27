// The computer players. Port of ComputerPlayer.cs and TravelCostGrid.cs.
//
// Every frame a bot looks at the whole level (where will it burn, where can I
// get to, what would a bomb hit) and then walks its behaviour tree:
// fetch a power-up, else bomb something, else hide and set off remote bombs.

import { DX, DY, Dir, Feature, PowerUpType, TerrainType, SkullType, reverse } from './constants.js';
import { Action, Repeater, Selector, Sequence, Status } from './behavior-tree.js';
import { Random } from './random.js';
import { Hop, Player } from './player.js';

const CANT_GO = 9999;
const LOOK_ORDER = [Dir.Left, Dir.Up, Dir.Right, Dir.Down];

/** Distance from one cell to every other cell. */
class TravelCost {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.grid = new Int32Array(width * height).fill(CANT_GO);
    this.visited = new Uint8Array(width * height);
    this.queue = new Int32Array(width * height * 4);
  }

  update(startX, startY, getCost) {
    const { grid, visited, queue, width, height } = this;
    grid.fill(CANT_GO);
    visited.fill(0);
    let head = 0;
    let tail = 0;
    const start = startY * width + startX;
    grid[start] = 0;
    queue[tail++] = start;

    const visit = (from, x, y) => {
      if (x < 0 || x >= width || y < 0 || y >= height) return;
      const cell = y * width + x;
      if (visited[cell]) return;
      const cost = grid[from] + getCost(x, y);
      if (cost < grid[cell]) {
        grid[cell] = cost;
        queue[tail++] = cell;
      }
    };

    while (head < tail) {
      const cell = queue[head++];
      if (visited[cell]) continue;
      visited[cell] = 1;
      const x = cell % width;
      const y = (cell - x) / width;
      visit(cell, x, y + 1);
      visit(cell, x, y - 1);
      visit(cell, x + 1, y);
      visit(cell, x - 1, y);
    }
  }

  get(x, y) {
    return x >= 0 && x < this.width && y >= 0 && y < this.height ? this.grid[y * this.width + x] : CANT_GO;
  }

  canWalk(x, y) {
    return this.get(x, y) < CANT_GO;
  }

  bestDirection(x, y, directions) {
    if (this.get(x, y) === 0) return null;
    let best = null;
    let bestCost = CANT_GO;
    for (const dir of directions) {
      const cost = this.get(x + DX[dir], y + DY[dir]);
      if (cost < bestCost) {
        best = dir;
        bestCost = cost;
      }
    }
    return best;
  }
}

/** Collects the cells that share the best score. */
class Best {
  constructor(score) {
    this.score = score;
    this.cells = [];
  }

  offer(x, y, score) {
    if (score < this.score) return;
    if (score > this.score) this.cells.length = 0;
    this.cells.push({ x, y });
    this.score = score;
  }
}

export class Bot extends Player {
  constructor(terrain, index, team, seed = index) {
    super(terrain, index, team);
    const { width, height } = terrain;
    this.width = width;
    this.height = height;
    this.travel = new TravelCost(width, height);
    this.safeTravel = new TravelCost(width, height);
    this.path = new TravelCost(width, height);
    this.danger = new Uint8Array(width * height);
    this.flames = new Int32Array(width * height); // frames until it burns here
    this.explosionScore = new Int32Array(width * height);
    this.flame = new Uint8Array(width * height);

    this.directions = [Dir.Up, Dir.Down, Dir.Left, Dir.Right];
    new Random(seed).shuffle(this.directions);
    this.choice = new Random(seed).sample(); // how this bot picks between equals

    this.tree = new Repeater(
      new Selector('Choose', [
        new Action('fetches a power-up', () => this.goto(this.findBonus())),
        new Sequence('Bomb', [
          new Action('counts its bombs', () => (this.bombsLeft > 0 ? Status.Success : Status.Failure)),
          new Action('walks to a good place for a bomb', () => this.goto(this.findBombCell())),
          new Action('drops a bomb', () => this.dropBomb(), true),
        ]),
        new Sequence('PostBomb', [
          new Action('hides', () => this.goto(this.findSafeCell())),
          new Action('waits for its bombs', () => this.detonateRemote()),
        ]),
      ]),
      'Bot',
    );
  }

  update() {
    if (this.isDie) {
      super.update();
      return;
    }

    this.lookForDanger();
    this.travel.update(this.cellX, this.cellY, (x, y) => this.travelCost(x, y));
    this.safeTravel.update(this.cellX, this.cellY, (x, y) => this.safeTravelCost(x, y));
    this.scoreBombCells();

    this.direction = null;
    this.bombButton = false;
    this.remoteButton = false;
    this.tree.update();
    this.jumpButton = this.mustJump();

    // Player.update reverses once more, so the skull does not confuse a bot.
    if (this.skull === SkullType.Reverse) this.direction = reverse(this.direction);
    super.update();
  }

  // --- looking around ------------------------------------------------------

  isDanger(x, y) {
    return x >= 0 && x < this.width && y >= 0 && y < this.height && this.danger[y * this.width + x] === 1;
  }

  lookForDanger() {
    const { terrain, width, height, danger, flames } = this;
    danger.fill(0);
    flames.fill(CANT_GO);

    for (let x = 0; x < width; x++) {
      for (let y = 0; y < height; y++) {
        const cell = terrain.getCell(x, y);
        if (cell.type === TerrainType.Bomb) this.simulateBomb(cell, x, y);
        else if (cell.type === TerrainType.Fire || terrain.apocalypseTime(x, y) < 5 * 60) danger[y * width + x] = 1;
      }
    }
  }

  simulateBomb(cell, startX, startY) {
    const { terrain, width, danger, flames } = this;
    for (const dir of LOOK_ORDER) {
      for (let k = 0; k <= cell.maxBoom; k++) {
        const x = startX + DX[dir] * k;
        const y = startY + DY[dir] * k;
        if (terrain.inside(x, y)) {
          const i = y * width + x;
          danger[i] = 1;
          if (cell.countdown < flames[i]) flames[i] = cell.countdown;
        }
        const { type } = terrain.getCell(x, y);
        if (type === TerrainType.TemporaryWall || type === TerrainType.PermanentWall) break;
      }
    }
  }

  travelCost(x, y) {
    const { terrain } = this;
    if (
      !terrain.isWalkable(x, y) ||
      terrain.getCell(x, y).type === TerrainType.Fire ||
      terrain.isTouchingMonster(x, y) ||
      terrain.isMonsterComing(x, y) ||
      this.flames[y * this.width + x] < 16
    ) {
      return CANT_GO;
    }
    return 1;
  }

  safeTravelCost(x, y) {
    return this.isDanger(x, y) ? CANT_GO : this.travelCost(x, y);
  }

  /** For every cell the bot can reach: how good would a bomb be there? */
  scoreBombCells() {
    const { width, height, travel, danger, explosionScore } = this;

    // The cells to hide in are the same for every bomb, only the flames differ.
    const hiding = [];
    for (let i = 0; i < danger.length; i++) if (!danger[i] && travel.grid[i] < CANT_GO) hiding.push(i);

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        explosionScore[i] = !danger[i] && travel.grid[i] < CANT_GO ? this.scoreBombCell(x, y, hiding) : 0;
      }
    }
  }

  scoreBombCell(startX, startY, hiding) {
    const { terrain, width, flame } = this;
    const enemies = ~(1 << this.team);
    flame.fill(0);
    let score = 1;

    for (const dir of LOOK_ORDER) {
      for (let k = 0; k <= this.maxBoom; k++) {
        const x = startX + DX[dir] * k;
        const y = startY + DY[dir] * k;
        const inside = terrain.inside(x, y);
        if (inside && flame[y * width + x]) continue;

        const { type } = terrain.getCell(x, y);
        if (type === TerrainType.TemporaryWall) score += 2;
        else if (type === TerrainType.Bomb) score += 1;
        if ((terrain.teamsAt(x, y) & enemies) !== 0) score += 8;
        if (terrain.isTouchingMonster(x, y)) score += 6;
        if (type !== TerrainType.Free) break;
        if (inside) flame[y * width + x] = 1;
      }
    }

    return hiding.some((i) => !flame[i]) ? score : -score;
  }

  /** A kangaroo that takes off now is in the air while it burns here. */
  mustJump() {
    if (!this.isRiding || this.hop !== Hop.None) return false;
    const time = this.flames[this.cellY * this.width + this.cellX];
    return time > 16 && time <= 24;
  }

  isCellSafe(x, y) {
    return !this.isDanger(x, y) && !this.terrain.isTouchingMonster(x, y) && !this.terrain.isMonsterComing(x, y);
  }

  // --- choosing a goal -----------------------------------------------------

  pick(best) {
    return best.cells.length > 0 ? best.cells[Math.trunc(this.choice * best.cells.length)] : null;
  }

  findBombCell() {
    const best = new Best(0);
    for (let x = 0; x < this.width; x++) {
      for (let y = 0; y < this.height; y++) {
        if (this.terrain.getCell(x, y).type === TerrainType.Bomb) continue;
        let score = Math.max(0, this.explosionScore[y * this.width + x] * 128);
        const cost = 1 + Math.trunc(this.travel.get(x, y) / 2);
        if (score > cost) score = Math.trunc(score / cost);
        best.offer(x, y, score);
      }
    }
    return this.pick(best);
  }

  findSafeCell() {
    const best = new Best(-Infinity);
    for (let x = 0; x < this.width; x++) {
      for (let y = 0; y < this.height; y++) {
        if (this.isDanger(x, y) || !this.travel.canWalk(x, y)) continue;
        let score = -this.travel.get(x, y);
        const cell = this.terrain.getCell(x, y);
        if (cell.type === TerrainType.PowerUp && cell.powerUp === PowerUpType.Skull) score *= 2;
        if (this.isCellSafe(x, y)) best.offer(x, y, score);
      }
    }
    return this.pick(best);
  }

  findBonus() {
    const best = new Best(0);
    for (let x = 0; x < this.width; x++) {
      for (let y = 0; y < this.height; y++) {
        const cell = this.terrain.getCell(x, y);
        if (cell.type === TerrainType.PowerUp && this.isCellSafe(x, y)) {
          best.offer(x, y, this.scoreBonus(cell.powerUp, this.safeTravel.get(x, y)));
        }
      }
    }
    return this.pick(best);
  }

  scoreBonus(powerUp, distance) {
    if (distance === CANT_GO || !this.wants(powerUp)) return 0;
    switch (powerUp) {
      case PowerUpType.Kick:
      case PowerUpType.RemoteControl:
      case PowerUpType.Shield:
      case PowerUpType.Kangaroo:
        return CANT_GO - Math.trunc(distance / 4);
      case PowerUpType.Life:
      case PowerUpType.RollerSkate:
        return CANT_GO - Math.trunc(distance / 8);
      default:
        return CANT_GO - distance;
    }
  }

  wants(powerUp) {
    switch (powerUp) {
      case PowerUpType.Skull:
      case PowerUpType.Clock:
        return false;
      case PowerUpType.RemoteControl:
        return !this.has(Feature.RemoteControl);
      case PowerUpType.Kick:
        return !this.has(Feature.Kick);
      case PowerUpType.RollerSkate:
        return !this.has(Feature.RollerSkates);
      case PowerUpType.MultiBomb:
        return !this.has(Feature.MultiBomb);
      case PowerUpType.Kangaroo:
        return !this.isRiding;
      default:
        return true;
    }
  }

  // --- acting --------------------------------------------------------------

  goto(target) {
    this.direction = null;
    if (target === null) return Status.Failure;

    if (target.x !== this.cellX || target.y !== this.cellY) {
      this.direction = this.directionTo(target);
      return this.direction === null ? Status.Failure : Status.Running;
    }

    // In the right cell: walk to its middle.
    const dx = target.x * 16 - this.x;
    const dy = target.y * 16 - this.y;
    if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return Status.Success;
    if (dx !== 0) this.direction = dx < 0 ? Dir.Left : Dir.Right;
    else this.direction = dy < 0 ? Dir.Up : Dir.Down;
    return Status.Running;
  }

  directionTo(target) {
    const { path, cellX, cellY } = this;
    const here = (x, y) => x === cellX && y === cellY;
    path.update(target.x, target.y, (x, y) => (here(x, y) ? 1 : this.safeTravelCost(x, y)));
    const safe = path.bestDirection(cellX, cellY, this.directions);
    if (safe !== null) return safe;
    path.update(target.x, target.y, (x, y) => (here(x, y) ? 1 : this.travelCost(x, y)));
    return path.bestDirection(cellX, cellY, this.directions);
  }

  dropBomb() {
    this.direction = null;
    this.bombButton = true;
    return Status.Success;
  }

  detonateRemote() {
    if (!this.has(Feature.RemoteControl)) return Status.Failure;
    this.remoteButton = true;
    return Status.Success;
  }

  describe() {
    return this.isAlive ? this.tree.describe() : 'dead';
  }

  describeCell(x, y) {
    const time = this.flames[y * this.width + x];
    return (time === CANT_GO ? '' : String(time)) + (this.isDanger(x, y) ? 'D' : '');
  }
}
