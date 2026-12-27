// The screens of the game and how they follow each other:
//
//   title (bots playing) -> lobby -> round -> results -> round ... -> victory -> lobby
//
// Online, the host's browser runs through these screens and the others follow
// (online.js).
//
// Everything a key does is also a method here, and the buttons of the page
// (ui.js) call the same methods. Port of the Screens folder of the C# version.

import { GameResult } from './engine/constants.js';
import { maps } from './engine/maps.js';
import { Terrain } from './engine/terrain.js';
import { Command } from './net/rollback.js';
import { Human } from './engine/player.js';
import { Bot } from './engine/bot.js';
import { UnrepeatableRandom } from './engine/random.js';
import { SONGS } from './audio.js';
import { TextColor, drawTerrain, drawText } from './render.js';
import { TEAM_MODE_NAMES, TeamMode } from './settings.js';

export const MAX_PLAYERS = 8;
export const WINS_NEEDED = 5;
const MENU_SONG = 3;
const NAMES = [
  'gin', 'jai', 'jay', 'lad', 'dre', 'ash', 'zev', 'buz', 'nox', 'oak', 'coy', 'eza', 'fil', 'kip',
  'aya', 'jem', 'roy', 'rex', 'ryu', 'gus', 'cpp', 'sus', 'guy', 'bob', 'jim', 'mrb', 'max',
];

/** A list of choices. The page shows it as buttons; keys and gamepads move through it. */
class Menu {
  constructor(game, items) {
    this.game = game;
    this.all = items; // { label: () => text, enter: () => {}, step?: (by) => {}, isThere?: () => true }
    this.selected = 0;
  }

  get items() {
    return this.all.filter((item) => item.isThere?.() ?? true);
  }

  select(index) {
    if (index === this.selected) return;
    this.selected = index;
    this.game.audio.play('posebomb');
  }

  enter(index = this.selected) {
    this.selected = index;
    this.game.audio.play('bang');
    this.items[index].enter();
  }

  update() {
    const { input } = this.game;
    const count = this.items.length;
    this.selected = Math.min(this.selected, count - 1);
    const step = this.items[this.selected].step;
    if (input.is('up')) this.select((this.selected + count - 1) % count);
    else if (input.is('down')) this.select((this.selected + 1) % count);
    else if (input.is('bomb') || input.is('start')) this.enter();
    else if (input.is('left') || input.is('right')) {
      if (step) {
        step(input.is('left') ? -1 : 1);
        this.game.audio.play('posebomb');
      }
    } else return;
    input.reset();
  }
}

class Screen {
  constructor(game) {
    this.game = game;
    this.tick = 0;
    this.menu = null;
  }

  update() {
    this.tick++;
  }

  teamItem() {
    const { game } = this;
    const step = (by) => game.setTeamMode((game.settings.teamMode + by + 3) % 3);
    return { label: () => `Team: ${TEAM_MODE_NAMES[game.settings.teamMode]}`, enter: () => step(1), step };
  }
}

/** A screen with a round on it: the title and the match. */
class RoundScreen extends Screen {
  startRound() {
    const { settings, audio } = this.game;
    const level = this.game.nextLevel();
    this.terrain = new Terrain(level, { cheats: settings, kangaroos: settings.kangaroos });
    this.addPlayers();
    if (settings.monsters) this.terrain.addMonsters();
    audio.setSong(maps[level].song ?? this.game.songs.next(SONGS.length));
  }

  updateRound() {
    this.terrain.update();
    this.game.audio.playAll(this.terrain.sounds);
  }

  draw(ctx) {
    drawTerrain(ctx, this.game.assets, this.terrain, this.tick);
  }
}

export class TitleScreen extends RoundScreen {
  name = 'title';

