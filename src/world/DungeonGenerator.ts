import type { BiomeDef, Direction, FloorMap, RoomData, RoomHazard, RoomObstacle, RoomType } from '../types';

export const ROOM_COLS = 15;
export const ROOM_ROWS = 9;
export const TILE_SIZE = 64;
export const ROOM_W = ROOM_COLS * TILE_SIZE; // 960
export const ROOM_H = ROOM_ROWS * TILE_SIZE; // 576

const DIR_OFFSETS: Record<Direction, { dx: number; dy: number; opp: Direction }> = {
  north: { dx: 0, dy: -1, opp: 'south' },
  south: { dx: 0, dy: 1, opp: 'north' },
  east: { dx: 1, dy: 0, opp: 'west' },
  west: { dx: -1, dy: 0, opp: 'east' },
};

const ALL_DIRS: Direction[] = ['north', 'south', 'east', 'west'];

function keyOf(gx: number, gy: number): string {
  return `${gx},${gy}`;
}

/**
 * Generates an architectural non-repetitive stone floor layout:
 * Main stone runners connect active doorways to the room center medallion,
 * while quadrants use natural weathered flagstone variation instead of rigid checkerboards!
 */
function makeFloorPattern(doors: Record<Direction, string | null>): number[][] {
  const midC = Math.floor(ROOM_COLS / 2);
  const midR = Math.floor(ROOM_ROWS / 2);
  const grid: number[][] = [];
  for (let r = 0; r < ROOM_ROWS; r++) {
    const row: number[] = [];
    for (let c = 0; c < ROOM_COLS; c++) {
      // Architectural inlaid runner pathways connecting open doorways to center hub
      const onCenterHub = Math.abs(c - midC) <= 1 && Math.abs(r - midR) <= 1;
      const onNorthPath = Boolean(doors.north) && c === midC && r <= midR;
      const onSouthPath = Boolean(doors.south) && c === midC && r >= midR;
      const onWestPath = Boolean(doors.west) && r === midR && c <= midC;
      const onEastPath = Boolean(doors.east) && r === midR && c >= midC;

      if (onCenterHub || onNorthPath || onSouthPath || onWestPath || onEastPath) {
        row.push(0); // Ornate inlaid primary architectural tile
      } else {
        // Natural clustered weathered secondary floor tiles in corners/bays
        const isEdgeTrim = r === 1 || r === ROOM_ROWS - 2 || c === 1 || c === ROOM_COLS - 2;
        if (isEdgeTrim) {
          row.push(0);
        } else {
          row.push(Math.random() < 0.72 ? 1 : 0);
        }
      }
    }
    grid.push(row);
  }
  return grid;
}

function isNearDoorway(col: number, row: number): boolean {
  const midC = Math.floor(ROOM_COLS / 2);
  const midR = Math.floor(ROOM_ROWS / 2);
  if (Math.abs(col - midC) <= 1 && (row <= 2 || row >= ROOM_ROWS - 3)) return true;
  if (Math.abs(row - midR) <= 1 && (col <= 2 || col >= ROOM_COLS - 3)) return true;
  if (Math.abs(col - midC) <= 1 && Math.abs(row - midR) <= 1) return true;
  return false;
}

