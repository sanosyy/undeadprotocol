# UNDEAD PROTOCOL

A round-based zombie survival FPS that runs entirely in the browser. Built with
HTML5, CSS3, JavaScript and Three.js (r128). Inspired by Call of Duty: Zombies
and Killing Floor.

## Run it

Just open `index.html` in any modern desktop browser (Chrome / Edge / Firefox).
No server, build step or internet connection required. Three.js, the Blender
models, and the compressed equipment textures ship with the game. The browser
generates the audio and environment textures.

## Two-player co-op

Open [the live game](https://undeadprotocol.pages.dev/) in both browsers.
Pick **2-Player Co-op**, host a room, and share its code with your partner.
Deploy from the host first, then deploy from the guest browser.

The live site uses [PeerServer Cloud](https://peerjs.com/server/cloud) for room
discovery and a direct WebRTC data channel for gameplay. Some VPNs or restrictive
networks prevent direct connections. A Node deployment with the `/coop` endpoint
on the same HTTPS origin can relay gameplay in those cases. Proxies must pass
through streaming responses.

For local play, run `node serve.js` and open `http://127.0.0.1:8642`. To share the
server on a LAN, set `UP_BIND=0.0.0.0` before starting it and share its LAN address
and port.

Both players can fight, earn their own points, open doors, buy gear and use
machines. The pause menu only pauses your controls. Hold **F** beside a
downed teammate to revive them. If they bleed out, they spectate until the
next round. The run ends when neither player can keep fighting. Press **G**
to ping a location for your teammate.

Both players spawn with the M1911 and an empty second slot. The Ranger is
available for 950 points on the west wall of Security Quarters.

After each wave you have up to 18 seconds to get ready. Meet your teammate
within about three meters and choose **3** for ammo or **4** for armor. Both
have to choose the same kit. Repair at least one plank each during the break
for a 75-point bonus per player. Both players can press **Enter** to start
the next wave early.

## New gear

- **Sidewinder** is a fast automatic sidearm on the starting room wall.
- **Rivet-7** punches through two infected, or three after its first upgrade.
  Find it in the Supply Annex.
- **Cryolance** is a Mystery Box weapon. It slows its target and gains a
  small chilling pulse after its first upgrade.
- **Cold Snap** is the Supply Annex perk. A hit chills nearby infected when
  its eight-second cooldown is ready.

## Controls

| Input | Action |
|---|---|
| WASD | Move |
| Mouse | Look (click to lock pointer) |
| Left Mouse | Fire |
| Right Mouse | Aim down sights |
| Shift | Sprint |
| Space | Jump |
| C / Ctrl | Hold to crouch |
| C while sprinting | Slide |
| R | Reload |
| I | Inspect weapon |
| 1 / 2 / Q / Wheel | Switch weapon |
| F | Interact — buy weapons/perks, open doors, use machines, take box weapons |
| Hold F | Revive a teammate or rebuild barricades (+10 points per plank) |
| G | Ping a location for your teammate |
| 3 / 4 | Vote for team ammo / armor between waves |
| Enter | Toggle ready between co-op waves |
| K | Unstuck — teleport to spawn (2 minute cooldown, shown top right) |
| Esc | Pause |

## Gameplay loop

- Survive endless rounds; every round brings more, faster, tougher zombies.
- Earn points: **+10** per hit, **+100** per kill, **+50** headshot bonus,
  **+10** per plank repaired. Spend them on doors, wall weapons, perks, the
  Mystery Box, Pack-A-Punch upgrades and armor.
- Activate the **generator** (Generator Room) to restore power — this unlocks
  perk machines, Pack-A-Punch and the power doors to the Containment Vault
  and Rooftop.
- Rounds divisible by 5 bring heavy **Brute** assaults; rounds divisible by 10
  spawn **Patient Zero**, a boss with a health bar, ranged acid spit and a big
  reward.
- Power-ups (Insta-Kill, Double Points, Max Ammo, Nuke, Fire Sale, Carpenter,
  Full Health) drop from kills. Watch for random events: blackouts, hordes,
  golden loot zombies, ammo supply drops and Mystery Box relocations.

## Map

Blacksite-7, an abandoned research facility in a forest at night:
Security Quarters (spawn) → Main Laboratory → Maintenance Tunnels →
Containment Vault, plus Weapon Storage, Medical Bay, Generator Room and a
Rooftop reached through the west stairwell. Zombies break through boarded
windows — repair them for points.

With power restored, the service bulkhead connects Main Laboratory to Weapon
Storage. The Sentinel Burst wall buy sits inside that corridor. The Mystery
Box can also roll Arc Relay, whose shots chain between nearby infected, and
Cinder Lobber, whose shells bounce before detonating.

Two loops expand the facility:

- **Decontamination** connects Weapon Storage and Generator. The Storage gate
  costs 700 points. The Generator bulkhead costs 750 and needs power.
  Quick Hands and Pack-A-Punch are in this room.
- **Pump Gallery** opens from Maintenance for 800 points. Its powered vault
  return costs 900 and gives a second way into Containment. The gallery has
  Stamin-Up and a heavy weapon wall buy.

The Mystery Box starts in Security Quarters and relocates to opened rooms,
including Decontamination and Pump Gallery.

## Tech notes

- Modular source in `js/` — map, zombies, player, machines, powerups, audio,
  HUD and game-round logic are separate modules behind the `UP` namespace.
- All audio is synthesized with WebAudio (spatial panners for zombie groans,
  footsteps and explosions).
- Zombies are pooled (30 bodies). The horde shares routes built from the
  facility's walkable surfaces and colliders, with door state applied to each
  route. Graphics presets cap concurrent zombies.
- Infected, weapons, perk cabinets, the Mystery Box and the weapon forge use
  original Blender geometry. Weapon parts animate when fired, switched,
  inspected, or reloaded. Each perk machine has its own shell and powered
  controls, and dispenses a vial on a successful purchase.
- Equipment uses shared, lossless PNG finish maps for albedo, normals,
  roughness, metalness and occlusion. High and Ultra enable depth-based contact
  shading, subtle bloom and edge smoothing on supported hardware. Distant
  equipment uses simplified geometry, and Mystery Box weapon geometry is
  decoded as it appears.
  Regenerate the checked-in assets with `blender --background --factory-startup
  --python art/build_zombie_models.py` or `blender --background --factory-startup
  --python art/build_equipment_models.py`.
  Run `node art/build_equipment_textures.js` to regenerate the finish atlas.
- Settings and best-run stats persist in `localStorage`.

## Tests

Run `node --test` with Node.js 20 or newer.
