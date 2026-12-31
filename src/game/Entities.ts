import type { EnemyArchetype, HeroId } from '../types';
import type { PooledItem } from '../engine/ObjectPool';

export type AnimState = 'idle' | 'move' | 'dash' | 'telegraph' | 'attack' | 'hurt' | 'death';

export interface PlayerEntity {
  heroId: HeroId;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  hp: number;
  maxHp: number;
  armor: number;
  maxArmor: number;
  facingLeft: boolean;
  aimAngle: number;
  animState: AnimState;
  animTimer: number;

  // Expressive Spring Motion, Distance-Locked Gait & 3-Hit Combo
  scaleX: number;
  scaleY: number;
  tiltAngle: number;
  hopZ: number;
  strideDist: number;
  stepAccumulator: number;
  lastStepFoot: number;
  evadeBonusTimer: number;
  evadeTriggeredThisDash: boolean;
  comboStep: number;
  comboResetTimer: number;

  // Combat, Dash & Signature Skill Timers
  attackCooldown: number;
  attackAnimTimer: number;
  dashTimer: number;
  dashCooldown: number;
  dashDirX: number;
  dashDirY: number;
  skillCooldown: number;
  skillMaxCooldown: number;
  whirlwindTimer: number;
  whirlwindTick: number;
  invulnTimer: number;
  hurtTimer: number;
  overdriveTimer: number;
  stepTimer: number;

  // Run stats
  baseDamage: number;
  moveSpeed: number;
  attackRateMult: number;
  rangeMult: number;
  knockbackMult: number;
  critChance: number;
  bossTankBonus: number;
  damageReduction: number;
  extraDarts: number;
  ricochetBounces: number;
  deflectProjectiles: boolean;
  dashWakeLevel: number;
  overdriveLevel: number;
  roomHeal: number;
  roomArmor: number;
  salvageMult: number;
  magnetRadius: number;
  dashCooldownMult: number;

  revivedOnce: boolean;
  alive: boolean;
}

export interface EnemyEntity {
  id: number;
  archetype: EnemyArchetype;
  spriteKey: string;
  name: string;
  isBoss: boolean;
  isElite: boolean;
  bossPhase: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  kbX: number;
  kbY: number;
  radius: number;
  drawSize: number;
  hp: number;
  maxHp: number;
  speed: number;
  damage: number;
  facingLeft: boolean;
  aimAngle: number;

  // Expressive spring & locomotion polish
  scaleX: number;
  scaleY: number;
  tiltAngle: number;
  animPhase: number;

  state: 'spawn' | 'idle' | 'move' | 'telegraph' | 'attack' | 'recover' | 'hurt' | 'death';
  stateTimer: number;
  telegraphMax: number;
  stunTimer: number;
  attackCooldown: number;
  hurtFlash: number;
  killFlash: number;
  deathTimer: number;
  patternIndex: number;
  chargeDirX: number;
  chargeDirY: number;
  didStrikeInState: boolean;
}

export interface ProjectileEntity extends PooledItem {
  fromPlayer: boolean;
  isShrapnel: boolean;
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  vx: number;
  vy: number;
  radius: number;
  damage: number;
  knockback: number;
  vfxIndex: number;
  trailColor: string;
  angle: number;
  spin: number;
  life: number;
  bouncesLeft: number;
  pierceBossBonus: number;
}

export interface ParticleEntity extends PooledItem {
  x: number;
  y: number;
  vx: number;
  vy: number;
  z: number;
  vz: number;
  bounces: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
  gravity: number;
  shape: 'dot' | 'spark' | 'shard' | 'smoke' | 'ring' | 'gleam' | 'gear';
  angle: number;
  spin: number;
}

export interface SlashEffect extends PooledItem {
  x: number;
  y: number;
  angle: number;
  radius: number;
  arcSpan: number;
  clockwise: boolean;
  colorOuter: string;
  colorInner: string;
  isRing: boolean;
  life: number;
  maxLife: number;
}

export interface FloatingText extends PooledItem {
  x: number;
  y: number;
  vx: number;
  vy: number;
  text: string;
  color: string;
  scale: number;
  isCrit: boolean;
  life: number;
  maxLife: number;
}

export interface PickupEntity {
  id: number;
  kind: 'salvage' | 'repair' | 'armor' | 'upgrade_pedestal' | 'workshop_bench' | 'shop_counter' | 'portal';
  x: number;
  y: number;
  vx: number;
  vy: number;
  value: number;
  bobPhase: number;
  collected: boolean;
}

export interface TurretEntity {
  id: number;
  x: number;
  y: number;
  angle: number;
  life: number;
  maxLife: number;
  fireTimer: number;
  damage: number;
}

export interface ThermalZoneEntity {
  x: number;
  y: number;
  radius: number;
  life: number;
  maxLife: number;
  tickTimer: number;
  damage: number;
}

export interface GhostTrail {
  x: number;
  y: number;
  frameIdx: number;
  facingLeft: boolean;
  tint: string;
  life: number;
  maxLife: number;
}

export interface FloorDecal {
  kind: 'scorch' | 'crack' | 'scrap' | 'splinter' | 'oil' | 'moss';
  x: number;
  y: number;
  radius: number;
  angle: number;
  color: string;
  alpha: number;
}

export interface FootprintDecal {
  x: number;
  y: number;
  angle: number;
  life: number;
  maxLife: number;
}

export interface AmbientMote {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  phase: number;
}
