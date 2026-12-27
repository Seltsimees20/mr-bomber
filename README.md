# Mr. Bomber in the browser

The DOS party game Mr. Boom, playable on any computer, tablet or phone. Up to 8 players, on one screen or online, against each other, bots and monsters, on 8 levels.

![A match with the commands panel open](docs/screenshot.webp)

This is a browser version of the Windows game [rinrab/mr-bomber](https://github.com/rinrab/mr-bomber). The rules, monsters and bots are the same as in the original, checked frame by frame. The kangaroo comes from the DOS game. There is nothing to build: the `public` folder is the whole site.

## Every command is a button

| What it does | In the original | Here |
|---|---|---|
| Join | Bomb key (Ctrl) | **Join**, or click an empty board, or your bomb key |
| Add a bot | `B` | **Add bot** or `B` |
| Remove a player, change name or controls | | On each board |
| Teams | Hidden in the Esc menu | **Off / Colors / Boys vs girls** in the lobby |
| Start | `Enter` or bomb again | **Start**, `Enter` or bomb again |
| Move, bomb, remote control | Keys, gamepad | Also buttons on touch screens |
| Pause, main menu, quit | `Esc` | Pause button, `Esc` or `P` |
| Blow up all walls | `F1`, only when started with `-d` | **Commands** |
| Clear all walls | `F2` with `-d` | **Commands** |
| Start the apocalypse | `F3` with `-d` | **Commands** |
| Show what bots think | `F4` with `-d` | **Commands** |
| Power everyone up | `F5` with `-d` | **Commands** |
| God mode | `--god`, or typing `iddqd` | **Commands** |
| Walk through walls | `--noclip` | **Commands** |
| No monsters | `-m` | **Commands** |
| Ride a kangaroo | Only in the DOS game | Pick up an egg, or **Commands → Kangaroos for everyone** |
| Choose a level | `-l 0` to `-l 7`, or typing `idclev1` to `idclev8` | **Commands**, with pictures |
| No music | `-z` | **Sound**: volume of music and effects |
| Change the keys | | **Controls** |
| Full screen | | Full screen button |
| Play with people on other computers | | A username on the first screen, then **Online** |
| Talk to each other | | **Mic**, or hold `V`, in an online room |
| Choose the microphone | | **Sound → Microphone** |
| Play without internet | | **Play offline** on the first screen |
| Have it as an app | | **Install as an app** on the first screen or in the main menu |

The old ways still work. Start flags go behind a `#` in the address, for example `https://mr-bomber.pages.dev/#-d --god -l 3`. The keys `F1` to `F5` have to be switched on once in **Commands**, because browsers use them too.

### Keys

| | Move | Bomb | Remote control | Jump |
|---|---|---|---|---|
| Keyboard 1 | `W` `A` `S` `D` | `Space` | `E` | `Q` |
| Keyboard 2 | Arrows | `/` or right `Ctrl` | `.` or right `Shift` | `,` |
| Gamepad (up to 4) | Stick or D-pad | `A` | `B` | `X` or `Y` |

The original used `Ctrl` and `Shift` on both sides. In a browser `Ctrl`+`W` closes the tab, so the left player has other keys. **Controls → Original keys** brings the old ones back.

## The kangaroo

Some walls hide an egg. Whoever picks it up rides a kangaroo, blue for boys and pink for girls:

- It jumps two cells ahead, over walls, bombs and everything else, if there is a free place to land. Otherwise it jumps straight up. You can only jump over a wall from right in front of it.
- In the air, flames and monsters cannot hurt you. You cannot pick anything up or drop bombs there either.
- It is one more life: whatever hits you takes the kangaroo, and you go on without it.
- A second egg is of no use while you ride. With the skull that makes you slow, it does not jump. Roller skates make it jump faster.

Bots ride too, and jump over flames when they are caught. **Commands → Kangaroos** switches the eggs off for the next rounds. The level Circuit has no power-ups at all, so no eggs either.

The kangaroo was in the DOS game Mr. Boom 3.0, but not in the Windows game. The rules here follow its source code, and the pictures and the sound are the original ones.

## The first screen

The game asks for a username when it opens, and remembers it for the next time. **Play** goes online with it.

**Play offline** is right below. It needs no username and no internet, and the game then connects to nothing. The browser saves the whole game, music included, the first time you open the page. After that it opens without internet too, from the same address. If you want to go online later, use **Online → Go online**.

### Install as an app

In Chrome and Edge there is an **Install as an app** button on the first screen and in the main menu. The game then has its own icon and window, works without internet, and still gets every new version by itself when there is internet.

The button is there only while the browser offers to install the game: not in the app itself, not on a computer that already has it, and on the first visit Chrome may wait about half a minute. **Install** in the address bar does the same. In Safari use **File → Add to Dock** on a Mac, or **Share → Add to Home Screen** on an iPhone or iPad.

## Play online

Open **Online** (the globe). There are three ways to play together:

- **Invite a friend** by username. They get a message in their game and click **Join**.
- **Copy invite link** and send it to them. Whoever opens it is in your room.
- **Open room** puts your room in the list that everybody sees under **Online**.

Whoever opened the room is the host: they choose the teams, add bots, start the match and have the commands. Up to 8 people play. Several of them can share a computer, and more can watch. If somebody drops out, a bot plays for them from the next round until they are back.

### Voice chat

In an online room there is a **Mic** button, in the lobby and next to the game. Click it once and the others hear you whenever you speak. Or hold `V` while you talk (**Controls** changes the key). The browser asks for permission the first time.

- Whoever speaks has a green speaker over their player, and a green name.
- **Online → Voice chat → Mute** silences somebody for you only.
- The host decides who hears whom: **Everybody**, **Team** (in a match, only your own team) or **Off**.
- **Sound → Microphone** has a list of all microphones and a test that shows whether yours works. The game remembers your choice. The browser tells the names only after you have given permission.
- **Sound → Voices** is the volume. You hear voices even when the game is muted.

The microphone is off until you switch it on, and goes off when you leave the room. Nothing is recorded. The voices take the same way as the game, so they also work over the relay. With loudspeakers the others may hear the game through your microphone: headphones are better.

### How the connection works

The browsers connect directly to each other. Networks that do not allow that (some offices, schools and phone networks) go through the relay, a small program that is put online together with the game. The game changes to it by itself, also in the middle of a round.

No accounts, no database: a username is yours while your page is open. To find each other, the browsers use the relay's notice board and free public services (PeerJS, and the MQTT brokers of EMQX, HiveMQ and Mosquitto), whichever answers. **Online → Connection check** shows which of them work.

## Put it online

You need a free [GitHub](https://github.com) account and a free [Cloudflare](https://dash.cloudflare.com/sign-up) account. Everything happens in the browser, and you only do it once.

### 1. Cloudflare API token

If you still have a token from another game that uses Cloudflare Pages and a relay, use that one and go to step 2.

1. Open [this link](https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=%5B%7B%22key%22%3A%22page%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22workers_scripts%22%2C%22type%22%3A%22edit%22%7D%5D&accountId=%2A&zoneId=all&name=mr-bomber%20deploy). It fills in the form.
2. Check that **Permissions** has two lines: **Cloudflare Pages**, **Edit** and **Workers Scripts**, **Edit**. The second one is for the relay.
3. Click **Continue to summary**, then **Create Token**, and copy the token. Cloudflare shows it only once.

### 2. Cloudflare account ID

In the [Cloudflare dashboard](https://dash.cloudflare.com), open **Workers & Pages** and copy the **Account ID** under **Account Details**.

### 3. GitHub repository and secrets

1. Open [github.com/new](https://github.com/new), type `mr-bomber` as the name and click **Create repository**.
2. In the repository, open **Settings → Secrets and variables → Actions**.
3. Click **New repository secret** and add these two:
   - `CLOUDFLARE_API_TOKEN`: the token from step 1
   - `CLOUDFLARE_ACCOUNT_ID`: the ID from step 2

### 4. Upload

1. On the **Code** tab, click **uploading an existing file**.
2. Drag in **everything inside** this folder, not the folder itself, and click **Commit changes**.
3. Check that the folder `.github` arrived. It is hidden on a Mac (`Cmd`+`Shift`+`.` in Finder shows it), and the upload can skip it. If it is missing: **Add file → Create new file**, name it `.github/workflows/deploy.yml`, paste the text of that file and commit.

### 5. Play

Open the **Actions** tab. When **Deploy** is green, click it: the summary shows the address, normally `https://mr-bomber.pages.dev`. If somebody else has that name, Cloudflare adds a few letters. The summary also says whether the relay is on.

From now on, every change you commit goes online by itself. The name of the site is `PROJECT` in `.github/workflows/deploy.yml`.

### If the relay is off

The game works without it, and most people can play online too. Only networks that block direct connections need it. To switch it on:

1. In Cloudflare, open [your API tokens](https://dash.cloudflare.com/profile/api-tokens), then **Edit** in the menu of the token.
2. Add **Account**, **Workers Scripts**, **Edit** and save. The token itself stays the same.
3. In the GitHub repository, open **Actions → Deploy → Run workflow**.

If it stays off, open **Workers & Pages** in the Cloudflare dashboard once, and run it again. The free plan of Cloudflare is enough.

## Work on it

Any web server that serves `public` will do:

```
python3 -m http.server -d public     then open http://localhost:8000 (no relay)
npm start                            the same with Cloudflare's own server
npm test                             needs Node 20 or newer, installs nothing
```

| Folder | What is in it |
|---|---|
| `public/js/engine` | The rules: levels, bombs, players, monsters, bots. Knows nothing about the screen |
| `public/js/game.js` | The screens: title, lobby, match, results |
| `public/js/online.js` | Rooms: host, guests, invites |
| `public/js/net/mail.js` | Usernames, and letters between them |
| `public/js/net/link.js` | A connection between two browsers, direct or over the relay |
| `public/js/net/voice.js` | Voice chat: microphone, compression, loudspeaker |
| `public/js/net/rollback.js` | The same round on every computer, without waiting for the network |
| `relay`, `functions` | The relay, runs on Cloudflare |
| `public/js/ui.js`, `style.css` | All buttons and panels |
| `public/js/render.js`, `assets.js` | Drawing |
| `public/js/input.js`, `audio.js` | Keyboards, gamepads, touch, sound |
| `test` | Replays 24 matches recorded from the original C# game and compares every frame. Plays online rounds over a bad network |

## License and credits

[GPL-2.0](LICENSE), like the original. If you publish your own version, its source has to stay open too.

- Original Windows and web versions: Timofei Zhakov, [rinrab/mr-bomber](https://github.com/rinrab/mr-bomber)
- Graphics, sounds and music: Mr. Boom, from [Javanaise/mrboom-libretro](https://github.com/Javanaise/mrboom-libretro)
- The kangaroo: rules and pictures from the source of [Mr. Boom 3.0](https://github.com/reymontero/mrboom30), sound from [mrboom-libretro](https://github.com/Javanaise/mrboom-libretro) (MIT, Remdy Software). The pictures are enlarged with xBRZ, like all the others
- Label font: [Nunito](https://github.com/googlefonts/nunito), SIL Open Font License (`public/fonts/nunito-license.txt`)

Changed in December 2026 for this version: the C# code was rewritten in JavaScript, the pictures were converted to WebP, the letters of the game became a font, and the buttons, panels, touch controls, key settings, offline mode, online play and voice chat are new.