  constructor(game) {
    super(game);
    this.menu = new Menu(game, [
      { label: () => 'Play', enter: () => game.openLobby() },
      {
        label: () => 'Play online',
        enter: () => {
          game.openLobby();
          game.onPanel('online');
        },
      },
      this.teamItem(),
      { label: () => 'Commands', enter: () => game.onPanel('commands') },
      { label: () => 'Controls', enter: () => game.onPanel('controls') },
      {
        label: () => 'Install as an app',
        enter: () => game.installer.install(),
        isThere: () => Boolean(game.installer?.offer),
      },
    ]);
    this.startRound();
    game.audio.setSong(MENU_SONG);
  }

  addPlayers() {
    for (let i = 0; i < 4; i++) this.terrain.addPlayer(new Bot(this.terrain, i, i));
  }

  update() {
    super.update();
    this.updateRound();
    if (this.terrain.result !== GameResult.None) this.startRound();
    this.menu.update();
  }
}

export class LobbyScreen extends Screen {
  name = 'lobby';

  constructor(game) {
    super(game);
    game.audio.setSong(MENU_SONG);
    this.startTick = -1;
  }

  get players() {
    return this.game.roster;
  }

  get freeControllers() {
    const { online } = this.game;
    const taken = new Set([...this.players, ...(online.isGuest ? online.seats.values() : [])].map((p) => p.controller));
    return this.game.input.playable.filter((c) => !taken.has(c));
  }

  /** Joins with this controller, or with the best one that is free. */
  join(controller) {
    const { input, audio, online } = this.game;
    if (!controller) {
      const free = this.freeControllers;
      controller = free.find((c) => c === input.touch) ?? free[0];
    }
    if (!controller) return false;
    const name = this.game.freeName();
    if (online.isGuest) online.sit(controller, name);
    else if (!this.game.addPlayer({ controller, name })) return false;
    audio.play('addplayer');
    return true;
  }

  addBot() {
    if (this.players.length >= MAX_PLAYERS || this.game.online.isGuest) return;
    this.players.push({ controller: null, name: 'bot' });
    this.game.audio.play('addbot');
  }

  /** Can the people at this computer remove this player? */
  mayRemove(index) {
    return !this.game.online.isGuest || this.players[index].controller !== null;
  }

  remove(index) {
    const { online, audio } = this.game;
    const player = this.players[index];
    if (!this.mayRemove(index)) return;
    if (online.isGuest) online.stand(player);
    else if (player.guest) online.kick(player.guest);
    else this.players.splice(index, 1);
    audio.play('posebomb');
  }

  /** Lets this player use the next controller that nobody has. */
  changeController(index) {
    const player = this.players[index];
    const { playable } = this.game.input;
    const free = this.freeControllers;
    if (!player.controller || free.length === 0) return;
    const at = playable.indexOf(player.controller);
    player.controller = free.find((c) => playable.indexOf(c) > at) ?? free[0];
    this.game.audio.play('posebomb');
  }

  start() {
    if (!this.game.online.isGuest) this.game.startMatch();
  }

  update() {
    super.update();
    const { input } = this.game;

    if (this.menu) {
      this.menu.update();
      if (this.menu && (input.is('menu') || input.is('back'))) this.closeMenu();
      return;
    }

    let joined = false;
    for (const controller of this.freeControllers) {
      if (controller.is('bomb') && this.join(controller)) {
        controller.reset();
        joined = true;
      }
    }

    if (input.is('menu')) {
      this.openMenu();
      return;
    }
    if (input.is('addBot')) {
      this.addBot();
      input.reset();
    }
    const again = this.players.some((p) => p.controller?.is('bomb'));
    if (!joined && (input.is('start') || again)) {
      this.start();
      return;
    }

    if (this.players.length === 0) this.startTick = -1;
    else this.startTick++;
  }

  openMenu() {
    const { game } = this;
    this.menu = new Menu(game, game.online.isGuest ? [
      { label: () => 'Back', enter: () => this.closeMenu() },
      { label: () => 'Leave the room', enter: () => game.online.leave() },
    ] : [
      { label: () => 'Start', enter: () => this.start() },
      this.teamItem(),
      { label: () => 'Quit', enter: () => game.openTitle() },
    ]);
    this.game.input.reset();
  }

