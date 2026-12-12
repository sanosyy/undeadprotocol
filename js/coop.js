/* Private two-player rooms. The host simulates the map, rounds, and combat. */
'use strict';
(function () {
  const T = window.THREE;
  const $ = id => document.getElementById(id);
  const phases = ['intermission', 'playing', 'over'];
  const origin = new T.Vector3(), direction = new T.Vector3();
  const pingRay = new T.Raycaster();
  let marker = null, pingUntil = 0;
  let room = null, avatar = null, openRequest = null, partner = null;
  const isHost = () => !!room?.active && room.role === 'host';
  const freshPose = current => current?.pose && performance.now() - current.lastPose < 2600;
  const otherPlayer = () => room?.active && freshPose(room) ? isHost() ? partner : room.remote : null;
  const preparing = () => !!room?.active && UP.Game.state === 'intermission' && room.prep?.round === UP.Game.round;

  function url(act, code, key) {
    const params = new URLSearchParams({ act });
    if (code) params.set('room', code);
    if (key) params.set('key', key);
    return 'coop?' + params;
  }

  function lobby(message) {
    if (message) $('coop-status').textContent = message;
    $('coop-entry').hidden = !!room;
    $('coop-host').disabled = $('coop-join').disabled = !!openRequest;
    $('coop-room').hidden = !room;
    $('coop-room').textContent = room?.code || '';
    $('coop-start').hidden = !room?.ready || room.active ||
      (room.role === 'guest' && (!room.frame || room.frame.phase === 'over'));
  }

  function leave() {
    openRequest?.abort();
    openRequest = null;
    const previous = room;
    room = null;
    partner = null;
    previous?.transport.close();
    if (avatar) avatar.visible = false;
    if (marker) marker.visible = false;
    $('coop-lobby').hidden = true;
    $('coop-peer').hidden = true;
    $('coop-life').hidden = true;
    $('coop-prep').hidden = true;
    if (UP.Player.viewRoot) UP.Player.viewRoot.visible = true;
    $('btn-restart').hidden = false;
    $('btn-again').textContent = 'PLAY AGAIN';
  }

  function lost(message) {
    if (room?.active) {
      if (room.role === 'guest') {
        UP.Game.gameOver();
        $('go-best').textContent = message;
      } else {
        if (UP.Player.dead) UP.Game.gameOver();
        else UP.HUD.announce(message, 3);
      }
    }
    leave();
    $('coop-lobby').hidden = false;
    lobby(message);
  }

  async function openTransport(role, code, signal) {
    const res = await fetch(url(role === 'host' ? 'host' : 'join', code), {
      method: 'POST', signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
    });
    const data = await res.json().catch(() => null);
    // Static hosting has no room endpoint. Use the browser-to-browser transport.
    if (!data && (res.ok || [404, 405, 501].includes(res.status)) && isSecureContext && location.protocol !== 'file:') {
      return UP.CoopOnline.open(role, code, signal);
    }
    if (!data) throw new Error('Could not reach the co-op room service.');
    if (!res.ok) throw new Error(data.error || 'Could not connect to the room.');
    let stream = null, handlers, sending = false;
    return {
      code: data.room,
      close() { stream?.close(); },
      start(listener) {
        handlers = listener;
        stream = new EventSource(url('events', data.room, data.key));
        stream.addEventListener('presence', event => handlers.presence(JSON.parse(event.data).ready === true));
        stream.addEventListener('frame', event => handlers.frame(JSON.parse(event.data)));
        stream.addEventListener('closed', () => handlers.closed('The host left the room.'));
        stream.onerror = () => handlers.closed('The room connection dropped.');
      },
      canSend() { return !sending && stream?.readyState === EventSource.OPEN; },
      send(frame) {
        sending = true;
        fetch(url('frame', data.room, data.key), {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(frame), signal: AbortSignal.timeout(3500),
        }).then(reply => {
          if (reply.status === 403 || reply.status === 404) handlers.closed('The room session ended.');
        }).catch(() => {}).finally(() => { sending = false; });
      },
    };
  }

  async function connect(role) {
    if (room || openRequest) return;
    const code = $('coop-code').value.trim().toUpperCase();
    if (role === 'guest' && !/^[0-9A-F]{10}$/.test(code)) {
      lobby("Enter your friend's 10-character room code.");
      return;
    }
    const request = new AbortController();
    openRequest = request;
    lobby('Connecting…');
    try {
      const transport = await openTransport(role, code, request.signal);
      if (openRequest !== request) { transport.close(); return; }
      const current = {
        role, code: transport.code, transport, ready: false, active: false,
        pose: null, lastPose: 0, sentAt: -Infinity, frame: null, shots: [],
        nextShot: 0, shotBudget: 3, lastShotPacket: 0, hitCount: 0, noteCount: 0, use: null, spawnId: 0,
        pingId: 0, pingSeen: 0, pingAt: -Infinity, ping: null,
        prep: null, kitChoice: 0, waveReady: false,
        remote: { pos: new T.Vector3(), yaw: 0, dead: false, bleed: 0, reviveProgress: 0 },
      };
      room = current;
      transport.start({
        presence(ready) {
          if (room !== current) return;
          current.ready = ready;
          if (!ready && current.active) {
            lost('Partner disconnected. Continuing solo.');
            return;
          }
          if (!ready) current.frame = null;
          lobby(ready ? role === 'host' ? 'Partner connected. Ready to deploy.' :
            'Connected. Waiting for the host to deploy.' : 'Share this room code with your friend.');
        },
        frame(frame) {
          if (room !== current || !current.ready) return;
          if (role === 'host' && current.active) receiveGuest(current, frame);
          if (role === 'guest' && phases.includes(frame.phase)) {
            current.frame = frame;
            if (readPose(current, frame.pose)) {
              const [x, y, z, yaw, , dead, , bleed, reviveProgress] = current.pose;
              const other = current.remote;
              other.pos.set(x, y, z);
              other.yaw = yaw; other.dead = !!dead; other.bleed = bleed; other.reviveProgress = reviveProgress;
            }
            if (!current.active) lobby(frame.phase === 'over' ? 'The host ended this run.' : 'Host deployed. Join the fight.');
          }
        },
        closed(message) { if (room === current) lost(message); },
      });
      if (room === current && !current.ready) lobby(role === 'host' ? 'Share this room code with your friend.' : 'Connecting to your host…');
    } catch (error) {
      if (openRequest === request) {
        if (room) lost('Could not start the room. Try again.');
        else lobby(location.protocol === 'file:' ? 'Open the website or run node serve.js to play co-op.' :
          error.name === 'TypeError' ? 'Could not reach co-op. Check your connection and try again.' : error.message);
      }
    } finally {
      if (openRequest === request) {
        openRequest = null;
        lobby();
      }
    }
  }

  function bind(startRun) {
    $('btn-coop').addEventListener('click', () => {
      $('coop-lobby').hidden = false;
      if (!room) lobby('Host a private room or enter your friend’s code.');
    });
    $('coop-close').addEventListener('click', leave);
    $('coop-host').addEventListener('click', () => connect('host'));
    $('coop-join').addEventListener('click', () => connect('guest'));
    $('coop-code').addEventListener('keydown', event => {
      if (event.key === 'Enter') connect('guest');
    });
    document.addEventListener('keydown', event => {
      if (event.repeat || !room?.active || !room.ready || !UP.Game.isRunning() ||
          UP.Game.localPaused || UP.Player.dead) return;
      if (event.code === 'KeyG') pingTeammate(room);
      if (!preparing()) return;
      if (event.code === 'Enter') room.waveReady = !room.waveReady;
      if (!room.prep.kit && (event.code === 'Digit3' || event.code === 'Digit4')) {
        const selected = event.code === 'Digit3' ? 1 : 2;
        room.kitChoice = room.kitChoice === selected ? 0 : selected;
      }
    });
    $('coop-start').addEventListener('click', () => {
      if (!room?.ready || room.active || (room.role === 'guest' && !room.frame)) return;
      if (room.role === 'guest' && room.frame.phase === 'over') return;
      room.active = true;
      if (isHost()) partner = UP.CoopPlayer.create();
      $('coop-peer').hidden = false;
      $('btn-restart').hidden = true;
      $('btn-again').textContent = 'PLAY SOLO';
      startRun();
      if (room.role === 'guest') {
        UP.Player.placeOnFloor(1.15, 0, 2);
        UP.HUD.hidePrompt();
      }
    });
  }

  function showPing(ping, at) {
    if (!Array.isArray(ping) || ping.length !== 4 || !ping.every(Number.isFinite)) return;
    if (Math.hypot(ping[1] - at.x, ping[2] - at.y, ping[3] - at.z) > 52) return;
    if (!marker) {
      marker = new T.Mesh(new T.RingGeometry(0.15, 0.235, 4),
        new T.MeshBasicMaterial({ color: 0x8ff9fa, depthTest: false, depthWrite: false }));
      marker.renderOrder = 8;
      UP.Main.scene.add(marker);
    }
    marker.position.set(ping[1], ping[2] + 0.26, ping[3]);
    marker.visible = true;
    pingUntil = performance.now() + 5600;
    UP.Audio.ui();
  }

  function pingTeammate(current) {
    const now = performance.now(), P = UP.Player;
    if (now - current.pingAt < 1300) return;
    current.pingAt = now;
    P.camera.getWorldDirection(direction);
    pingRay.set(P.camera.position, direction);
    pingRay.far = 48;
    const point = pingRay.intersectObjects(UP.Map.raycastStatics, false)[0]?.point ||
      direction.clone().multiplyScalar(10).add(P.camera.position);
    current.ping = [++current.pingId, point.x, point.y, point.z];
    showPing(current.ping, P.pos);
  }

  function readPing(current, ping, at) {
    if (!Array.isArray(ping) || !(ping[0] > current.pingSeen)) return;
    current.pingSeen = ping[0];
    showPing(ping, at);
  }

  function readPose(current, pose) {
    if (!Array.isArray(pose) || pose.length !== 9 || !pose.every(Number.isFinite)) return false;
    const [x, y, z] = pose;
    if (y > 9.5 || y < -3.5 || UP.Map.playableFloorAt(x, z, y + 0.8) === null) return false;
    current.pose = pose;
    current.lastPose = performance.now();
    return true;
  }

  function receiveGuest(current, frame) {
    const G = UP.Game;
    if (!G.isRunning() || frame.spawnId !== partner.spawnId || !readPose(current, frame.pose)) return;
    if (partner.dead) return;
    const [x, y, z, yaw, crouch] = current.pose;
    partner.pos.set(x, y, z);
    partner.yaw = yaw;
    partner.crouch = !!crouch;
    readPing(current, frame.ping, partner.pos);
    partner.held = frame.held === true;
    if (preparing() && Array.isArray(frame.prep) && frame.prep[0] === G.round) {
      partner.kitChoice = [1, 2].includes(frame.prep[1]) ? frame.prep[1] : 0;
      partner.waveReady = frame.prep[2] === true;
    }
    if (frame.action === 'supply' || Number.isInteger(frame.action)) partner.action = frame.action;
    if (Array.isArray(frame.ammo)) {
      partner.slots.forEach((w, i) => {
        const ammo = frame.ammo[i];
        if (w && Array.isArray(ammo) && ammo.length === 4 && ammo[0] === w.roomWeapon &&
            ammo[1] === w.roomAmmo && Number.isInteger(ammo[2]) && Number.isInteger(ammo[3])) {
          w.mag = UP.clamp(ammo[2], 0, w.stats.mag);
          w.reserve = UP.clamp(ammo[3], 0, w.stats.reserve);
        }
      });
      if (frame.cur === 0 || frame.cur === 1) {
        const selected = partner.slots[frame.cur];
        if (selected && frame.ammo[frame.cur]?.[0] === selected.roomWeapon &&
            (!partner.selectedId || frame.ammo.some(ammo => ammo?.[0] === partner.selectedId))) partner.cur = frame.cur;
      }
    }
    if (partner.drinkT > 0 || partner.busy > 0 || !Array.isArray(frame.shots)) return;
    current.shotBudget = Math.min(3, current.shotBudget + Math.max(0, G.time - current.lastShotPacket) * 23);
    current.lastShotPacket = G.time;
    for (const shot of frame.shots.slice(0, 3)) {
      if (!Array.isArray(shot) || shot.length !== 8 || !shot.every(Number.isFinite) || current.shotBudget < 1) continue;
      const [id, ox, oy, oz, dx, dy, dz, firedAt] = shot;
      if (firedAt + 0.012 < current.nextShot) continue;
      const w = partner.slots.find(item => item?.roomWeapon === id);
      if (!w) continue;
      if (Math.hypot(ox - x, oz - z) > 1 || oy < y + 0.5 || oy > y + 2.15 ||
          UP.Map.segmentBlocked(x, z, ox, oz, y + (partner.crouch ? 1.05 : 1.65), oy)) continue;
      origin.set(ox, oy, oz);
      direction.set(dx, dy, dz);
      if (Math.abs(direction.lengthSq() - 1) > 0.05) continue;
      current.nextShot = firedAt + 60 / (w.stats.rpm * (partner.perks.rapid ? 1.3 : 1));
      current.shotBudget--;
      UP.Player.fireFromPartner(origin, direction, w, partner);
    }
  }

  function playerPose() {
    const P = UP.Player;
    return [P.pos.x, P.pos.y, P.pos.z, P.yaw, Number(P.crouch), Number(P.dead), P.health, P.bleed, P.reviveProgress];
  }

  function worldFrame(current) {
    const G = UP.Game, M = UP.Map, P = UP.Player, box = UP.Machines.box;
    return {
      pose: playerPose(), phase: G.state, round: G.round, toSpawn: G.toSpawn, countdown: G.intermission,
      points: partner.points, kills: partner.kills, headshots: partner.headshots, earned: partner.pointsEarned,
      zombies: UP.Zombies.snapshot(), power: M.powerOn, blackout: M.blackout,
      doors: M.doors.map(d => Number(d.opened)),
      windows: M.windows.map(w => w.planks.reduce((mask, p, i) => mask | (Number(!p.broken) << i), 0)),
      box: [box.spotIdx, box.lid.rotation.x, box.state, box.offerId, box.shownId ?? null],
      spit: UP.Zombies.spitSnapshot(), projectiles: P.coopProjectiles(),
      supply: G._supply?.group.position.toArray() || null,
      effects: G.effects, drops: UP.Powerups.snapshot(),
      papBusy: !!UP.Machines.papPending,
      health: partner.health, maxHealth: partner.maxHealth, armor: partner.armor, perks: partner.perks,
      reviveUsed: !!partner.reviveUsed, life: [partner.dead, partner.bleed, partner.reviveProgress], spawn: partner.spawn,
      weapons: partner.slots.map(w => w && [w.def.id, w.tier, w.roomWeapon, w.roomAmmo, w.mag, w.reserve]),
      selectedId: partner.selectedId, hit: partner.hitFeedback, note: partner.notify,
      ping: current.ping,
      prep: preparing() ? [G.round, current.prep.kit, current.prep.repairs, current.kitChoice, current.waveReady] : null,
    };
  }

  function applyWorld(current) {
    const f = current.frame, G = UP.Game, P = UP.Player, M = UP.Map;
    if (!f || current.applied === f) return;
    current.applied = f;
    if (G.state === 'over') return;
    if (f.phase !== 'over') G.state = f.phase;
    if (Number.isInteger(f.round) && f.round >= 0 && f.round !== G.round) {
      G.round = f.round;
      UP.HUD.announce('ROUND ' + G.round, 1.8);
    }
    if (Number.isFinite(f.countdown)) G.intermission = f.countdown;
    if (Array.isArray(f.prep) && f.prep[0] === G.round && f.phase === 'intermission') {
      if (current.prep?.round !== G.round) { current.kitChoice = 0; current.waveReady = false; }
      const [round, kit, repairs, otherChoice, otherReady] = f.prep;
      current.prep = { round, kit, repairs, otherChoice, otherReady };
    } else current.prep = null;
    if (Number.isInteger(f.toSpawn)) G.toSpawn = f.toSpawn;
    if (Number.isFinite(f.points)) {
      const hitAward = Array.isArray(f.hit) && f.hit[0] > current.hitCount ? (Number(f.hit[3]) || 0) : 0;
      const change = f.points - P.points - hitAward;
      if (change && current.receivedPoints) UP.HUD.floatPoints(change);
      current.receivedPoints = true;
      P.points = f.points;
    }
    if (Number.isFinite(f.kills)) P.kills = f.kills;
    if (Number.isFinite(f.headshots)) P.headshots = f.headshots;
    if (Number.isFinite(f.earned)) P.pointsEarned = f.earned;
    if (f.phase === 'over') {
      G.gameOver();
      $('go-best').textContent = 'CO-OP RUN ENDED';
      return;
    }
    if (typeof f.power === 'boolean' && M.powerOn !== f.power) {
      M.setPower(f.power);
      UP.Machines.syncPower(f.power);
    }
    if (typeof f.blackout === 'boolean' && M.blackout !== f.blackout) M.setBlackout(f.blackout);
    if (Array.isArray(f.doors)) M.doors.forEach((d, i) => { if (f.doors[i] === 1) M.openDoor(d); });
    if (Array.isArray(f.windows)) M.windows.forEach((w, i) => {
      if (Number.isInteger(f.windows[i])) M.syncBarricade(w, f.windows[i]);
    });
    if (Array.isArray(f.box) && f.box.length === 5 && f.box.slice(0, 2).every(Number.isFinite)) UP.Machines.syncBox(...f.box);
    UP.Machines.remotePap = f.papBusy === true;
    G.syncSupply(f.supply);
    if (Array.isArray(f.drops)) UP.Powerups.syncSnapshot(f.drops);
    if (f.effects && typeof f.effects === 'object') {
      for (const type of ['INSTA', 'DOUBLE', 'FIRE']) if (Number.isFinite(f.effects[type])) G.effects[type] = f.effects[type];
      document.body.classList.toggle('insta', G.effects.INSTA > 0);
    }
    if (Array.isArray(f.zombies)) UP.Zombies.applySnapshot(f.zombies, G.round);
    if (Array.isArray(f.spit)) UP.Zombies.syncSpits(f.spit);
    if (Array.isArray(f.projectiles)) P.syncCoopProjectiles(f.projectiles);
    if (Array.isArray(f.weapons)) P.syncCoopWeapons(f.weapons, f.selectedId);
    if (f.perks && typeof f.perks === 'object') {
      const signature = JSON.stringify(f.perks);
      if (current.perks !== signature) {
        current.perks = signature;
        if (f.perks.stamin && !P.perks.stamin) P.stamina = 8;
        P.staminaMax = f.perks.stamin ? 8 : 4;
        P.perks = f.perks;
        UP.HUD.refreshPerks();
      }
    }
    P.reviveUsed = f.reviveUsed === true;
    if (Number.isFinite(f.maxHealth)) P.maxHealth = UP.clamp(f.maxHealth, 1, 250);
    if (Number.isFinite(f.armor)) P.armor = UP.clamp(f.armor, 0, 100);
    if (Array.isArray(f.spawn) && f.spawn.length === 4 && f.spawn.every(Number.isFinite) && f.spawn[0] > current.spawnId) {
      current.spawnId = f.spawn[0];
      P.placeOnFloor(...f.spawn.slice(1));
    }
    if (Array.isArray(f.life) && f.life.length === 3) {
      const [dead, bleed, revive] = f.life;
      if (dead && !P.dead) P.clearInput();
      P.dead = dead === true;
      P.bleed = UP.clamp(bleed, 0, 25);
      P.reviveProgress = UP.clamp(revive, 0, UP.CoopPlayer.reviveTime);
    }
    if (Array.isArray(f.note) && f.note[0] > current.noteCount) {
      const [id, type, message, duration, color] = f.note;
      current.noteCount = id;
      if (type === 'deny') P.deny();
      else if (type === 'pap') P.beginPap(duration);
      else {
        if (type === 'drink') P.beginDrink(color);
        if (typeof message === 'string') P.announce(message, duration);
      }
    }
    if (Array.isArray(f.hit) && f.hit[0] > current.hitCount) {
      current.hitCount = f.hit[0];
      const [, head, killed, amount] = f.hit;
      UP.Audio.hitTick(head);
      UP.HUD.hitmarker(head, killed);
      if (head && killed) UP.HUD.headshotPop();
      if (Number.isFinite(amount)) UP.HUD.hitPoints(amount);
    }
    if (Number.isFinite(f.health)) {
      if (f.health < P.health && (current.health === undefined || f.health < current.health)) {
        UP.Audio.hurt();
        UP.HUD.damageFlash(0.5);
      }
      current.health = P.health = UP.clamp(f.health, 0, P.maxHealth);
    }
    if (current.pose) readPing(current, f.ping, current.remote.pos);
  }

  function makeAvatar() {
    const g = new T.Group();
    const fabric = new T.MeshStandardMaterial({ color: 0x283e4d, roughness: 0.83 });
    const plate = new T.MeshStandardMaterial({ color: 0x52616a, roughness: 0.63 });
    const lamp = new T.MeshBasicMaterial({ color: 0x73e9ec });
    function part(w, h, d, x, y, z, material) {
      const mesh = new T.Mesh(new T.BoxGeometry(w, h, d), material);
      mesh.position.set(x, y, z);
      g.add(mesh);
      return mesh;
    }
    part(0.43, 0.56, 0.27, 0, 1.14, 0, fabric);
    part(0.31, 0.38, 0.06, 0, 1.2, -0.15, plate);
    part(0.29, 0.30, 0.28, 0, 1.56, 0, plate);
    part(0.23, 0.05, 0.035, 0, 1.58, -0.15, lamp);
    part(0.14, 0.37, 0.15, -0.28, 1.13, 0, fabric);
    part(0.14, 0.37, 0.15, 0.28, 1.13, 0, fabric);
    const left = part(0.16, 0.67, 0.18, -0.12, 0.48, 0, fabric);
    const right = part(0.16, 0.67, 0.18, 0.12, 0.48, 0, fabric);
    part(0.08, 0.10, 0.46, 0.17, 1.11, -0.30, plate);
    g.userData.legs = [left, right];
    g.visible = false;
    UP.Main.scene.add(g);
    return g;
  }

  function updatePartner(current, dt, now) {
    const guest = current.role === 'guest';
    const posed = freshPose(current);
    const label = $('coop-peer');
    const dead = guest ? !!current.pose?.[5] : partner.dead;
    const bleed = guest ? current.pose?.[7] : partner.bleed;
    const health = guest ? current.pose?.[6] : partner.health;
    const status = !posed ? 'WAITING FOR PARTNER' : dead ?
      bleed > 0 ? 'PARTNER DOWN · ' + Math.ceil(bleed) + 's' : 'PARTNER SPECTATING' :
      'PARTNER ' + Math.ceil(health) + ' HP';
    if (label.textContent !== status) label.textContent = status;
    const last = !!posed && dead && !UP.Player.dead && UP.Game.isRunning();
    if (last && !current.lastSurvivor) UP.HUD.eventBanner('LAST SURVIVOR', 2.4);
    current.lastSurvivor = last;
    if (!posed || (dead && bleed <= 0)) { if (avatar) avatar.visible = false; return; }
    if (!avatar) avatar = makeAvatar();
    const [x, y, z, yaw, crouch] = current.pose;
    const alpha = 1 - Math.exp(-dt * 15), p = avatar.position;
    const step = Math.hypot(x - p.x, z - p.z);
    if (!avatar.visible || step > 5) p.set(x, y, z);
    else p.set(UP.lerp(p.x, x, alpha), UP.lerp(p.y, y, alpha), UP.lerp(p.z, z, alpha));
    const turn = yaw - avatar.rotation.y;
    avatar.rotation.y += Math.atan2(Math.sin(turn), Math.cos(turn)) * alpha;
    avatar.rotation.x = UP.lerp(avatar.rotation.x, dead ? -0.95 : 0, alpha);
    avatar.scale.y = UP.lerp(avatar.scale.y, dead ? 0.48 : crouch ? 0.66 : 1, alpha);
    const stride = dead ? 0 : Math.sin(now * 0.011) * Math.min(0.64, step * 3);
    avatar.userData.legs[0].rotation.x = stride;
    avatar.userData.legs[1].rotation.x = -stride;
    avatar.visible = true;
  }

  function updateLifeView() {
    const P = UP.Player, label = $('coop-life');
    label.hidden = !P.dead;
    P.viewRoot.visible = !P.dead;
    if (!P.dead) return;
    const status = P.bleed > 0 ?
      'DOWNED · ' + Math.ceil(P.bleed) + 's' +
        (P.reviveProgress > 0 ? ' · REVIVING ' + Math.floor(100 * P.reviveProgress / UP.CoopPlayer.reviveTime) + '%' : '') :
      'SPECTATING · BACK NEXT ROUND';
    if (label.textContent !== status) label.textContent = status;
    if (P.bleed > 0) {
      P.camera.position.y = P.pos.y + 0.58;
      return;
    }
    const teammate = otherPlayer();
    if (!teammate || teammate.dead) return;
    const { x, y, z } = teammate.pos;
    const dx = Math.sin(teammate.yaw), dz = Math.cos(teammate.yaw);
    const blocked = UP.Map.segmentBlocked(x, z, x + dx * 2.7, z + dz * 2.7, y + 1.62, y + 2.21);
    P.camera.position.set(x + dx * (blocked ? 0.18 : 2.7), y + (blocked ? 1.67 : 2.21), z + dz * (blocked ? 0.18 : 2.7));
    P.camera.lookAt(x - dx * 3.2, y + 1.48, z - dz * 3.2);
  }

  function guestFrame(current) {
    const P = UP.Player;
    const frame = {
      pose: playerPose(), shots: current.shots.splice(0, 3), held: UP.Game._keyF && !UP.Game.localPaused,
      action: current.use, spawnId: current.spawnId, cur: P.cur,
      ping: current.ping,
      prep: preparing() ? [UP.Game.round, current.kitChoice, current.waveReady] : null,
      ammo: P.slots.map(w => w && [w.roomWeapon, w.roomAmmo, w.mag, w.reserve]),
    };
    current.use = null;
    return frame;
  }

  function showPrep(current) {
    const panel = $('coop-prep'), visible = preparing();
    if (panel.hidden === visible) panel.hidden = !visible;
    if (!visible) return;
    const P = UP.Player, prep = current.prep, other = otherPlayer(), nick = ['','ammo','armor'];
    const otherReady = isHost() ? other?.waveReady : prep.otherReady;
    const otherChoice = isHost() ? other?.kitChoice : prep.otherChoice;
    const ready = Number(!P.dead && current.waveReady) + Number(!!other && !other.dead && !!otherReady);
    const total = Number(!P.dead) + Number(!!other && !other.dead);
    const status = `NEXT WAVE ${Math.ceil(UP.Game.intermission)}s · ${ready}/${total} READY`;
    const kit = prep.kit ? `Team ${nick[prep.kit]} supplied` : other?.dead ? 'Team kits need both players' :
      `Rally together · [3] Ammo · [4] Armor${current.kitChoice ? ' · You: ' + nick[current.kitChoice] : ''}${otherChoice ? ' · Partner: ' + nick[otherChoice] : ''}`;
    const relay = prep.repairs || UP.Map.windows.some(w => w.count < 5) ?
      ` · Repair relay ${Number(!!(prep.repairs & 1)) + Number(!!(prep.repairs & 2))}/2` : '';
    const task = `${P.dead ? 'Return next wave' : '[Enter] ' + (current.waveReady ? 'Unready' : 'Ready')}${relay}`;
    for (const [id, value] of [['coop-prep-status', status], ['coop-prep-kit', kit], ['coop-prep-task', task]]) {
      const element = $(id);
      if (element.textContent !== value) element.textContent = value;
    }
  }

  function update(dt) {
    const current = room;
    if (!current?.active || !current.ready) return;
    const now = performance.now();
    if (!isHost()) applyWorld(current);
    updatePartner(current, dt, now);
    showPrep(current);
    if (UP.Game.isRunning()) updateLifeView();
    if (marker?.visible) {
      marker.visible = now < pingUntil;
      marker.quaternion.copy(UP.Main.camera.quaternion);
    }
    if (now - current.sentAt < 75 || !current.transport.canSend()) return;
    current.sentAt = now;
    const frame = isHost() ? worldFrame(current) : guestFrame(current);
    current.transport.send(frame);
  }

  window.UP.Coop = {
    bind, leave, update,
    isHost,
    isActive: () => !!room?.active,
    isGuest: () => !!room?.active && room.role === 'guest',
    preparing,
    partner: () => isHost() ? otherPlayer() : null,
    target: () => UP.Player.dead && isHost() ? otherPlayer() : null,
    down: UP.CoopPlayer.down,
    canRevive(player) { return UP.CoopPlayer.canRevive(player, player === UP.Player ? otherPlayer() : UP.Player); },
    revivePercent(player) {
      const downed = player === UP.Player ? otherPlayer() : UP.Player;
      return Math.floor(100 * (downed?.reviveProgress || 0) / UP.CoopPlayer.reviveTime);
    },
    queueUse(id) { if (room?.role === 'guest') room.use = id; },
    beginPrep() {
      if (!isHost()) return 0;
      room.prep = UP.CoopPrep.create(UP.Game.round);
      room.kitChoice = partner.kitChoice = 0;
      room.waveReady = partner.waveReady = false;
      return UP.CoopPrep.duration;
    },
    recordRepair(player) {
      if (isHost() && preparing()) UP.CoopPrep.repair(room.prep, UP.Player, otherPlayer(), player);
    },
    queueShot(id, from, dir) {
      if (room?.active && room.role === 'guest' && Number.isFinite(id) && room.shots.length < 6) {
        room.shots.push([id, from.x, from.y, from.z, dir.x, dir.y, dir.z, UP.Player.time]);
      }
    },
    updateGuest(dt) {
      const G = UP.Game;
      G.time += dt;
      if (G.unstuckCd > 0) G.unstuckCd = Math.max(0, G.unstuckCd - dt);
      UP.Player.update(dt);
      UP.Zombies.updateRemote(dt);
      UP.Machines.animateFixtures(dt, G.time);
      UP.Powerups.animateRemote(dt);
      UP.Map.update(dt, G.time);
      G.updateInteractions(dt, UP.Player, G._keyF, true);
      UP.HUD.update(dt);
      UP.Audio.updateAmbience(dt, G.round);
    },
    updateHost(dt) {
      if (!isHost()) return;
      const P = UP.Player, G = UP.Game, other = otherPlayer();
      const rules = UP.CoopPlayer;
      partner.busy = Math.max(0, partner.busy - dt);
      partner.drinkT = Math.max(0, partner.drinkT - dt);
      if (!partner.dead && G.time - partner.lastHurt > 4) partner.health = Math.min(partner.maxHealth, partner.health + dt * 14);
      const guestHolding = other?.held && performance.now() - room.lastPose < 550;
      rules.tickDowned(P, other, guestHolding, dt);
      rules.tickDowned(partner, P, G._keyF && !G.localPaused, dt);
      if (P.dead && (partner.dead || (!other && P.bleed <= 0))) { G.gameOver(); return; }
      if (other && !(guestHolding && rules.canRevive(other, P))) {
        G.updateInteractions(dt, other, guestHolding, false, other.action);
      }
      partner.action = null;
      if (preparing() && other) {
        UP.CoopPrep.supply(room.prep, P, other, room.kitChoice, other.kitChoice);
        if ((P.dead || room.waveReady) && (other.dead || other.waveReady) &&
            G.intermission < UP.CoopPrep.duration - 2) G.intermission = Math.min(G.intermission, 0.4);
      }
    },
    startRound() {
      if (!isHost()) return;
      const P = UP.Player, rules = UP.CoopPlayer;
      if (P.dead && !partner.dead) {
        P.placeOnFloor(...rules.floorNear(partner.pos));
        rules.revive(P, P.maxHealth);
        P.announce('BACK IN ACTION', 1.3);
      }
      if (partner.dead && !P.dead) {
        const at = rules.floorNear(P.pos);
        partner.pos.set(...at);
        partner.spawn = [++partner.spawnId, ...at];
        partner.held = false;
        rules.revive(partner, partner.maxHealth);
        partner.announce('BACK IN ACTION', 1.3);
      }
    },
  };
})();
