/* Collision-aware, layered navigation shared by the entire horde. */
'use strict';
(function () {
  const CELL = 0.5;
  const BUCKET = 2;
  const RADIUS = 0.37;
  const HEIGHT = 1.72;
  const STEP = 0.54;
  const DIRECTIONS = [[1, 0], [0, 1], [1, 1], [-1, 1]];
  let map, surfaces, blockers, cells, nodes, queue, next;
  let goal, revision, refresh;

  function key(x, z) { return x + ',' + z; }
  function bucketAt(buckets, x, z) {
    return buckets.get(key(Math.floor(x / BUCKET), Math.floor(z / BUCKET))) || [];
  }

  function indexBounds(buckets, item, bounds, pad) {
    for (let ix = Math.floor((bounds.x1 - pad) / BUCKET); ix <= Math.floor((bounds.x2 + pad) / BUCKET); ix++) {
      for (let iz = Math.floor((bounds.z1 - pad) / BUCKET); iz <= Math.floor((bounds.z2 + pad) / BUCKET); iz++) {
        const id = key(ix, iz);
        if (!buckets.has(id)) buckets.set(id, []);
        buckets.get(id).push(item);
      }
    }
  }

  function surfaceHeight(s, x, z) {
    if (!s.axis) return s.y;
    const p = s.axis === 'x' ? x : z;
    return UP.lerp(s.y0, s.y1, (p - s.from) / (s.to - s.from));
  }

  function contains(s, x, z) {
    return x >= s.x1 && x <= s.x2 && z >= s.z1 && z <= s.z2;
  }

  function ground(x, z, y) {
    let best = null, delta = STEP + 0.001;
    for (const s of bucketAt(surfaces, x, z)) {
      if (!contains(s, x, z)) continue;
      const h = surfaceHeight(s, x, z);
      const d = Math.abs(h - y);
      if (d < delta) { best = h; delta = d; }
    }
    return best;
  }

  // Sweep the feet against obstacles expanded to the size of the agent.
  // When baking, collect intersected doors so opening one just enables its links.
  function sweep(ax, ay, az, bx, by, bz, crossedDoors) {
    for (const box of bucketAt(blockers, ax, az)) {
      if (box.door && box.door.passable) continue;
      if (!UP.segHitsAABB3D(ax, ay, az, bx, by, bz, box)) continue;
      if (!crossedDoors || !box.door) return false;
      if (!crossedDoors.includes(box.door)) crossedDoors.push(box.door);
    }
    return true;
  }

  function walk(ax, ay, az, bx, bz, endY = null, crossedDoors = null) {
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / (CELL / 2)));
    let x = ax, y = ay, z = az;
    for (let i = 1; i <= steps; i++) {
      const nx = UP.lerp(ax, bx, i / steps), nz = UP.lerp(az, bz, i / steps);
      const ny = ground(nx, nz, y);
      if (ny === null || !sweep(x, y, z, nx, ny, nz, crossedDoors)) return null;
      x = nx; y = ny; z = nz;
    }
    return endY === null || Math.abs(y - endY) < 0.06 ? y : null;
  }

  function build(level) {
    map = level;
    surfaces = new Map(); blockers = new Map(); cells = new Map(); nodes = [];
    const doorsByPanel = new Map(map.doors.map(door => [door.collider, door]));
    for (const c of map.colliders) {
      const box = { x1: c.x1 - RADIUS, x2: c.x2 + RADIUS, z1: c.z1 - RADIUS, z2: c.z2 + RADIUS,
        y1: c.y1 - HEIGHT, y2: c.y2 - 0.08, door: doorsByPanel.get(c) };
      indexBounds(blockers, box, box, CELL);
    }
    for (const s of map.walkSurfaces) indexBounds(surfaces, s, s, 0);
    for (const s of map.walkSurfaces) {
      for (let ix = Math.ceil(s.x1 / CELL - 0.5); (ix + 0.5) * CELL < s.x2; ix++) {
        for (let iz = Math.ceil(s.z1 / CELL - 0.5); (iz + 0.5) * CELL < s.z2; iz++) {
          const x = (ix + 0.5) * CELL, z = (iz + 0.5) * CELL, y = surfaceHeight(s, x, z);
          const id = key(ix, iz), list = cells.get(id) || [];
          const doors = [];
          if (list.some(n => Math.abs(n.y - y) < 0.06) || !sweep(x, y, z, x, y, z, doors)) continue;
          const node = { x, y, z, ix, iz, id: nodes.length, doors, links: [] };
          nodes.push(node); list.push(node); cells.set(id, list);
        }
      }
    }
    for (const a of nodes) {
      for (const [dx, dz] of DIRECTIONS) {
        for (const b of cells.get(key(a.ix + dx, a.iz + dz)) || []) {
          if (Math.abs(a.y - b.y) > STEP) continue;
          const doors = [...a.doors, ...b.doors];
          if (walk(a.x, a.y, a.z, b.x, b.z, b.y, doors) === null ||
              walk(b.x, b.y, b.z, a.x, a.z, a.y, doors) === null) continue;
          a.links.push({ to: b.id, doors });
          b.links.push({ to: a.id, doors });
        }
      }
    }
    queue = new Int32Array(nodes.length);
    next = new Int32Array(nodes.length).fill(-1);
    goal = null; revision = -1; refresh = 0;
  }

  function closest(x, y, z, range, usable) {
    const ix = Math.floor(x / CELL), iz = Math.floor(z / CELL);
    let best = null, score = Infinity;
    for (let dx = -range; dx <= range; dx++) {
      for (let dz = -range; dz <= range; dz++) {
        for (const n of cells.get(key(ix + dx, iz + dz)) || []) {
          const d = (x - n.x) ** 2 + (z - n.z) ** 2 + 3 * (y - n.y) ** 2;
          if (d >= score || Math.abs(n.y - y) > 2 || n.doors.some(door => !door.passable) || !usable(n)) continue;
          best = n; score = d;
        }
      }
    }
    return best;
  }

  function update(dt, player) {
    refresh -= dt;
    if (refresh > 0 && revision === map.doorRevision) return;
    refresh = 0.18;
    const target = closest(player.x, player.y, player.z, 5, n =>
      !map.segmentBlocked(n.x, n.z, player.x, player.z, n.y + 1.35, player.y + 1.15));
    if (target === goal && revision === map.doorRevision) return;
    goal = target;
    revision = map.doorRevision;
    next.fill(-1);
    if (!goal) return;
    let read = 0, write = 0;
    queue[write++] = goal.id;
    next[goal.id] = goal.id;
    while (read < write) {
      const id = queue[read++];
      for (const link of nodes[id].links) {
        if (next[link.to] !== -1 || link.doors.some(door => !door.passable)) continue;
        next[link.to] = id;
        queue[write++] = link.to;
      }
    }
  }

  function target(x, y, z, player) {
    if (Math.abs(y - player.y) < 0.85 && Math.hypot(player.x - x, player.z - z) < 7) {
      const floor = walk(x, y, z, player.x, player.z);
      if (floor !== null && Math.abs(floor - player.y) < 0.55) return player;
    }
    const start = closest(x, y, z, 2, n => next[n.id] !== -1 && walk(x, y, z, n.x, n.z, n.y) !== null);
    if (!start) return null;
    let step = start, best = start;
    for (let i = 0; i < 5 && next[step.id] !== step.id; i++) {
      step = nodes[next[step.id]];
      if (walk(x, y, z, step.x, step.z, step.y) === null) break;
      best = step;
    }
    return best;
  }

  UP.Navigation = { build, update, target, walk, clear: sweep };
})();
