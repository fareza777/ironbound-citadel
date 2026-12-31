export type BiomeId = 'sandstone' | 'foundry' | 'cistern' | 'obsidian';
export type HeroId = 'vanguard' | 'strider' | 'bastion' | 'engineer';
export type EnemyArchetype = 'melee' | 'ranged' | 'tank' | 'rusher';
export type RoomType = 'start' | 'combat' | 'armory' | 'workshop' | 'challenge' | 'boss';
export type ThemeMode = 'light' | 'dark';
export type Direction = 'north' | 'south' | 'east' | 'west';

export interface Vec2 {
  x: number;
  y: number;
}

export interface HeroLoadoutDef {
  id: HeroId;
  name: string;
  role: string;
  description: string;
  cost: number;
  maxHp: number;
  armor: number;
  speed: number;
  damage: number;
  attackCooldown: number;
  attackRange: number;
  attackArc: number; // radians
  dashSpeed: number;
  dashCooldown: number;
  projectileMode: boolean; // Engineer fires kinetic lance darts + close poke
  accentColor: string;
}

export interface BiomeDef {
  id: BiomeId;
  index: number;
  name: string;
  subtitle: string;
  description: string;
  enemyPrefix: 'sand' | 'foundry' | 'cistern' | 'obsidian';
  bossSpriteKey: 'sunforge' | 'foundry' | 'cistern' | 'obsidian';
  bossName: string;
  bossTitle: string;
  hazardName: string;
  floorTintLight: string;
  floorTintDark: string;
  wallAccent: string;
  ambientColor: string;
  difficultyScale: number;
  enemyNames: Record<EnemyArchetype, string>;
}

export interface UpgradeDef {
  id: string;
  name: string;
  category: 'offense' | 'defense' | 'mobility' | 'utility';
  description: string;
  maxStacks: number;
  iconKey: string;
}

export interface MetaUpgradeDef {
  id: string;
  name: string;
  description: string;
  maxLevel: number;
  baseCost: number;
  costStep: number;
  effectPerLevel: string;
}

export interface AchievementDef {
  id: string;
  title: string;
  description: string;
  reward: number;
  target: number;
  statKey: keyof SaveStats;
}

export interface DailyMilestone {
  day: number;
  label: string;
  salvage: number;
  bonusText?: string;
}

export interface SaveStats {
  runsStarted: number;
  runsCleared: number;
  enemiesDefeated: number;
  bossesDefeated: number;
  roomsCleared: number;
  dashesPerformed: number;
  salvageCollected: number;
  upgradesInstalled: number;
  highestBiome: number;
  challengeRoomsCleared: number;
}

export interface GameSettings {
  theme: ThemeMode;
  sfxVolume: number; // 0..1
  ambientVolume: number; // 0..1
  screenShake: boolean;
  touchControls: 'auto' | 'on' | 'off';
  onboardingCompleted: boolean;
}

export interface SaveData {
  version: number;
  salvage: number;
  selectedHero: HeroId;
  unlockedHeroes: HeroId[];
  unlockedBiomes: number; // 1..4
  metaLevels: Record<string, number>;
  stats: SaveStats;
  claimedAchievements: string[];
  dailyStreak: number; // 0..7
  lastDailyClaimDate: string; // YYYY-MM-DD
  lastActiveTimestamp: number;
  removeAdsOwned: boolean;
  ratedApp: boolean;
  settings: GameSettings;
}

export interface RoomObstacle {
  x: number;
  y: number;
  w: number;
  h: number;
  tileIndex: number; // 4=pillar, 6=brazier/basin, 7=crate/barrel, 8=debris
  destructible: boolean;
  hp: number;
  blocksProjectiles: boolean;
}

export interface RoomHazard {
  x: number;
  y: number;
  size: number;
  period: number;
  activeDuration: number;
  phaseOffset: number;
  active: boolean;
  warning: boolean;
}

export interface RoomData {
  id: string;
  gx: number;
  gy: number;
  type: RoomType;
  doors: Record<Direction, string | null>;
  cleared: boolean;
  visited: boolean;
  obstacles: RoomObstacle[];
  hazards: RoomHazard[];
  floorPattern: number[][]; // 0 or 1 tile variant
  rewardClaimed: boolean;
  workshopUsed: boolean;
  challengeTimer: number;
  challengeActive: boolean;
  waveCount: number;
  currentWave: number;
}

export interface FloorMap {
  biome: BiomeDef;
  rooms: Map<string, RoomData>;
  startId: string;
  bossId: string;
  currentRoomId: string;
}

export interface RunSummary {
  victory: boolean;
  biomeReached: number;
  biomeName: string;
  roomsCleared: number;
  enemiesDefeated: number;
  bossesDefeated: number;
  salvageEarned: number;
  durationSec: number;
  doubledReward: boolean;
}