function populateRoomGeometry(room: RoomData, biomeIndex: number): void {
  const obstacles: RoomObstacle[] = [];
  const hazards: RoomHazard[] = [];

  if (room.type === 'start') {
    const corners: [number, number][] = [
      [2, 2],
      [ROOM_COLS - 3, 2],
      [2, ROOM_ROWS - 3],
      [ROOM_COLS - 3, ROOM_ROWS - 3],
    ];
    for (const [c, r] of corners) {
      obstacles.push({
        x: c * TILE_SIZE + 8,
        y: r * TILE_SIZE + 8,
        w: TILE_SIZE - 16,
        h: TILE_SIZE - 16,
        tileIndex: 6,
        destructible: false,
        hp: 999,
        blocksProjectiles: false,
      });
    }
    room.obstacles = obstacles;
    room.hazards = hazards;
    return;
  }

  if (room.type === 'armory' || room.type === 'workshop' || room.type === 'shop') {
    const pillars: [number, number][] = [
      [3, 2],
      [ROOM_COLS - 4, 2],
      [3, ROOM_ROWS - 3],
      [ROOM_COLS - 4, ROOM_ROWS - 3],
    ];
    for (const [c, r] of pillars) {
      obstacles.push({
        x: c * TILE_SIZE + 6,
        y: r * TILE_SIZE + 6,
        w: TILE_SIZE - 12,
        h: TILE_SIZE - 12,
        tileIndex: room.type === 'armory' ? 4 : 6,
        destructible: false,
        hp: 999,
        blocksProjectiles: true,
      });
    }
    room.obstacles = obstacles;
    room.hazards = hazards;
    return;
  }

  if (room.type === 'boss') {
    // 4 Destructible Boss-Stun Cover Pillars (boss slamming into them shatters pillar & stuns Boss!)
    const bossPillars: [number, number][] = [
      [3, 2],
      [ROOM_COLS - 4, 2],
      [3, ROOM_ROWS - 3],
      [ROOM_COLS - 4, ROOM_ROWS - 3],
    ];
    for (const [c, r] of bossPillars) {
      obstacles.push({
        x: c * TILE_SIZE + 6,
        y: r * TILE_SIZE + 6,
        w: TILE_SIZE - 12,
        h: TILE_SIZE - 12,
        tileIndex: 4,
        destructible: false, // Only shattered by Boss charge slam!
        hp: 999,
        blocksProjectiles: true,
      });
    }
    // 2 Tactical Explosive Pressure Barrels on boss arena flanks
    for (const [c, r] of [[2, 4], [ROOM_COLS - 3, 4]] as [number, number][]) {
      obstacles.push({
        x: c * TILE_SIZE + 8,
        y: r * TILE_SIZE + 8,
        w: TILE_SIZE - 16,
        h: TILE_SIZE - 16,
        tileIndex: 7,
        destructible: true,
        explosive: true,
        hp: 25,
        blocksProjectiles: true,
      });
    }
    const hzTiles: [number, number][] = [
      [5, 4],
      [ROOM_COLS - 6, 4],
    ];
    hzTiles.forEach(([c, r], idx) => {
      hazards.push({
        x: c * TILE_SIZE + 4,
        y: r * TILE_SIZE + 4,
        size: TILE_SIZE - 8,
        period: 4.4 - biomeIndex * 0.25,
        activeDuration: 1.3,
        phaseOffset: idx * 2.1,
        active: false,
        warning: false,
      });
    });
    room.obstacles = obstacles;
    room.hazards = hazards;
    return;
  }

  // Combat & Challenge rooms: symmetrical cover + explosive pressure barrels + rhythmic hazards
  const pattern = Math.floor(Math.random() * 4);
  const occupied = new Set<string>();

  const addObs = (c: number, r: number, tileIndex: number, destructible: boolean, explosive = false) => {
    if (c < 2 || c > ROOM_COLS - 3 || r < 2 || r > ROOM_ROWS - 3) return;
    if (isNearDoorway(c, r) || occupied.has(`${c},${r}`)) return;
    occupied.add(`${c},${r}`);
    obstacles.push({
      x: c * TILE_SIZE + 6,
      y: r * TILE_SIZE + 6,
      w: TILE_SIZE - 12,
      h: TILE_SIZE - 12,
      tileIndex,
      destructible,
      explosive,
      hp: explosive ? 22 : destructible ? 35 : 999,
      blocksProjectiles: tileIndex === 4 || tileIndex === 7,
    });
  };

  const addHaz = (c: number, r: number, idx: number) => {
    if (c < 2 || c > ROOM_COLS - 3 || r < 2 || r > ROOM_ROWS - 3) return;
    if (isNearDoorway(c, r) || occupied.has(`${c},${r}`)) return;
    occupied.add(`${c},${r}`);
    hazards.push({
      x: c * TILE_SIZE + 4,
      y: r * TILE_SIZE + 4,
      size: TILE_SIZE - 8,
      period: 3.8 - biomeIndex * 0.2,
      activeDuration: 1.25,
      phaseOffset: idx * 1.4,
      active: false,
      warning: false,
    });
  };

  if (pattern === 0) {
    addObs(4, 2, 4, false);
    addObs(ROOM_COLS - 5, 2, 4, false);
    addObs(4, ROOM_ROWS - 3, 4, false);
    addObs(ROOM_COLS - 5, ROOM_ROWS - 3, 4, false);
    addObs(3, 4, 7, true, true); // Explosive Pressure Barrel!
    addObs(ROOM_COLS - 4, 4, 7, true, true);
    addHaz(5, 4, 0);
    addHaz(ROOM_COLS - 6, 4, 1);
  } else if (pattern === 1) {
    addObs(4, 3, 4, false);
    addObs(4, 5, 4, false);
    addObs(ROOM_COLS - 5, 3, 4, false);
    addObs(ROOM_COLS - 5, 5, 4, false);
    addObs(2, 2, 7, true, true);
    addObs(ROOM_COLS - 3, ROOM_ROWS - 3, 7, true, true);
    addObs(5, 2, 8, true);
    addHaz(7, 2, 0);
    addHaz(7, ROOM_ROWS - 3, 1);
  } else if (pattern === 2) {
    addObs(3, 2, 4, false);
    addObs(ROOM_COLS - 4, ROOM_ROWS - 3, 4, false);
    addObs(5, 5, 7, true, true);
    addObs(ROOM_COLS - 6, 3, 7, true, true);
    addObs(2, ROOM_ROWS - 3, 6, false);
    addObs(ROOM_COLS - 3, 2, 6, false);
    addHaz(5, 3, 0);
    addHaz(ROOM_COLS - 6, 5, 1);
  } else {
    addObs(3, 3, 7, true, true);
    addObs(3, 5, 7, true);
    addObs(ROOM_COLS - 4, 3, 7, true);
    addObs(ROOM_COLS - 4, 5, 7, true, true);
    addObs(5, 2, 8, true);
    addObs(ROOM_COLS - 6, ROOM_ROWS - 3, 8, true);
    addHaz(5, 4, 0);
    addHaz(ROOM_COLS - 6, 4, 1);
  }

  room.obstacles = obstacles;
  room.hazards = hazards;
}