  closeMenu() {
    this.menu = null;
    this.game.input.reset();
  }

  draw(ctx) {
    const { assets } = this.game;
    assets.lobby.draw(ctx, 0, 0);

    for (let i = 0; i < MAX_PLAYERS; i++) {
      const x = (i % 4) * 80;
      const y = Math.trunc(i / 4) * 70;
      const color = Math.trunc(i / 2) + TextColor.pink;
      const say = (dx, dy, text) => drawText(ctx, assets, x + dx, y + dy, text, color);
      if (i < this.players.length) {
        if (this.game.compact) say(13 + (6 - this.players[i].name.length) * 4, 86, this.players[i].name);
      } else if (Math.trunc(this.tick / 30) % 4 === 0) {
        say(20, 78, 'join');
        say(28, 88, 'us');
        say(28, 98, '!!');
      } else if (Math.trunc(this.tick / 30) % 4 === 2) {
        say(20, 78, 'push');
        say(20, 88, 'fire');
        say(28, 98, '!!');
      }
    }

    const help = this.game.helpText;
    drawText(ctx, assets, 320 - (this.tick % (help.length * 8 + 320)), 192, help, TextColor.white);
  }
}

export class MatchScreen extends RoundScreen {
  name = 'match';

  constructor(game, round = null) {
    super(game);
    this.round = round; // only online, see OnlineMatchScreen
    this.startRound();
    game.input.reset();
  }

  /** Who plays with this controller? */
  playerOf(controller) {
    return this.terrain.players.find((p) => p.controller === controller);
  }

  addPlayers() {
    this.game.teams.forEach((team, number) => {
      for (const { index, controller } of team.players) {
        this.terrain.addPlayer(
          controller ? new Human(this.terrain, index, number, controller) : new Bot(this.terrain, index, number),
        );
      }
    });
  }

  get paused() {
    return this.menu !== null;
  }

  pause() {
    if (this.paused) return;
    const { game } = this;
    this.menu = new Menu(game, game.online.isGuest ? [
      { label: () => 'Resume', enter: () => this.resume() },
      { label: () => 'Leave the room', enter: () => game.online.leave() },
    ] : [
      { label: () => 'Resume', enter: () => this.resume() },
      { label: () => 'Main menu', enter: () => game.openLobby() },
      { label: () => 'Quit', enter: () => game.openTitle() },
    ]);
    game.input.reset();
  }

  resume() {
    this.menu = null;
    this.game.input.reset();
  }

  update() {
    const { game } = this;
    super.update();
    if (!this.paused) {
      this.updateRound();
      const { result, winner } = this.terrain;
      if (result === GameResult.Victory) game.showResults(winner);
      else if (result === GameResult.Draw) game.show(new DrawScreen(game));
      else if (game.input.is('menu')) this.pause();
    } else {
      this.updateMenu();
    }
  }

  updateMenu() {
    const { input } = this.game;
    this.menu.update();
    if (this.paused && (input.is('menu') || input.is('back'))) this.resume();
  }
}

/** A picture that waits for a key: results, draw, victory. */
class WaitScreen extends Screen {
  get ready() {
    return this.tick > 120 && !this.game.online.isGuest;
  }

  update() {
    super.update();
    if (this.ready && this.game.input.is('continue')) this.next();
  }

  /** The same as pressing a key. */
  next() {
    this.game.playRound();
  }

  buttonText = 'Next round';
}

export class DrawScreen extends WaitScreen {
  name = 'draw';

  constructor(game) {
    super(game);
    game.audio.play('draw');
  }

  draw(ctx) {
    this.game.assets.draw.at(this.tick / 30).draw(ctx, 0, 0);
  }
}

