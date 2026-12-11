/* Private two-player rooms. The host simulates the map, rounds, and combat. */
'use strict';
(function () {
  const T = window.THREE;
  const $ = id => document.getElementById(id);
  const phases = ['intermission', 'playing', 'paused', 'over'];
  const weapons = new Set(['m1911', 'ranger']);
  const origin = new T.Vector3(), direction = new T.Vector3();
  let room = null, avatar = null, openRequest = null;
  const partner = {
    pos: new T.Vector3(), health: 100, dead: false, crouch: false, lastHit: -10,
    damage(amount) {
      if (partner.dead) return;
      partner.health = Math.max(0, partner.health - amount);
      partner.dead = partner.health === 0;
      partner.lastHit = UP.Game.time;
    },
  };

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
    previous?.transport.close();
    if (avatar) avatar.visible = false;
    $('coop-lobby').hidden = true;
    $('coop-peer').hidden = true;
    $('btn-restart').hidden = false;
    $('btn-again').textContent = 'PLAY AGAIN';
  }

  function lost(message) {
    if (room?.active) {
      if (room.role === 'guest') {
        UP.Game.gameOver();
        $('go-best').textContent = message;
      } else {
        UP.HUD.announce(message, 3);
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
        nextShot: 0, hitCount: 0, lastHit: null,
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
            readPose(current, frame.pose);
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
    $('coop-start').addEventListener('click', () => {
      if (!room?.ready || room.active || (room.role === 'guest' && !room.frame)) return;
      if (room.role === 'guest' && room.frame.phase === 'over') return;
      room.active = true;
      partner.health = 100; partner.dead = false; partner.lastHit = UP.Game.time - 10;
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

  function readPose(current, pose) {
    if (!Array.isArray(pose) || pose.length !== 7 || !pose.every(Number.isFinite)) return false;
    const [x, y, z] = pose;
    if (y > 9.5 || y < -3.5 || UP.Map.playableFloorAt(x, z, y + 0.8) === null) return false;
    current.pose = pose;
    current.lastPose = performance.now();
    return true;
  }

  function receiveGuest(current, frame) {
    if (!readPose(current, frame.pose)) return;
    const [x, y, z, , crouch] = current.pose;
    partner.pos.set(x, y, z);
    partner.crouch = !!crouch;
    const G = UP.Game;
    if ((G.state !== 'playing' && G.state !== 'intermission') || partner.dead || !Array.isArray(frame.shots)) return;
    for (const shot of frame.shots.slice(0, 3)) {
      if (!Array.isArray(shot) || shot.length !== 7 || !weapons.has(shot[0]) ||
          !shot.slice(1).every(Number.isFinite) || G.time + 0.026 < current.nextShot) continue;
      const [id, ox, oy, oz, dx, dy, dz] = shot;
      if (Math.hypot(ox - x, oz - z) > 1 || oy < y + 0.5 || oy > y + 2.15 ||
          UP.Map.segmentBlocked(x, z, ox, oz, y + (partner.crouch ? 1.05 : 1.65), oy)) continue;
      origin.set(ox, oy, oz);
      direction.set(dx, dy, dz);
      if (Math.abs(direction.lengthSq() - 1) > 0.05) continue;
      current.nextShot = G.time + 60 / UP.Weapons.DEFS[id].rpm;
      const hit = UP.Player.fireFromPartner(origin, direction, id);
      if (hit?.zombie) current.lastHit = [++current.hitCount, hit.part === 'head', hit.killed, hit.awarded];
    }
  }

  function playerPose() {
    const P = UP.Player;
    return [P.pos.x, P.pos.y, P.pos.z, P.yaw, Number(P.crouch), Number(P.dead), P.health];
  }

  function worldFrame(current) {
    const G = UP.Game, M = UP.Map, P = UP.Player, box = UP.Machines.box;
    return {
      pose: playerPose(), phase: G.state, round: G.round, toSpawn: G.toSpawn, countdown: G.intermission,
      points: P.points, kills: P.kills, headshots: P.headshots, earned: P.pointsEarned,
      zombies: UP.Zombies.snapshot(), power: M.powerOn, blackout: M.blackout,
      doors: M.doors.map(d => Number(d.opened)),
      windows: M.windows.map(w => w.planks.reduce((mask, p, i) => mask | (Number(!p.broken) << i), 0)),
      box: [box.spotIdx, box.lid.rotation.x],
      spit: UP.Zombies.spitSnapshot(),
      health: partner.health, hit: current.lastHit,
    };
  }

  function applyWorld(current) {
    const f = current.frame, G = UP.Game, P = UP.Player, M = UP.Map;
    if (!f || current.applied === f) return;
    current.applied = f;
    if (f.phase === 'over') {
      G.gameOver();
      $('go-best').textContent = 'CO-OP RUN ENDED';
      return;
    }
    if (G.state === 'over') return;
    if (G.state !== 'paused' && f.phase !== 'paused') G.state = f.phase;
    if (Number.isInteger(f.round) && f.round >= 0 && f.round !== G.round) {
      G.round = f.round;
      for (const w of P.slots) if (w) w.reserve = w.stats.reserve;
      UP.HUD.announce('ROUND ' + G.round, 1.8);
    }
    if (Number.isFinite(f.countdown)) G.intermission = f.countdown;
    if (Number.isInteger(f.toSpawn)) G.toSpawn = f.toSpawn;
    if (Number.isFinite(f.points)) P.points = f.points;
    if (Number.isFinite(f.kills)) P.kills = f.kills;
    if (Number.isFinite(f.headshots)) P.headshots = f.headshots;
    if (Number.isFinite(f.earned)) P.pointsEarned = f.earned;
    if (typeof f.power === 'boolean' && M.powerOn !== f.power) M.setPower(f.power);
    if (typeof f.blackout === 'boolean' && M.blackout !== f.blackout) M.setBlackout(f.blackout);
    if (Array.isArray(f.doors)) M.doors.forEach((d, i) => { if (f.doors[i] === 1) M.openDoor(d); });
    if (Array.isArray(f.windows)) M.windows.forEach((w, i) => {
      if (Number.isInteger(f.windows[i])) M.syncBarricade(w, f.windows[i]);
    });
    if (Array.isArray(f.box) && f.box.length === 2 && f.box.every(Number.isFinite)) UP.Machines.syncBox(f.box[0], f.box[1]);
    if (Array.isArray(f.zombies)) UP.Zombies.applySnapshot(f.zombies, G.round);
    if (Array.isArray(f.spit)) UP.Zombies.syncSpits(f.spit);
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
      current.health = P.health = UP.clamp(f.health, 0, 100);
      if (P.health <= 0) { P.dead = true; G.gameOver(); }
    }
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
    const posed = current.pose && now - current.lastPose < 2600;
    const label = $('coop-peer');
    const dead = guest ? !!current.pose?.[5] : partner.dead;
    const health = guest ? current.pose?.[6] : partner.health;
    const status = current.frame?.phase === 'paused' ? 'HOST PAUSED' :
      !posed ? 'WAITING FOR PARTNER' : dead ? 'PARTNER DOWN' : 'PARTNER ' + Math.ceil(health) + ' HP';
    if (label.textContent !== status) label.textContent = status;
    if (!posed || dead) { if (avatar) avatar.visible = false; return; }
    if (!avatar) avatar = makeAvatar();
    const [x, y, z, yaw, crouch] = current.pose;
    const alpha = 1 - Math.exp(-dt * 15), p = avatar.position;
    const step = Math.hypot(x - p.x, z - p.z);
    if (!avatar.visible || step > 5) p.set(x, y, z);
    else p.set(UP.lerp(p.x, x, alpha), UP.lerp(p.y, y, alpha), UP.lerp(p.z, z, alpha));
    const turn = yaw - avatar.rotation.y;
    avatar.rotation.y += Math.atan2(Math.sin(turn), Math.cos(turn)) * alpha;
    avatar.scale.y = UP.lerp(avatar.scale.y, crouch ? 0.66 : 1, alpha);
    const stride = Math.sin(now * 0.011) * Math.min(0.64, step * 3);
    avatar.userData.legs[0].rotation.x = stride;
    avatar.userData.legs[1].rotation.x = -stride;
    avatar.visible = true;
  }

  function update(dt) {
    const current = room;
    if (!current?.active || !current.ready) return;
    const now = performance.now(), G = UP.Game;
    if (current.role === 'guest') applyWorld(current);
    else if (!partner.dead && G.state !== 'paused' && G.time - partner.lastHit > 4) {
      partner.health = Math.min(100, partner.health + dt * 14);
    }
    updatePartner(current, dt, now);
    if (now - current.sentAt < 75 || !current.transport.canSend()) return;
    current.sentAt = now;
    const frame = current.role === 'host' ? worldFrame(current) : { pose: playerPose(), shots: current.shots.splice(0, 3) };
    current.transport.send(frame);
  }

  window.UP.Coop = {
    bind, leave, update,
    isActive: () => !!room?.active,
    isGuest: () => !!room?.active && room.role === 'guest',
    partner: () => room?.active && room.role === 'host' && room.pose && performance.now() - room.lastPose < 2600 ? partner : null,
    queueShot(id, from, dir) {
      if (room?.active && room.role === 'guest' && weapons.has(id) && room.shots.length < 6) {
        room.shots.push([id, from.x, from.y, from.z, dir.x, dir.y, dir.z]);
      }
    },
    updateGuest(dt) {
      const G = UP.Game;
      if (room.frame?.phase === 'paused') {
        UP.Player.clearInput();
        return;
      }
      G.time += dt;
      UP.Player.update(dt);
      UP.Zombies.updateRemote(dt);
      UP.Map.update(dt, G.time);
      UP.HUD.update(dt);
      UP.Audio.updateAmbience(dt, G.round);
    },
  };
})();