/**
 * Generates a connected procedural 9-room floor graph:
 * 1 Start + 3 Combat + 1 Armory + 1 Workshop + 1 Quartermaster Shop + 1 Challenge + 1 Boss!
 */
export function generateFloor(biome: BiomeDef): FloorMap {
  const targetRoomCount = 9;
  const coords: Array<{ gx: number; gy: number }> = [{ gx: 0, gy: 0 }];
  const coordSet = new Set<string>(['0,0']);

  let guard = 0;
  while (coords.length < targetRoomCount && guard < 240) {
    guard++;
    const base = coords[Math.floor(Math.random() * coords.length)];
    const dir = ALL_DIRS[Math.floor(Math.random() * ALL_DIRS.length)];
    const nx = base.gx + DIR_OFFSETS[dir].dx;
    const ny = base.gy + DIR_OFFSETS[dir].dy;
    const nk = keyOf(nx, ny);
    if (coordSet.has(nk)) continue;
    if (Math.abs(nx) > 3 || Math.abs(ny) > 2) continue;

    let neighborCount = 0;
    for (const d of ALL_DIRS) {
      if (coordSet.has(keyOf(nx + DIR_OFFSETS[d].dx, ny + DIR_OFFSETS[d].dy))) neighborCount++;
    }
    if (neighborCount > 2 && Math.random() < 0.72) continue;

    coordSet.add(nk);
    coords.push({ gx: nx, gy: ny });
  }

  const rooms = new Map<string, RoomData>();
  for (const { gx, gy } of coords) {
    const id = keyOf(gx, gy);
    const doors: Record<Direction, string | null> = { north: null, south: null, east: null, west: null };
    for (const d of ALL_DIRS) {
      const nid = keyOf(gx + DIR_OFFSETS[d].dx, gy + DIR_OFFSETS[d].dy);
      if (coordSet.has(nid)) doors[d] = nid;
    }

    rooms.set(id, {
      id,
      gx,
      gy,
      type: 'combat',
      doors,
      cleared: false,
      visited: false,
      obstacles: [],
      hazards: [],
      floorPattern: makeFloorPattern(doors),
      rewardClaimed: false,
      workshopUsed: false,
      shopPurchases: { repair: false, armor: false, module: false },
      challengeTimer: 0,
      challengeActive: false,
      waveCount: 1,
      currentWave: 0,
    });
  }

  const dist = new Map<string, number>([['0,0', 0]]);
  const queue: string[] = ['0,0'];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const d0 = dist.get(cur)!;
    const r = rooms.get(cur)!;
    for (const d of ALL_DIRS) {
      const nid = r.doors[d];
      if (nid && !dist.has(nid)) {
        dist.set(nid, d0 + 1);
        queue.push(nid);
      }
    }
  }

  const others = Array.from(rooms.keys()).filter((id) => id !== '0,0');
  others.sort((a, b) => (dist.get(b) || 0) - (dist.get(a) || 0));

  const startRoom = rooms.get('0,0')!;
  startRoom.type = 'start';
  startRoom.cleared = true;
  startRoom.visited = true;
  startRoom.rewardClaimed = true;

  const bossId = others[0];
  const bossRoom = rooms.get(bossId)!;
  bossRoom.type = 'boss';
  bossRoom.waveCount = 1;

  const midNodes = others.slice(1);
  const shuffledMid = [...midNodes].sort(() => Math.random() - 0.5);
  const assignSpecial = (idx: number, type: RoomType) => {
    if (!shuffledMid[idx]) return;
    const rm = rooms.get(shuffledMid[idx])!;
    rm.type = type;
    if (type === 'armory' || type === 'workshop' || type === 'shop') {
      rm.cleared = true;
    } else if (type === 'challenge') {
      rm.waveCount = 2;
    }
  };
  assignSpecial(0, 'armory');
  assignSpecial(1, 'workshop');
  assignSpecial(2, 'shop');
  assignSpecial(3, 'challenge');

  for (const rm of rooms.values()) {
    populateRoomGeometry(rm, biome.index);
  }

  return {
    biome,
    rooms,
    startId: '0,0',
    bossId,
    currentRoomId: '0,0',
  };
}
