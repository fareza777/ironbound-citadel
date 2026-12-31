import type {
  BiomeDef,
  BiomeId,
  Direction,
  EnemyArchetype,
  FloorMap,
  HeroId,
  RoomData,
  RunSummary,
  ThemeMode,
  UpgradeDef,
} from '../types';
import { BIOMES, BIOME_ORDER, HERO_LOADOUTS, TACTICAL_UPGRADES } from '../data/GameData';
import { generateFloor, ROOM_COLS, ROOM_H, ROOM_ROWS, ROOM_W, TILE_SIZE } from '../world/DungeonGenerator';
import type { AssetLoader } from '../engine/AssetLoader';
import type { AudioEngine } from '../audio/AudioEngine';
import type { InputManager } from '../engine/InputManager';
import { ObjectPool } from '../engine/ObjectPool';
import type { SaveSystem } from '../save/SaveSystem';
import type {
  AmbientMote,
  EnemyEntity,
  FloatingText,
  FloorDecal,
  FootprintDecal,
  GhostTrail,
  ParticleEntity,
  PickupEntity,
  PlayerEntity,
  ProjectileEntity,
  SlashEffect,
} from './Entities';

export interface HudSnapshot {
  hp: number;
  maxHp: number;
  armor: number;
  maxArmor: number;
  dashReadyRatio: number;
  comboStep: number;
  biomeIndex: number;
  biomeName: string;
  roomType: string;
  roomsClearedInFloor: number;
  totalRoomsInFloor: number;
  runSalvage: number;
  enemiesRemaining: number;
  bossActive: boolean;
  bossName: string;
  bossTitle: string;
  bossHp: number;
  bossMaxHp: number;
  bossPhase: number;
  upgradeCount: number;
  canInteractPrompt: string | null;
  floor: FloorMap | null;
}

export interface GameCallbacks {
  onHudUpdate: (hud: HudSnapshot) => void;
  onUpgradeChoice: (choices: UpgradeDef[], source: 'room' | 'armory' | 'challenge') => void;
  onWorkshopOpen: (playerHp: number, playerMaxHp: number) => void;
  onOfferRevive: (summary: RunSummary) => void;
  onRunEnded: (summary: RunSummary) => void;
  onToast: (message: string) => void;
  onTogglePause: () => void;
}

const WALL_PAD = TILE_SIZE;
const PLAY_MIN_X = WALL_PAD + 18;
const PLAY_MAX_X = ROOM_W - WALL_PAD - 18;
const PLAY_MIN_Y = WALL_PAD + 20;
const PLAY_MAX_Y = ROOM_H - WALL_PAD - 18;