export class ResultScreen extends WaitScreen {
  name = 'results';

  constructor(game, winner) {
    super(game);
    this.winner = winner;
    game.audio.play('victory');
    if (this.over) this.buttonText = 'Continue';
  }

  get over() {
    return this.game.teams[this.winner].victories >= WINS_NEEDED;
  }

  next() {
    if (this.over) this.game.show(new VictoryScreen(this.game, this.game.teams[this.winner]));
    else super.next();
  }

  draw(ctx) {
    const { assets, teams, teamMode } = this.game;
    assets.results[teamMode].draw(ctx, 0, 0);
    const sex = teamMode === TeamMode.Sex;

    teams.forEach((team, number) => {
      let x;
      let y;
      if (sex) [x, y] = [126, number * 68 + 60];
      else if (teamMode === TeamMode.Color) [x, y] = [(number % 2) * 161 + 44, Math.trunc(number / 2) * 64 + 53];
      else [x, y] = [(Math.trunc(number / 2) % 2) * 161 + 44, ((number % 2) + (number >= 4 ? 2 : 0)) * 42 + 27];

      for (let i = 0; i < team.victories; i++) {
        let frame = Math.trunc(this.tick / (8 + i));
        if (number === this.winner && i === team.victories - 1) {
          if (this.tick % 60 >= 30) continue; // the new coin blinks
          frame = 0;
        }
        assets.coin.at(frame).draw(ctx, x + i * 23, y);
      }

      let color = Math.trunc(number / 2) + 2;
      if (teamMode === TeamMode.Color) color = number + 2;
      if (sex) color = number === 0 ? TextColor.blue : TextColor.red;
      team.players.forEach((player, i) => {
        drawText(ctx, assets, sex ? x - 42 : x - 34, (sex ? y : y + 16) + i * 8, player.name, color);
      });
    });
  }
}

export class VictoryScreen extends WaitScreen {
  name = 'victory';
  buttonText = 'Back to the lobby';

  constructor(game, team) {
    super(game);
    this.team = team;
  }

  next() {
    this.game.openLobby();
  }

  draw(ctx) {
    const { assets } = this.game;
    assets.victory.at(this.tick / 5).draw(ctx, 0, 0);
    this.team.players.forEach((player, i) => {
      const picture = assets.players[player.index].normal[0].at(this.tick / 20);
      const x = 160 - (picture.width >> 1) - this.team.players.length * 5 + i * 20;
      picture.draw(ctx, x, 80 - picture.height);
    });
  }
}

export class Game {
  constructor({ assets, audio, input, settings }) {
    Object.assign(this, { assets, audio, input, settings });
    this.levels = new UnrepeatableRandom();
    this.songs = new UnrepeatableRandom();
    // Who is in the lobby: { controller, name }. Without a controller it is a bot,
    // or somebody on another computer: { controller: null, name, guest, user, seat }
    this.roster = [];
    this.teams = []; // of the running match: { players, victories }
    this.teamMode = TeamMode.Off; // of the running match
    this.compact = false; // the page is too small to put buttons on the boards
    this.helpText = '';
    this.onPanel = () => {};
    this.online = null; // see online.js, set by main.js
    this.screen = null;
    this.screenChanged = false;
  }

  show(screen) {
    this.screen = screen;
    this.screenChanged = true;
    this.online.shown(screen);
  }

  openTitle() {
    this.show(new TitleScreen(this));
  }

  openLobby() {
    this.show(new LobbyScreen(this));
  }

  setTeamMode(mode) {
    this.settings.teamMode = mode;
    this.settings.save();
  }

  freeName() {
    const names = NAMES.filter((name) => !this.roster.some((p) => p.name === name));
    return names[Math.floor(Math.random() * names.length)];
  }

