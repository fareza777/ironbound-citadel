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

function makeFloorPattern(): number[][] {
  const grid: number[][] = [];
  for (let r = 0; r < ROOM_ROWS; r++) {
    const row: number[] = [];
    for (let c = 0; c < ROOM_COLS; c++) {
      // Crisp architectural checkerboard with subtle natural variation
      const checker = (r + c) % 2;
      const alt = Math.random() < 0.28 ? 1 : checker;
      row.push(alt);
    }
    grid.push(row);
  }
  return grid;
}

function isNearDoorway(col: number, row: number): boolean {
  const midC = Math.floor(ROOM_COLS / 2);
  const midR = Math.floor(ROOM_ROWS / 2);
  // Keep 2-tile clearance around N/S/E/W entrances and room center
  if (Math.abs(col - midC) <= 1 && (row <= 2 || row >= ROOM_ROWS - 3)) return true;
  if (Math.abs(row - midR) <= 1 && (col <= 2 || col >= ROOM_COLS - 3)) return true;
  if (Math.abs(col - midC) <= 1 && Math.abs(row - midR) <= 1) return true;
  return false;
}

function populateRoomGeometry(room: RoomData, biomeIndex: number): void {
  const obstacles: RoomObstacle[] = [];
  const hazards: RoomHazard[] = [];

  if (room.type === 'start') {
    // Welcoming decorative braziers/basins near outer corners only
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

  if (room.type === 'armory' || room.type === 'workshop') {
    // Clean symmetrical pillars framing the central upgrade/repair station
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
    // 4 tactical cover pillars + 2 rhythmic arena hazards in quadrants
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
        destructible: false,
        hp: 999,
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

  // Combat & Challenge rooms: choose a crisp symmetrical tactical layout pattern
  const pattern = Math.floor(Math.random() * 4);
  const occupied = new Set<string>();

  const addObs = (c: number, r: number, tileIndex: number, destructible: boolean) => {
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
      hp: destructible ? 35 : 999,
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
    // Four symmetrical cover pillars + two center-flank hazards
    addObs(4, 2, 4, false);
    addObs(ROOM_COLS - 5, 2, 4, false);
    addObs(4, ROOM_ROWS - 3, 4, false);
    addObs(ROOM_COLS - 5, ROOM_ROWS - 3, 4, false);
    addObs(3, 4, 7, true);
    addObs(ROOM_COLS - 4, 4, 7, true);
    addHaz(5, 4, 0);
    addHaz(ROOM_COLS - 6, 4, 1);
  } else if (pattern === 1) {
    // Twin bastion barricades + destructible crates + hazard corners
    addObs(4, 3, 4, false);
    addObs(4, 5, 4, false);
    addObs(ROOM_COLS - 5, 3, 4, false);
    addObs(ROOM_COLS - 5, 5, 4, false);
    addObs(2, 2, 7, true);
    addObs(ROOM_COLS - 3, ROOM_ROWS - 3, 7, true);
    addHaz(7, 2, 0);
    addHaz(7, ROOM_ROWS - 3, 1);
  } else if (pattern === 2) {
    // Diagonal courtyard cover with destructible barrels & brazier props
    addObs(3, 2, 4, false);
    addObs(ROOM_COLS - 4, ROOM_ROWS - 3, 4, false);
    addObs(5, 5, 7, true);
    addObs(ROOM_COLS - 6, 3, 7, true);
    addObs(2, ROOM_ROWS - 3, 6, false);
    addObs(ROOM_COLS - 3, 2, 6, false);
    addHaz(5, 3, 0);
    addHaz(ROOM_COLS - 6, 5, 1);
  } else {
    // Open tactical arena with flanking crates and central hazard corridor
    addObs(3, 3, 7, true);
    addObs(3, 5, 7, true);
    addObs(ROOM_COLS - 4, 3, 7, true);
    addObs(ROOM_COLS - 4, 5, 7, true);
    addObs(5, 2, 8, true);
    addObs(ROOM_COLS - 6, ROOM_ROWS - 3, 8, true);
    addHaz(5, 4, 0);
    addHaz(ROOM_COLS - 6, 4, 1);
  }

  room.obstacles = obstacles;
  room.hazards = hazards;
}

/**
 * Generates a connected procedural roguelike floor graph of 8 rooms:
 * 1 Start + 3 Combat + 1 Armory + 1 Workshop + 1 Challenge + 1 Boss (at farthest graph node!)
 */
export function generateFloor(biome: BiomeDef): FloorMap {
  const targetRoomCount = 8;
  const coords: Array<{ gx: number; gy: number }> = [{ gx: 0, gy: 0 }];
  const coordSet = new Set<string>(['0,0']);

  let guard = 0;
  while (coords.length < targetRoomCount && guard < 200) {
    guard++;
    const base = coords[Math.floor(Math.random() * coords.length)];
    const dir = ALL_DIRS[Math.floor(Math.random() * ALL_DIRS.length)];
    const nx = base.gx + DIR_OFFSETS[dir].dx;
    const ny = base.gy + DIR_OFFSETS[dir].dy;
    const nk = keyOf(nx, ny);
    if (coordSet.has(nk)) continue;
    // Keep floor layout tidy inside a 5x5 grid footprint
    if (Math.abs(nx) > 3 || Math.abs(ny) > 2) continue;

    // Limit dense 2x2 loops slightly for cleaner roguelike branching
    let neighborCount = 0;
    for (const d of ALL_DIRS) {
      if (coordSet.has(keyOf(nx + DIR_OFFSETS[d].dx, ny + DIR_OFFSETS[d].dy))) {
        neighborCount++;
      }
    }
    if (neighborCount > 2 && Math.random() < 0.75) continue;

    coordSet.add(nk);
    coords.push({ gx: nx, gy: ny });
  }

  // Create RoomData entries and connect adjacent rooms
  const rooms = new Map<string, RoomData>();
  for (const { gx, gy } of coords) {
    const id = keyOf(gx, gy);
    const doors: Record<Direction, string | null> = {
      north: null,
      south: null,
      east: null,
      west: null,
    };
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
      floorPattern: makeFloorPattern(),
      rewardClaimed: false,
      workshopUsed: false,
      challengeTimer: 0,
      challengeActive: false,
      waveCount: 1,
      currentWave: 0,
    });
  }

  // BFS distance from Start ('0,0') so Boss is ALWAYS at the deepest leaf/distant node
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

  // Assign special rooms cleanly (Armory, Workshop, Challenge) among non-start, non-boss nodes
  const midNodes = others.slice(1);
  const assignType = (idx: number, type: RoomType) => {
    if (idx < midNodes.length) {
      const rm = rooms.get(midNodes[idx])!;
      rm.type = type;
      if (type === 'armory' || type === 'workshop') {
        rm.cleared = true;
      } else if (type === 'challenge') {
        rm.waveCount = 2;
      }
    }
  };

  // Pick mid-depth rooms for special rooms so player finds Armory/Workshop along the way
  const shuffledMid = [...midNodes].sort(() => Math.random() - 0.5);
  if (shuffledMid[0]) {
    const rm = rooms.get(shuffledMid[0])!;
    rm.type = 'armory';
    rm.cleared = true;
  }
  if (shuffledMid[1]) {
    const rm = rooms.get(shuffledMid[1])!;
    rm.type = 'workshop';
    rm.cleared = true;
  }
  if (shuffledMid[2]) {
    const rm = rooms.get(shuffledMid[2])!;
    rm.type = 'challenge';
    rm.waveCount = 2;
  }
  // Remaining rooms stay 'combat'
  void assignType;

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