export class GameEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private assets: AssetLoader;
  private audio: AudioEngine;
  private input: InputManager;
  private save: SaveSystem;
  private cb: GameCallbacks;

  public state: 'menu' | 'playing' | 'paused' | 'modal' | 'gameover' = 'menu';
  public theme: ThemeMode = 'light';
  public menuPreviewBiome: BiomeId = 'sandstone';
  public menuPreviewHero: HeroId = 'vanguard';

  // Camera, Screen Polish & Juice
  private shakeTime = 0;
  private shakeMag = 0;
  private camOffX = 0;
  private camOffY = 0;
  private hitstopTimer = 0;
  private roomTransitionAlpha = 0;
  private damageVignette = 0;
  private clearFlash = 0;
  private bossBannerTimer = 0;
  private bossBannerTitle = '';
  private bossBannerSub = '';
  private comboChain = 0;
  private comboChainTimer = 0;
  private dashRibbonStartX = 0;
  private dashRibbonStartY = 0;
  private dashRibbonAlpha = 0;
  private worldTime = 0;
  private elapsedRunSec = 0;
  private hudSyncTimer = 0;
  private nextEntityId = 1;

  // World & Run State
  public floor: FloorMap | null = null;
  public currentBiomeIndex = 0;
  public player: PlayerEntity | null = null;
  public enemies: EnemyEntity[] = [];
  public pickups: PickupEntity[] = [];
  private ghosts: GhostTrail[] = [];
  private footprints: FootprintDecal[] = [];
  private roomDecals: Map<string, FloorDecal[]> = new Map();
  private ambientMotes: AmbientMote[] = [];
  public installedUpgrades: Record<string, number> = {};

  // Run counters
  private runSalvage = 0;
  private runRoomsCleared = 0;
  private runEnemiesDefeated = 0;
  private runBossesDefeated = 0;
  private hazardClock = 0;
  private pendingUpgradeSource: 'room' | 'armory' | 'challenge' = 'room';

  // Zero-GC Object Pools
  private projectiles = new ObjectPool<ProjectileEntity>(
    () => ({
      active: false,
      fromPlayer: false,
      x: 0,
      y: 0,
      prevX: 0,
      prevY: 0,
      vx: 0,
      vy: 0,
      radius: 8,
      damage: 10,
      knockback: 80,
      vfxIndex: 0,
      trailColor: '#FFE08A',
      angle: 0,
      spin: 0,
      life: 0,
      bouncesLeft: 0,
      pierceBossBonus: 0,
    }),
    140
  );

  private particles = new ObjectPool<ParticleEntity>(
    () => ({
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      size: 6,
      color: '#fff',
      life: 0,
      maxLife: 0.4,
      gravity: 0,
      shape: 'dot',
      angle: 0,
      spin: 0,
    }),
    260
  );

  private slashes = new ObjectPool<SlashEffect>(
    () => ({
      active: false,
      x: 0,
      y: 0,
      angle: 0,
      radius: 72,
      arcSpan: 2.1,
      clockwise: true,
      colorOuter: '#6DC6F0',
      colorInner: '#FFFFFF',
      isRing: false,
      life: 0,
      maxLife: 0.18,
    }),
    32
  );

  private floatTexts = new ObjectPool<FloatingText>(
    () => ({
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: -48,
      text: '',
      color: '#fff',
      scale: 1,
      isCrit: false,
      life: 0,
      maxLife: 0.72,
    }),
    56
  );

  private lastTimestamp = 0;
  private rafId = 0;

  constructor(
    canvas: HTMLCanvasElement,
    assets: AssetLoader,
    audio: AudioEngine,
    input: InputManager,
    save: SaveSystem,
    cb: GameCallbacks
  ) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.assets = assets;
    this.audio = audio;
    this.input = input;
    this.save = save;
    this.cb = cb;
    this.theme = save.data.settings.theme;
    this.menuPreviewHero = save.data.selectedHero;
    this.initAmbientMotes('sandstone');
  }

  public startLoop(): void {
    this.lastTimestamp = performance.now();
    const tick = (now: number) => {
      const rawDt = (now - this.lastTimestamp) / 1000;
      this.lastTimestamp = now;
      const dt = Math.min(0.05, Math.max(0.001, rawDt));

      this.update(dt);
      this.render();
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  public stopLoop(): void {
    cancelAnimationFrame(this.rafId);
  }

  public setTheme(theme: ThemeMode): void {
    this.theme = theme;
  }

  public setMenuPreview(heroId: HeroId, biomeId: BiomeId): void {
    this.menuPreviewHero = heroId;
    if (this.menuPreviewBiome !== biomeId) {
      this.menuPreviewBiome = biomeId;
      if (this.state === 'menu') {
        this.initAmbientMotes(biomeId);
      }
    }
  }

  private initAmbientMotes(biome: BiomeId): void {
    this.ambientMotes = [];
    for (let i = 0; i < 34; i++) {
      const vx =
        biome === 'obsidian' ? -42 - Math.random() * 48 : biome === 'sandstone' ? 16 + Math.random() * 24 : (Math.random() - 0.5) * 18;
      const vy =
        biome === 'foundry' || biome === 'obsidian' ? -18 - Math.random() * 28 : biome === 'cistern' ? 6 + Math.random() * 14 : -4 + Math.random() * 10;
      this.ambientMotes.push({
        x: Math.random() * ROOM_W,
        y: Math.random() * ROOM_H,
        vx,
        vy,
        size: 1.6 + Math.random() * 3.2,
        alpha: 0.25 + Math.random() * 0.55,
        phase: Math.random() * Math.PI * 2,
      });
    }
  }

  private updateAmbientMotes(dt: number): void {
    for (const m of this.ambientMotes) {
      m.phase += dt * 2.2;
      m.x += (m.vx + Math.sin(m.phase) * 8) * dt;
      m.y += m.vy * dt;
      if (m.x < -12) m.x = ROOM_W + 12;
      if (m.x > ROOM_W + 12) m.x = -12;
      if (m.y < -12) m.y = ROOM_H + 12;
      if (m.y > ROOM_H + 12) m.y = -12;
    }
  }

  public startNewRun(heroId: HeroId, startBiomeIdx = 0): void {
    this.currentBiomeIndex = Math.max(0, Math.min(BIOME_ORDER.length - 1, startBiomeIdx));
    this.installedUpgrades = {};
    this.roomDecals.clear();
    this.runSalvage = 0;
    this.runRoomsCleared = 0;
    this.runEnemiesDefeated = 0;
    this.runBossesDefeated = 0;
    this.elapsedRunSec = 0;
    this.hazardClock = 0;
    this.damageVignette = 0;
    this.clearFlash = 0;

    this.save.incrementStat('runsStarted', 1);
    this.save.incrementStat('highestBiome', this.currentBiomeIndex + 1);
    this.save.save();

    this.player = this.createPlayer(heroId);
    this.loadBiomeFloor(this.currentBiomeIndex);
    this.state = 'playing';
    this.pushHud();
  }

  private createPlayer(heroId: HeroId): PlayerEntity {
    const def = HERO_LOADOUTS[heroId];
    const meta = this.save.data.metaLevels;
    const bonusHp = (meta.hull_plating || 0) * 18;
    const dmgMult = 1 + (meta.forged_alloy || 0) * 0.12;
    const spdMult = 1 + (meta.pneumatic_springs || 0) * 0.06;
    const dashCdMult = Math.max(0.5, 1 - (meta.pneumatic_springs || 0) * 0.08);
    const bonusArmor = (meta.aegis_plates || 0) * 15;
    const salvageMult = 1 + (meta.salvage_extractor || 0) * 0.15;

    const maxHp = Math.round(def.maxHp + bonusHp);
    const maxArmor = Math.round(def.armor + bonusArmor);

    return {
      heroId,
      x: ROOM_W / 2,
      y: ROOM_H / 2 + 24,
      vx: 0,
      vy: 0,
      radius: 17,
      hp: maxHp,
      maxHp,
      armor: maxArmor,
      maxArmor,
      facingLeft: false,
      aimAngle: 0,
      animState: 'idle',
      animTimer: 0,
      scaleX: 1,
      scaleY: 1,
      tiltAngle: 0,
      hopZ: 0,
      strideDist: 0,
      stepAccumulator: 0,
      lastStepFoot: 0,
      evadeBonusTimer: 0,
      evadeTriggeredThisDash: false,
      comboStep: 0,
      comboResetTimer: 0,

      attackCooldown: 0,
      attackAnimTimer: 0,
      dashTimer: 0,
      dashCooldown: 0,
      dashDirX: 1,
      dashDirY: 0,
      invulnTimer: 0.4,
      hurtTimer: 0,
      overdriveTimer: 0,
      stepTimer: 0,

      baseDamage: def.damage * dmgMult,
      moveSpeed: def.speed * spdMult,
      attackRateMult: 1,
      rangeMult: 1,
      knockbackMult: 1,
      critChance: 0.1,
      bossTankBonus: 0,
      damageReduction: 0,
      extraDarts: 0,
      ricochetBounces: 0,
      deflectProjectiles: false,
      dashWakeLevel: 0,
      overdriveLevel: 0,
      roomHeal: 0,
      roomArmor: 0,
      salvageMult,
      magnetRadius: 96,
      dashCooldownMult: dashCdMult,
      revivedOnce: false,
      alive: true,
    };
  }

  private loadBiomeFloor(biomeIdx: number): void {
    const biomeId = BIOME_ORDER[biomeIdx];
    const biome = BIOMES[biomeId];
    this.floor = generateFloor(biome);
    this.roomDecals.clear();
    this.initAmbientMotes(biomeId);
    this.audio.setBiomeAmbient(biomeId);
    this.save.incrementStat('highestBiome', biomeIdx + 1);
    this.save.save();

    if (this.player) {
      this.player.x = ROOM_W / 2;
      this.player.y = ROOM_H / 2 + 12;
      this.player.armor = Math.min(this.player.maxArmor, this.player.armor + 15);
    }
    this.enterRoom(this.floor.startId, null);
    this.cb.onToast(`Entered Biome ${biomeIdx + 1}: ${biome.name}`);
  }

  private getOrCreateDecals(roomId: string, biomeId: BiomeId): FloorDecal[] {
    let list = this.roomDecals.get(roomId);
    if (list) return list;
    list = [];
    // Seed crisp environmental weathering details (stone cracks, moss corners, scattered bolts/grime)
    const count = 11;
    for (let i = 0; i < count; i++) {
      const x = PLAY_MIN_X + 28 + Math.random() * (PLAY_MAX_X - PLAY_MIN_X - 56);
      const y = PLAY_MIN_Y + 28 + Math.random() * (PLAY_MAX_Y - PLAY_MIN_Y - 56);
      if (biomeId === 'cistern' && i % 2 === 0) {
        list.push({ kind: 'moss', x, y, radius: 14 + Math.random() * 14, angle: Math.random() * Math.PI * 2, color: '#4B7B49', alpha: 0.24 });
      } else if (biomeId === 'foundry' && i % 2 === 0) {
        list.push({ kind: 'oil', x, y, radius: 14 + Math.random() * 12, angle: Math.random() * Math.PI, color: '#1E222A', alpha: 0.24 });
      } else {
        list.push({ kind: 'crack', x, y, radius: 16 + Math.random() * 18, angle: Math.random() * Math.PI * 2, color: '#262018', alpha: 0.28 });
      }
    }
    this.roomDecals.set(roomId, list);
    return list;
  }

  private addBattleDecal(kind: FloorDecal['kind'], x: number, y: number, radius: number, color: string, alpha = 0.42): void {
    const room = this.getCurrentRoom();
    if (!room || !this.floor) return;
    const list = this.getOrCreateDecals(room.id, this.floor.biome.id);
    if (list.length > 52) list.splice(11, 1); // preserve base environmental decals
    list.push({ kind, x, y, radius, angle: Math.random() * Math.PI * 2, color, alpha });
  }

  private enterRoom(roomId: string, enteredFrom: Direction | null): void {
    if (!this.floor || !this.player) return;
    const room = this.floor.rooms.get(roomId);
    if (!room) return;

    this.floor.currentRoomId = roomId;
    room.visited = true;
    this.getOrCreateDecals(room.id, this.floor.biome.id);
    this.enemies = [];
    this.pickups = [];
    this.ghosts = [];
    this.footprints = [];
    this.projectiles.clear();
    this.particles.clear();
    this.slashes.clear();
    this.roomTransitionAlpha = 0.68;
    this.bossBannerTimer = 0;

    if (enteredFrom === 'north') {
      this.player.x = ROOM_W / 2;
      this.player.y = PLAY_MIN_Y + 34;
    } else if (enteredFrom === 'south') {
      this.player.x = ROOM_W / 2;
      this.player.y = PLAY_MAX_Y - 34;
    } else if (enteredFrom === 'west') {
      this.player.x = PLAY_MIN_X + 36;
      this.player.y = ROOM_H / 2;
    } else if (enteredFrom === 'east') {
      this.player.x = PLAY_MAX_X - 36;
      this.player.y = ROOM_H / 2;
    }
    this.player.invulnTimer = Math.max(this.player.invulnTimer, 0.35);

    if (room.type === 'armory' && !room.rewardClaimed) {
      this.pickups.push({ id: this.nextEntityId++, kind: 'upgrade_pedestal', x: ROOM_W / 2, y: ROOM_H / 2, vx: 0, vy: 0, value: 0, bobPhase: 0, collected: false });
    } else if (room.type === 'workshop' && !room.workshopUsed) {
      this.pickups.push({ id: this.nextEntityId++, kind: 'workshop_bench', x: ROOM_W / 2, y: ROOM_H / 2, vx: 0, vy: 0, value: 0, bobPhase: 0, collected: false });
    } else if (room.type === 'boss' && room.cleared) {
      this.spawnNextBiomePortal();
    }

    if (!room.cleared) {
      this.audio.playDoorOpen();
      if (room.type === 'boss') {
        this.spawnBoss(this.floor.biome);
        this.bossBannerTitle = this.floor.biome.bossName.toUpperCase();
        this.bossBannerSub = this.floor.biome.bossTitle;
        this.bossBannerTimer = 2.4;
        this.cb.onToast(`BOSS ENCOUNTER — ${this.floor.biome.bossName}`);
      } else if (room.type === 'challenge') {
        room.currentWave = 1;
        this.spawnRoomWave(this.floor.biome, 5, true);
        this.cb.onToast('Challenge Chamber — Wave 1 / 2');
      } else {
        const count = 4 + Math.min(3, this.currentBiomeIndex + Math.floor(Math.random() * 2));
        this.spawnRoomWave(this.floor.biome, count, this.currentBiomeIndex >= 1 && Math.random() < 0.45);
      }
    }

    this.pushHud();
  }

  private findSafeSpawnPoint(minDistFromPlayer: number): { x: number; y: number } {
    const room = this.getCurrentRoom();
    const px = this.player?.x ?? ROOM_W / 2;
    const py = this.player?.y ?? ROOM_H / 2;

    for (let attempt = 0; attempt < 40; attempt++) {
      const x = PLAY_MIN_X + 60 + Math.random() * (PLAY_MAX_X - PLAY_MIN_X - 120);
      const y = PLAY_MIN_Y + 50 + Math.random() * (PLAY_MAX_Y - PLAY_MIN_Y - 100);
      if (Math.hypot(x - px, y - py) < minDistFromPlayer) continue;
      if (room && this.pointHitsObstacle(x, y, 28, room)) continue;
      return { x, y };
    }
    return { x: ROOM_W / 2, y: ROOM_H / 2 };
  }

  private spawnRoomWave(biome: BiomeDef, count: number, includeElite: boolean): void {
    const archetypes: EnemyArchetype[] = ['melee', 'ranged', 'tank', 'rusher'];
    const diff = biome.difficultyScale;

    for (let i = 0; i < count; i++) {
      const arch = archetypes[i % archetypes.length === 0 && i > 0 ? Math.floor(Math.random() * 4) : i % 4];
      const pos = this.findSafeSpawnPoint(210);
      const isElite = includeElite && i === 0;
      const baseStats: Record<EnemyArchetype, { hp: number; spd: number; dmg: number; r: number; draw: number }> = {
        melee: { hp: 58, spd: 118, dmg: 14, r: 18, draw: 76 },
        ranged: { hp: 46, spd: 98, dmg: 12, r: 17, draw: 74 },
        tank: { hp: 105, spd: 78, dmg: 19, r: 22, draw: 86 },
        rusher: { hp: 42, spd: 158, dmg: 15, r: 17, draw: 68 },
      };
      const st = baseStats[arch];
      const hp = Math.round(st.hp * diff * (isElite ? 1.55 : 1));
      const dmg = Math.round(st.dmg * (0.88 + diff * 0.28) * (isElite ? 1.2 : 1));

      this.enemies.push({
        id: this.nextEntityId++,
        archetype: arch,
        spriteKey: `${biome.enemyPrefix}_${arch}`,
        name: (isElite ? 'Elite ' : '') + biome.enemyNames[arch],
        isBoss: false,
        isElite,
        bossPhase: 1,
        x: pos.x,
        y: pos.y,
        vx: 0,
        vy: 0,
        kbX: 0,
        kbY: 0,
        radius: isElite ? st.r + 4 : st.r,
        drawSize: isElite ? Math.round(st.draw * 1.18) : st.draw,
        hp,
        maxHp: hp,
        speed: st.spd * (1 + biome.index * 0.06),
        damage: dmg,
        facingLeft: pos.x > (this.player?.x ?? ROOM_W / 2),
        aimAngle: 0,
        scaleX: 0.7,
        scaleY: 1.3,
        tiltAngle: 0,
        animPhase: Math.random() * Math.PI * 2,
        state: 'spawn',
        stateTimer: 0.46 + Math.random() * 0.2,
        attackCooldown: 0.6 + Math.random() * 0.7,
        hurtFlash: 0,
        deathTimer: 0,
        patternIndex: 0,
        chargeDirX: 0,
        chargeDirY: 0,
        didStrikeInState: false,
      });
    }
  }

  private spawnBoss(biome: BiomeDef): void {
    const diff = biome.difficultyScale;
    const hp = Math.round(520 * diff);
    const bx = ROOM_W / 2;
    const by = ROOM_H / 2 - 20;
    const px = this.player?.x ?? ROOM_W / 2;
    const spawnX = Math.abs(px - bx) < 160 ? (px < ROOM_W / 2 ? ROOM_W * 0.72 : ROOM_W * 0.28) : bx;

    this.enemies.push({
      id: this.nextEntityId++,
      archetype: 'tank',
      spriteKey: biome.bossSpriteKey,
      name: biome.bossName,
      isBoss: true,
      isElite: false,
      bossPhase: 1,
      x: spawnX,
      y: by,
      vx: 0,
      vy: 0,
      kbX: 0,
      kbY: 0,
      radius: 34,
      drawSize: 152,
      hp,
      maxHp: hp,
      speed: 112 + biome.index * 10,
      damage: Math.round(20 + biome.index * 6),
      facingLeft: spawnX > px,
      aimAngle: 0,
      scaleX: 0.8,
      scaleY: 1.25,
      tiltAngle: 0,
      animPhase: 0,
      state: 'spawn',
      stateTimer: 0.75,
      attackCooldown: 1.0,
      hurtFlash: 0,
      deathTimer: 0,
      patternIndex: 0,
      chargeDirX: 0,
      chargeDirY: 0,
      didStrikeInState: false,
    });
    this.audio.playBossTelegraph();
    this.spawnShockwave(spawnX, by, 150, '#E89B3C');
  }

  public getCurrentRoom(): RoomData | null {
    if (!this.floor) return null;
    return this.floor.rooms.get(this.floor.currentRoomId) || null;
  }

  // ============== UPGRADES, WORKSHOP & REVIVE ==============

  public rollUpgradeChoices(count = 3): UpgradeDef[] {
    const eligible = TACTICAL_UPGRADES.filter((u) => (this.installedUpgrades[u.id] || 0) < u.maxStacks);
    const pool = eligible.length >= count ? [...eligible] : [...TACTICAL_UPGRADES];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return pool.slice(0, count);
  }

  public applyUpgrade(upgradeId: string): void {
    if (!this.player) return;
    const p = this.player;
    this.installedUpgrades[upgradeId] = (this.installedUpgrades[upgradeId] || 0) + 1;
    this.save.incrementStat('upgradesInstalled', 1);

    switch (upgradeId) {
      case 'serrated_edge': p.baseDamage *= 1.22; break;
      case 'pneumatic_trigger': p.attackRateMult *= 1.19; break;
      case 'hydraulic_hammer': p.knockbackMult += 0.45; p.baseDamage *= 1.12; break;
      case 'dart_pod': p.extraDarts += 1; break;
      case 'thermal_coil': p.critChance = Math.min(0.85, p.critChance + 0.2); break;
      case 'piercing_rivets': p.bossTankBonus += 0.32; break;
      case 'ricochet_bearings': p.ricochetBounces += 1; break;
      case 'riveted_bulkhead': p.maxHp += 30; p.hp = Math.min(p.maxHp, p.hp + 30); break;
      case 'reactive_plates': p.maxArmor += 25; p.armor = Math.min(p.maxArmor, p.armor + 25); p.roomArmor += 10; break;
      case 'kinetic_deflector': p.deflectProjectiles = true; break;
      case 'shock_frame': p.damageReduction = Math.min(0.55, p.damageReduction + 0.15); break;
      case 'field_servo': p.roomHeal += 14; break;
      case 'spring_boots': p.moveSpeed *= 1.14; break;
      case 'compressed_dash': p.dashCooldownMult *= 0.78; break;
      case 'dash_wake': p.dashWakeLevel += 1; break;
      case 'overdrive_vent': p.overdriveLevel += 1; break;
      case 'salvage_magnet': p.salvageMult += 0.3; p.magnetRadius += 75; break;
      case 'gyro_stabilizer': p.rangeMult += 0.18; break;
    }

    const room = this.getCurrentRoom();
    if (room) room.rewardClaimed = true;
    this.audio.playPickup();
    this.spawnShockwave(p.x, p.y, 92, '#F2C15B');
    this.spawnSparks(p.x, p.y - 16, 12, '#FFE082');
    this.state = 'playing';
    this.pushHud();
  }

  public applyWorkshopChoice(choice: 'repair' | 'reinforce'): void {
    if (!this.player) return;
    const room = this.getCurrentRoom();
    if (room) room.workshopUsed = true;

    if (choice === 'repair') {
      const heal = Math.round(this.player.maxHp * 0.5);
      this.player.hp = Math.min(this.player.maxHp, this.player.hp + heal);
      this.player.armor = Math.min(this.player.maxArmor, this.player.armor + 25);
      this.spawnFloatText(this.player.x, this.player.y - 36, `+${heal} HP / +25 ARM`, '#3EC474', 1.15, false);
      this.spawnShockwave(this.player.x, this.player.y, 95, '#3EC474');
    } else {
      this.player.baseDamage *= 1.15;
      this.player.critChance = Math.min(0.85, this.player.critChance + 0.08);
      this.spawnFloatText(this.player.x, this.player.y - 36, '+15% ALLOY STRIKE', '#F2B84B', 1.15, true);
      this.spawnShockwave(this.player.x, this.player.y, 95, '#F2B84B');
    }
    this.audio.playPickup();
    this.state = 'playing';
    this.pushHud();
  }

  public revivePlayer(): void {
    if (!this.player) return;
    this.player.alive = true;
    this.player.revivedOnce = true;
    this.player.hp = Math.round(this.player.maxHp * 0.65);
    this.player.armor = Math.min(this.player.maxArmor, 25);
    this.player.invulnTimer = 2.2;
    this.player.animState = 'idle';
    this.player.scaleX = 1.25;
    this.player.scaleY = 0.8;
    this.projectiles.clear();
    for (const e of this.enemies) {
      if (e.state === 'death') continue;
      const dx = e.x - this.player.x;
      const dy = e.y - this.player.y;
      const dist = Math.max(1, Math.hypot(dx, dy));
      if (dist < 210) {
        e.kbX += (dx / dist) * 440;
        e.kbY += (dy / dist) * 440;
      }
    }
    this.spawnShockwave(this.player.x, this.player.y, 155, '#68D2FF');
    this.spawnSparks(this.player.x, this.player.y - 10, 20, '#A8E6FF');
    this.audio.playDoorOpen();
    this.state = 'playing';
    this.pushHud();
  }

  public finalizeDefeat(): void {
    const summary = this.buildRunSummary(false);
    this.save.addSalvage(summary.salvageEarned);
    this.save.save();
    this.state = 'gameover';
    this.cb.onRunEnded(summary);
  }

  private buildRunSummary(victory: boolean): RunSummary {
    const biome = this.floor?.biome || BIOMES.sandstone;
    return {
      victory,
      biomeReached: this.currentBiomeIndex + 1,
      biomeName: biome.name,
      roomsCleared: this.runRoomsCleared,
      enemiesDefeated: this.runEnemiesDefeated,
      bossesDefeated: this.runBossesDefeated,
      salvageEarned: Math.max(10, Math.round(this.runSalvage)),
      durationSec: Math.round(this.elapsedRunSec),
      doubledReward: false,
    };
  }

  // ============== MAIN UPDATE LOOP ==============

  private update(dt: number): void {
    this.worldTime += dt;
    this.audio.updateAmbient(dt);
    this.input.tick(dt);
    this.updateAmbientMotes(dt);

    if (this.damageVignette > 0) this.damageVignette = Math.max(0, this.damageVignette - dt * 2.1);
    if (this.clearFlash > 0) this.clearFlash = Math.max(0, this.clearFlash - dt * 1.8);
    if (this.bossBannerTimer > 0) this.bossBannerTimer = Math.max(0, this.bossBannerTimer - dt);
    if (this.dashRibbonAlpha > 0) this.dashRibbonAlpha = Math.max(0, this.dashRibbonAlpha - dt * 4.5);
    if (this.comboChainTimer > 0) {
      this.comboChainTimer = Math.max(0, this.comboChainTimer - dt);
      if (this.comboChainTimer === 0) this.comboChain = 0;
    }
    if (this.roomTransitionAlpha > 0) this.roomTransitionAlpha = Math.max(0, this.roomTransitionAlpha - dt * 2.8);

    if (this.state === 'playing' && this.input.consumePause()) {
      this.cb.onTogglePause();
      return;
    }

    if (this.state !== 'playing' || !this.player || !this.floor) return;

    if (this.hitstopTimer > 0) {
      this.hitstopTimer = Math.max(0, this.hitstopTimer - dt);
      if (this.shakeTime > 0) this.shakeTime = Math.max(0, this.shakeTime - dt);
      return;
    }

    this.elapsedRunSec += dt;
    this.hazardClock += dt;
    if (this.shakeTime > 0) this.shakeTime = Math.max(0, this.shakeTime - dt);

    const room = this.getCurrentRoom();
    if (!room) return;

    this.updatePlayer(dt, room);
    this.updateHazards(dt, room);
    this.updateEnemies(dt, room);
    this.updateProjectiles(dt, room);
    this.updatePickups(dt, room);
    this.updateVfx(dt);
    this.checkRoomClear(room);
    this.checkDoorTransitions(room);

    // Smooth subtle dynamic camera follow + aim look-ahead
    const targetCamX = Math.max(-18, Math.min(18, -(this.player.x - ROOM_W * 0.5) * 0.045 - Math.cos(this.player.aimAngle) * 7));
    const targetCamY = Math.max(-12, Math.min(12, -(this.player.y - ROOM_H * 0.5) * 0.045 - Math.sin(this.player.aimAngle) * 5));
    const camLerp = Math.min(1, dt * 6.5);
    this.camOffX += (targetCamX - this.camOffX) * camLerp;
    this.camOffY += (targetCamY - this.camOffY) * camLerp;

    this.hudSyncTimer -= dt;
    if (this.hudSyncTimer <= 0) {
      this.hudSyncTimer = 0.07;
      this.pushHud();
    }
  }

  private updatePlayer(dt: number, room: RoomData): void {
    const p = this.player!;
    if (!p.alive) return;

    const def = HERO_LOADOUTS[p.heroId];
    p.animTimer += dt;
    if (p.attackCooldown > 0) p.attackCooldown = Math.max(0, p.attackCooldown - dt);
    if (p.attackAnimTimer > 0) p.attackAnimTimer = Math.max(0, p.attackAnimTimer - dt);
    if (p.dashCooldown > 0) p.dashCooldown = Math.max(0, p.dashCooldown - dt);
    if (p.invulnTimer > 0) p.invulnTimer = Math.max(0, p.invulnTimer - dt);
    if (p.hurtTimer > 0) p.hurtTimer = Math.max(0, p.hurtTimer - dt);
    if (p.overdriveTimer > 0) p.overdriveTimer = Math.max(0, p.overdriveTimer - dt);
    if (p.evadeBonusTimer > 0) p.evadeBonusTimer = Math.max(0, p.evadeBonusTimer - dt);
    if (p.comboResetTimer > 0) {
      p.comboResetTimer = Math.max(0, p.comboResetTimer - dt);
      if (p.comboResetTimer === 0) p.comboStep = 0;
    }

    // Spring-relax squash/stretch back toward 1.0 smoothly
    const relax = Math.min(1, dt * 15);
    p.scaleX += (1 - p.scaleX) * relax;
    p.scaleY += (1 - p.scaleY) * relax;

    const move = this.input.getMoveVector();

    if (this.input.touchState.visible && this.input.usingTouch) {
      const target = this.findNearestLivingEnemy(p.x, p.y, 440);
      if (target) {
        p.aimAngle = Math.atan2(target.y - p.y, target.x - p.x);
      } else if (Math.hypot(move.x, move.y) > 0.1) {
        p.aimAngle = Math.atan2(move.y, move.x);
      }
    } else if (this.input.hasMouseMoved) {
      const m = this.screenToWorld(this.input.mouseScreen.x, this.input.mouseScreen.y);
      this.input.mouseWorld = m;
      p.aimAngle = Math.atan2(m.y - p.y, m.x - p.x);
    } else if (Math.hypot(move.x, move.y) > 0.1) {
      // Before first mouse move, aim smoothly follows keyboard movement direction (zero backward moonwalking!)
      p.aimAngle = Math.atan2(move.y, move.x);
    }

    // Pneumatic Dash (i-frames + explosive stretch + aerodynamic ribbon + air ring!)
    if (this.input.consumeDash() && p.dashCooldown <= 0 && p.dashTimer <= 0) {
      const dx = Math.hypot(move.x, move.y) > 0.1 ? move.x : Math.cos(p.aimAngle);
      const dy = Math.hypot(move.x, move.y) > 0.1 ? move.y : Math.sin(p.aimAngle);
      const len = Math.max(0.001, Math.hypot(dx, dy));
      p.dashDirX = dx / len;
      p.dashDirY = dy / len;
      p.dashTimer = 0.19;
      p.evadeTriggeredThisDash = false;
      p.invulnTimer = Math.max(p.invulnTimer, 0.27);
      p.dashCooldown = def.dashCooldown * p.dashCooldownMult;
      p.scaleX = 1.24;
      p.scaleY = 0.8;
      this.dashRibbonStartX = p.x;
      this.dashRibbonStartY = p.y - 14;
      this.dashRibbonAlpha = 0.85;
      if (p.overdriveLevel > 0) {
        p.overdriveTimer = 2.2 + (p.overdriveLevel - 1) * 0.8;
      }
      this.save.incrementStat('dashesPerformed', 1);
      this.audio.playDash();
      this.spawnDustBurst(p.x, p.y + 10, 9, '#DDD3BE');
      this.spawnShockwave(p.x, p.y + 4, 48, 'rgba(245, 224, 170, 0.85)');

      if (p.dashWakeLevel > 0) {
        const wakeRad = 115 + p.dashWakeLevel * 24;
        this.spawnShockwave(p.x, p.y, wakeRad, '#F2B84B');
        const wakeDmg = Math.round(p.baseDamage * (0.75 + p.dashWakeLevel * 0.4));
        for (const e of this.enemies) {
          if (e.state === 'death' || e.state === 'spawn') continue;
          if (Math.hypot(e.x - p.x, e.y - p.y) <= wakeRad + e.radius) {
            this.damageEnemy(e, wakeDmg, Math.atan2(e.y - p.y, e.x - p.x), 280, false);
          }
        }
      }
    }

    const oldX = p.x;
    const oldY = p.y;

    if (p.dashTimer > 0) {
      p.dashTimer -= dt;
      p.vx = p.dashDirX * def.dashSpeed;
      p.vy = p.dashDirY * def.dashSpeed;
      p.animState = 'dash';
      p.facingLeft = p.dashDirX < -0.05 ? true : p.dashDirX > 0.05 ? false : p.facingLeft;
      p.tiltAngle = p.dashDirX * 0.16;
      p.hopZ = 4;

      if (Math.random() < 0.82) {
        this.ghosts.push({
          x: p.x,
          y: p.y,
          frameIdx: 10,
          facingLeft: p.facingLeft,
          tint: def.accentColor,
          life: 0.17,
          maxLife: 0.17,
        });
      }
      if (p.dashTimer <= 0) {
        p.scaleX = 1.14;
        p.scaleY = 0.88;
        p.vx = p.dashDirX * p.moveSpeed * 0.35;
        p.vy = p.dashDirY * p.moveSpeed * 0.35;
      }
    } else {
      // Razor-snappy top-down responsiveness (fast start, crisp zero-drift stop!)
      const inputMag = Math.hypot(move.x, move.y);
      const targetVx = move.x * p.moveSpeed;
      const targetVy = move.y * p.moveSpeed;

      // Crisp skid-stop dust on sudden 180-degree reversal
      const curSpd = Math.hypot(p.vx, p.vy);
      if (inputMag > 0.2 && curSpd > p.moveSpeed * 0.6) {
        const dot = (p.vx * move.x + p.vy * move.y) / (curSpd * inputMag);
        if (dot < -0.6) {
          this.spawnDustBurst(p.x, p.y + 11, 4, 'rgba(216, 204, 182, 0.72)');
          p.scaleX = 1.07;
          p.scaleY = 0.94;
        }
      }

      const rate = inputMag > 0.05 ? 3900 : 4400;
      const maxDelta = rate * dt;
      const dvx = targetVx - p.vx;
      const dvy = targetVy - p.vy;
      const dLen = Math.hypot(dvx, dvy);
      if (dLen <= maxDelta) {
        p.vx = targetVx;
        p.vy = targetVy;
      } else {
        p.vx += (dvx / dLen) * maxDelta;
        p.vy += (dvy / dLen) * maxDelta;
      }

      // Natural facing: face movement direction while running freely; face aim cursor while attacking or actively aiming!
      const activelyAiming =
        p.attackAnimTimer > 0 ||
        this.input.isAttackHeld() ||
        (this.input.hasMouseMoved && this.input.mouseAimTimer > 0);
      if (activelyAiming) {
        p.facingLeft = Math.cos(p.aimAngle) < 0;
      } else if (Math.abs(move.x) > 0.08) {
        p.facingLeft = move.x < 0;
      }
    }

    this.moveWithCollision(p, p.vx * dt, p.vy * dt, room, p.dashTimer > 0);

    // MATHEMATICALLY GROUND-PINNED 8-FRAME ELLIPTICAL GAIT:
    // Full 2-step cycle = 50px (25px per step), matching the exact visual boot travel of our 78px sprite -> ZERO SKATING!
    const movedDx = p.x - oldX;
    const movedDy = p.y - oldY;
    const actualDist = Math.hypot(movedDx, movedDy);
    const actualSpeed = actualDist / Math.max(0.001, dt);

    if (p.dashTimer <= 0) {
      const moving = actualSpeed > 24;
      // Let the baked 8-frame elliptical animation drive natural hip bob & sprint lean cleanly (no double-bounce!)
      p.tiltAngle += (0 - p.tiltAngle) * Math.min(1, dt * 18);
      p.hopZ = 0;

      if (p.hurtTimer > 0) {
        p.animState = 'hurt';
      } else if (p.attackAnimTimer > 0) {
        p.animState = 'attack';
      } else if (moving) {
        p.animState = 'move';
        // Only reverse leg cycle when actively firing/kiting backwards opposite to aim facing
        const facingDir = p.facingLeft ? -1 : 1;
        const kitingBack = this.input.isAttackHeld() && movedDx * facingDir < -0.6;
        p.strideDist += kitingBack ? -actualDist : actualDist;
        p.stepAccumulator += actualDist;

        // Exact footplant every 25px walked (2 steps per 50px full 8-frame cycle!)
        if (p.stepAccumulator >= 25) {
          p.stepAccumulator -= 25;
          p.lastStepFoot = 1 - p.lastStepFoot;
          const moveAng = Math.atan2(movedDy, movedDx);
          const sideSign = p.lastStepFoot === 0 ? -1 : 1;
          const footX = p.x + Math.cos(moveAng + Math.PI / 2) * 5 * sideSign;
          const footY = p.y + 10 + Math.sin(moveAng + Math.PI / 2) * 3 * sideSign;
          this.footprints.push({ x: footX, y: footY, angle: moveAng, life: 2.5, maxLife: 2.5 });
          if (this.footprints.length > 36) this.footprints.shift();
          this.audio.playStep(this.floor?.biome.id);
          // Crisp tiny heel-push dust puff right where boot pushes off stone
          this.spawnSparkDirectional(footX, footY, moveAng + Math.PI + (Math.random() - 0.5) * 0.45, 34 + Math.random() * 26, 'rgba(206,194,172,0.68)');
        }
      } else {
        p.animState = 'idle';
        p.stepAccumulator = 14;
      }
    }

    if (this.input.isAttackHeld() && p.attackCooldown <= 0 && p.dashTimer <= 0) {
      this.performPlayerAttack(p, def, room);
    }
  }

  private performPlayerAttack(p: PlayerEntity, def: (typeof HERO_LOADOUTS)[HeroId], room: RoomData): void {
    const overdriveBonus = p.overdriveTimer > 0 ? 1.35 : 1.0;
    const step = p.comboStep;
    const isFinisher = !def.projectileMode && step === 2;

    p.attackCooldown = (def.attackCooldown * (isFinisher ? 1.18 : 1.0)) / (p.attackRateMult * overdriveBonus);
    p.attackAnimTimer = Math.min(0.24, p.attackCooldown * 0.92);
    p.animState = 'attack';
    p.facingLeft = Math.cos(p.aimAngle) < 0;
    p.comboStep = (step + 1) % 3;
    p.comboResetTimer = 0.95;

    // Punchy attack stretch & directional lunge kick!
    p.scaleX = isFinisher ? 1.24 : 1.16;
    p.scaleY = isFinisher ? 0.84 : 0.9;
    p.tiltAngle = Math.cos(p.aimAngle) * (isFinisher ? 0.24 : 0.14);

    const lunge = def.projectileMode ? -5 : isFinisher ? 18 : 11;
    this.moveWithCollision(p, Math.cos(p.aimAngle) * lunge, Math.sin(p.aimAngle) * lunge, room, false);

    const isCounter = p.evadeBonusTimer > 0;
    if (isCounter) {
      p.evadeBonusTimer = 0;
      this.spawnFloatText(p.x, p.y - 42, 'COUNTER!', '#7AE4FF', 1.12, true);
    }
    const isCrit = Math.random() < p.critChance || isFinisher || isCounter;
    const dmg = Math.round(
      p.baseDamage *
        (isFinisher ? 1.38 : 1.0) *
        (isCounter ? 1.35 : 1.0) *
        (isCrit && !isFinisher && !isCounter ? 1.65 : isCrit ? 1.25 : 1.0)
    );

    if (def.projectileMode) {
      this.audio.playShoot('dart');
      const totalDarts = 1 + p.extraDarts;
      for (let i = 0; i < totalDarts; i++) {
        const spread = totalDarts === 1 ? 0 : (i - (totalDarts - 1) / 2) * 0.13;
        this.spawnProjectile(
          true,
          p.x + Math.cos(p.aimAngle) * 22,
          p.y - 6 + Math.sin(p.aimAngle) * 22,
          p.aimAngle + spread,
          590 * p.rangeMult,
          dmg,
          155 * p.knockbackMult,
          0,
          '#8AE2FF',
          0,
          p.ricochetBounces,
          p.bossTankBonus
        );
      }
      this.spawnSparks(p.x + Math.cos(p.aimAngle) * 24, p.y - 6 + Math.sin(p.aimAngle) * 24, 5, '#B6EEFF');
      this.triggerShake(0.06, 2.8);
    } else {
      this.audio.playSwing(step);
      const reach = def.attackRange * p.rangeMult * (isFinisher ? 1.18 : 1.0);
      const halfArc = def.attackArc * (isFinisher ? 0.62 : 0.52);

      // Sweeping multi-layered procedural Ribbon Slash Arc!
      const sl = this.slashes.acquire();
      sl.x = p.x + Math.cos(p.aimAngle) * 14;
      sl.y = p.y - 8 + Math.sin(p.aimAngle) * 14;
      sl.angle = p.aimAngle;
      sl.radius = reach * 0.96;
      sl.arcSpan = halfArc * 2.05;
      sl.clockwise = step % 2 === 0;
      sl.colorOuter = isFinisher || p.heroId === 'bastion' ? '#F29F38' : p.heroId === 'strider' ? '#E87B3B' : '#6CC8F5';
      sl.colorInner = isFinisher ? '#FFF6CC' : '#FFFFFF';
      sl.isRing = false;
      sl.life = isFinisher ? 0.21 : 0.16;
      sl.maxLife = sl.life;

      // Trailing metallic blade arc sparks
      for (let s = 0; s < (isFinisher ? 8 : 4); s++) {
        const a = p.aimAngle + (Math.random() - 0.5) * halfArc * 1.8;
        this.spawnSparkDirectional(p.x + Math.cos(a) * reach * 0.8, p.y - 8 + Math.sin(a) * reach * 0.8, a, 120 + Math.random() * 110, sl.colorInner);
      }

      let hitCount = 0;
      for (const e of this.enemies) {
        if (e.state === 'death' || e.state === 'spawn') continue;
        const dx = e.x - p.x;
        const dy = e.y - p.y;
        const dist = Math.hypot(dx, dy);
        if (dist <= reach + e.radius) {
          const angDiff = Math.abs(this.normalizeAngle(Math.atan2(dy, dx) - p.aimAngle));
          if (angDiff <= halfArc || dist < 34) {
            const kb = (p.heroId === 'bastion' ? 340 : 225) * (isFinisher ? 1.4 : 1.0) * p.knockbackMult;
            const bonusDmg = e.isBoss || e.archetype === 'tank' ? Math.round(dmg * (1 + p.bossTankBonus)) : dmg;
            this.damageEnemy(e, bonusDmg, Math.atan2(dy, dx), kb, isCrit);
            hitCount++;
          }
        }
      }

      // Hit destructible crates & scatter physical wooden/iron splinters!
      for (let i = room.obstacles.length - 1; i >= 0; i--) {
        const o = room.obstacles[i];
        if (!o.destructible) continue;
        const cx = o.x + o.w / 2;
        const cy = o.y + o.h / 2;
        if (Math.hypot(cx - p.x, cy - p.y) <= reach + 26) {
          o.hp -= dmg;
          this.spawnShards(cx, cy, 5, '#B68246');
          if (o.hp <= 0) {
            room.obstacles.splice(i, 1);
            this.audio.playCrateBreak();
            this.spawnShards(cx, cy, 12, '#A06D38');
            this.spawnDustBurst(cx, cy, 8, '#C8B89A');
            this.addBattleDecal('splinter', cx, cy + 6, 22, '#7D532B', 0.55);
            if (Math.random() < 0.48) {
              this.spawnPickup('salvage', cx, cy, Math.round(9 * p.salvageMult));
            } else if (Math.random() < 0.25) {
              this.spawnPickup('repair', cx, cy, 20);
            }
          }
        }
      }

      if (p.deflectProjectiles) {
        for (const pr of this.projectiles.items) {
          if (!pr.active || pr.fromPlayer) continue;
          if (Math.hypot(pr.x - p.x, pr.y - p.y) <= reach + 18) {
            pr.active = false;
            this.audio.playShieldBlock();
            this.spawnShockwave(pr.x, pr.y, 44, '#84DCFF');
            this.spawnSparks(pr.x, pr.y, 8, '#C2F0FF');
          }
        }
      }

      if (p.extraDarts > 0) {
        for (let i = 0; i < p.extraDarts; i++) {
          const spread = p.extraDarts === 1 ? 0 : (i - (p.extraDarts - 1) / 2) * 0.2;
          this.spawnProjectile(
            true,
            p.x + Math.cos(p.aimAngle) * 18,
            p.y - 4 + Math.sin(p.aimAngle) * 18,
            p.aimAngle + spread,
            510,
            Math.round(dmg * 0.65),
            95,
            0,
            '#8AE2FF',
            0,
            p.ricochetBounces,
            p.bossTankBonus
          );
        }
      }

      if (hitCount > 0) {
        this.hitstopTimer = Math.max(this.hitstopTimer, isFinisher || isCrit ? 0.058 : 0.035);
        this.triggerShake(0.11, isFinisher || p.heroId === 'bastion' ? 7 : 4.2);
      }
    }
  }

  private damageEnemy(e: EnemyEntity, rawDmg: number, hitAngle: number, kbForce: number, isCrit: boolean): void {
    let dmg = rawDmg;
    let blocked = false;
    if (!e.isBoss && e.archetype === 'tank' && e.state !== 'recover') {
      const enemyFaceX = e.facingLeft ? -1 : 1;
      const incomingX = -Math.cos(hitAngle);
      if (enemyFaceX * incomingX > 0.35) {
        dmg = Math.max(4, Math.round(dmg * 0.58));
        blocked = true;
      }
    }

    e.hp -= dmg;
    e.hurtFlash = 0.14;
    this.comboChain++;
    this.comboChainTimer = 3.5;
    e.scaleX = 1.22;
    e.scaleY = 0.82;
    e.tiltAngle = Math.cos(hitAngle) * 0.22;
    const kbScale = e.isBoss ? 0.12 : e.archetype === 'tank' ? 0.35 : 1.0;
    e.kbX += Math.cos(hitAngle) * kbForce * kbScale;
    e.kbY += Math.sin(hitAngle) * kbForce * kbScale;

    if (blocked) {
      this.audio.playShieldBlock();
      this.spawnSparks(e.x, e.y - 12, 8, '#8CE0FF');
      this.spawnShockwave(e.x, e.y - 10, 42, '#8CE0FF');
    } else {
      this.audio.playHit(e.isBoss, isCrit);
      this.spawnSparks(e.x, e.y - 14, isCrit ? 14 : 8, isCrit ? '#FFE27A' : '#F8BE58');
      this.spawnShards(e.x, e.y - 10, isCrit ? 6 : 3, '#6F7785');
      this.spawnImpactGleam(e.x - Math.cos(hitAngle) * 10, e.y - 14 - Math.sin(hitAngle) * 10, isCrit ? 22 : 15, isCrit ? '#FFF4B8' : '#FFFFFF');
      if (isCrit) {
        this.spawnShockwave(e.x, e.y - 12, 54, '#FFE27A');
      }
    }

    this.spawnFloatText(
      e.x + (Math.random() - 0.5) * 18,
      e.y - e.drawSize * 0.58,
      isCrit ? `${dmg}!` : `${dmg}`,
      isCrit ? '#FFD452' : blocked ? '#86D2F7' : '#FFFFFF',
      isCrit ? 1.32 : 1.0,
      isCrit
    );

    if (e.hp <= 0) {
      e.hp = 0;
      e.state = 'death';
      e.deathTimer = e.isBoss ? 1.45 : 0.78;
      this.hitstopTimer = Math.max(this.hitstopTimer, e.isBoss ? 0.14 : 0.052);
      this.triggerShake(e.isBoss ? 0.4 : 0.14, e.isBoss ? 14 : 5.5);
      this.audio.playEnemyDie(e.isBoss);
      this.spawnDustBurst(e.x, e.y, e.isBoss ? 28 : 12, '#CFC1A6');
      this.spawnSparks(e.x, e.y - 12, e.isBoss ? 26 : 12, '#FFC757');
      this.spawnShards(e.x, e.y - 8, e.isBoss ? 18 : 8, '#555E6B');
      this.spawnShockwave(e.x, e.y, e.isBoss ? 175 : 74, '#F2B84B');
      this.addBattleDecal('scorch', e.x, e.y + 4, e.isBoss ? 48 : 22, '#1A1C22', 0.44);
      this.addBattleDecal('scrap', e.x + 8, e.y + 6, e.isBoss ? 26 : 14, '#B98A3A', 0.58);

      this.runEnemiesDefeated++;
      this.save.incrementStat('enemiesDefeated', 1);

      const chainBonus = this.comboChain >= 10 ? 1.3 : this.comboChain >= 5 ? 1.15 : 1.0;
      const p = this.player!;
      if (e.isBoss) {
        this.runBossesDefeated++;
        this.save.incrementStat('bossesDefeated', 1);
        const bossSalvage = Math.round((85 + this.currentBiomeIndex * 45) * p.salvageMult * chainBonus);
        for (let i = 0; i < 6; i++) {
          this.spawnPickup('salvage', e.x, e.y, Math.round(bossSalvage / 6));
        }
        this.spawnPickup('repair', e.x - 28, e.y + 12, 45);
        this.spawnPickup('armor', e.x + 28, e.y + 12, 30);
      } else {
        const dropVal = Math.round((e.isElite ? 26 : 10 + this.currentBiomeIndex * 3) * p.salvageMult * chainBonus);
        this.spawnPickup('salvage', e.x, e.y, dropVal);
        if (e.isElite) {
          this.spawnPickup(Math.random() < 0.6 ? 'repair' : 'armor', e.x + 12, e.y, 25);
        } else if (Math.random() < 0.14) {
          this.spawnPickup('repair', e.x, e.y, 18);
        } else if (Math.random() < 0.09) {
          this.spawnPickup('armor', e.x, e.y, 14);
        }
      }
    } else if (e.isBoss) {
      const ratio = e.hp / e.maxHp;
      const newPhase = ratio <= 0.34 ? 3 : ratio <= 0.67 ? 2 : 1;
      if (newPhase > e.bossPhase) {
        e.bossPhase = newPhase;
        e.scaleX = 1.28;
        e.scaleY = 0.78;
        this.audio.playBossTelegraph();
        this.triggerShake(0.32, 11);
        this.spawnShockwave(e.x, e.y, 195, '#EF5F3C');
        this.addBattleDecal('crack', e.x, e.y + 6, 46, '#1F1A16', 0.55);
        this.cb.onToast(`${e.name} — PHASE ${newPhase} OVERDRIVE!`);
        const shots = 8 + newPhase * 2;
        for (let i = 0; i < shots; i++) {
          const ang = (i / shots) * Math.PI * 2;
          this.spawnProjectile(false, e.x, e.y, ang, 235 + newPhase * 25, e.damage, 140, 5, '#F5AE46', 8, 0, 0);
        }
      }
    }
  }

  private damagePlayer(rawDmg: number, hitAngle: number): void {
    const p = this.player;
    if (!p || !p.alive || p.invulnTimer > 0) return;

    const dmg = Math.max(3, Math.round(rawDmg * (1 - p.damageReduction)));
    p.invulnTimer = 0.62;
    p.hurtTimer = 0.24;
    p.scaleX = 1.25;
    p.scaleY = 0.78;
    this.damageVignette = 0.72;
    this.audio.playHurt();
    this.triggerShake(0.18, 8);
    this.hitstopTimer = Math.max(this.hitstopTimer, 0.045);

    let remaining = dmg;
    if (p.armor > 0) {
      const absorbed = Math.min(p.armor, remaining);
      p.armor -= absorbed;
      remaining -= absorbed;
    }
    p.hp = Math.max(0, p.hp - remaining);

    const room = this.getCurrentRoom();
    if (room) {
      this.moveWithCollision(p, Math.cos(hitAngle) * 28, Math.sin(hitAngle) * 28, room, false);
    }
    this.spawnFloatText(p.x, p.y - 38, `-${dmg}`, '#F05644', 1.2, true);
    this.spawnSparks(p.x, p.y - 8, 10, '#F05644');

    if (p.hp <= 0) {
      p.alive = false;
      p.animState = 'death';
      this.audio.playEnemyDie(false);
      this.state = 'modal';
      const summary = this.buildRunSummary(false);
      if (!p.revivedOnce) {
        this.cb.onOfferRevive(summary);
      } else {
        this.finalizeDefeat();
      }
    }
    this.pushHud();
  }

  // ============== ENEMY & MULTI-PHASE BOSS AI ==============

  private updateEnemies(dt: number, room: RoomData): void {
    const p = this.player!;
    const biome = this.floor!.biome;

    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      e.animPhase += dt * (e.archetype === 'rusher' ? 11 : 7);
      if (e.hurtFlash > 0) e.hurtFlash = Math.max(0, e.hurtFlash - dt);

      // Spring-relax squash/stretch & tilt cleanly
      const relax = Math.min(1, dt * 12);
      e.scaleX += (1 - e.scaleX) * relax;
      e.scaleY += (1 - e.scaleY) * relax;
      e.tiltAngle += (0 - e.tiltAngle) * relax;

      // Knockback integration + WALL SLAM bonus impact!
      const kbSpeed = Math.hypot(e.kbX, e.kbY);
      if (kbSpeed > 4) {
        const prevEx = e.x;
        const prevEy = e.y;
        this.moveWithCollision(e, e.kbX * dt, e.kbY * dt, room, false);
        const movedKb = Math.hypot(e.x - prevEx, e.y - prevEy);
        const expectedKb = kbSpeed * dt;
        // If slammed hard into a fortress wall or stone pillar, trigger WALL SLAM!
        if (!e.isBoss && e.state !== 'death' && kbSpeed > 195 && movedKb < expectedKb * 0.42) {
          const slamDmg = 14 + this.currentBiomeIndex * 5;
          e.kbX *= -0.22;
          e.kbY *= -0.22;
          this.audio.playHit(true, false);
          this.triggerShake(0.11, 5.5);
          this.spawnDustBurst(e.x, e.y, 10, '#D4C7AE');
          this.addBattleDecal('crack', e.x, e.y + 4, 20, '#1F1A16', 0.48);
          this.spawnFloatText(e.x, e.y - 44, `SLAM -${slamDmg}`, '#FFAE4D', 1.12, true);
          e.hp -= slamDmg;
          if (e.hp <= 0) {
            this.damageEnemy(e, 1, 0, 0, false);
            continue;
          }
        }
        const damp = Math.pow(0.0012, dt);
        e.kbX *= damp;
        e.kbY *= damp;
      }

      if (e.state === 'death') {
        e.deathTimer -= dt;
        if (e.deathTimer <= 0) {
          this.enemies.splice(i, 1);
        }
        continue;
      }

      if (e.state === 'spawn') {
        e.stateTimer -= dt;
        if (e.stateTimer <= 0) {
          e.state = 'move';
          e.scaleX = 1.18;
          e.scaleY = 0.85;
          this.spawnDustBurst(e.x, e.y + 8, 5, '#D0C4AE');
        }
        continue;
      }

      const dx = p.x - e.x;
      const dy = p.y - e.y;
      const dist = Math.max(1, Math.hypot(dx, dy));
      const toPlayer = Math.atan2(dy, dx);

      if (e.attackCooldown > 0) e.attackCooldown = Math.max(0, e.attackCooldown - dt);

      if (e.isBoss) {
        this.updateBossAI(e, dt, room, biome, dist, toPlayer);
      } else {
        this.updateStandardEnemyAI(e, dt, room, biome, dist, toPlayer);
      }

      for (let j = i - 1; j >= 0; j--) {
        const o = this.enemies[j];
        if (o.state === 'death') continue;
        const sdx = e.x - o.x;
        const sdy = e.y - o.y;
        const sdist = Math.hypot(sdx, sdy);
        const minD = e.radius + o.radius + 4;
        if (sdist > 0.1 && sdist < minD) {
          const push = (minD - sdist) * 0.35;
          this.moveWithCollision(e, (sdx / sdist) * push, (sdy / sdist) * push, room, false);
        }
      }
    }
  }

  private updateStandardEnemyAI(
    e: EnemyEntity,
    dt: number,
    room: RoomData,
    biome: BiomeDef,
    dist: number,
    toPlayer: number
  ): void {
    const p = this.player!;
    const projMeta = [
      { vfx: 1, col: '#F2BC57', snd: 'bolt' as const },
      { vfx: 2, col: '#FF9A44', snd: 'rivet' as const },
      { vfx: 3, col: '#7AE2F5', snd: 'hydro' as const },
      { vfx: 4, col: '#FFB84D', snd: 'rail' as const },
    ][biome.index] || { vfx: 1, col: '#F2BC57', snd: 'bolt' as const };

    if (e.state === 'move' || e.state === 'idle') {
      e.facingLeft = Math.cos(toPlayer) < 0;
      e.aimAngle = toPlayer;

      if (e.archetype === 'ranged') {
        let mv = 0;
        if (dist > 300) mv = 1;
        else if (dist < 155) mv = -0.85;
        const strafe = Math.sin(this.elapsedRunSec * 2 + e.id) * 0.45;
        const vx = (Math.cos(toPlayer) * mv - Math.sin(toPlayer) * strafe) * e.speed;
        const vy = (Math.sin(toPlayer) * mv + Math.cos(toPlayer) * strafe) * e.speed;
        this.moveWithCollision(e, vx * dt, vy * dt, room, false);
        e.state = Math.hypot(vx, vy) > 10 ? 'move' : 'idle';
        e.tiltAngle = (vx / Math.max(1, e.speed)) * 0.1;

        if (e.attackCooldown <= 0 && dist < 440) {
          e.state = 'telegraph';
          e.stateTimer = 0.56;
          e.aimAngle = toPlayer;
          e.didStrikeInState = false;
        }
      } else if (e.archetype === 'rusher') {
        const vx = Math.cos(toPlayer) * e.speed;
        const vy = Math.sin(toPlayer) * e.speed;
        this.moveWithCollision(e, vx * dt, vy * dt, room, false);
        e.tiltAngle = (vx / Math.max(1, e.speed)) * 0.2;
        e.state = 'move';
        if (e.attackCooldown <= 0 && dist < 245) {
          e.state = 'telegraph';
          e.stateTimer = 0.46;
          e.aimAngle = toPlayer;
          e.chargeDirX = Math.cos(toPlayer);
          e.chargeDirY = Math.sin(toPlayer);
          e.didStrikeInState = false;
        }
      } else {
        const engageDist = e.archetype === 'tank' ? 86 : 74;
        const vx = Math.cos(toPlayer) * e.speed;
        const vy = Math.sin(toPlayer) * e.speed;
        this.moveWithCollision(e, vx * dt, vy * dt, room, false);
        e.tiltAngle = (vx / Math.max(1, e.speed)) * 0.1;
        e.state = 'move';
        if (e.attackCooldown <= 0 && dist < engageDist) {
          e.state = 'telegraph';
          e.stateTimer = e.archetype === 'tank' ? 0.62 : 0.46;
          e.aimAngle = toPlayer;
          e.didStrikeInState = false;
        }
      }
    } else if (e.state === 'telegraph') {
      e.stateTimer -= dt;
      // Expressive coiling anticipation squash!
      e.scaleX = 1.13;
      e.scaleY = 0.88;
      if (e.stateTimer <= 0) {
        e.state = 'attack';
        e.stateTimer = e.archetype === 'rusher' ? 0.34 : 0.24;
        e.scaleX = 1.24;
        e.scaleY = 0.82;
        e.didStrikeInState = false;
      }
    } else if (e.state === 'attack') {
      e.stateTimer -= dt;
      if (e.archetype === 'ranged' && !e.didStrikeInState) {
        e.didStrikeInState = true;
        this.audio.playShoot(projMeta.snd);
        const shots = e.isElite ? 3 : 1;
        for (let s = 0; s < shots; s++) {
          const sp = shots === 1 ? 0 : (s - 1) * 0.22;
          this.spawnProjectile(
            false,
            e.x + Math.cos(e.aimAngle) * 18,
            e.y - 6 + Math.sin(e.aimAngle) * 18,
            e.aimAngle + sp,
            275 + biome.index * 24,
            e.damage,
            120,
            projMeta.vfx,
            projMeta.col,
            0,
            0,
            0
          );
        }
      } else if (e.archetype === 'rusher') {
        const dashSpd = e.speed * 3.1;
        this.moveWithCollision(e, e.chargeDirX * dashSpd * dt, e.chargeDirY * dashSpd * dt, room, false);
        e.tiltAngle = e.chargeDirX * 0.26;
        if (Math.random() < 0.5) this.spawnDustBurst(e.x, e.y + 8, 1, 'rgba(220,200,165,0.6)');
        if (!e.didStrikeInState && Math.hypot(p.x - e.x, p.y - e.y) < e.radius + p.radius + 10) {
          e.didStrikeInState = true;
          this.damagePlayer(e.damage, e.aimAngle);
        }
      } else if (!e.didStrikeInState) {
        e.didStrikeInState = true;
        this.audio.playSwing(0);
        const reach = e.archetype === 'tank' ? 92 : 78;
        this.moveWithCollision(e, Math.cos(e.aimAngle) * 22, Math.sin(e.aimAngle) * 22, room, false);
        if (e.archetype === 'tank') {
          this.spawnShockwave(e.x + Math.cos(e.aimAngle) * 26, e.y + Math.sin(e.aimAngle) * 26, 82, '#F29F38');
          this.addBattleDecal('crack', e.x + Math.cos(e.aimAngle) * 26, e.y + Math.sin(e.aimAngle) * 26, 20, '#221D18', 0.36);
        } else {
          const sl = this.slashes.acquire();
          sl.x = e.x;
          sl.y = e.y - 6;
          sl.angle = e.aimAngle;
          sl.radius = reach * 0.9;
          sl.arcSpan = 1.9;
          sl.clockwise = true;
          sl.colorOuter = '#E85E3B';
          sl.colorInner = '#FFE4A8';
          sl.isRing = false;
          sl.life = 0.16;
          sl.maxLife = 0.16;
        }
        const curDist = Math.hypot(p.x - e.x, p.y - e.y);
        const angDiff = Math.abs(this.normalizeAngle(Math.atan2(p.y - e.y, p.x - e.x) - e.aimAngle));
        if (curDist <= reach + p.radius && (angDiff < 1.05 || curDist < 34)) {
          this.damagePlayer(e.damage, e.aimAngle);
        }
      }

      if (e.stateTimer <= 0) {
        e.state = 'recover';
        e.stateTimer = e.archetype === 'rusher' ? 0.52 : 0.36;
        e.attackCooldown = (e.archetype === 'ranged' ? 1.55 : e.archetype === 'tank' ? 1.7 : 1.2) - biome.index * 0.08;
      }
    } else if (e.state === 'recover') {
      e.stateTimer -= dt;
      if (e.stateTimer <= 0) e.state = 'move';
    }
  }

  private updateBossAI(
    e: EnemyEntity,
    dt: number,
    room: RoomData,
    biome: BiomeDef,
    dist: number,
    toPlayer: number
  ): void {
    const p = this.player!;
    const phaseSpeed = 1 + (e.bossPhase - 1) * 0.18;
    const projMeta = [
      { vfx: 5, col: '#F5BC52', snd: 'bolt' as const },
      { vfx: 2, col: '#FF9138', snd: 'rivet' as const },
      { vfx: 3, col: '#78E2F5', snd: 'hydro' as const },
      { vfx: 4, col: '#FFB446', snd: 'rail' as const },
    ][biome.index] || { vfx: 5, col: '#F5BC52', snd: 'bolt' as const };

    if (e.state === 'move' || e.state === 'idle') {
      e.facingLeft = Math.cos(toPlayer) < 0;
      e.aimAngle = toPlayer;
      const vx = Math.cos(toPlayer) * e.speed * phaseSpeed;
      const vy = Math.sin(toPlayer) * e.speed * phaseSpeed;
      this.moveWithCollision(e, vx * dt, vy * dt, room, false);
      e.tiltAngle = (vx / Math.max(1, e.speed)) * 0.08;

      if (e.attackCooldown <= 0) {
        e.patternIndex = (e.patternIndex + 1) % 3;
        e.state = 'telegraph';
        e.stateTimer = Math.max(0.45, 0.72 - (e.bossPhase - 1) * 0.1);
        e.aimAngle = toPlayer;
        e.chargeDirX = Math.cos(toPlayer);
        e.chargeDirY = Math.sin(toPlayer);
        e.didStrikeInState = false;
        this.audio.playBossTelegraph();
      }
    } else if (e.state === 'telegraph') {
      e.stateTimer -= dt;
      e.scaleX = 1.15;
      e.scaleY = 0.87;
      if (e.patternIndex === 0 && e.stateTimer > 0.25) {
        e.aimAngle = toPlayer;
        e.chargeDirX = Math.cos(toPlayer);
        e.chargeDirY = Math.sin(toPlayer);
      }
      if (e.stateTimer <= 0) {
        e.state = 'attack';
        e.stateTimer = e.patternIndex === 1 ? 0.44 : 0.32;
        e.scaleX = 1.24;
        e.scaleY = 0.82;
        e.didStrikeInState = false;
      }
    } else if (e.state === 'attack') {
      e.stateTimer -= dt;
      if (e.patternIndex === 0) {
        if (!e.didStrikeInState) {
          e.didStrikeInState = true;
          this.audio.playHit(true, true);
          this.triggerShake(0.18, 8);
          this.moveWithCollision(e, Math.cos(e.aimAngle) * 44, Math.sin(e.aimAngle) * 44, room, false);
          this.addBattleDecal('crack', e.x + Math.cos(e.aimAngle) * 42, e.y + Math.sin(e.aimAngle) * 42, 30, '#201B16', 0.45);

          const sl = this.slashes.acquire();
          sl.x = e.x + Math.cos(e.aimAngle) * 20;
          sl.y = e.y - 12 + Math.sin(e.aimAngle) * 20;
          sl.angle = e.aimAngle;
          sl.radius = 126;
          sl.arcSpan = 2.4;
          sl.clockwise = true;
          sl.colorOuter = '#F07536';
          sl.colorInner = '#FFF2BE';
          sl.isRing = false;
          sl.life = 0.24;
          sl.maxLife = 0.24;

          if (dist < 130) this.damagePlayer(e.damage, e.aimAngle);
          const fan = 3 + e.bossPhase * 2;
          for (let k = 0; k < fan; k++) {
            const ang = e.aimAngle + (k - (fan - 1) / 2) * 0.22;
            this.spawnProjectile(false, e.x, e.y - 8, ang, 265 + e.bossPhase * 22, Math.round(e.damage * 0.8), 130, projMeta.vfx, projMeta.col, projMeta.vfx === 5 ? 9 : 0, 0, 0);
          }
        }
      } else if (e.patternIndex === 1) {
        const rushSpd = 390 + e.bossPhase * 45;
        this.moveWithCollision(e, e.chargeDirX * rushSpd * dt, e.chargeDirY * rushSpd * dt, room, false);
        e.tiltAngle = e.chargeDirX * 0.2;
        if (Math.random() < 0.65) this.spawnDustBurst(e.x, e.y + 14, 3, '#D8C7A6');
        if (!e.didStrikeInState && Math.hypot(p.x - e.x, p.y - e.y) < e.radius + p.radius + 14) {
          e.didStrikeInState = true;
          this.damagePlayer(Math.round(e.damage * 1.15), e.aimAngle);
        }
      } else {
        if (!e.didStrikeInState) {
          e.didStrikeInState = true;
          this.audio.playShoot(projMeta.snd);
          this.triggerShake(0.18, 8);
          this.spawnShockwave(e.x, e.y, 155, projMeta.col);
          const count = 8 + e.bossPhase * 4;
          const offset = this.elapsedRunSec * 0.9;
          for (let k = 0; k < count; k++) {
            const ang = offset + (k / count) * Math.PI * 2;
            this.spawnProjectile(
              false,
              e.x,
              e.y - 6,
              ang,
              215 + e.bossPhase * 28,
              Math.round(e.damage * 0.85),
              110,
              k % 2 === 0 ? projMeta.vfx : 5,
              projMeta.col,
              8,
              0,
              0
            );
          }
        }
      }

      if (e.stateTimer <= 0) {
        e.state = 'recover';
        e.stateTimer = Math.max(0.32, 0.62 - (e.bossPhase - 1) * 0.12);
        e.attackCooldown = Math.max(0.85, 1.55 - (e.bossPhase - 1) * 0.28);
      }
    } else if (e.state === 'recover') {
      e.stateTimer -= dt;
      if (e.stateTimer <= 0) e.state = 'move';
    }
  }

  // ============== HAZARDS, PROJECTILES, PICKUPS & ROOM FLOW ==============

  private updateHazards(dt: number, room: RoomData): void {
    void dt;
    const p = this.player!;
    for (const h of room.hazards) {
      const cycle = (this.hazardClock + h.phaseOffset) % h.period;
      const prevActive = h.active;
      h.active = cycle < h.activeDuration;
      h.warning = !h.active && cycle > h.period - 0.85;
      if (h.active && !prevActive) {
        this.audio.playHazard();
        this.spawnDustBurst(h.x + h.size / 2, h.y + h.size / 2, 6, this.floor?.biome.id === 'cistern' ? '#9EEBF5' : '#FFAD5E');
      }
      if (h.active && p.dashTimer <= 0 && p.invulnTimer <= 0) {
        const cx = h.x + h.size / 2;
        const cy = h.y + h.size / 2;
        if (Math.abs(p.x - cx) < h.size * 0.44 && Math.abs(p.y - cy) < h.size * 0.44) {
          this.damagePlayer(12 + this.currentBiomeIndex * 4, Math.atan2(p.y - cy, p.x - cx));
        }
      }
    }
  }

  private spawnProjectile(
    fromPlayer: boolean,
    x: number,
    y: number,
    angle: number,
    speed: number,
    damage: number,
    knockback: number,
    vfxIndex: number,
    trailColor: string,
    spin: number,
    bouncesLeft: number,
    pierceBossBonus: number
  ): void {
    const pr = this.projectiles.acquire();
    pr.fromPlayer = fromPlayer;
    pr.x = x;
    pr.y = y;
    pr.prevX = x;
    pr.prevY = y;
    pr.vx = Math.cos(angle) * speed;
    pr.vy = Math.sin(angle) * speed;
    pr.radius = fromPlayer ? 9 : 8;
    pr.damage = damage;
    pr.knockback = knockback;
    pr.vfxIndex = vfxIndex;
    pr.trailColor = trailColor;
    pr.angle = angle;
    pr.spin = spin;
    pr.life = 2.6;
    pr.bouncesLeft = bouncesLeft;
    pr.pierceBossBonus = pierceBossBonus;
  }

  private updateProjectiles(dt: number, room: RoomData): void {
    const p = this.player!;
    for (const pr of this.projectiles.items) {
      if (!pr.active) continue;
      pr.life -= dt;
      if (pr.life <= 0) {
        pr.active = false;
        continue;
      }

      pr.prevX = pr.x;
      pr.prevY = pr.y;
      const nx = pr.x + pr.vx * dt;
      const ny = pr.y + pr.vy * dt;
      if (pr.spin !== 0) pr.angle += pr.spin * dt;
      else pr.angle = Math.atan2(pr.vy, pr.vx);

      let bounced = false;
      if (nx < PLAY_MIN_X || nx > PLAY_MAX_X) {
        if (pr.bouncesLeft > 0) {
          pr.vx = -pr.vx;
          pr.bouncesLeft--;
          bounced = true;
          this.audio.playShieldBlock();
          this.spawnSparks(pr.x, pr.y, 5, pr.trailColor);
        } else {
          pr.active = false;
          this.spawnSparks(pr.x, pr.y, 5, pr.trailColor);
          continue;
        }
      }
      if (ny < PLAY_MIN_Y || ny > PLAY_MAX_Y) {
        if (pr.bouncesLeft > 0) {
          pr.vy = -pr.vy;
          pr.bouncesLeft--;
          bounced = true;
          this.audio.playShieldBlock();
          this.spawnSparks(pr.x, pr.y, 5, pr.trailColor);
        } else {
          pr.active = false;
          this.spawnSparks(pr.x, pr.y, 5, pr.trailColor);
          continue;
        }
      }
      if (!bounced) {
        pr.x = nx;
        pr.y = ny;
      }

      let hitObs = false;
      for (let i = room.obstacles.length - 1; i >= 0; i--) {
        const o = room.obstacles[i];
        if (!o.blocksProjectiles) continue;
        if (pr.x > o.x && pr.x < o.x + o.w && pr.y > o.y && pr.y < o.y + o.h) {
          if (o.destructible && pr.fromPlayer) {
            o.hp -= pr.damage;
            if (o.hp <= 0) {
              room.obstacles.splice(i, 1);
              this.audio.playCrateBreak();
              this.spawnShards(o.x + o.w / 2, o.y + o.h / 2, 10, '#A06D38');
              this.addBattleDecal('splinter', o.x + o.w / 2, o.y + o.h / 2, 20, '#7D532B', 0.52);
            }
          }
          pr.active = false;
          this.spawnSparks(pr.x, pr.y, 5, pr.trailColor);
          hitObs = true;
          break;
        }
      }
      if (hitObs) continue;

      if (pr.fromPlayer) {
        for (const e of this.enemies) {
          if (e.state === 'death' || e.state === 'spawn') continue;
          if (Math.hypot(e.x - pr.x, e.y - pr.y) < e.radius + pr.radius) {
            const bonus = e.isBoss || e.archetype === 'tank' ? Math.round(pr.damage * (1 + pr.pierceBossBonus)) : pr.damage;
            this.damageEnemy(e, bonus, Math.atan2(pr.vy, pr.vx), pr.knockback, false);
            pr.active = false;
            break;
          }
        }
      } else if (p.alive) {
        const distToP = Math.hypot(p.x - pr.x, p.y - pr.y);
        if (p.dashTimer > 0) {
          // PERFECT EVADE! Dashing cleanly past an enemy bolt grants Counter-Strike buff!
          if (!p.evadeTriggeredThisDash && distToP < p.radius + pr.radius + 16) {
            p.evadeTriggeredThisDash = true;
            p.evadeBonusTimer = 3.0;
            this.hitstopTimer = Math.max(this.hitstopTimer, 0.038);
            this.audio.playShieldBlock();
            this.spawnShockwave(p.x, p.y, 68, '#7CE2FF');
            this.spawnSparks(p.x, p.y - 8, 10, '#C8F2FF');
            this.spawnFloatText(p.x, p.y - 40, 'EVADE!', '#7CE2FF', 1.2, true);
          }
        } else if (distToP < p.radius + pr.radius - 2) {
          this.damagePlayer(pr.damage, Math.atan2(pr.vy, pr.vx));
          pr.active = false;
        }
      }
    }
  }

  private spawnPickup(kind: PickupEntity['kind'], x: number, y: number, value: number): void {
    const ang = Math.random() * Math.PI * 2;
    const spd = kind === 'salvage' ? 68 + Math.random() * 65 : 32;
    this.pickups.push({
      id: this.nextEntityId++,
      kind,
      x,
      y,
      vx: Math.cos(ang) * spd,
      vy: Math.sin(ang) * spd,
      value,
      bobPhase: Math.random() * Math.PI * 2,
      collected: false,
    });
  }

  private spawnNextBiomePortal(): void {
    if (this.pickups.some((pk) => pk.kind === 'portal')) return;
    this.pickups.push({ id: this.nextEntityId++, kind: 'portal', x: ROOM_W / 2, y: ROOM_H / 2, vx: 0, vy: 0, value: 0, bobPhase: 0, collected: false });
  }

  private updatePickups(dt: number, room: RoomData): void {
    const p = this.player!;
    const interactPressed = this.input.consumeInteract();

    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const pk = this.pickups[i];
      pk.bobPhase += dt * 4.2;

      if (Math.hypot(pk.vx, pk.vy) > 2) {
        pk.x = Math.max(PLAY_MIN_X + 16, Math.min(PLAY_MAX_X - 16, pk.x + pk.vx * dt));
        pk.y = Math.max(PLAY_MIN_Y + 16, Math.min(PLAY_MAX_Y - 16, pk.y + pk.vy * dt));
        pk.vx *= Math.pow(0.02, dt);
        pk.vy *= Math.pow(0.02, dt);
      }

      const dist = Math.hypot(p.x - pk.x, p.y - pk.y);

      if (pk.kind === 'salvage' || pk.kind === 'repair' || pk.kind === 'armor') {
        if (dist < p.magnetRadius) {
          const pull = 390 * dt;
          pk.x += ((p.x - pk.x) / Math.max(1, dist)) * pull;
          pk.y += ((p.y - pk.y) / Math.max(1, dist)) * pull;
        }
        if (dist < 28) {
          this.audio.playPickup();
          if (pk.kind === 'salvage') {
            this.runSalvage += pk.value;
            this.spawnFloatText(pk.x, pk.y - 18, `+${pk.value} Salvage`, '#F4C14F', 0.92, false);
            this.spawnSparks(pk.x, pk.y, 4, '#FFE182');
          } else if (pk.kind === 'repair') {
            p.hp = Math.min(p.maxHp, p.hp + pk.value);
            this.spawnFloatText(pk.x, pk.y - 18, `+${pk.value} HP`, '#3EC474', 1.0, false);
            this.spawnSparks(pk.x, pk.y, 5, '#68E296');
          } else if (pk.kind === 'armor') {
            p.armor = Math.min(p.maxArmor, p.armor + pk.value);
            this.spawnFloatText(pk.x, pk.y - 18, `+${pk.value} ARM`, '#63B8F2', 1.0, false);
            this.spawnSparks(pk.x, pk.y, 5, '#8ED6FF');
          }
          this.pickups.splice(i, 1);
        }
      } else if (pk.kind === 'upgrade_pedestal') {
        if (dist < 42 || (dist < 78 && interactPressed)) {
          this.pickups.splice(i, 1);
          this.state = 'modal';
          this.pendingUpgradeSource = room.type === 'armory' ? 'armory' : room.type === 'challenge' ? 'challenge' : 'room';
          this.cb.onUpgradeChoice(this.rollUpgradeChoices(3), this.pendingUpgradeSource);
        }
      } else if (pk.kind === 'workshop_bench') {
        if (dist < 44 || (dist < 82 && interactPressed)) {
          this.pickups.splice(i, 1);
          this.state = 'modal';
          this.cb.onWorkshopOpen(p.hp, p.maxHp);
        }
      } else if (pk.kind === 'portal') {
        if (dist < 40) {
          this.pickups.splice(i, 1);
          if (this.currentBiomeIndex + 1 < BIOME_ORDER.length) {
            this.currentBiomeIndex++;
            this.audio.playDoorOpen();
            this.loadBiomeFloor(this.currentBiomeIndex);
          } else {
            this.save.incrementStat('runsCleared', 1);
            const summary = this.buildRunSummary(true);
            this.save.addSalvage(summary.salvageEarned + 150);
            summary.salvageEarned += 150;
            this.save.save();
            this.state = 'gameover';
            this.cb.onRunEnded(summary);
          }
          return;
        }
      }
    }
  }

  private checkRoomClear(room: RoomData): void {
    if (room.cleared) return;
    const living = this.enemies.filter((e) => e.state !== 'death').length;
    if (living > 0) return;

    if (room.type === 'challenge' && room.currentWave < room.waveCount) {
      room.currentWave++;
      this.spawnRoomWave(this.floor!.biome, 5 + this.currentBiomeIndex, true);
      this.audio.playBossTelegraph();
      this.cb.onToast('Challenge Chamber — Final Wave 2 / 2!');
      return;
    }

    room.cleared = true;
    this.clearFlash = 0.65;
    this.runRoomsCleared++;
    this.save.incrementStat('roomsCleared', 1);
    if (room.type === 'challenge') this.save.incrementStat('challengeRoomsCleared', 1);
    this.audio.playDoorOpen();

    const p = this.player!;
    if (p.roomHeal > 0) {
      p.hp = Math.min(p.maxHp, p.hp + p.roomHeal);
      this.spawnFloatText(p.x, p.y - 36, `+${p.roomHeal} HP`, '#3EC474', 1.0, false);
    }
    if (p.roomArmor > 0) p.armor = Math.min(p.maxArmor, p.armor + p.roomArmor);

    if (room.type === 'boss') {
      this.spawnNextBiomePortal();
      this.cb.onToast(
        this.currentBiomeIndex + 1 < BIOME_ORDER.length
          ? 'Guardian Dismantled! Step into the Citadel Gate to ascend.'
          : 'The Ironbound Sovereign falls! Enter the Vault Gate for Victory!'
      );
    } else if (!room.rewardClaimed) {
      if (room.type === 'challenge') {
        const bonus = Math.round((75 + this.currentBiomeIndex * 30) * p.salvageMult);
        for (let k = 0; k < 5; k++) {
          this.spawnPickup('salvage', ROOM_W / 2, ROOM_H / 2, Math.round(bonus / 5));
        }
      }
      this.pickups.push({ id: this.nextEntityId++, kind: 'upgrade_pedestal', x: ROOM_W / 2, y: ROOM_H / 2, vx: 0, vy: 0, value: 0, bobPhase: 0, collected: false });
      this.spawnShockwave(ROOM_W / 2, ROOM_H / 2, 110, '#F2C15B');
      this.cb.onToast('Chamber Cleared! Install a Tactical Module at the center.');
    }

    this.save.save();
    this.pushHud();
  }

  private checkDoorTransitions(room: RoomData): void {
    if (!room.cleared || !this.player) return;
    const p = this.player;
    const midX = ROOM_W / 2;
    const midY = ROOM_H / 2;

    if (room.doors.north && Math.abs(p.x - midX) < 46 && p.y <= PLAY_MIN_Y + 12) {
      this.enterRoom(room.doors.north, 'south');
    } else if (room.doors.south && Math.abs(p.x - midX) < 46 && p.y >= PLAY_MAX_Y - 12) {
      this.enterRoom(room.doors.south, 'north');
    } else if (room.doors.west && Math.abs(p.y - midY) < 46 && p.x <= PLAY_MIN_X + 12) {
      this.enterRoom(room.doors.west, 'east');
    } else if (room.doors.east && Math.abs(p.y - midY) < 46 && p.x >= PLAY_MAX_X - 12) {
      this.enterRoom(room.doors.east, 'west');
    }
  }

  // ============== COLLISION & RICH VFX SPAWNERS ==============

  private moveWithCollision(
    ent: { x: number; y: number; radius: number },
    dx: number,
    dy: number,
    room: RoomData,
    isDashing: boolean
  ): void {
    const nx = Math.max(PLAY_MIN_X, Math.min(PLAY_MAX_X, ent.x + dx));
    if (!this.pointHitsObstacle(nx, ent.y, ent.radius, room, isDashing)) ent.x = nx;
    const ny = Math.max(PLAY_MIN_Y, Math.min(PLAY_MAX_Y, ent.y + dy));
    if (!this.pointHitsObstacle(ent.x, ny, ent.radius, room, isDashing)) ent.y = ny;
  }

  private pointHitsObstacle(x: number, y: number, r: number, room: RoomData, ignoreLow = false): boolean {
    for (const o of room.obstacles) {
      if (ignoreLow && !o.blocksProjectiles) continue;
      const cx = Math.max(o.x, Math.min(x, o.x + o.w));
      const cy = Math.max(o.y, Math.min(y, o.y + o.h));
      if ((x - cx) * (x - cx) + (y - cy) * (y - cy) < r * r) return true;
    }
    return false;
  }

  private findNearestLivingEnemy(x: number, y: number, maxRange: number): EnemyEntity | null {
    let best: EnemyEntity | null = null;
    let bestDist = maxRange;
    for (const e of this.enemies) {
      if (e.state === 'death' || e.state === 'spawn') continue;
      const d = Math.hypot(e.x - x, e.y - y);
      if (d < bestDist) {
        bestDist = d;
        best = e;
      }
    }
    return best;
  }

  private spawnSparks(x: number, y: number, count: number, color: string): void {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      this.spawnSparkDirectional(x, y, ang, 85 + Math.random() * 220, color);
    }
  }

  private spawnSparkDirectional(x: number, y: number, angle: number, speed: number, color: string): void {
    const pt = this.particles.acquire();
    pt.x = x;
    pt.y = y;
    pt.vx = Math.cos(angle) * speed;
    pt.vy = Math.sin(angle) * speed;
    pt.size = 4 + Math.random() * 4.5;
    pt.color = color;
    pt.life = 0.2 + Math.random() * 0.22;
    pt.maxLife = pt.life;
    pt.gravity = 190;
    pt.shape = 'spark';
    pt.angle = angle;
    pt.spin = 0;
  }

  private spawnShards(x: number, y: number, count: number, color: string): void {
    for (let i = 0; i < count; i++) {
      const pt = this.particles.acquire();
      const ang = Math.random() * Math.PI * 2;
      const spd = 65 + Math.random() * 170;
      pt.x = x;
      pt.y = y;
      pt.vx = Math.cos(ang) * spd;
      pt.vy = Math.sin(ang) * spd - 65;
      pt.size = 4 + Math.random() * 5;
      pt.color = color;
      pt.life = 0.36 + Math.random() * 0.28;
      pt.maxLife = pt.life;
      pt.gravity = 380;
      pt.shape = 'shard';
      pt.angle = Math.random() * Math.PI * 2;
      pt.spin = (Math.random() - 0.5) * 16;
    }
  }

  private spawnImpactGleam(x: number, y: number, size: number, color: string): void {
    const pt = this.particles.acquire();
    pt.x = x;
    pt.y = y;
    pt.vx = 0;
    pt.vy = 0;
    pt.size = size;
    pt.color = color;
    pt.life = 0.13;
    pt.maxLife = 0.13;
    pt.gravity = 0;
    pt.shape = 'gleam';
    pt.angle = Math.random() * Math.PI * 0.25;
    pt.spin = 4;
  }

  private spawnDustBurst(x: number, y: number, count: number, color: string): void {
    for (let i = 0; i < count; i++) {
      const pt = this.particles.acquire();
      const ang = Math.random() * Math.PI * 2;
      const spd = 22 + Math.random() * 78;
      pt.x = x + (Math.random() - 0.5) * 14;
      pt.y = y + (Math.random() - 0.5) * 8;
      pt.vx = Math.cos(ang) * spd;
      pt.vy = Math.sin(ang) * spd - 14;
      pt.size = 6 + Math.random() * 8;
      pt.color = color;
      pt.life = 0.32 + Math.random() * 0.26;
      pt.maxLife = pt.life;
      pt.gravity = -18;
      pt.shape = 'smoke';
      pt.angle = 0;
      pt.spin = 0;
    }
  }

  private spawnShockwave(x: number, y: number, radius: number, color = '#F2C15B'): void {
    const sl = this.slashes.acquire();
    sl.x = x;
    sl.y = y;
    sl.angle = 0;
    sl.radius = radius;
    sl.arcSpan = Math.PI * 2;
    sl.clockwise = true;
    sl.colorOuter = color;
    sl.colorInner = '#FFF9E2';
    sl.isRing = true;
    sl.life = 0.28;
    sl.maxLife = 0.28;
  }

  private spawnFloatText(x: number, y: number, text: string, color: string, scale = 1, isCrit = false): void {
    const ft = this.floatTexts.acquire();
    ft.x = x;
    ft.y = y;
    ft.vx = (Math.random() - 0.5) * 32;
    ft.vy = isCrit ? -68 : -48;
    ft.text = text;
    ft.color = color;
    ft.scale = scale;
    ft.isCrit = isCrit;
    ft.life = isCrit ? 0.82 : 0.65;
    ft.maxLife = ft.life;
  }

  private updateVfx(dt: number): void {
    for (const pt of this.particles.items) {
      if (!pt.active) continue;
      pt.life -= dt;
      if (pt.life <= 0) {
        pt.active = false;
        continue;
      }
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vy += pt.gravity * dt;
      pt.angle += pt.spin * dt;
    }

    for (const sl of this.slashes.items) {
      if (!sl.active) continue;
      sl.life -= dt;
      if (sl.life <= 0) sl.active = false;
    }

    for (const ft of this.floatTexts.items) {
      if (!ft.active) continue;
      ft.life -= dt;
      if (ft.life <= 0) {
        ft.active = false;
        continue;
      }
      ft.x += ft.vx * dt;
      ft.y += ft.vy * dt;
      ft.vy *= 0.92;
    }

    for (let i = this.ghosts.length - 1; i >= 0; i--) {
      this.ghosts[i].life -= dt;
      if (this.ghosts[i].life <= 0) this.ghosts.splice(i, 1);
    }

    for (let i = this.footprints.length - 1; i >= 0; i--) {
      this.footprints[i].life -= dt;
      if (this.footprints[i].life <= 0) this.footprints.splice(i, 1);
    }

    // Living environmental micro-sparks rising from active braziers & beacons!
    const room = this.getCurrentRoom();
    if (room && this.floor && Math.random() < dt * 7) {
      for (const o of room.obstacles) {
        if (o.tileIndex === 6 && Math.random() < 0.35) {
          const cx = o.x + o.w / 2 + (Math.random() - 0.5) * 14;
          const cy = o.y + o.h * 0.28;
          if (this.floor.biome.id === 'cistern') {
            this.spawnSparkDirectional(cx, cy + 8, -Math.PI / 2 + (Math.random() - 0.5), 24, '#A4EFF8');
          } else {
            const pt = this.particles.acquire();
            pt.x = cx;
            pt.y = cy;
            pt.vx = (Math.random() - 0.5) * 18;
            pt.vy = -28 - Math.random() * 24;
            pt.size = 2.4 + Math.random() * 2;
            pt.color = Math.random() < 0.5 ? '#FFCA57' : '#FF8234';
            pt.life = 0.55 + Math.random() * 0.4;
            pt.maxLife = pt.life;
            pt.gravity = -10;
            pt.shape = 'dot';
            pt.angle = 0;
            pt.spin = 0;
          }
        }
      }
    }
  }

  private triggerShake(duration: number, magnitude: number): void {
    if (!this.save.data.settings.screenShake) return;
    this.shakeTime = Math.max(this.shakeTime, duration);
    this.shakeMag = Math.max(this.shakeMag, magnitude);
  }

  private normalizeAngle(a: number): number {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  private getCanvasTransform(): { scale: number; ox: number; oy: number } {
    const scale = Math.min(this.canvas.width / ROOM_W, this.canvas.height / ROOM_H);
    const ox = (this.canvas.width - ROOM_W * scale) * 0.5;
    const oy = (this.canvas.height - ROOM_H * scale) * 0.5;
    return { scale, ox, oy };
  }

  private screenToWorld(sx: number, sy: number): { x: number; y: number } {
    const { scale, ox, oy } = this.getCanvasTransform();
    return {
      x: (sx - ox) / Math.max(0.01, scale) - this.camOffX,
      y: (sy - oy) / Math.max(0.01, scale) - this.camOffY,
    };
  }

  // ============== OVERHAULED AAA 60 FPS RENDERER ==============

  private render(): void {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;

    // Deep architectural framing backdrop behind the citadel room
    const bgGrad = ctx.createRadialGradient(W * 0.5, H * 0.5, Math.min(W, H) * 0.25, W * 0.5, H * 0.5, Math.max(W, H) * 0.75);
    if (this.theme === 'light') {
      bgGrad.addColorStop(0, '#D8CEBC');
      bgGrad.addColorStop(1, '#ABA08C');
    } else {
      bgGrad.addColorStop(0, '#171C24');
      bgGrad.addColorStop(1, '#0A0D12');
    }
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    if (!this.assets.loaded) return;

    // Render live animated Citadel Courtyard Diorama behind the Title Screen!
    if (this.state === 'menu' || !this.floor || !this.player) {
      this.renderMenuDiorama(ctx, W, H);
      return;
    }

    const room = this.getCurrentRoom();
    if (!room) return;

    const { scale, ox, oy } = this.getCanvasTransform();
    let sx = 0;
    let sy = 0;
    if (this.shakeTime > 0) {
      sx = (Math.random() - 0.5) * 2 * this.shakeMag;
      sy = (Math.random() - 0.5) * 2 * this.shakeMag;
    }

    ctx.save();
    ctx.translate(ox + (sx + this.camOffX) * scale, oy + (sy + this.camOffY) * scale);
    ctx.scale(scale, scale);

    // Outer recessed architectural border shadow framing the chamber
    ctx.save();
    ctx.shadowColor = 'rgba(12, 14, 18, 0.55)';
    ctx.shadowBlur = 28;
    ctx.fillStyle = '#181C22';
    ctx.fillRect(-6, -6, ROOM_W + 12, ROOM_H + 12);
    ctx.restore();

    const biome = this.floor.biome;

    // 1. Floor Tiles (15x9 interior) + Cistern water caustics shimmer / Foundry steam wisps
    for (let r = 1; r < ROOM_ROWS - 1; r++) {
      for (let c = 1; c < ROOM_COLS - 1; c++) {
        const tIdx = room.floorPattern[r][c];
        this.assets.drawBiomeTile(ctx, biome.id, tIdx, c * TILE_SIZE, r * TILE_SIZE, TILE_SIZE, TILE_SIZE);
        if (biome.id === 'cistern' && tIdx === 1) {
          const sh = 0.08 + 0.07 * Math.sin(this.worldTime * 3.2 + c * 1.1 + r * 0.9);
          ctx.fillStyle = `rgba(116, 224, 238, ${sh})`;
          ctx.fillRect(c * TILE_SIZE + 8, r * TILE_SIZE + 8, TILE_SIZE - 16, TILE_SIZE - 16);
        }
      }
    }

    // 2. Engraved Architectural Floor Medallion (Centerpiece Landmark per Room Type!)
    this.drawRoomMedallion(ctx, room, biome);

    // 3. Weathering, Persistent Combat Battle Scar Decals & Live Fading Bootprints
    const decals = this.getOrCreateDecals(room.id, biome.id);
    for (const d of decals) this.drawFloorDecal(ctx, d);
    for (const fp of this.footprints) {
      ctx.save();
      ctx.translate(fp.x, fp.y);
      ctx.rotate(fp.angle);
      ctx.globalAlpha = (fp.life / fp.maxLife) * 0.24;
      ctx.fillStyle = biome.id === 'obsidian' ? '#0C0E14' : '#3B3022';
      ctx.beginPath();
      ctx.ellipse(0, 0, 5.2, 2.6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 4. Inner Wall Ambient Occlusion (AO) Drop Shadows (grounds walls in 3D!)
    this.drawWallAmbientOcclusion(ctx);

    // 5. Perimeter Fortress Walls + Architectural Doors
    const midC = Math.floor(ROOM_COLS / 2);
    const midR = Math.floor(ROOM_ROWS / 2);
    for (let r = 0; r < ROOM_ROWS; r++) {
      for (let c = 0; c < ROOM_COLS; c++) {
        const isBorder = r === 0 || r === ROOM_ROWS - 1 || c === 0 || c === ROOM_COLS - 1;
        if (!isBorder) continue;

        const isNorthDoor = r === 0 && c === midC && room.doors.north;
        const isSouthDoor = r === ROOM_ROWS - 1 && c === midC && room.doors.south;
        const isWestDoor = c === 0 && r === midR && room.doors.west;
        const isEastDoor = c === ROOM_COLS - 1 && r === midR && room.doors.east;

        if (isNorthDoor || isSouthDoor || isWestDoor || isEastDoor) {
          this.assets.drawBiomeTile(ctx, biome.id, 0, c * TILE_SIZE, r * TILE_SIZE, TILE_SIZE, TILE_SIZE);
          const targetRoomId = (isNorthDoor || isSouthDoor || isWestDoor || isEastDoor) as string;
          const targetRoom = this.floor.rooms.get(targetRoomId);
          if (!room.cleared) {
            this.assets.drawBiomeTile(ctx, biome.id, 3, c * TILE_SIZE, r * TILE_SIZE, TILE_SIZE, TILE_SIZE);
          } else {
            this.drawOpenDoorway(ctx, c * TILE_SIZE, r * TILE_SIZE, targetRoom?.type === 'boss', isNorthDoor ? 'n' : isSouthDoor ? 's' : isWestDoor ? 'w' : 'e');
          }
        } else {
          this.assets.drawBiomeTile(ctx, biome.id, 2, c * TILE_SIZE, r * TILE_SIZE, TILE_SIZE, TILE_SIZE);
        }
      }
    }

    // 6. Floor Mechanical Hazards
    for (const h of room.hazards) {
      this.assets.drawBiomeTile(ctx, biome.id, 5, h.x, h.y, h.size, h.size);
      if (h.warning) {
        const pulse = 0.5 + 0.5 * Math.sin(this.worldTime * 22);
        ctx.save();
        ctx.strokeStyle = `rgba(248, 178, 48, ${0.55 + pulse * 0.45})`;
        ctx.lineWidth = 3.5;
        ctx.strokeRect(h.x + 2, h.y + 2, h.size - 4, h.size - 4);
        ctx.fillStyle = `rgba(248, 166, 35, ${0.14 + pulse * 0.16})`;
        ctx.fillRect(h.x + 2, h.y + 2, h.size - 4, h.size - 4);
        ctx.restore();
      } else if (h.active) {
        ctx.save();
        const g = ctx.createRadialGradient(h.x + h.size / 2, h.y + h.size / 2, 4, h.x + h.size / 2, h.y + h.size / 2, h.size * 0.65);
        if (biome.id === 'cistern') {
          g.addColorStop(0, 'rgba(218, 252, 255, 0.85)');
          g.addColorStop(1, 'rgba(54, 188, 212, 0.35)');
        } else {
          g.addColorStop(0, 'rgba(255, 226, 130, 0.85)');
          g.addColorStop(1, 'rgba(232, 74, 34, 0.42)');
        }
        ctx.fillStyle = g;
        ctx.fillRect(h.x + 2, h.y + 2, h.size - 4, h.size - 4);
        ctx.strokeStyle = '#FFF5D8';
        ctx.lineWidth = 2.5;
        ctx.strokeRect(h.x + 3, h.y + 3, h.size - 6, h.size - 6);
        ctx.restore();
      }
    }

    // 7. Crisp Enemy Telegraph Danger Zones
    this.drawEnemyTelegraphs(ctx);

    // 8. Depth-sorted Drawables (Obstacles, Pickups, Ghosts, Player, Enemies)
    const drawList: Array<{ sortY: number; draw: () => void }> = [];

    for (const o of room.obstacles) {
      drawList.push({
        sortY: o.y + o.h,
        draw: () => {
          // Soft ambient contact shadow
          ctx.fillStyle = 'rgba(14, 16, 22, 0.34)';
          ctx.beginPath();
          ctx.ellipse(o.x + o.w / 2, o.y + o.h - 2, o.w * 0.52, 10, 0, 0, Math.PI * 2);
          ctx.fill();
          this.assets.drawBiomeTile(ctx, biome.id, o.tileIndex, o.x - 4, o.y - 8, o.w + 8, o.h + 12);
          // Flickering warm light glow on braziers / beacons (tileIndex 6)
          if (o.tileIndex === 6 && biome.id !== 'cistern') {
            this.drawLightHalo(ctx, o.x + o.w / 2, o.y + o.h * 0.35, 76 + Math.sin(this.worldTime * 7 + o.x) * 6, 'rgba(255, 166, 62, 0.24)');
          } else if (o.tileIndex === 6 && biome.id === 'cistern') {
            this.drawLightHalo(ctx, o.x + o.w / 2, o.y + o.h * 0.45, 62 + Math.sin(this.worldTime * 4 + o.x) * 4, 'rgba(92, 212, 224, 0.18)');
          }
        },
      });
    }

    for (const pk of this.pickups) {
      drawList.push({ sortY: pk.y, draw: () => this.drawPickup(ctx, pk) });
    }

    for (const g of this.ghosts) {
      const sheet = this.assets.heroes[this.player.heroId];
      drawList.push({
        sortY: g.y - 1,
        draw: () => {
          ctx.save();
          ctx.globalAlpha = (g.life / g.maxLife) * 0.46;
          this.assets.drawCharacterFrame(ctx, sheet, g.frameIdx, g.x, g.y, 76, g.facingLeft, 1.12, 0.9);
          ctx.restore();
        },
      });
    }

    drawList.push({ sortY: this.player.y, draw: () => this.drawPlayer(ctx, this.player!) });

    for (const e of this.enemies) {
      drawList.push({ sortY: e.y, draw: () => this.drawEnemy(ctx, e) });
    }

    drawList.sort((a, b) => a.sortY - b.sortY);
    for (const item of drawList) item.draw();

    // Aerodynamic translucent Dash Ribbon trailing behind hero!
    if (this.dashRibbonAlpha > 0.02) {
      ctx.save();
      const grad = ctx.createLinearGradient(this.dashRibbonStartX, this.dashRibbonStartY, this.player.x, this.player.y - 14);
      grad.addColorStop(0, 'rgba(246, 212, 128, 0)');
      grad.addColorStop(1, `rgba(246, 218, 142, ${this.dashRibbonAlpha * 0.45})`);
      ctx.strokeStyle = grad;
      ctx.lineWidth = 24 * this.dashRibbonAlpha;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(this.dashRibbonStartX, this.dashRibbonStartY);
      ctx.lineTo(this.player.x, this.player.y - 14);
      ctx.stroke();
      ctx.restore();
    }

    // 9. Procedural Ribbon Slashes, Shockwaves, Projectile Trails & Shaped Particles
    this.drawSlashesAndRings(ctx);
    this.drawProjectilesWithTrails(ctx);
    this.drawParticles(ctx);

    // 10. Atmospheric Lighting Pass (Sunbeams / Biome Motes / Subtle Vignette)
    this.drawAtmosphericOverlay(ctx, biome.id);

    // 11. Floating Combat Numbers (Spring Scale Pop!)
    this.drawFloatingNumbers(ctx);

    // 12. Crisp Engraved Brass Aiming Reticle + 3-Hit Combo Diamond Pips on Desktop
    if (!this.input.touchState.visible && this.state === 'playing') {
      const m = this.input.mouseWorld;
      ctx.save();
      ctx.translate(m.x, m.y);
      ctx.save();
      ctx.rotate(this.worldTime * 0.7);
      ctx.strokeStyle = 'rgba(20, 24, 30, 0.85)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(0, 0, 11, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = this.player.evadeBonusTimer > 0 ? '#7CE2FF' : this.player.comboStep === 2 ? '#FFAA3B' : '#F6C862';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 11, 0, Math.PI * 2);
      ctx.stroke();
      for (let k = 0; k < 4; k++) {
        const a = (k * Math.PI) / 2;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * 7, Math.sin(a) * 7);
        ctx.lineTo(Math.cos(a) * 14, Math.sin(a) * 14);
        ctx.stroke();
      }
      ctx.restore();
      // 3-Hit Combo pips underneath reticle when melee hero is chaining strikes
      if (!HERO_LOADOUTS[this.player.heroId].projectileMode && this.player.comboResetTimer > 0) {
        for (let c = 0; c < 3; c++) {
          const px = (c - 1) * 8;
          const py = 18;
          const lit = c <= this.player.comboStep;
          ctx.fillStyle = lit ? (c === 2 ? '#FFB23B' : '#FFF1BA') : 'rgba(26, 30, 38, 0.55)';
          ctx.strokeStyle = '#15181F';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(px, py - 3);
          ctx.lineTo(px + 3, py);
          ctx.lineTo(px, py + 3);
          ctx.lineTo(px - 3, py);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        }
      }
      ctx.fillStyle = '#FFF3C4';
      ctx.fillRect(-1.5, -1.5, 3, 3);
      ctx.restore();
    }

    // 13. Dramatic Boss Chamber Entrance Banner
    if (this.bossBannerTimer > 0) {
      const fade = Math.min(1, this.bossBannerTimer * 2, (2.4 - this.bossBannerTimer) * 4);
      ctx.save();
      ctx.globalAlpha = Math.max(0, fade);
      const bw = 460;
      const bh = 62;
      const bx = (ROOM_W - bw) / 2;
      const by = ROOM_H - 118;
      ctx.fillStyle = 'rgba(18, 22, 30, 0.9)';
      ctx.fillRect(bx, by, bw, bh);
      ctx.strokeStyle = '#E0A43E';
      ctx.lineWidth = 2;
      ctx.strokeRect(bx, by, bw, bh);
      ctx.fillStyle = '#F8D482';
      ctx.font = "900 22px 'Cinzel', Georgia, serif";
      ctx.textAlign = 'center';
      ctx.fillText(this.bossBannerTitle, ROOM_W / 2, by + 29);
      ctx.fillStyle = '#CFC6B4';
      ctx.font = "700 12px 'Plus Jakarta Sans', system-ui, sans-serif";
      ctx.fillText(this.bossBannerSub.toUpperCase(), ROOM_W / 2, by + 49);
      ctx.restore();
    }

    // Low-HP subtle crimson corner alert pulse (< 28% HP)
    if (this.player.alive && this.player.hp / Math.max(1, this.player.maxHp) < 0.28) {
      const lowPulse = 0.14 + 0.1 * Math.sin(this.worldTime * 6.5);
      const lg = ctx.createRadialGradient(ROOM_W / 2, ROOM_H / 2, ROOM_H * 0.36, ROOM_W / 2, ROOM_H / 2, ROOM_W * 0.62);
      lg.addColorStop(0, 'rgba(195, 36, 28, 0)');
      lg.addColorStop(1, `rgba(195, 36, 28, ${lowPulse})`);
      ctx.fillStyle = lg;
      ctx.fillRect(0, 0, ROOM_W, ROOM_H);
    }

    // Sleek On-Canvas Combo Chain Badge (3x+ Hits)
    if (this.comboChain >= 3 && this.state === 'playing') {
      ctx.save();
      const pop = Math.min(1.15, 0.92 + (this.comboChainTimer / 3.5) * 0.18);
      ctx.translate(ROOM_W - 88, ROOM_H - 36);
      ctx.scale(pop, pop);
      ctx.fillStyle = 'rgba(20, 24, 32, 0.88)';
      ctx.strokeStyle = this.comboChain >= 8 ? '#FF9F38' : '#E8B64C';
      ctx.lineWidth = 2;
      ctx.fillRect(-62, -17, 124, 34);
      ctx.strokeRect(-62, -17, 124, 34);
      ctx.fillStyle = this.comboChain >= 8 ? '#FFC966' : '#F8ECD0';
      ctx.font = "900 15px 'Cinzel', Georgia, serif";
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${this.comboChain}× CHAIN`, 0, 0);
      ctx.restore();
    }

    // Room enter transition & tactile damage / clear edge pulses
    if (this.roomTransitionAlpha > 0.01) {
      ctx.fillStyle = `rgba(18, 20, 26, ${this.roomTransitionAlpha * 0.48})`;
      ctx.fillRect(0, 0, ROOM_W, ROOM_H);
    }
    if (this.damageVignette > 0.01) {
      const dg = ctx.createRadialGradient(ROOM_W / 2, ROOM_H / 2, ROOM_H * 0.35, ROOM_W / 2, ROOM_H / 2, ROOM_W * 0.6);
      dg.addColorStop(0, 'rgba(210, 48, 36, 0)');
      dg.addColorStop(1, `rgba(210, 48, 36, ${this.damageVignette * 0.45})`);
      ctx.fillStyle = dg;
      ctx.fillRect(0, 0, ROOM_W, ROOM_H);
    }
    if (this.clearFlash > 0.01) {
      const cg = ctx.createRadialGradient(ROOM_W / 2, ROOM_H / 2, ROOM_H * 0.4, ROOM_W / 2, ROOM_H / 2, ROOM_W * 0.62);
      cg.addColorStop(0, 'rgba(244, 198, 92, 0)');
      cg.addColorStop(1, `rgba(244, 198, 92, ${this.clearFlash * 0.28})`);
      ctx.fillStyle = cg;
      ctx.fillRect(0, 0, ROOM_W, ROOM_H);
    }

    ctx.restore();

    // Mobile Touch Virtual Joystick visual
    if (this.input.touchState.visible && this.input.touchState.joyActive && this.state === 'playing') {
      const rect = this.canvas.getBoundingClientRect();
      const rx = this.canvas.width / Math.max(1, rect.width);
      const ry = this.canvas.height / Math.max(1, rect.height);
      const oxj = this.input.touchState.joyOriginX * rx;
      const oyj = this.input.touchState.joyOriginY * ry;
      const cxj = this.input.touchState.joyCurrentX * rx;
      const cyj = this.input.touchState.joyCurrentY * ry;

      ctx.save();
      ctx.fillStyle = 'rgba(20, 24, 30, 0.38)';
      ctx.strokeStyle = 'rgba(236, 186, 82, 0.9)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(oxj, oyj, 52 * rx, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = 'rgba(236, 186, 82, 0.92)';
      ctx.beginPath();
      ctx.arc(cxj, cyj, 21 * rx, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private renderMenuDiorama(ctx: CanvasRenderingContext2D, W: number, H: number): void {
    // Full-bleed live animated citadel backdrop behind Title Screen!
    const scale = Math.max(W / ROOM_W, H / ROOM_H);
    const ox = (W - ROOM_W * scale) * 0.5;
    const oy = (H - ROOM_H * scale) * 0.5;
    const biomeId = this.menuPreviewBiome;

    ctx.save();
    ctx.translate(ox, oy);
    ctx.scale(scale, scale);

    for (let r = 0; r < ROOM_ROWS; r++) {
      for (let c = 0; c < ROOM_COLS; c++) {
        const isBorder = r === 0 || r === ROOM_ROWS - 1 || c === 0 || c === ROOM_COLS - 1;
        const tile = isBorder ? 2 : (r + c) % 2;
        this.assets.drawBiomeTile(ctx, biomeId, tile, c * TILE_SIZE, r * TILE_SIZE, TILE_SIZE, TILE_SIZE);
      }
    }

    // Center archway, flickering braziers & live breathing Hero standing guard!
    this.assets.drawBiomeTile(ctx, biomeId, 3, 7 * TILE_SIZE, 0, TILE_SIZE, TILE_SIZE);
    for (const [cx, cy] of [[2.5, 2.4], [12.5, 2.4], [2.5, 6.6], [12.5, 6.6]]) {
      this.assets.drawBiomeTile(ctx, biomeId, 6, cx * TILE_SIZE - 26, cy * TILE_SIZE - 26, 52, 52);
      this.drawLightHalo(ctx, cx * TILE_SIZE, cy * TILE_SIZE - 6, 82 + Math.sin(this.worldTime * 6 + cx) * 8, 'rgba(255, 174, 68, 0.28)');
    }
    const menuSheet = this.assets.heroes[this.menuPreviewHero];
    if (menuSheet) {
      const mFrame = Math.floor(this.worldTime * 2.1) % 2;
      this.assets.drawCharacterFrame(ctx, menuSheet, mFrame, ROOM_W * 0.5, ROOM_H * 0.54, 84, false, 1, 1 + Math.sin(this.worldTime * 3.8) * 0.025);
    }

    this.drawWallAmbientOcclusion(ctx);
    this.drawAtmosphericOverlay(ctx, biomeId);
    ctx.restore();

    // Soft atmospheric readability veil matched to Light / Dark theme
    ctx.fillStyle = this.theme === 'light' ? 'rgba(244, 237, 224, 0.72)' : 'rgba(13, 17, 23, 0.74)';
    ctx.fillRect(0, 0, W, H);
  }

  private drawRoomMedallion(ctx: CanvasRenderingContext2D, room: RoomData, biome: BiomeDef): void {
    const cx = ROOM_W / 2;
    const cy = ROOM_H / 2;
    ctx.save();
    ctx.translate(cx, cy);
    const radius = room.type === 'boss' ? 132 : room.type === 'start' ? 96 : 78;
    const accent =
      room.type === 'boss' ? 'rgba(208, 68, 48, 0.34)' : room.type === 'workshop' ? 'rgba(62, 168, 102, 0.3)' : 'rgba(204, 152, 58, 0.32)';

    ctx.strokeStyle = accent;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.stroke();

    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, radius - 12, 0, Math.PI * 2);
    ctx.stroke();

    // Crisp architectural compass ticks (pure geometry)
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * (radius - 18), Math.sin(a) * (radius - 18));
      ctx.lineTo(Math.cos(a) * (radius + 4), Math.sin(a) * (radius + 4));
      ctx.stroke();
    }

    // Subtle slowly rotating floor gear outline in Foundry / Boss chambers
    if (biome.id === 'foundry' || room.type === 'boss') {
      ctx.rotate(this.worldTime * 0.25);
      ctx.strokeStyle = 'rgba(26, 30, 38, 0.16)';
      ctx.lineWidth = 4;
      ctx.setLineDash([12, 10]);
      ctx.beginPath();
      ctx.arc(0, 0, radius * 0.56, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawFloorDecal(ctx: CanvasRenderingContext2D, d: FloorDecal): void {
    ctx.save();
    ctx.translate(d.x, d.y);
    ctx.rotate(d.angle);
    ctx.globalAlpha = d.alpha;

    if (d.kind === 'scorch' || d.kind === 'oil' || d.kind === 'moss') {
      const g = ctx.createRadialGradient(0, 0, 2, 0, 0, d.radius);
      g.addColorStop(0, d.color);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(0, 0, d.radius, d.radius * 0.72, 0, 0, Math.PI * 2);
      ctx.fill();
    } else if (d.kind === 'crack') {
      ctx.strokeStyle = d.color;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-d.radius * 0.6, -2);
      ctx.lineTo(-2, 3);
      ctx.lineTo(d.radius * 0.65, -4);
      ctx.moveTo(-2, 3);
      ctx.lineTo(4, d.radius * 0.45);
      ctx.stroke();
    } else if (d.kind === 'splinter') {
      ctx.fillStyle = d.color;
      for (let k = 0; k < 4; k++) {
        ctx.save();
        ctx.rotate(k * 1.4);
        ctx.fillRect(-d.radius * 0.4, -2, d.radius * 0.7, 3);
        ctx.restore();
      }
    } else if (d.kind === 'scrap') {
      ctx.strokeStyle = d.color;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(0, 0, d.radius * 0.45, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#2B3038';
      ctx.fillRect(-5, 4, 10, 4);
    }
    ctx.restore();
  }

  private drawWallAmbientOcclusion(ctx: CanvasRenderingContext2D): void {
    const innerX = TILE_SIZE;
    const innerY = TILE_SIZE;
    const innerW = ROOM_W - TILE_SIZE * 2;
    const innerH = ROOM_H - TILE_SIZE * 2;

    // Top wall cast shadow (strongest because light comes from top-left!)
    const topG = ctx.createLinearGradient(0, innerY, 0, innerY + 34);
    topG.addColorStop(0, 'rgba(14, 16, 22, 0.42)');
    topG.addColorStop(1, 'rgba(14, 16, 22, 0)');
    ctx.fillStyle = topG;
    ctx.fillRect(innerX, innerY, innerW, 34);

    // Left wall AO
    const leftG = ctx.createLinearGradient(innerX, 0, innerX + 26, 0);
    leftG.addColorStop(0, 'rgba(14, 16, 22, 0.3)');
    leftG.addColorStop(1, 'rgba(14, 16, 22, 0)');
    ctx.fillStyle = leftG;
    ctx.fillRect(innerX, innerY, 26, innerH);

    // Right wall AO
    const rightG = ctx.createLinearGradient(innerX + innerW, 0, innerX + innerW - 22, 0);
    rightG.addColorStop(0, 'rgba(14, 16, 22, 0.24)');
    rightG.addColorStop(1, 'rgba(14, 16, 22, 0)');
    ctx.fillStyle = rightG;
    ctx.fillRect(innerX + innerW - 22, innerY, 22, innerH);

    // Bottom edge subtle lip shadow
    const botG = ctx.createLinearGradient(0, innerY + innerH, 0, innerY + innerH - 22);
    botG.addColorStop(0, 'rgba(14, 16, 22, 0.26)');
    botG.addColorStop(1, 'rgba(14, 16, 22, 0)');
    ctx.fillStyle = botG;
    ctx.fillRect(innerX, innerY + innerH - 22, innerW, 22);
  }

  private drawOpenDoorway(ctx: CanvasRenderingContext2D, x: number, y: number, isBossDoor: boolean, dir: 'n' | 's' | 'e' | 'w'): void {
    const cx = x + TILE_SIZE / 2;
    const cy = y + TILE_SIZE / 2;
    const pulse = 0.55 + 0.45 * Math.sin(this.worldTime * 4.5);

    this.drawLightHalo(ctx, cx, cy, 46 + pulse * 8, isBossDoor ? 'rgba(226, 72, 54, 0.32)' : 'rgba(242, 193, 91, 0.3)');

    ctx.save();
    ctx.fillStyle = isBossDoor ? `rgba(216, 62, 46, ${0.28 + pulse * 0.2})` : `rgba(234, 182, 66, ${0.24 + pulse * 0.18})`;
    ctx.fillRect(x + 8, y + 8, TILE_SIZE - 16, TILE_SIZE - 16);
    ctx.strokeStyle = isBossDoor ? '#EF5E4B' : '#F4C662';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(x + 9, y + 9, TILE_SIZE - 18, TILE_SIZE - 18);

    // Animated directional chevron bouncing subtly toward exit
    const bob = Math.sin(this.worldTime * 6) * 3;
    const bx = dir === 'e' ? bob : dir === 'w' ? -bob : 0;
    const by = dir === 's' ? bob : dir === 'n' ? -bob : 0;
    ctx.translate(cx + bx, cy + by);
    const rot = dir === 'n' ? -Math.PI / 2 : dir === 's' ? Math.PI / 2 : dir === 'w' ? Math.PI : 0;
    ctx.rotate(rot);
    ctx.fillStyle = '#FFF7DF';
    ctx.beginPath();
    ctx.moveTo(10, 0);
    ctx.lineTo(-6, -9);
    ctx.lineTo(-3, 0);
    ctx.lineTo(-6, 9);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  private drawLightHalo(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, color: string): void {
    ctx.save();
    const g = ctx.createRadialGradient(x, y, 2, x, y, radius);
    g.addColorStop(0, color);
    g.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawEnemyTelegraphs(ctx: CanvasRenderingContext2D): void {
    for (const e of this.enemies) {
      if (e.state === 'spawn') {
        ctx.save();
        const prog = 1 - Math.min(1, e.stateTimer / 0.55);
        ctx.strokeStyle = e.isBoss ? '#EF5A45' : '#F4C662';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(e.x, e.y, e.radius * (2.0 - prog * 1.0), 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      } else if (e.state === 'telegraph') {
        const pulse = 0.5 + 0.5 * Math.sin(this.worldTime * 28);
        ctx.save();
        ctx.fillStyle = `rgba(232, 68, 48, ${0.18 + pulse * 0.14})`;
        ctx.strokeStyle = `rgba(255, 206, 92, ${0.75 + pulse * 0.25})`;
        ctx.lineWidth = 2.5;
        if (e.archetype === 'ranged' && !e.isBoss) {
          ctx.setLineDash([10, 6]);
          ctx.beginPath();
          ctx.moveTo(e.x, e.y - 6);
          ctx.lineTo(e.x + Math.cos(e.aimAngle) * 350, e.y - 6 + Math.sin(e.aimAngle) * 350);
          ctx.stroke();
        } else if (e.archetype === 'rusher' || (e.isBoss && e.patternIndex === 1)) {
          ctx.translate(e.x, e.y);
          ctx.rotate(e.aimAngle);
          const len = e.isBoss ? 245 : 185;
          const w = e.radius * 1.45;
          ctx.fillRect(0, -w / 2, len, w);
          ctx.strokeRect(0, -w / 2, len, w);
        } else {
          const rad = e.isBoss ? 128 : e.archetype === 'tank' ? 92 : 78;
          ctx.beginPath();
          ctx.moveTo(e.x, e.y);
          ctx.arc(e.x, e.y, rad, e.aimAngle - 0.85, e.aimAngle + 0.85);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        }
        ctx.restore();
      }
    }
  }

  private drawSlashesAndRings(ctx: CanvasRenderingContext2D): void {
    for (const sl of this.slashes.items) {
      if (!sl.active) continue;
      const ratio = sl.life / sl.maxLife;
      const inv = 1 - ratio;
      ctx.save();
      ctx.translate(sl.x, sl.y);

      if (sl.isRing) {
        const curR = sl.radius * (0.32 + inv * 0.78);
        ctx.globalAlpha = ratio;
        ctx.strokeStyle = sl.colorOuter;
        ctx.lineWidth = Math.max(2, 12 * ratio);
        ctx.beginPath();
        ctx.arc(0, 0, curR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = sl.colorInner;
        ctx.lineWidth = Math.max(1, 4.5 * ratio);
        ctx.beginPath();
        ctx.arc(0, 0, curR * 0.94, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        // Tapered high-craft curved blade ribbon crescent!
        ctx.rotate(sl.angle);
        if (!sl.clockwise) ctx.scale(1, -1);
        const startA = -sl.arcSpan * 0.5 + inv * 0.35;
        const endA = sl.arcSpan * 0.5;
        ctx.globalAlpha = Math.min(1, ratio * 1.4);

        // Outer glowing sweep
        ctx.strokeStyle = sl.colorOuter;
        ctx.lineCap = 'round';
        ctx.lineWidth = Math.max(3, 24 * ratio);
        ctx.beginPath();
        ctx.arc(0, 0, sl.radius, startA, endA);
        ctx.stroke();

        // Crisp white-hot razor core
        ctx.strokeStyle = sl.colorInner;
        ctx.lineWidth = Math.max(1.5, 9 * ratio);
        ctx.beginPath();
        ctx.arc(0, 0, sl.radius * 1.03, startA + 0.12, endA);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  private drawProjectilesWithTrails(ctx: CanvasRenderingContext2D): void {
    for (const pr of this.projectiles.items) {
      if (!pr.active) continue;
      // Glowing aerodynamic motion trail ribbon!
      ctx.save();
      const tailLen = 22;
      const spd = Math.max(1, Math.hypot(pr.vx, pr.vy));
      const tx = pr.x - (pr.vx / spd) * tailLen;
      const ty = pr.y - (pr.vy / spd) * tailLen;
      const grad = ctx.createLinearGradient(tx, ty, pr.x, pr.y);
      grad.addColorStop(0, 'rgba(255,255,255,0)');
      grad.addColorStop(1, pr.trailColor);
      ctx.strokeStyle = grad;
      ctx.lineCap = 'round';
      ctx.lineWidth = pr.fromPlayer ? 7 : 6;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(pr.x, pr.y);
      ctx.stroke();
      ctx.restore();

      this.assets.drawVfx(ctx, pr.vfxIndex, pr.x, pr.y, pr.fromPlayer ? 29 : 27, pr.angle, 1);
    }
  }

  private drawParticles(ctx: CanvasRenderingContext2D): void {
    for (const pt of this.particles.items) {
      if (!pt.active) continue;
      const alpha = Math.max(0, pt.life / pt.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(pt.x, pt.y);

      if (pt.shape === 'spark') {
        const ang = Math.atan2(pt.vy, pt.vx);
        ctx.rotate(ang);
        ctx.fillStyle = pt.color;
        ctx.fillRect(-pt.size * 1.4, -pt.size * 0.28, pt.size * 2.8, pt.size * 0.56);
      } else if (pt.shape === 'shard') {
        ctx.rotate(pt.angle);
        ctx.fillStyle = pt.color;
        ctx.strokeStyle = '#181C22';
        ctx.lineWidth = 1.2;
        ctx.fillRect(-pt.size * 0.6, -pt.size * 0.35, pt.size * 1.2, pt.size * 0.7);
        ctx.strokeRect(-pt.size * 0.6, -pt.size * 0.35, pt.size * 1.2, pt.size * 0.7);
      } else if (pt.shape === 'smoke') {
        ctx.fillStyle = pt.color;
        ctx.beginPath();
        ctx.arc(0, 0, pt.size * (0.6 + (1 - alpha) * 0.7), 0, Math.PI * 2);
        ctx.fill();
      } else if (pt.shape === 'gleam') {
        // Razor-sharp 4-point mechanical contact impact star!
        ctx.rotate(pt.angle);
        const s = pt.size * (0.5 + alpha * 0.8);
        ctx.fillStyle = pt.color;
        ctx.beginPath();
        ctx.moveTo(0, -s);
        ctx.lineTo(s * 0.22, -s * 0.22);
        ctx.lineTo(s, 0);
        ctx.lineTo(s * 0.22, s * 0.22);
        ctx.lineTo(0, s);
        ctx.lineTo(-s * 0.22, s * 0.22);
        ctx.lineTo(-s, 0);
        ctx.lineTo(-s * 0.22, -s * 0.22);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.fillStyle = pt.color;
        ctx.beginPath();
        ctx.arc(0, 0, pt.size * alpha, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  private drawAtmosphericOverlay(ctx: CanvasRenderingContext2D, biomeId: BiomeId): void {
    // Diagonal sunlit shafts in Sandstone Courtyard
    if (biomeId === 'sandstone') {
      ctx.save();
      const beam = ctx.createLinearGradient(120, 0, 480, ROOM_H);
      beam.addColorStop(0, 'rgba(255, 232, 168, 0.13)');
      beam.addColorStop(1, 'rgba(255, 232, 168, 0)');
      ctx.fillStyle = beam;
      ctx.beginPath();
      ctx.moveTo(140, 0);
      ctx.lineTo(310, 0);
      ctx.lineTo(540, ROOM_H);
      ctx.lineTo(370, ROOM_H);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // Drifting ambient biome motes (dust, forge embers, cavern mist, obsidian sparks)
    ctx.save();
    for (const m of this.ambientMotes) {
      const flicker = 0.6 + 0.4 * Math.sin(m.phase * 1.8);
      ctx.globalAlpha = m.alpha * flicker;
      if (biomeId === 'foundry') ctx.fillStyle = '#FF9F42';
      else if (biomeId === 'cistern') ctx.fillStyle = '#A6EBF2';
      else if (biomeId === 'obsidian') ctx.fillStyle = '#FFB648';
      else ctx.fillStyle = '#FFF2C8';
      ctx.beginPath();
      ctx.arc(m.x, m.y, m.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawFloatingNumbers(ctx: CanvasRenderingContext2D): void {
    for (const ft of this.floatTexts.items) {
      if (!ft.active) continue;
      const t = 1 - ft.life / ft.maxLife;
      const pop = t < 0.16 ? 0.75 + (t / 0.16) * 0.5 : 1.25 - Math.min(0.25, (t - 0.16) * 0.5);
      const alpha = Math.min(1, (ft.life / ft.maxLife) * 1.6);
      ctx.save();
      ctx.globalAlpha = alpha;
      const px = Math.round(16 * ft.scale * pop);
      ctx.font = `900 ${px}px 'Cinzel', Georgia, serif`;
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#15181F';
      ctx.strokeText(ft.text, ft.x, ft.y);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, ft.x, ft.y);
      ctx.restore();
    }
  }

  private drawPlayer(ctx: CanvasRenderingContext2D, p: PlayerEntity): void {
    const sheet = this.assets.heroes[p.heroId];
    if (!sheet) return;

    // Dynamic ground contact shadow shrinking slightly on hop
    const shadowScale = Math.max(0.76, 1 - p.hopZ * 0.025);
    ctx.fillStyle = 'rgba(14, 16, 22, 0.4)';
    ctx.beginPath();
    ctx.ellipse(p.x, p.y + 8, 21 * shadowScale, 9 * shadowScale, 0, 0, Math.PI * 2);
    ctx.fill();

    // Diegetic Underfoot Brass Dash Recharge Arc (only while cooling down!)
    const def = HERO_LOADOUTS[p.heroId];
    const dashCd = Math.max(0.01, def.dashCooldown * p.dashCooldownMult);
    if (p.dashCooldown > 0.02 && p.alive) {
      const ratio = Math.max(0, Math.min(1, 1 - p.dashCooldown / dashCd));
      ctx.save();
      ctx.strokeStyle = 'rgba(20, 24, 30, 0.5)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(p.x, p.y + 8, 25, Math.PI * 0.15, Math.PI * 0.85);
      ctx.stroke();
      ctx.strokeStyle = '#F6C862';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(p.x, p.y + 8, 25, Math.PI * 0.15, Math.PI * (0.15 + 0.7 * ratio));
      ctx.stroke();
      ctx.restore();
    }

    // Golden-Cyan Counter-Ready Ring after Perfect Evade!
    if (p.evadeBonusTimer > 0 && p.alive) {
      ctx.save();
      ctx.strokeStyle = '#7CE2FF';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.ellipse(p.x, p.y + 8, 26, 12, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    if (p.invulnTimer > 0 && p.dashTimer <= 0) {
      ctx.save();
      ctx.strokeStyle = 'rgba(130, 218, 255, 0.82)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(p.x, p.y - 16, 29, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Sleek diegetic brass directional aim pointer orbiting subtly around hero's front
    if (p.alive && this.state === 'playing') {
      ctx.save();
      const px = p.x + Math.cos(p.aimAngle) * 32;
      const py = p.y - 6 + Math.sin(p.aimAngle) * 24;
      ctx.translate(px, py);
      ctx.rotate(p.aimAngle);
      ctx.fillStyle = p.evadeBonusTimer > 0 ? '#7CE2FF' : 'rgba(246, 200, 98, 0.85)';
      ctx.strokeStyle = '#15181F';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(7, 0);
      ctx.lineTo(-4, -4.5);
      ctx.lineTo(-2, 0);
      ctx.lineTo(-4, 4.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // 14-Frame True Ground-Pinned Elliptical Animation Mapping:
    // [0..1] idle, [2..9] 8-frame anatomically correct alternating run cycle, [10] dash, [11] attack, [12] hurt, [13] death
    let frame = 0;
    let breathY = 1;
    if (!p.alive) frame = 13;
    else if (p.animState === 'hurt') frame = 12;
    else if (p.animState === 'dash') frame = 10;
    else if (p.animState === 'attack') frame = 11;
    else if (p.animState === 'move') {
      const cyclePos = ((p.strideDist % 50) + 50) % 50;
      frame = 2 + Math.min(7, Math.floor((cyclePos / 50) * 8));
    } else {
      frame = Math.floor(p.animTimer * 2.2) % 2 === 0 ? 0 : 1;
      breathY = 1 + Math.sin(p.animTimer * 4.2) * 0.025;
    }

    this.assets.drawCharacterFrame(
      ctx,
      sheet,
      frame,
      p.x,
      p.y + 6 - p.hopZ,
      78,
      p.facingLeft,
      p.scaleX,
      p.scaleY * breathY,
      p.hurtTimer > 0.12,
      p.tiltAngle
    );
  }

  private drawEnemy(ctx: CanvasRenderingContext2D, e: EnemyEntity): void {
    const sheet = e.isBoss
      ? this.assets.bosses[e.spriteKey as keyof AssetLoader['bosses']]
      : this.assets.enemies[e.spriteKey];
    if (!sheet) return;

    const hoverZ =
      e.state !== 'death' && e.archetype === 'rusher' && !e.isBoss
        ? 5 + Math.sin(e.animPhase) * 4.5
        : e.state === 'move'
          ? Math.abs(Math.sin(e.animPhase)) * 3.8
          : 0;

    // Ground contact shadow
    ctx.fillStyle = 'rgba(14, 16, 22, 0.36)';
    ctx.beginPath();
    ctx.ellipse(e.x, e.y + 8, e.radius * 1.18, e.radius * 0.46, 0, 0, Math.PI * 2);
    ctx.fill();

    if (e.isElite && e.state !== 'death') {
      ctx.save();
      ctx.strokeStyle = '#F6C862';
      ctx.lineWidth = 3;
      ctx.setLineDash([7, 5]);
      ctx.beginPath();
      ctx.ellipse(e.x, e.y + 8, e.radius * 1.4, e.radius * 0.68, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Subtle jitter shake during late telegraph so attacks feel alive!
    const jitterX = e.state === 'telegraph' && e.stateTimer < 0.22 ? (Math.random() - 0.5) * 4.5 : 0;

    let frame = 0;
    if (e.state === 'death') frame = 5;
    else if (e.hurtFlash > 0.05) frame = 4;
    else if (e.state === 'telegraph') frame = 2;
    else if (e.state === 'attack') frame = 3;
    else if (e.state === 'move') frame = Math.floor(e.animPhase * 0.9) % 2;

    const alpha = e.state === 'spawn' ? 0.55 : e.state === 'death' ? Math.max(0.2, e.deathTimer / 0.8) : 1;
    ctx.save();
    ctx.globalAlpha = alpha;
    this.assets.drawCharacterFrame(
      ctx,
      sheet,
      frame,
      e.x + jitterX,
      e.y + 6 - hoverZ,
      e.drawSize,
      e.facingLeft,
      e.scaleX,
      e.scaleY,
      e.hurtFlash > 0,
      e.tiltAngle
    );
    ctx.restore();

    // Crisp beveled HP bar above damaged standard enemies
    if (!e.isBoss && e.state !== 'death' && e.hp < e.maxHp) {
      const bw = e.isElite ? 52 : 42;
      const bh = 6;
      const bx = e.x - bw / 2;
      const by = e.y - e.drawSize + 2 - hoverZ;
      ctx.fillStyle = '#15181F';
      ctx.fillRect(bx - 1.5, by - 1.5, bw + 3, bh + 3);
      ctx.fillStyle = e.isElite ? '#F2B84B' : '#E04B3B';
      ctx.fillRect(bx, by, bw * Math.max(0, e.hp / e.maxHp), bh);
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.fillRect(bx, by, bw * Math.max(0, e.hp / e.maxHp), 2);
    }
  }

  private drawPickup(ctx: CanvasRenderingContext2D, pk: PickupEntity): void {
    const bob = Math.sin(pk.bobPhase) * 4.5;

    if (pk.kind === 'upgrade_pedestal' || pk.kind === 'workshop_bench' || pk.kind === 'portal') {
      const ringCol = pk.kind === 'portal' ? '#58D6E0' : pk.kind === 'workshop_bench' ? '#4EC97C' : '#F4C662';
      this.drawLightHalo(ctx, pk.x, pk.y, 64, pk.kind === 'portal' ? 'rgba(88, 214, 224, 0.28)' : 'rgba(244, 198, 98, 0.26)');

      ctx.save();
      ctx.fillStyle = 'rgba(18, 22, 28, 0.5)';
      ctx.beginPath();
      ctx.ellipse(pk.x, pk.y + 12, 32, 15, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = ringCol;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(pk.x, pk.y + 10, 34 + Math.sin(pk.bobPhase) * 3, 17, 0, 0, Math.PI * 2);
      ctx.stroke();

      const iconIdx = pk.kind === 'portal' ? 15 : pk.kind === 'workshop_bench' ? 13 : 12;
      this.assets.drawVfx(ctx, iconIdx, pk.x, pk.y - 8 + bob, 46);

      const label =
        pk.kind === 'portal' ? 'ASCEND GATE' : pk.kind === 'workshop_bench' ? 'WORKSHOP BENCH' : 'TACTICAL MODULE';
      ctx.font = "800 12px 'Cinzel', Georgia, serif";
      ctx.textAlign = 'center';
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = '#15181F';
      ctx.strokeText(label, pk.x, pk.y - 38 + bob);
      ctx.fillStyle = ringCol;
      ctx.fillText(label, pk.x, pk.y - 38 + bob);
      ctx.restore();
      return;
    }

    const vfxIdx = pk.kind === 'salvage' ? 12 : pk.kind === 'repair' ? 13 : 14;
    this.drawLightHalo(ctx, pk.x, pk.y, 24, pk.kind === 'salvage' ? 'rgba(244, 198, 98, 0.22)' : 'rgba(110, 224, 160, 0.2)');
    ctx.fillStyle = 'rgba(18, 22, 28, 0.28)';
    ctx.beginPath();
    ctx.ellipse(pk.x, pk.y + 8, 12, 5, 0, 0, Math.PI * 2);
    ctx.fill();
    this.assets.drawVfx(ctx, vfxIdx, pk.x, pk.y - 2 + bob, 28);
  }

  public pushHud(): void {
    const p = this.player;
    const room = this.getCurrentRoom();
    if (!p || !this.floor || !room) return;

    const boss = this.enemies.find((e) => e.isBoss && e.state !== 'death');
    const def = HERO_LOADOUTS[p.heroId];
    const dashCd = Math.max(0.01, def.dashCooldown * p.dashCooldownMult);
    const clearedRooms = Array.from(this.floor.rooms.values()).filter((r) => r.cleared).length;

    let interactPrompt: string | null = null;
    for (const pk of this.pickups) {
      if (
        (pk.kind === 'upgrade_pedestal' || pk.kind === 'workshop_bench' || pk.kind === 'portal') &&
        Math.hypot(p.x - pk.x, p.y - pk.y) < 92
      ) {
        interactPrompt =
          pk.kind === 'portal'
            ? 'Enter Citadel Gate to Ascend'
            : pk.kind === 'workshop_bench'
              ? 'Press E or Step Onto Workshop Bench'
              : 'Step Onto Tactical Module Pedestal';
      }
    }

    this.cb.onHudUpdate({
      hp: Math.ceil(p.hp),
      maxHp: p.maxHp,
      armor: Math.ceil(p.armor),
      maxArmor: p.maxArmor,
      dashReadyRatio: Math.max(0, Math.min(1, 1 - p.dashCooldown / dashCd)),
      comboStep: p.comboStep,
      biomeIndex: this.currentBiomeIndex,
      biomeName: this.floor.biome.name,
      roomType: room.type.toUpperCase(),
      roomsClearedInFloor: clearedRooms,
      totalRoomsInFloor: this.floor.rooms.size,
      runSalvage: Math.round(this.runSalvage),
      enemiesRemaining: this.enemies.filter((e) => e.state !== 'death').length,
      bossActive: Boolean(boss),
      bossName: boss ? boss.name : '',
      bossTitle: this.floor.biome.bossTitle,
      bossHp: boss ? Math.ceil(boss.hp) : 0,
      bossMaxHp: boss ? boss.maxHp : 1,
      bossPhase: boss ? boss.bossPhase : 1,
      upgradeCount: Object.values(this.installedUpgrades).reduce((a, b) => a + b, 0),
      canInteractPrompt: interactPrompt,
      floor: this.floor,
    });
  }
}