  /** Adds somebody to the lobby, in the place of a bot if it is full. */
  addPlayer(player) {
    const { roster } = this;
    if (roster.length < MAX_PLAYERS) {
      roster.push(player);
      return true;
    }
    const bot = roster.findIndex((p) => !p.controller && !p.guest);
    if (bot === -1) return false;
    roster[bot] = player;
    return true;
  }

  nextLevel() {
    return this.settings.level ?? this.levels.next(maps.length);
  }

  playRound() {
    if (this.online.hosting) this.online.newRound(this.nextLevel(), this.songs.next(SONGS.length));
    else this.show(new MatchScreen(this));
  }

  startMatch() {
    // One player gets a bot to play against; without players, eight bots play.
    const players = [...this.roster];
    const wanted = players.length === 0 ? MAX_PLAYERS : 2;
    while (players.length < wanted) players.push({ controller: null, name: 'bot' });
    this.teams = makeTeams(players.map((p, index) => ({ ...p, index })), this.settings.teamMode);
    this.teamMode = this.settings.teamMode;
    this.playRound();
  }

  showResults(winner) {
    this.teams[winner].victories++;
    this.show(new ResultScreen(this, winner));
  }

  update() {
    if (this.screenChanged) this.input.reset();
    this.screenChanged = false;
    this.input.update();
    this.screen.update();
    this.online.update();
  }

  draw(ctx) {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    this.screen.draw(ctx);
  }

  // --- commands ------------------------------------------------------------

  /** The round that is on the screen, if there is one. */
  get terrain() {
    return this.screen?.terrain ?? null;
  }

  /** Commands change the round for everybody, so online only the host has them. */
  get mayCommand() {
    return !this.online.isGuest;
  }

  /** Online, a command has to happen on the same frame for everybody. */
  command(command, run, value) {
    if (!this.mayCommand) return;
    const { session } = this.online;
    if (session) session.command(command, value);
    else if (this.terrain) run(this.terrain);
  }

  blowUpWalls() {
    this.command(Command.BlowUp, (terrain) => terrain.detonateAllWalls(true));
  }

  clearWalls() {
    this.command(Command.Clear, (terrain) => terrain.detonateAllWalls(false));
  }

  startApocalypse() {
    this.command(Command.Apocalypse, (terrain) => terrain.startApocalypse());
  }

  powerUpEveryone() {
    this.command(Command.PowerUp, (terrain) => terrain.giveAll());
  }

  kangaroosForEveryone() {
    this.command(Command.Kangaroos, (terrain) => terrain.giveKangaroos());
  }

  // On this computer alone, the rules read these two from the settings.
  setGod(on) {
    this.settings.god = on;
    this.command(Command.God, () => {}, Number(on));
  }

  setNoClip(on) {
    this.settings.noClip = on;
    this.command(Command.NoClip, () => {}, Number(on));
  }

  /** Without monsters, the ones in the round leave at once. */
  setMonsters(on) {
    this.settings.monsters = on;
    if (!on) this.command(Command.NoMonsters, (terrain) => { terrain.monsters = []; });
  }

  /** Plays on this level from now on. null: a random level every round. */
  setLevel(level) {
    if (!this.mayCommand) return;
    this.settings.level = level;
    if (level === null || !this.terrain) return;
    const { screen } = this;
    if (screen.round) {
      this.playRound();
      return;
    }
    screen.startRound();
    if (screen instanceof MatchScreen) screen.menu = null;
  }
}

/** Players sit in the order they joined: boy, girl, boy, girl, two of each colour. */
export function makeTeams(players, mode) {
  let groups;
  if (mode === TeamMode.Sex) {
    groups = [players.filter((_, i) => i % 2 === 0), players.filter((_, i) => i % 2 === 1)];
  } else if (mode === TeamMode.Color && players.length > 2) {
    groups = [];
    for (let i = 0; i < players.length; i += 2) groups.push(players.slice(i, i + 2));
  } else {
    groups = players.map((p) => [p]);
  }
  return groups.map((group) => ({ players: group, victories: 0 }));
}
