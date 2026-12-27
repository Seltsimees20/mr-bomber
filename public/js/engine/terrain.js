// One round of the game: the level, its bombs and flames, and everyone in it.
// Runs 60 times a second and knows nothing about the screen, sound or keys, so
// it can be tested on its own. A line-by-line port of Terrain.cs.

import {
  ANIMATION_LENGTH, DX, DY, Dir, Feature, GameResult, PowerUpType, Sound, TerrainType, dirX, dirY, div,
} from './constants.js';
import { maps } from './maps.js';
import { Random } from './random.js';
import { Monster } from './sprite.js';

const FLAME_DELAY = 6;
/** In the DOS game it is behind every 32nd wall, on average. */
const KANGAROOS = 2;
const POWER_UP_LETTERS = '123456789AB';

export class Cell {
  constructor(type, props) {
    this.type = type;
    this.image = null; // name of the animation, see ANIMATION_LENGTH
    this.index = -1; // frame of the animation, -1: does not move
    this.delay = 0; // game frames per animation frame, 0: the default of 6
    this.next = null; // what the cell turns into when the animation ends
    this.powerUp = 0;
    this.countdown = 0;
    this.maxBoom = 0;
    this.remote = false;
    this.owner = null;
    this.offsetX = 0;
    this.offsetY = 0;
    this.deltaX = 0;
    this.deltaY = 0;
    if (props) Object.assign(this, props);
  }
}

const free = () => new Cell(TerrainType.Free);

/** What changes during a round, besides cells and sprites. */
const STATE = ['timeLeft', 'lastApocalypseSound', 'timeToEnd', 'time', 'result', 'winner'];

export class Terrain {
  /** `kangaroos`: the C# version does not have them, so the tests that compare with it go without. */
  constructor(level, { random = new Random(), cheats = {}, kangaroos = false } = {}) {
    const map = maps[level];
    this.level = level;
    this.map = map;
    this.random = random;
    this.cheats = cheats; // { god, noClip }: only for human players
    this.width = map.data[0].length;
    this.height = map.data.length;
    this.timeLeft = (map.time + 31) * 60;
    this.apocalypseSpeed = 2;
    this.maxApocalypse = 0;
    this.lastApocalypseSound = -1;
    this.timeToEnd = -1;
    this.time = 0;
    this.sounds = 0;
    this.result = GameResult.None;
    this.winner = 0;
    this.players = [];
    this.monsters = [];
    this.allMonsters = [];
    this.startFeatures = map.startFeatures ?? 0;
    this.startMaxFire = map.startMaxFire ?? 1;
    this.startMaxBombs = map.startMaxBombs ?? 1;
    this.final = map.final;
    for (const f of map.final) if (f !== 255 && f > this.maxApocalypse) this.maxApocalypse = f;

    this.powerUpList = [];
    for (const [type, count] of map.powerUps) {
      for (let i = 0; i < count; i++) this.powerUpList.push(type);
    }
    if (kangaroos && this.powerUpList.length > 0) {
      for (let i = 0; i < KANGAROOS; i++) this.powerUpList.push(PowerUpType.Kangaroo);
    }

    this.outside = new Cell(TerrainType.PermanentWall);
    this.spawns = [];
    this.data = [];
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) this.data.push(this.readCell(map.data[y][x], x, y));
    }

    const cells = this.width * this.height;
    this.monsterGrid = new Uint8Array(cells);
    this.monsterComingGrid = new Uint8Array(cells);
    this.playerGrid = new Int32Array(cells);
    random.shuffle(this.spawns);
  }

  readCell(letter, x, y) {
    if (letter === '#') return new Cell(TerrainType.PermanentWall);
    if (letter === '-') return new Cell(TerrainType.TemporaryWall, { image: 'wall' });
    if (letter === '%') return new Cell(TerrainType.Rubber);
    if (letter === '*') this.spawns.push({ x, y });
    const powerUp = POWER_UP_LETTERS.indexOf(letter);
    return powerUp === -1 ? free() : this.createPowerUp(powerUp);
  }

  // --- cells ---------------------------------------------------------------

  inside(x, y) {
    return x >= 0 && x < this.width && y >= 0 && y < this.height;
  }

  getCell(x, y) {
    return this.inside(x, y) ? this.data[y * this.width + x] : this.outside;
  }

  setCell(x, y, cell) {
    if (this.inside(x, y)) this.data[y * this.width + x] = cell;
  }

  isWalkable(x, y) {
    switch (this.getCell(x, y).type) {
      case TerrainType.PermanentWall:
      case TerrainType.Rubber:
      case TerrainType.Apocalypse:
      case TerrainType.TemporaryWall:
      case TerrainType.Bomb:
        return false;
      default:
        return true;
    }
  }

  isTouchingMonster(x, y) {
    return this.inside(x, y) && this.monsterGrid[y * this.width + x] === 1;
  }

  isMonsterComing(x, y) {
    return this.inside(x, y) && this.monsterComingGrid[y * this.width + x] === 1;
  }

  /** Bit mask of the teams that have a player in this cell. */
  teamsAt(x, y) {
    return this.inside(x, y) ? this.playerGrid[y * this.width + x] : 0;
  }

  /** Game frames until the apocalypse fills this cell. */
  apocalypseTime(x, y) {
    const index = this.inside(x, y) ? this.final[y * this.width + x] : 255;
    return index === 255 ? Infinity : index * this.apocalypseSpeed + this.timeLeft - 30 * 60;
  }

  // --- who is in the round -------------------------------------------------

  takeSpawn() {
    if (this.spawns.length === 0) return null;
    return this.spawns.splice(this.random.next(this.spawns.length), 1)[0];
  }

  addPlayer(player) {
    const spawn = this.takeSpawn();
    player.x = spawn.x * 16;
    player.y = spawn.y * 16;
    this.players.push(player);
  }

  /** Puts a monster on every start place that no player took. */
  addMonsters() {
    for (;;) {
      const spawn = this.takeSpawn();
      if (!spawn) break;
      this.monsters.push(new Monster(this, this.random.element(this.map.monsters), spawn.x * 16, spawn.y * 16));
    }
    this.allMonsters = [...this.monsters];
  }

  *sprites() {
    yield* this.players;
    yield* this.monsters;
  }

  playSound(sound) {
    this.sounds |= sound;
  }

  // --- save and load, for online play --------------------------------------

  /** The complete state as plain data. Only for a Terrain made with the same players. */
  save() {
    const saveCell = (c) => (c === null ? null : [
      c.type, c.image, c.index, c.delay, saveCell(c.next), c.powerUp, c.countdown, c.maxBoom, c.remote,
      c.owner ? this.players.indexOf(c.owner) : -1, c.offsetX, c.offsetY, c.deltaX, c.deltaY,
    ]);
    return {
      fields: STATE.map((field) => this[field]),
      cheats: [Boolean(this.cheats.god), Boolean(this.cheats.noClip)],
      random: this.random.save(),
      cells: this.data.map(saveCell),
      players: this.players.map((p) => p.save()),
      monsters: this.monsters.map((m) => m.save()),
    };
  }

  load(state) {
    const loadCell = (c) => {
      if (c === null) return null;
      const cell = new Cell(c[0]);
      [, cell.image, cell.index, cell.delay, , cell.powerUp, cell.countdown, cell.maxBoom, cell.remote] = c;
      cell.next = loadCell(c[4]);
      cell.owner = this.players[c[9]] ?? null;
      [cell.offsetX, cell.offsetY, cell.deltaX, cell.deltaY] = c.slice(10);
      return cell;
    };
    STATE.forEach((field, i) => { this[field] = state.fields[i]; });
    [this.cheats.god, this.cheats.noClip] = state.cheats;
    this.random.load(state.random);
    this.data = state.cells.map(loadCell);
    this.players.forEach((p, i) => p.load(state.players[i]));
    // Monsters never come back, they only leave, so there are always enough to load into.
    this.monsters = this.allMonsters.slice(0, state.monsters.length);
    this.monsters.forEach((m, i) => m.load(state.monsters[i]));
  }

  // --- one frame -----------------------------------------------------------

  update() {
    this.sounds = 0;
    this.time++;
    this.timeLeft--;
    if (this.timeToEnd !== -1) this.timeToEnd--;

    this.updateApocalypse();
    this.updateResult();
    this.updateCells();
    this.updateGrids();

    for (const sprite of this.sprites()) {
      sprite.update();
      this.playSound(sprite.sounds);
    }
    this.spreadSkulls();
  }

  updateApocalypse() {
    const index = div(30 * 60 - this.timeLeft, this.apocalypseSpeed);
    const { data, final } = this;

    for (let i = 0; i < data.length; i++) {
      const cell = data[i];
      if (index === this.maxApocalypse + 5) {
        // The end: burn the walls that are left where the apocalypse never comes.
        if (cell.type === TerrainType.TemporaryWall) {
          data[i] = new Cell(TerrainType.PowerUpFire, { image: 'fire', index: 0, next: free() });
          this.playSound(Sound.Sac);
        }
      } else if (final[i] === index && final[i] !== 255) {
        if (cell.type === TerrainType.Bomb && cell.owner) cell.owner.bombsPlaced--;
        if (cell.type !== TerrainType.PermanentWall) {
          data[i] = new Cell(TerrainType.Apocalypse, {
            image: 'permanentWall',
            index: 0,
            next: new Cell(TerrainType.PermanentWall, { image: 'permanentWall' }),
          });
          if (Math.abs(this.lastApocalypseSound - this.timeLeft) > 60) {
            this.playSound(Sound.Sac);
            this.lastApocalypseSound = this.timeLeft;
          }
        }
      }
    }

    if (this.map.bombApocalypse && index > 0 && this.timeLeft % 16 === 0) {
      const dir = this.random.element([Dir.Left, Dir.Right]);
      const x = dir === Dir.Right ? 1 : this.width - 2;
      const y = this.random.range(0, div(this.height, 2)) * 2 + 1;
      this.putBomb(x, y, 4, false, null);
      this.getCell(x, y).deltaX = DX[dir] * 2;
    }
  }

  updateResult() {
    const alive = this.players.filter((p) => p.isAlive);

    if (this.timeToEnd === -1) {
      const lastTeam = this.players.length !== 1 && alive.every((p) => p.team === alive[0].team);
      if (alive.length === 0 || lastTeam) this.timeToEnd = 60 * 3;
    }

    if (this.timeToEnd === 0) {
      if (alive.length > 0) {
        this.winner = alive[alive.length - 1].team;
        this.result = GameResult.Victory;
      } else {
        this.result = GameResult.Draw;
      }
    }

    if (this.timeLeft + this.apocalypseSpeed * this.maxApocalypse <= 0) this.result = GameResult.Draw;
  }

  updateCells() {
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        const cell = this.getCell(x, y);
        if (cell.index !== -1 && this.time % (cell.delay <= 0 ? 6 : cell.delay) === 0) {
          cell.index++;
          if (cell.index >= ANIMATION_LENGTH[cell.image]) {
            if (cell.next === null) cell.index = 0;
            else this.setCell(x, y, cell.next);
          }
        }
        if (cell.type === TerrainType.Bomb) this.updateBomb(cell, x, y);
      }
    }
  }

  updateBomb(cell, x, y) {
    const { owner } = cell;
    if (!cell.remote || !(owner.features & Feature.RemoteControl) || owner.isDie) cell.countdown--;

    if (cell.countdown === 0 || (owner && owner.detonating && cell.remote)) {
      this.detonateBomb(x, y);
      return;
    }

    if (cell.offsetX === 0 && cell.offsetY === 0) {
      const next = this.getCell(x + div(cell.deltaX, 2), y + div(cell.deltaY, 2));
      if (next.type === TerrainType.Rubber) {
        cell.deltaX = -cell.deltaX;
        cell.deltaY = -cell.deltaY;
      } else if (
        next.type === TerrainType.Bomb &&
        ((cell.deltaX !== 0 && next.deltaX !== 0) || (cell.deltaY !== 0 && next.deltaY !== 0))
      ) {
        this.detonateBomb(x, y); // two rolling bombs hit each other
        return;
      } else if (next.type !== TerrainType.Free) {
        cell.deltaX = 0;
        cell.deltaY = 0;
      }
    }

    const newX = div(x * 16 + cell.offsetX + cell.deltaX + 8, 16);
    const newY = div(y * 16 + cell.offsetY + cell.deltaY + 8, 16);
    if (newX !== x || newY !== y) {
      if (this.getCell(newX, newY).type !== TerrainType.Free) {
        this.detonateBomb(x, y);
        return;
      }
      this.setCell(x, y, free());
      this.setCell(newX, newY, cell);
      cell.offsetX += (x - newX) * 16;
      cell.offsetY += (y - newY) * 16;
    }
    cell.offsetX += cell.deltaX;
    cell.offsetY += cell.deltaY;
  }

  updateGrids() {
    const { width } = this;
    this.monsterGrid.fill(0);
    this.monsterComingGrid.fill(0);
    this.playerGrid.fill(0);
    for (const m of this.monsters) {
      if (!m.isAlive) continue;
      this.monsterGrid[m.cellY * width + m.cellX] = 1;
      const x = m.cellX + dirX(m.direction);
      const y = m.cellY + dirY(m.direction);
      if (this.inside(x, y)) this.monsterComingGrid[y * width + x] = 1;
    }
    for (const p of this.players) this.playerGrid[p.cellY * width + p.cellX] |= 1 << p.team;
  }

  /** A skull jumps over to whoever you touch. */
  spreadSkulls() {
    const all = [...this.sprites()];
    for (const from of all) {
      for (const to of all) {
        if (
          from.cellX === to.cellX && from.cellY === to.cellY &&
          from.skull !== null && to.skull === null && from.isAlive && to.isAlive && !from.isInAir && !to.isInAir
        ) {
          to.setSkull(from.skull);
        }
      }
    }
  }

  // --- bombs and power-ups -------------------------------------------------

  putBomb(x, y, maxBoom, remote, owner) {
    this.setCell(x, y, new Cell(TerrainType.Bomb, {
      image: 'bomb', index: 0, delay: 12, countdown: 210, maxBoom, remote, owner,
    }));
  }

  detonateBomb(bombX, bombY) {
    const { maxBoom, owner } = this.getCell(bombX, bombY);
    if (owner) owner.bombsPlaced--;

    this.playSound(Sound.Bang);
    this.setCell(bombX, bombY, new Cell(TerrainType.Fire, {
      image: 'boomMid', index: 0, delay: FLAME_DELAY, next: free(),
    }));

    this.burn(bombX, bombY, Dir.Right, maxBoom, 'boomHor', 'boomRightEnd');
    this.burn(bombX, bombY, Dir.Left, maxBoom, 'boomHor', 'boomLeftEnd');
    this.burn(bombX, bombY, Dir.Down, maxBoom, 'boomVert', 'boomBottomEnd');
    this.burn(bombX, bombY, Dir.Up, maxBoom, 'boomVert', 'boomTopEnd');
  }

  burn(bombX, bombY, dir, maxBoom, image, imageEnd) {
    for (let i = 1; i <= maxBoom; i++) {
      const x = bombX + i * DX[dir];
      const y = bombY + i * DY[dir];
      switch (this.getCell(x, y).type) {
        case TerrainType.PermanentWall:
        case TerrainType.Apocalypse:
        case TerrainType.Rubber:
          return;
        case TerrainType.TemporaryWall:
          this.crumbleWall(y * this.width + x, this.createBonus());
          return;
        case TerrainType.PowerUp:
          this.setCell(x, y, new Cell(TerrainType.PowerUpFire, { image: 'fire', index: 0, delay: 6, next: free() }));
          this.playSound(Sound.Sac);
          return;
        case TerrainType.Bomb:
          this.detonateBomb(x, y);
          return;
        case TerrainType.Fire:
        case TerrainType.PowerUpFire:
          break;
        default:
          this.setCell(x, y, new Cell(TerrainType.Fire, {
            image: i === maxBoom ? imageEnd : image, index: 0, delay: FLAME_DELAY, next: free(),
          }));
      }
    }
  }

  crumbleWall(i, next) {
    this.data[i] = new Cell(TerrainType.PermanentWall, { image: 'wall', index: 0, delay: 4, next });
  }

  createPowerUp(powerUp) {
    return new Cell(TerrainType.PowerUp, { image: 'powerUp', index: 0, delay: 8, powerUp });
  }

  /** What is behind a wall: a power-up half of the time. */
  createBonus() {
    const wanted = this.random.next(0x7fffffff) < 0x3fffffff && this.powerUpList.length > 0;
    return wanted ? this.createPowerUp(this.random.element(this.powerUpList)) : free();
  }

  // --- commands (F1, F2, F3, F5 of the original's debug mode) --------------

  detonateAllWalls(withBonuses) {
    for (let i = 0; i < this.data.length; i++) {
      if (this.data[i].type === TerrainType.TemporaryWall) {
        this.crumbleWall(i, withBonuses ? this.createBonus() : free());
      }
    }
  }

  startApocalypse() {
    this.timeLeft = Math.min(this.timeLeft, (30 + 2) * 60);
  }

  giveAll() {
    for (const player of this.players) player.giveAll();
  }

  giveKangaroos() {
    for (const player of this.players) if (player.isAlive && !player.isRiding) player.mount();
  }
}
