import type {
  BiomeDef,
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
  EnemyEntity,
  FloatingText,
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
  biomeIndex: number;
  biomeName: string;
  roomType: string;
  roomsClearedInFloor: number;
  totalRoomsInFloor: number;
  runSalvage: number;
  enemiesRemaining: number;
  bossActive: boolean;
  bossName: string;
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

const WALL_PAD = TILE_SIZE; // 64px outer wall ring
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

  // Camera & Juice
  private shakeTime = 0;
  private shakeMag = 0;
  private hitstopTimer = 0;
  private roomTransitionAlpha = 0;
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
  public installedUpgrades: Record<string, number> = {};

  // Run counters
  private runSalvage = 0;
  private runRoomsCleared = 0;
  private runEnemiesDefeated = 0;
  private runBossesDefeated = 0;
  private hazardClock = 0;
  private pendingUpgradeSource: 'room' | 'armory' | 'challenge' = 'room';

  // Object Pools (Zero GC spikes)
  private projectiles = new ObjectPool<ProjectileEntity>(
    () => ({
      active: false,
      fromPlayer: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      radius: 8,
      damage: 10,
      knockback: 80,
      vfxIndex: 0,
      angle: 0,
      spin: 0,
      life: 0,
      bouncesLeft: 0,
      pierceBossBonus: 0,
    }),
    120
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
      vfxIndex: -1,
      angle: 0,
      spin: 0,
    }),
    180
  );

  private slashes = new ObjectPool<SlashEffect>(
    () => ({
      active: false,
      x: 0,
      y: 0,
      angle: 0,
      size: 72,
      vfxIndex: 8,
      life: 0,
      maxLife: 0.16,
    }),
    24
  );

  private floatTexts = new ObjectPool<FloatingText>(
    () => ({
      active: false,
      x: 0,
      y: 0,
      vy: -42,
      text: '',
      color: '#fff',
      scale: 1,
      life: 0,
      maxLife: 0.65,
    }),
    48
  );

  // Main RAF loop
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

  public startNewRun(heroId: HeroId, startBiomeIdx = 0): void {
    this.currentBiomeIndex = Math.max(0, Math.min(BIOME_ORDER.length - 1, startBiomeIdx));
    this.installedUpgrades = {};
    this.runSalvage = 0;
    this.runRoomsCleared = 0;
    this.runEnemiesDefeated = 0;
    this.runBossesDefeated = 0;
    this.elapsedRunSec = 0;
    this.hazardClock = 0;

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
      critChance: 0.08,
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
      magnetRadius: 92,
      dashCooldownMult: dashCdMult,
      revivedOnce: false,
      alive: true,
    };
  }

  private loadBiomeFloor(biomeIdx: number): void {
    const biomeId = BIOME_ORDER[biomeIdx];
    const biome = BIOMES[biomeId];
    this.floor = generateFloor(biome);
    this.audio.setBiomeAmbient(biomeId);
    this.save.incrementStat('highestBiome', biomeIdx + 1);
    this.save.save();

    if (this.player) {
      this.player.x = ROOM_W / 2;
      this.player.y = ROOM_H / 2 + 12;
      // Refresh armor plating between biomes
      this.player.armor = Math.min(this.player.maxArmor, this.player.armor + 15);
    }
    this.enterRoom(this.floor.startId, null);
    this.cb.onToast(`Entered Biome ${biomeIdx + 1}: ${biome.name}`);
  }

  private enterRoom(roomId: string, enteredFrom: Direction | null): void {
    if (!this.floor || !this.player) return;
    const room = this.floor.rooms.get(roomId);
    if (!room) return;

    this.floor.currentRoomId = roomId;
    room.visited = true;
    this.enemies = [];
    this.pickups = [];
    this.ghosts = [];
    this.projectiles.clear();
    this.particles.clear();
    this.slashes.clear();
    this.roomTransitionAlpha = 0.72;

    // Position player safely inside entering doorway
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

    // Special room stations
    if (room.type === 'armory' && !room.rewardClaimed) {
      this.pickups.push({
        id: this.nextEntityId++,
        kind: 'upgrade_pedestal',
        x: ROOM_W / 2,
        y: ROOM_H / 2,
        vx: 0,
        vy: 0,
        value: 0,
        bobPhase: 0,
        collected: false,
      });
    } else if (room.type === 'workshop' && !room.workshopUsed) {
      this.pickups.push({
        id: this.nextEntityId++,
        kind: 'workshop_bench',
        x: ROOM_W / 2,
        y: ROOM_H / 2,
        vx: 0,
        vy: 0,
        value: 0,
        bobPhase: 0,
        collected: false,
      });
    } else if (room.type === 'boss' && room.cleared) {
      this.spawnNextBiomePortal();
    }

    // Spawn encounters for uncleared combat / challenge / boss rooms
    if (!room.cleared) {
      this.audio.playDoorOpen();
      if (room.type === 'boss') {
        this.spawnBoss(this.floor.biome);
        this.cb.onToast(`BOSS: ${this.floor.biome.bossName} — ${this.floor.biome.bossTitle}`);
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
        state: 'spawn',
        stateTimer: 0.48 + Math.random() * 0.2,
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
      drawSize: 146,
      hp,
      maxHp: hp,
      speed: 112 + biome.index * 10,
      damage: Math.round(20 + biome.index * 6),
      facingLeft: spawnX > px,
      aimAngle: 0,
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
  }

  public getCurrentRoom(): RoomData | null {
    if (!this.floor) return null;
    return this.floor.rooms.get(this.floor.currentRoomId) || null;
  }

  // ============== UPGRADES, WORKSHOP & REVIVE HOOKS ==============

  public rollUpgradeChoices(count = 3): UpgradeDef[] {
    const eligible = TACTICAL_UPGRADES.filter(
      (u) => (this.installedUpgrades[u.id] || 0) < u.maxStacks
    );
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
      case 'serrated_edge':
        p.baseDamage *= 1.22;
        break;
      case 'pneumatic_trigger':
        p.attackRateMult *= 1.19;
        break;
      case 'hydraulic_hammer':
        p.knockbackMult += 0.45;
        p.baseDamage *= 1.12;
        break;
      case 'dart_pod':
        p.extraDarts += 1;
        break;
      case 'thermal_coil':
        p.critChance = Math.min(0.85, p.critChance + 0.2);
        break;
      case 'piercing_rivets':
        p.bossTankBonus += 0.32;
        break;
      case 'ricochet_bearings':
        p.ricochetBounces += 1;
        break;
      case 'riveted_bulkhead':
        p.maxHp += 30;
        p.hp = Math.min(p.maxHp, p.hp + 30);
        break;
      case 'reactive_plates':
        p.maxArmor += 25;
        p.armor = Math.min(p.maxArmor, p.armor + 25);
        p.roomArmor += 10;
        break;
      case 'kinetic_deflector':
        p.deflectProjectiles = true;
        break;
      case 'shock_frame':
        p.damageReduction = Math.min(0.55, p.damageReduction + 0.15);
        break;
      case 'field_servo':
        p.roomHeal += 14;
        break;
      case 'spring_boots':
        p.moveSpeed *= 1.14;
        break;
      case 'compressed_dash':
        p.dashCooldownMult *= 0.78;
        break;
      case 'dash_wake':
        p.dashWakeLevel += 1;
        break;
      case 'overdrive_vent':
        p.overdriveLevel += 1;
        break;
      case 'salvage_magnet':
        p.salvageMult += 0.3;
        p.magnetRadius += 75;
        break;
      case 'gyro_stabilizer':
        p.rangeMult += 0.18;
        break;
    }

    const room = this.getCurrentRoom();
    if (room) room.rewardClaimed = true;
    this.audio.playPickup();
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
      this.spawnFloatText(this.player.x, this.player.y - 36, `+${heal} HP / +25 ARMOR`, '#2E9E5B', 1.15);
    } else {
      this.player.baseDamage *= 1.15;
      this.player.critChance = Math.min(0.85, this.player.critChance + 0.08);
      this.spawnFloatText(this.player.x, this.player.y - 36, '+15% ALLOY STRIKE', '#D98A32', 1.15);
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
    this.projectiles.clear();
    // Push enemies cleanly back so revive is 100% fair
    for (const e of this.enemies) {
      if (e.state === 'death') continue;
      const dx = e.x - this.player.x;
      const dy = e.y - this.player.y;
      const dist = Math.max(1, Math.hypot(dx, dy));
      if (dist < 190) {
        e.kbX += (dx / dist) * 420;
        e.kbY += (dy / dist) * 420;
      }
    }
    this.spawnShockwave(this.player.x, this.player.y, 130);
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
    this.audio.updateAmbient(dt);
    this.input.tick(dt);

    if (this.state === 'playing' && this.input.consumePause()) {
      this.cb.onTogglePause();
      return;
    }

    if (this.roomTransitionAlpha > 0) {
      this.roomTransitionAlpha = Math.max(0, this.roomTransitionAlpha - dt * 2.8);
    }

    if (this.state !== 'playing' || !this.player || !this.floor) return;

    // Hitstop freeze frame for juicy combat impact!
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

    this.hudSyncTimer -= dt;
    if (this.hudSyncTimer <= 0) {
      this.hudSyncTimer = 0.08;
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

    const move = this.input.getMoveVector();

    // Determine aim angle (mouse cursor on desktop; smart nearest-enemy lock or movement vector on touch!)
    if (this.input.touchState.visible && this.input.usingTouch) {
      const target = this.findNearestLivingEnemy(p.x, p.y, 440);
      if (target) {
        p.aimAngle = Math.atan2(target.y - p.y, target.x - p.x);
      } else if (Math.hypot(move.x, move.y) > 0.1) {
        p.aimAngle = Math.atan2(move.y, move.x);
      }
    } else {
      // Convert screen coordinates inside canvas letterbox transform to world coordinates
      const m = this.screenToWorld(this.input.mouseScreen.x, this.input.mouseScreen.y);
      this.input.mouseWorld = m;
      p.aimAngle = Math.atan2(m.y - p.y, m.x - p.x);
    }

    // Trigger Dash (i-frames!)
    if (this.input.consumeDash() && p.dashCooldown <= 0 && p.dashTimer <= 0) {
      const dx = Math.hypot(move.x, move.y) > 0.1 ? move.x : Math.cos(p.aimAngle);
      const dy = Math.hypot(move.x, move.y) > 0.1 ? move.y : Math.sin(p.aimAngle);
      const len = Math.max(0.001, Math.hypot(dx, dy));
      p.dashDirX = dx / len;
      p.dashDirY = dy / len;
      p.dashTimer = 0.19;
      p.invulnTimer = Math.max(p.invulnTimer, 0.25);
      p.dashCooldown = def.dashCooldown * p.dashCooldownMult;
      if (p.overdriveLevel > 0) {
        p.overdriveTimer = 2.2 + (p.overdriveLevel - 1) * 0.8;
      }
      this.save.incrementStat('dashesPerformed', 1);
      this.audio.playDash();
      this.spawnDustBurst(p.x, p.y + 8, 7, '#D8D2C5');

      // Pneumatic Dash Wake shockwave upgrade
      if (p.dashWakeLevel > 0) {
        const wakeRad = 110 + p.dashWakeLevel * 22;
        this.spawnShockwave(p.x, p.y, wakeRad);
        const wakeDmg = Math.round(p.baseDamage * (0.75 + p.dashWakeLevel * 0.4));
        for (const e of this.enemies) {
          if (e.state === 'death' || e.state === 'spawn') continue;
          const dist = Math.hypot(e.x - p.x, e.y - p.y);
          if (dist <= wakeRad + e.radius) {
            this.damageEnemy(e, wakeDmg, Math.atan2(e.y - p.y, e.x - p.x), 260, false);
          }
        }
      }
    }

    // Movement integration
    if (p.dashTimer > 0) {
      p.dashTimer -= dt;
      p.vx = p.dashDirX * def.dashSpeed;
      p.vy = p.dashDirY * def.dashSpeed;
      p.animState = 'dash';
      p.facingLeft = p.dashDirX < -0.05 ? true : p.dashDirX > 0.05 ? false : p.facingLeft;

      // Spawn crisp afterimage ghost
      if (Math.random() < 0.65) {
        this.ghosts.push({
          x: p.x,
          y: p.y,
          frameIdx: 4,
          facingLeft: p.facingLeft,
          life: 0.16,
          maxLife: 0.16,
        });
      }
    } else {
      p.vx = move.x * p.moveSpeed;
      p.vy = move.y * p.moveSpeed;
      const moving = Math.hypot(move.x, move.y) > 0.1;

      if (p.hurtTimer > 0) {
        p.animState = 'hurt';
      } else if (p.attackAnimTimer > 0) {
        p.animState = 'attack';
      } else if (moving) {
        p.animState = 'move';
        p.stepTimer -= dt;
        if (p.stepTimer <= 0) {
          p.stepTimer = 0.27;
          this.audio.playStep();
          this.spawnDustBurst(p.x, p.y + 12, 2, 'rgba(180,170,150,0.55)');
        }
      } else {
        p.animState = 'idle';
      }

      // Face toward aim angle when attacking, or toward aim generally
      p.facingLeft = Math.cos(p.aimAngle) < 0;
    }

    // Move & slide cleanly against walls & obstacles
    this.moveWithCollision(p, p.vx * dt, p.vy * dt, room, p.dashTimer > 0);

    // Primary Attack
    if (this.input.isAttackHeld() && p.attackCooldown <= 0 && p.dashTimer <= 0) {
      this.performPlayerAttack(p, def, room);
    }
  }

  private performPlayerAttack(p: PlayerEntity, def: (typeof HERO_LOADOUTS)[HeroId], room: RoomData): void {
    const overdriveBonus = p.overdriveTimer > 0 ? 1.35 : 1.0;
    p.attackCooldown = def.attackCooldown / (p.attackRateMult * overdriveBonus);
    p.attackAnimTimer = Math.min(0.22, p.attackCooldown * 0.9);
    p.animState = 'attack';
    p.facingLeft = Math.cos(p.aimAngle) < 0;

    // Subtle forward combat momentum step
    const lunge = def.projectileMode ? -4 : 10;
    this.moveWithCollision(p, Math.cos(p.aimAngle) * lunge, Math.sin(p.aimAngle) * lunge, room, false);

    const isCrit = Math.random() < p.critChance;
    const dmg = Math.round(p.baseDamage * (isCrit ? 1.65 : 1.0));

    if (def.projectileMode) {
      // Engineer: High-velocity kinetic steel lance dart(s)
      this.audio.playShoot();
      const totalDarts = 1 + p.extraDarts;
      for (let i = 0; i < totalDarts; i++) {
        const spread = totalDarts === 1 ? 0 : (i - (totalDarts - 1) / 2) * 0.14;
        this.spawnProjectile(
          true,
          p.x + Math.cos(p.aimAngle) * 20,
          p.y - 4 + Math.sin(p.aimAngle) * 20,
          p.aimAngle + spread,
          560 * p.rangeMult,
          dmg,
          140 * p.knockbackMult,
          0,
          0,
          p.ricochetBounces,
          p.bossTankBonus
        );
      }
      this.triggerShake(0.06, 2.5);
    } else {
      // Melee Cleave Arc (Vanguard / Strider / Bastion)
      this.audio.playSwing();
      const reach = def.attackRange * p.rangeMult;
      const halfArc = def.attackArc * 0.52;

      // Crisp slash arc visual sprite
      const sl = this.slashes.acquire();
      sl.x = p.x + Math.cos(p.aimAngle) * (reach * 0.44);
      sl.y = p.y - 6 + Math.sin(p.aimAngle) * (reach * 0.44);
      sl.angle = p.aimAngle;
      sl.size = reach * 1.12;
      sl.vfxIndex = isCrit || p.heroId === 'bastion' ? 9 : 8;
      sl.life = 0.15;
      sl.maxLife = 0.15;

      // Hit enemies inside cone
      let hitCount = 0;
      for (const e of this.enemies) {
        if (e.state === 'death' || e.state === 'spawn') continue;
        const dx = e.x - p.x;
        const dy = e.y - p.y;
        const dist = Math.hypot(dx, dy);
        if (dist <= reach + e.radius) {
          const angDiff = Math.abs(this.normalizeAngle(Math.atan2(dy, dx) - p.aimAngle));
          if (angDiff <= halfArc || dist < 32) {
            const kb = (p.heroId === 'bastion' ? 320 : 210) * p.knockbackMult;
            const bonusDmg = e.isBoss || e.archetype === 'tank' ? Math.round(dmg * (1 + p.bossTankBonus)) : dmg;
            this.damageEnemy(e, bonusDmg, Math.atan2(dy, dx), kb, isCrit);
            hitCount++;
          }
        }
      }

      // Hit destructible crates / barrels in melee cone
      for (let i = room.obstacles.length - 1; i >= 0; i--) {
        const o = room.obstacles[i];
        if (!o.destructible) continue;
        const cx = o.x + o.w / 2;
        const cy = o.y + o.h / 2;
        if (Math.hypot(cx - p.x, cy - p.y) <= reach + 24) {
          o.hp -= dmg;
          this.spawnSparks(cx, cy, 5, '#D49B42');
          if (o.hp <= 0) {
            room.obstacles.splice(i, 1);
            this.audio.playEnemyDie();
            this.spawnDustBurst(cx, cy, 8, '#A67B4B');
            if (Math.random() < 0.45) {
              this.spawnPickup('salvage', cx, cy, Math.round(8 * p.salvageMult));
            } else if (Math.random() < 0.25) {
              this.spawnPickup('repair', cx, cy, 18);
            }
          }
        }
      }

      // Kinetic Blade Deflector: slice incoming enemy projectiles!
      if (p.deflectProjectiles) {
        for (const pr of this.projectiles.items) {
          if (!pr.active || pr.fromPlayer) continue;
          const dist = Math.hypot(pr.x - p.x, pr.y - p.y);
          if (dist <= reach + 14) {
            pr.active = false;
            this.audio.playShieldBlock();
            this.spawnSparks(pr.x, pr.y, 6, '#8EE0FC');
          }
        }
      }

      // Auxiliary Dart Pod upgrade also fires bolts on melee swing!
      if (p.extraDarts > 0) {
        for (let i = 0; i < p.extraDarts; i++) {
          const spread = p.extraDarts === 1 ? 0 : (i - (p.extraDarts - 1) / 2) * 0.2;
          this.spawnProjectile(
            true,
            p.x + Math.cos(p.aimAngle) * 18,
            p.y - 4 + Math.sin(p.aimAngle) * 18,
            p.aimAngle + spread,
            490,
            Math.round(dmg * 0.65),
            90,
            0,
            0,
            p.ricochetBounces,
            p.bossTankBonus
          );
        }
      }

      if (hitCount > 0) {
        this.hitstopTimer = Math.max(this.hitstopTimer, isCrit ? 0.055 : 0.032);
        this.triggerShake(0.09, isCrit || p.heroId === 'bastion' ? 6 : 3.5);
      }
    }
  }

  private damageEnemy(e: EnemyEntity, rawDmg: number, hitAngle: number, kbForce: number, isCrit: boolean): void {
    // Shield Tank frontal damage mitigation (unless Engineer piercing or flanked!)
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
    e.hurtFlash = 0.13;
    const kbScale = e.isBoss ? 0.12 : e.archetype === 'tank' ? 0.35 : 1.0;
    e.kbX += Math.cos(hitAngle) * kbForce * kbScale;
    e.kbY += Math.sin(hitAngle) * kbForce * kbScale;

    if (blocked) {
      this.audio.playShieldBlock();
      this.spawnSparks(e.x, e.y - 10, 5, '#9BD7F5');
    } else {
      this.audio.playHit(isCrit || e.isBoss);
      this.spawnSparks(e.x, e.y - 12, isCrit ? 10 : 6, isCrit ? '#FFE07D' : '#F6B856');
    }

    this.spawnFloatText(
      e.x + (Math.random() - 0.5) * 18,
      e.y - e.drawSize * 0.55,
      isCrit ? `${dmg}!` : `${dmg}`,
      isCrit ? '#FFD24D' : blocked ? '#8EC5E8' : '#FFFFFF',
      isCrit ? 1.25 : 0.95
    );

    if (e.hp <= 0) {
      e.hp = 0;
      e.state = 'death';
      e.deathTimer = e.isBoss ? 1.4 : 0.75;
      this.hitstopTimer = Math.max(this.hitstopTimer, e.isBoss ? 0.12 : 0.048);
      this.triggerShake(e.isBoss ? 0.35 : 0.12, e.isBoss ? 12 : 5);
      this.audio.playEnemyDie();
      this.spawnDustBurst(e.x, e.y, e.isBoss ? 24 : 10, '#C4B69C');
      this.spawnSparks(e.x, e.y - 10, e.isBoss ? 22 : 9, '#F5BC52');

      this.runEnemiesDefeated++;
      this.save.incrementStat('enemiesDefeated', 1);

      const p = this.player!;
      if (e.isBoss) {
        this.runBossesDefeated++;
        this.save.incrementStat('bossesDefeated', 1);
        const bossSalvage = Math.round((85 + this.currentBiomeIndex * 45) * p.salvageMult);
        for (let i = 0; i < 6; i++) {
          this.spawnPickup('salvage', e.x, e.y, Math.round(bossSalvage / 6));
        }
        this.spawnPickup('repair', e.x - 28, e.y + 12, 45);
        this.spawnPickup('armor', e.x + 28, e.y + 12, 30);
      } else {
        const dropVal = Math.round((e.isElite ? 26 : 10 + this.currentBiomeIndex * 3) * p.salvageMult);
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
      // Check Boss multi-phase escalation (Phase 2 at 66%, Phase 3 at 33%)
      const ratio = e.hp / e.maxHp;
      const newPhase = ratio <= 0.34 ? 3 : ratio <= 0.67 ? 2 : 1;
      if (newPhase > e.bossPhase) {
        e.bossPhase = newPhase;
        this.audio.playBossTelegraph();
        this.triggerShake(0.28, 9);
        this.spawnShockwave(e.x, e.y, 160);
        this.cb.onToast(`${e.name} — PHASE ${newPhase} OVERDRIVE!`);
        // Emit dramatic radial gear ring on phase transition
        const shots = 8 + newPhase * 2;
        for (let i = 0; i < shots; i++) {
          const ang = (i / shots) * Math.PI * 2;
          this.spawnProjectile(false, e.x, e.y, ang, 235 + newPhase * 25, e.damage, 140, 5, 8, 0, 0);
        }
      }
    }
  }

  private damagePlayer(rawDmg: number, hitAngle: number): void {
    const p = this.player;
    if (!p || !p.alive || p.invulnTimer > 0) return;

    const dmg = Math.max(3, Math.round(rawDmg * (1 - p.damageReduction)));
    p.invulnTimer = 0.62;
    p.hurtTimer = 0.22;
    this.audio.playHurt();
    this.triggerShake(0.16, 7);
    this.hitstopTimer = Math.max(this.hitstopTimer, 0.04);

    // Barrier armor absorbs first
    let remaining = dmg;
    if (p.armor > 0) {
      const absorbed = Math.min(p.armor, remaining);
      p.armor -= absorbed;
      remaining -= absorbed;
    }
    p.hp = Math.max(0, p.hp - remaining);

    // Slight knockback
    const room = this.getCurrentRoom();
    if (room) {
      this.moveWithCollision(p, Math.cos(hitAngle) * 26, Math.sin(hitAngle) * 26, room, false);
    }
    this.spawnFloatText(p.x, p.y - 34, `-${dmg}`, '#E24C3B', 1.15);
    this.spawnSparks(p.x, p.y - 8, 8, '#E24C3B');

    if (p.hp <= 0) {
      p.alive = false;
      p.animState = 'death';
      this.audio.playEnemyDie();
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

  // ============== ENEMY & 4 MULTI-PHASE BOSS AI ==============

  private updateEnemies(dt: number, room: RoomData): void {
    const p = this.player!;
    const biome = this.floor!.biome;

    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (e.hurtFlash > 0) e.hurtFlash = Math.max(0, e.hurtFlash - dt);

      // Decay knockback smoothly
      if (Math.hypot(e.kbX, e.kbY) > 4) {
        this.moveWithCollision(e, e.kbX * dt, e.kbY * dt, room, false);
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

      // Soft separation between enemies so hordes never stack into one blob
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

    if (e.state === 'move' || e.state === 'idle') {
      e.facingLeft = Math.cos(toPlayer) < 0;
      e.aimAngle = toPlayer;

      if (e.archetype === 'ranged') {
        // Maintain tactical distance 190..310px
        let mv = 0;
        if (dist > 300) mv = 1;
        else if (dist < 155) mv = -0.85;
        // Strafe subtly
        const strafe = Math.sin(this.elapsedRunSec * 2 + e.id) * 0.45;
        const vx = (Math.cos(toPlayer) * mv - Math.sin(toPlayer) * strafe) * e.speed;
        const vy = (Math.sin(toPlayer) * mv + Math.cos(toPlayer) * strafe) * e.speed;
        this.moveWithCollision(e, vx * dt, vy * dt, room, false);
        e.state = Math.hypot(vx, vy) > 10 ? 'move' : 'idle';

        if (e.attackCooldown <= 0 && dist < 440) {
          e.state = 'telegraph';
          e.stateTimer = 0.56;
          e.aimAngle = toPlayer;
          e.didStrikeInState = false;
        }
      } else if (e.archetype === 'rusher') {
        this.moveWithCollision(e, Math.cos(toPlayer) * e.speed * dt, Math.sin(toPlayer) * e.speed * dt, room, false);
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
        // Melee & Tank advance to engage
        const engageDist = e.archetype === 'tank' ? 86 : 74;
        this.moveWithCollision(e, Math.cos(toPlayer) * e.speed * dt, Math.sin(toPlayer) * e.speed * dt, room, false);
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
      if (e.stateTimer <= 0) {
        e.state = 'attack';
        e.stateTimer = e.archetype === 'rusher' ? 0.34 : 0.24;
        e.didStrikeInState = false;
      }
    } else if (e.state === 'attack') {
      e.stateTimer -= dt;
      if (e.archetype === 'ranged' && !e.didStrikeInState) {
        e.didStrikeInState = true;
        this.audio.playShoot();
        const projVfx = [1, 2, 3, 4][biome.index] ?? 1;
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
            projVfx,
            0,
            0,
            0
          );
        }
      } else if (e.archetype === 'rusher') {
        // High-speed dash ram along locked telegraph direction
        const dashSpd = e.speed * 3.1;
        this.moveWithCollision(e, e.chargeDirX * dashSpd * dt, e.chargeDirY * dashSpd * dt, room, false);
        if (!e.didStrikeInState && Math.hypot(p.x - e.x, p.y - e.y) < e.radius + p.radius + 10) {
          e.didStrikeInState = true;
          this.damagePlayer(e.damage, e.aimAngle);
        }
      } else if (!e.didStrikeInState) {
        // Melee cleave or Tank heavy bash
        e.didStrikeInState = true;
        this.audio.playSwing();
        const reach = e.archetype === 'tank' ? 92 : 78;
        this.moveWithCollision(e, Math.cos(e.aimAngle) * 20, Math.sin(e.aimAngle) * 20, room, false);
        if (e.archetype === 'tank') {
          this.spawnShockwave(e.x + Math.cos(e.aimAngle) * 26, e.y + Math.sin(e.aimAngle) * 26, 72);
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
      if (e.stateTimer <= 0) {
        e.state = 'move';
      }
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

    if (e.state === 'move' || e.state === 'idle') {
      e.facingLeft = Math.cos(toPlayer) < 0;
      e.aimAngle = toPlayer;
      this.moveWithCollision(
        e,
        Math.cos(toPlayer) * e.speed * phaseSpeed * dt,
        Math.sin(toPlayer) * e.speed * phaseSpeed * dt,
        room,
        false
      );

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
      if (e.patternIndex === 0) {
        // Track slightly during early telegraph for cleave/volley
        if (e.stateTimer > 0.25) {
          e.aimAngle = toPlayer;
          e.chargeDirX = Math.cos(toPlayer);
          e.chargeDirY = Math.sin(toPlayer);
        }
      }
      if (e.stateTimer <= 0) {
        e.state = 'attack';
        e.stateTimer = e.patternIndex === 1 ? 0.44 : 0.32;
        e.didStrikeInState = false;
      }
    } else if (e.state === 'attack') {
      e.stateTimer -= dt;
      const projVfx = [5, 2, 3, 4][biome.index] ?? 5;

      if (e.patternIndex === 0) {
        // Pattern 0: Sweeping Melee Lunge + Directional Fan Barrage
        if (!e.didStrikeInState) {
          e.didStrikeInState = true;
          this.audio.playHit(true);
          this.triggerShake(0.14, 6);
          this.moveWithCollision(e, Math.cos(e.aimAngle) * 44, Math.sin(e.aimAngle) * 44, room, false);

          const sl = this.slashes.acquire();
          sl.x = e.x + Math.cos(e.aimAngle) * 58;
          sl.y = e.y - 12 + Math.sin(e.aimAngle) * 58;
          sl.angle = e.aimAngle;
          sl.size = 132;
          sl.vfxIndex = 9;
          sl.life = 0.2;
          sl.maxLife = 0.2;

          if (dist < 128) {
            this.damagePlayer(e.damage, e.aimAngle);
          }
          const fan = 3 + e.bossPhase * 2;
          for (let k = 0; k < fan; k++) {
            const ang = e.aimAngle + (k - (fan - 1) / 2) * 0.22;
            this.spawnProjectile(false, e.x, e.y - 8, ang, 265 + e.bossPhase * 22, Math.round(e.damage * 0.8), 130, projVfx, projVfx === 5 ? 9 : 0, 0, 0);
          }
        }
      } else if (e.patternIndex === 1) {
        // Pattern 1: Heavy High-Speed Charge Rush across Arena!
        const rushSpd = (390 + e.bossPhase * 45);
        this.moveWithCollision(e, e.chargeDirX * rushSpd * dt, e.chargeDirY * rushSpd * dt, room, false);
        if (Math.random() < 0.45) {
          this.spawnDustBurst(e.x, e.y + 12, 2, '#D8C7A6');
        }
        if (!e.didStrikeInState && Math.hypot(p.x - e.x, p.y - e.y) < e.radius + p.radius + 14) {
          e.didStrikeInState = true;
          this.damagePlayer(Math.round(e.damage * 1.15), e.aimAngle);
        }
      } else {
        // Pattern 2: Radial Mechanical Shock-Ring Volley (signature multi-phase spiral!)
        if (!e.didStrikeInState) {
          e.didStrikeInState = true;
          this.audio.playShoot();
          this.triggerShake(0.16, 7);
          this.spawnShockwave(e.x, e.y, 130);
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
              k % 2 === 0 ? projVfx : 5,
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
      if (e.stateTimer <= 0) {
        e.state = 'move';
      }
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
    spin: number,
    bouncesLeft: number,
    pierceBossBonus: number
  ): void {
    const pr = this.projectiles.acquire();
    pr.fromPlayer = fromPlayer;
    pr.x = x;
    pr.y = y;
    pr.vx = Math.cos(angle) * speed;
    pr.vy = Math.sin(angle) * speed;
    pr.radius = fromPlayer ? 9 : 8;
    pr.damage = damage;
    pr.knockback = knockback;
    pr.vfxIndex = vfxIndex;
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

      const nx = pr.x + pr.vx * dt;
      const ny = pr.y + pr.vy * dt;
      if (pr.spin !== 0) pr.angle += pr.spin * dt;
      else pr.angle = Math.atan2(pr.vy, pr.vx);

      // Wall bounce / impact
      let bounced = false;
      if (nx < PLAY_MIN_X || nx > PLAY_MAX_X) {
        if (pr.bouncesLeft > 0) {
          pr.vx = -pr.vx;
          pr.bouncesLeft--;
          bounced = true;
        } else {
          pr.active = false;
          this.spawnSparks(pr.x, pr.y, 4, '#E8C678');
          continue;
        }
      }
      if (ny < PLAY_MIN_Y || ny > PLAY_MAX_Y) {
        if (pr.bouncesLeft > 0) {
          pr.vy = -pr.vy;
          pr.bouncesLeft--;
          bounced = true;
        } else {
          pr.active = false;
          this.spawnSparks(pr.x, pr.y, 4, '#E8C678');
          continue;
        }
      }
      if (!bounced) {
        pr.x = nx;
        pr.y = ny;
      }

      // Obstacle impact
      let hitObs = false;
      for (let i = room.obstacles.length - 1; i >= 0; i--) {
        const o = room.obstacles[i];
        if (!o.blocksProjectiles) continue;
        if (pr.x > o.x && pr.x < o.x + o.w && pr.y > o.y && pr.y < o.y + o.h) {
          if (o.destructible && pr.fromPlayer) {
            o.hp -= pr.damage;
            if (o.hp <= 0) {
              room.obstacles.splice(i, 1);
              this.audio.playEnemyDie();
              this.spawnDustBurst(o.x + o.w / 2, o.y + o.h / 2, 7, '#A67B4B');
            }
          }
          pr.active = false;
          this.spawnSparks(pr.x, pr.y, 4, '#D49B42');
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
      } else if (p.alive && p.dashTimer <= 0) {
        if (Math.hypot(p.x - pr.x, p.y - pr.y) < p.radius + pr.radius - 2) {
          this.damagePlayer(pr.damage, Math.atan2(pr.vy, pr.vx));
          pr.active = false;
        }
      }
    }
  }

  private spawnPickup(kind: PickupEntity['kind'], x: number, y: number, value: number): void {
    const ang = Math.random() * Math.PI * 2;
    const spd = kind === 'salvage' ? 60 + Math.random() * 65 : 30;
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
    this.pickups.push({
      id: this.nextEntityId++,
      kind: 'portal',
      x: ROOM_W / 2,
      y: ROOM_H / 2,
      vx: 0,
      vy: 0,
      value: 0,
      bobPhase: 0,
      collected: false,
    });
  }

  private updatePickups(dt: number, room: RoomData): void {
    const p = this.player!;
    const interactPressed = this.input.consumeInteract();

    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const pk = this.pickups[i];
      pk.bobPhase += dt * 4;

      if (Math.hypot(pk.vx, pk.vy) > 2) {
        pk.x = Math.max(PLAY_MIN_X + 16, Math.min(PLAY_MAX_X - 16, pk.x + pk.vx * dt));
        pk.y = Math.max(PLAY_MIN_Y + 16, Math.min(PLAY_MAX_Y - 16, pk.y + pk.vy * dt));
        pk.vx *= Math.pow(0.02, dt);
        pk.vy *= Math.pow(0.02, dt);
      }

      const dist = Math.hypot(p.x - pk.x, p.y - pk.y);

      if (pk.kind === 'salvage' || pk.kind === 'repair' || pk.kind === 'armor') {
        if (dist < p.magnetRadius) {
          const pull = 360 * dt;
          pk.x += ((p.x - pk.x) / Math.max(1, dist)) * pull;
          pk.y += ((p.y - pk.y) / Math.max(1, dist)) * pull;
        }
        if (dist < 28) {
          this.audio.playPickup();
          if (pk.kind === 'salvage') {
            this.runSalvage += pk.value;
            this.spawnFloatText(pk.x, pk.y - 18, `+${pk.value} Salvage`, '#EAB642', 0.9);
          } else if (pk.kind === 'repair') {
            p.hp = Math.min(p.maxHp, p.hp + pk.value);
            this.spawnFloatText(pk.x, pk.y - 18, `+${pk.value} HP`, '#38A862', 1.0);
          } else if (pk.kind === 'armor') {
            p.armor = Math.min(p.maxArmor, p.armor + pk.value);
            this.spawnFloatText(pk.x, pk.y - 18, `+${pk.value} Armor`, '#4C9ED9', 1.0);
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
            // FULL CITADEL VICTORY!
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

    // Challenge Room Wave 2 trigger
    if (room.type === 'challenge' && room.currentWave < room.waveCount) {
      room.currentWave++;
      this.spawnRoomWave(this.floor!.biome, 5 + this.currentBiomeIndex, true);
      this.audio.playBossTelegraph();
      this.cb.onToast('Challenge Chamber — Final Wave 2 / 2!');
      return;
    }

    room.cleared = true;
    this.runRoomsCleared++;
    this.save.incrementStat('roomsCleared', 1);
    if (room.type === 'challenge') {
      this.save.incrementStat('challengeRoomsCleared', 1);
    }
    this.audio.playDoorOpen();

    const p = this.player!;
    if (p.roomHeal > 0) {
      p.hp = Math.min(p.maxHp, p.hp + p.roomHeal);
      this.spawnFloatText(p.x, p.y - 36, `+${p.roomHeal} HP`, '#38A862', 1.0);
    }
    if (p.roomArmor > 0) {
      p.armor = Math.min(p.maxArmor, p.armor + p.roomArmor);
    }

    if (room.type === 'boss') {
      this.spawnNextBiomePortal();
      this.cb.onToast(
        this.currentBiomeIndex + 1 < BIOME_ORDER.length
          ? 'Boss Defeated! Step into the Citadel Gate to ascend.'
          : 'The Ironbound Sovereign falls! Enter the Vault Gate to claim Victory!'
      );
    } else if (!room.rewardClaimed) {
      // Drop bonus challenge salvage + tactical upgrade pedestal!
      if (room.type === 'challenge') {
        const bonus = Math.round((75 + this.currentBiomeIndex * 30) * p.salvageMult);
        for (let k = 0; k < 5; k++) {
          this.spawnPickup('salvage', ROOM_W / 2, ROOM_H / 2, Math.round(bonus / 5));
        }
      }
      this.pickups.push({
        id: this.nextEntityId++,
        kind: 'upgrade_pedestal',
        x: ROOM_W / 2,
        y: ROOM_H / 2,
        vx: 0,
        vy: 0,
        value: 0,
        bobPhase: 0,
        collected: false,
      });
      this.cb.onToast('Chamber Cleared! Collect the Tactical Module in the center.');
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

  // ============== COLLISION & VFX HELPERS ==============

  private moveWithCollision(
    ent: { x: number; y: number; radius: number },
    dx: number,
    dy: number,
    room: RoomData,
    isDashing: boolean
  ): void {
    const nx = Math.max(PLAY_MIN_X, Math.min(PLAY_MAX_X, ent.x + dx));
    if (!this.pointHitsObstacle(nx, ent.y, ent.radius, room, isDashing)) {
      ent.x = nx;
    }
    const ny = Math.max(PLAY_MIN_Y, Math.min(PLAY_MAX_Y, ent.y + dy));
    if (!this.pointHitsObstacle(ent.x, ny, ent.radius, room, isDashing)) {
      ent.y = ny;
    }
  }

  private pointHitsObstacle(x: number, y: number, r: number, room: RoomData, ignoreLow = false): boolean {
    for (const o of room.obstacles) {
      if (ignoreLow && !o.blocksProjectiles) continue;
      const cx = Math.max(o.x, Math.min(x, o.x + o.w));
      const cy = Math.max(o.y, Math.min(y, o.y + o.h));
      if ((x - cx) * (x - cx) + (y - cy) * (y - cy) < r * r) {
        return true;
      }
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
      const pt = this.particles.acquire();
      const ang = Math.random() * Math.PI * 2;
      const spd = 70 + Math.random() * 190;
      pt.x = x;
      pt.y = y;
      pt.vx = Math.cos(ang) * spd;
      pt.vy = Math.sin(ang) * spd;
      pt.size = 3 + Math.random() * 4;
      pt.color = color;
      pt.life = 0.22 + Math.random() * 0.22;
      pt.maxLife = pt.life;
      pt.gravity = 160;
      pt.vfxIndex = -1;
      pt.angle = ang;
      pt.spin = 0;
    }
  }

  private spawnDustBurst(x: number, y: number, count: number, color: string): void {
    for (let i = 0; i < count; i++) {
      const pt = this.particles.acquire();
      const ang = Math.random() * Math.PI * 2;
      const spd = 25 + Math.random() * 85;
      pt.x = x + (Math.random() - 0.5) * 14;
      pt.y = y + (Math.random() - 0.5) * 8;
      pt.vx = Math.cos(ang) * spd;
      pt.vy = Math.sin(ang) * spd - 15;
      pt.size = 6 + Math.random() * 7;
      pt.color = color;
      pt.life = 0.3 + Math.random() * 0.25;
      pt.maxLife = pt.life;
      pt.gravity = -12;
      pt.vfxIndex = -1;
      pt.angle = 0;
      pt.spin = 0;
    }
  }

  private spawnShockwave(x: number, y: number, size: number): void {
    const sl = this.slashes.acquire();
    sl.x = x;
    sl.y = y;
    sl.angle = 0;
    sl.size = size;
    sl.vfxIndex = 10;
    sl.life = 0.26;
    sl.maxLife = 0.26;
  }

  private spawnFloatText(x: number, y: number, text: string, color: string, scale = 1): void {
    const ft = this.floatTexts.acquire();
    ft.x = x;
    ft.y = y;
    ft.vy = -46;
    ft.text = text;
    ft.color = color;
    ft.scale = scale;
    ft.life = 0.65;
    ft.maxLife = 0.65;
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
      ft.y += ft.vy * dt;
      ft.vy *= 0.94;
    }

    for (let i = this.ghosts.length - 1; i >= 0; i--) {
      this.ghosts[i].life -= dt;
      if (this.ghosts[i].life <= 0) this.ghosts.splice(i, 1);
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
      x: (sx - ox) / Math.max(0.01, scale),
      y: (sy - oy) / Math.max(0.01, scale),
    };
  }

  // ============== CRISP 60 FPS RENDER PIPELINE ==============

  private render(): void {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;

    // Theme-matched architectural backdrop
    ctx.fillStyle = this.theme === 'light' ? '#EAE3D4' : '#11151C';
    ctx.fillRect(0, 0, W, H);

    if (!this.assets.loaded || !this.floor || !this.player) return;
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
    ctx.translate(ox + sx * scale, oy + sy * scale);
    ctx.scale(scale, scale);

    const biome = this.floor.biome;

    // 1. Floor Tiles (15x9)
    for (let r = 0; r < ROOM_ROWS; r++) {
      for (let c = 0; c < ROOM_COLS; c++) {
        const isBorder = r === 0 || r === ROOM_ROWS - 1 || c === 0 || c === ROOM_COLS - 1;
        if (!isBorder) {
          this.assets.drawBiomeTile(ctx, biome.id, room.floorPattern[r][c], c * TILE_SIZE, r * TILE_SIZE, TILE_SIZE, TILE_SIZE);
        }
      }
    }

    // Subtle atmospheric lighting glaze
    ctx.fillStyle = biome.ambientColor;
    ctx.fillRect(TILE_SIZE, TILE_SIZE, ROOM_W - TILE_SIZE * 2, ROOM_H - TILE_SIZE * 2);

    // 2. Perimeter Fortress Walls + Architectural Doors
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
          // Floor threshold beneath door
          this.assets.drawBiomeTile(ctx, biome.id, 0, c * TILE_SIZE, r * TILE_SIZE, TILE_SIZE, TILE_SIZE);
          const targetRoomId = (isNorthDoor || isSouthDoor || isWestDoor || isEastDoor) as string;
          const targetRoom = this.floor.rooms.get(targetRoomId);
          if (!room.cleared) {
            // Locked mechanical gate
            this.assets.drawBiomeTile(ctx, biome.id, 3, c * TILE_SIZE, r * TILE_SIZE, TILE_SIZE, TILE_SIZE);
          } else {
            // Open glowing passage indicator!
            ctx.save();
            const pulse = 0.55 + 0.35 * Math.sin(this.elapsedRunSec * 4.5);
            const isBossDoor = targetRoom?.type === 'boss';
            ctx.fillStyle = isBossDoor
              ? `rgba(226, 76, 59, ${pulse * 0.45})`
              : `rgba(234, 182, 66, ${pulse * 0.38})`;
            ctx.fillRect(c * TILE_SIZE + 8, r * TILE_SIZE + 8, TILE_SIZE - 16, TILE_SIZE - 16);
            ctx.strokeStyle = isBossDoor ? '#E24C3B' : '#EAB642';
            ctx.lineWidth = 3;
            ctx.strokeRect(c * TILE_SIZE + 10, r * TILE_SIZE + 10, TILE_SIZE - 20, TILE_SIZE - 20);
            // Directional arrow chevron
            ctx.fillStyle = '#FFF7E0';
            ctx.font = 'bold 20px system-ui, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            const arrow = isNorthDoor ? '▲' : isSouthDoor ? '▼' : isWestDoor ? '◀' : '▶';
            ctx.fillText(arrow, c * TILE_SIZE + TILE_SIZE / 2, r * TILE_SIZE + TILE_SIZE / 2);
            ctx.restore();
          }
        } else {
          this.assets.drawBiomeTile(ctx, biome.id, 2, c * TILE_SIZE, r * TILE_SIZE, TILE_SIZE, TILE_SIZE);
        }
      }
    }

    // 3. Floor Mechanical Hazards
    for (const h of room.hazards) {
      this.assets.drawBiomeTile(ctx, biome.id, 5, h.x, h.y, h.size, h.size);
      if (h.warning) {
        ctx.save();
        ctx.strokeStyle = '#F5A623';
        ctx.lineWidth = 3;
        ctx.strokeRect(h.x + 2, h.y + 2, h.size - 4, h.size - 4);
        ctx.fillStyle = 'rgba(245, 166, 35, 0.24)';
        ctx.fillRect(h.x + 2, h.y + 2, h.size - 4, h.size - 4);
        ctx.restore();
      } else if (h.active) {
        ctx.save();
        const activeColor = biome.id === 'cistern' ? 'rgba(92, 224, 240, 0.58)' : 'rgba(242, 92, 42, 0.55)';
        ctx.fillStyle = activeColor;
        ctx.fillRect(h.x + 4, h.y + 4, h.size - 8, h.size - 8);
        ctx.strokeStyle = '#FFF3D6';
        ctx.lineWidth = 3;
        ctx.strokeRect(h.x + 4, h.y + 4, h.size - 8, h.size - 8);
        ctx.restore();
      }
    }

    // 4. Enemy Attack Telegraphs (crisp readable floor warnings BEFORE strikes!)
    for (const e of this.enemies) {
      if (e.state === 'spawn') {
        ctx.save();
        const prog = 1 - Math.min(1, e.stateTimer / 0.55);
        ctx.strokeStyle = e.isBoss ? '#E24C3B' : '#EAB642';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(e.x, e.y, e.radius * (1.8 - prog * 0.8), 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      } else if (e.state === 'telegraph') {
        ctx.save();
        ctx.fillStyle = 'rgba(232, 74, 52, 0.22)';
        ctx.strokeStyle = 'rgba(255, 198, 86, 0.9)';
        ctx.lineWidth = 2.5;
        if (e.archetype === 'ranged' && !e.isBoss) {
          ctx.beginPath();
          ctx.moveTo(e.x, e.y - 6);
          ctx.lineTo(e.x + Math.cos(e.aimAngle) * 340, e.y - 6 + Math.sin(e.aimAngle) * 340);
          ctx.stroke();
        } else if (e.archetype === 'rusher' || (e.isBoss && e.patternIndex === 1)) {
          ctx.translate(e.x, e.y);
          ctx.rotate(e.aimAngle);
          const len = e.isBoss ? 240 : 185;
          const w = e.radius * 1.4;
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

    // 5. Depth-sorted Drawables (Obstacles, Pickups, Player, Enemies)
    const drawList: Array<{ sortY: number; draw: () => void }> = [];

    for (const o of room.obstacles) {
      drawList.push({
        sortY: o.y + o.h,
        draw: () => {
          ctx.fillStyle = 'rgba(18, 22, 28, 0.26)';
          ctx.beginPath();
          ctx.ellipse(o.x + o.w / 2, o.y + o.h - 2, o.w * 0.46, 9, 0, 0, Math.PI * 2);
          ctx.fill();
          this.assets.drawBiomeTile(ctx, biome.id, o.tileIndex, o.x - 4, o.y - 8, o.w + 8, o.h + 12);
        },
      });
    }

    for (const pk of this.pickups) {
      drawList.push({
        sortY: pk.y,
        draw: () => this.drawPickup(ctx, pk),
      });
    }

    // Dash afterimage ghosts
    for (const g of this.ghosts) {
      const sheet = this.assets.heroes[this.player.heroId];
      drawList.push({
        sortY: g.y - 1,
        draw: () => {
          ctx.save();
          ctx.globalAlpha = (g.life / g.maxLife) * 0.42;
          this.assets.drawCharacterFrame(ctx, sheet, g.frameIdx, g.x, g.y, 74, g.facingLeft);
          ctx.restore();
        },
      });
    }

    // Player
    drawList.push({
      sortY: this.player.y,
      draw: () => this.drawPlayer(ctx, this.player!),
    });

    // Enemies & Boss
    for (const e of this.enemies) {
      drawList.push({
        sortY: e.y,
        draw: () => this.drawEnemy(ctx, e),
      });
    }

    drawList.sort((a, b) => a.sortY - b.sortY);
    for (const item of drawList) item.draw();

    // 6. Slashes, Projectiles, Particles & Floating Combat Numbers
    for (const sl of this.slashes.items) {
      if (!sl.active) continue;
      const ratio = sl.life / sl.maxLife;
      const scalePop = sl.vfxIndex === 10 ? 0.55 + (1 - ratio) * 0.7 : 1;
      this.assets.drawVfx(ctx, sl.vfxIndex, sl.x, sl.y, sl.size * scalePop, sl.angle, ratio);
    }

    for (const pr of this.projectiles.items) {
      if (!pr.active) continue;
      this.assets.drawVfx(ctx, pr.vfxIndex, pr.x, pr.y, pr.fromPlayer ? 28 : 26, pr.angle, 1);
    }

    for (const pt of this.particles.items) {
      if (!pt.active) continue;
      const alpha = Math.max(0, pt.life / pt.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.size * (0.4 + alpha * 0.6), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    for (const ft of this.floatTexts.items) {
      if (!ft.active) continue;
      const alpha = Math.min(1, (ft.life / ft.maxLife) * 1.4);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = `800 ${Math.round(15 * ft.scale)}px system-ui, -apple-system, sans-serif`;
      ctx.textAlign = 'center';
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = '#181C22';
      ctx.strokeText(ft.text, ft.x, ft.y);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, ft.x, ft.y);
      ctx.restore();
    }

    // 7. Crisp Aiming Reticle on Desktop
    if (!this.input.touchState.visible && this.state === 'playing') {
      const m = this.input.mouseWorld;
      ctx.save();
      ctx.strokeStyle = '#1A1E24';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(m.x, m.y, 10, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = '#F2C15B';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(m.x, m.y, 10, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#F2C15B';
      ctx.fillRect(m.x - 1.5, m.y - 1.5, 3, 3);
      ctx.restore();
    }

    // Room enter fade
    if (this.roomTransitionAlpha > 0.01) {
      ctx.fillStyle = `rgba(20, 24, 30, ${this.roomTransitionAlpha * 0.45})`;
      ctx.fillRect(0, 0, ROOM_W, ROOM_H);
    }

    ctx.restore();

    // 8. Touch Virtual Joystick visual (drawn in screen coordinates when active)
    if (this.input.touchState.visible && this.input.touchState.joyActive && this.state === 'playing') {
      const rect = this.canvas.getBoundingClientRect();
      const rx = this.canvas.width / Math.max(1, rect.width);
      const ry = this.canvas.height / Math.max(1, rect.height);
      const oxj = this.input.touchState.joyOriginX * rx;
      const oyj = this.input.touchState.joyOriginY * ry;
      const cxj = this.input.touchState.joyCurrentX * rx;
      const cyj = this.input.touchState.joyCurrentY * ry;

      ctx.save();
      ctx.fillStyle = 'rgba(26, 30, 38, 0.35)';
      ctx.strokeStyle = 'rgba(242, 193, 91, 0.85)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(oxj, oyj, 52 * rx, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = 'rgba(242, 193, 91, 0.9)';
      ctx.beginPath();
      ctx.arc(cxj, cyj, 22 * rx, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private drawPlayer(ctx: CanvasRenderingContext2D, p: PlayerEntity): void {
    const sheet = this.assets.heroes[p.heroId];
    if (!sheet) return;

    // Ground contact shadow
    ctx.fillStyle = 'rgba(18, 22, 28, 0.34)';
    ctx.beginPath();
    ctx.ellipse(p.x, p.y + 8, 20, 9, 0, 0, Math.PI * 2);
    ctx.fill();

    // Invulnerability blink ring
    if (p.invulnTimer > 0 && p.dashTimer <= 0) {
      ctx.save();
      ctx.strokeStyle = 'rgba(130, 212, 248, 0.75)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(p.x, p.y - 16, 28, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Select crisp animation frame (0..7)
    let frame = 0;
    let bobScaleY = 1;
    let bobScaleX = 1;
    if (!p.alive) frame = 7;
    else if (p.animState === 'hurt') frame = 6;
    else if (p.animState === 'dash') {
      frame = 4;
      bobScaleX = 1.1;
      bobScaleY = 0.92;
    } else if (p.animState === 'attack') {
      frame = 5;
      bobScaleX = 1.07;
    } else if (p.animState === 'move') {
      frame = Math.floor(p.animTimer * 8) % 2 === 0 ? 2 : 3;
      bobScaleY = 1 + Math.sin(p.animTimer * 18) * 0.04;
    } else {
      frame = Math.floor(p.animTimer * 2.2) % 2 === 0 ? 0 : 1;
    }

    this.assets.drawCharacterFrame(ctx, sheet, frame, p.x, p.y + 6, 76, p.facingLeft, bobScaleX, bobScaleY, p.hurtTimer > 0.12);
  }

  private drawEnemy(ctx: CanvasRenderingContext2D, e: EnemyEntity): void {
    const sheet = e.isBoss
      ? this.assets.bosses[e.spriteKey as keyof AssetLoader['bosses']]
      : this.assets.enemies[e.spriteKey];
    if (!sheet) return;

    // Ground contact shadow
    ctx.fillStyle = 'rgba(18, 22, 28, 0.34)';
    ctx.beginPath();
    ctx.ellipse(e.x, e.y + 8, e.radius * 1.15, e.radius * 0.45, 0, 0, Math.PI * 2);
    ctx.fill();

    // Elite golden mechanical ring aura
    if (e.isElite && e.state !== 'death') {
      ctx.save();
      ctx.strokeStyle = '#F2C15B';
      ctx.lineWidth = 3;
      ctx.setLineDash([7, 5]);
      ctx.beginPath();
      ctx.ellipse(e.x, e.y + 8, e.radius * 1.35, e.radius * 0.65, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 6-frame mapping: 0=idle, 1=move, 2=telegraph, 3=attack, 4=hurt, 5=death
    let frame = 0;
    if (e.state === 'death') frame = 5;
    else if (e.hurtFlash > 0.05) frame = 4;
    else if (e.state === 'telegraph') frame = 2;
    else if (e.state === 'attack') frame = 3;
    else if (e.state === 'move') frame = Math.floor(this.elapsedRunSec * 6 + e.id) % 2;

    const alpha = e.state === 'spawn' ? 0.55 : e.state === 'death' ? Math.max(0.2, e.deathTimer / 0.8) : 1;
    ctx.save();
    ctx.globalAlpha = alpha;
    this.assets.drawCharacterFrame(
      ctx,
      sheet,
      frame,
      e.x,
      e.y + 6,
      e.drawSize,
      e.facingLeft,
      1,
      e.state === 'move' ? 1 + Math.sin(this.elapsedRunSec * 12 + e.id) * 0.035 : 1,
      e.hurtFlash > 0
    );
    ctx.restore();

    // Crisp compact health bar over damaged non-boss enemies
    if (!e.isBoss && e.state !== 'death' && e.hp < e.maxHp) {
      const bw = e.isElite ? 48 : 38;
      const bh = 5;
      const bx = e.x - bw / 2;
      const by = e.y - e.drawSize + 4;
      ctx.fillStyle = '#181C22';
      ctx.fillRect(bx - 1, by - 1, bw + 2, bh + 2);
      ctx.fillStyle = e.isElite ? '#F2B84B' : '#DF4C3B';
      ctx.fillRect(bx, by, bw * Math.max(0, e.hp / e.maxHp), bh);
    }
  }

  private drawPickup(ctx: CanvasRenderingContext2D, pk: PickupEntity): void {
    const bob = Math.sin(pk.bobPhase) * 4;

    if (pk.kind === 'upgrade_pedestal' || pk.kind === 'workshop_bench' || pk.kind === 'portal') {
      const ringCol = pk.kind === 'portal' ? '#4EC9D4' : pk.kind === 'workshop_bench' ? '#56B870' : '#F2B84B';
      ctx.save();
      ctx.fillStyle = 'rgba(20, 24, 30, 0.45)';
      ctx.beginPath();
      ctx.ellipse(pk.x, pk.y + 12, 30, 14, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = ringCol;
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.ellipse(pk.x, pk.y + 10, 32 + Math.sin(pk.bobPhase) * 3, 16, 0, 0, Math.PI * 2);
      ctx.stroke();

      const iconIdx = pk.kind === 'portal' ? 15 : pk.kind === 'workshop_bench' ? 13 : 12;
      this.assets.drawVfx(ctx, iconIdx, pk.x, pk.y - 8 + bob, 44);

      const label =
        pk.kind === 'portal'
          ? 'ASCEND GATE'
          : pk.kind === 'workshop_bench'
            ? 'WORKSHOP BENCH'
            : 'TACTICAL MODULE';
      ctx.font = '800 12px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#181C22';
      ctx.strokeText(label, pk.x, pk.y - 36 + bob);
      ctx.fillStyle = ringCol;
      ctx.fillText(label, pk.x, pk.y - 36 + bob);
      ctx.restore();
      return;
    }

    const vfxIdx = pk.kind === 'salvage' ? 12 : pk.kind === 'repair' ? 13 : 14;
    ctx.fillStyle = 'rgba(18, 22, 28, 0.25)';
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
      if ((pk.kind === 'upgrade_pedestal' || pk.kind === 'workshop_bench' || pk.kind === 'portal') && Math.hypot(p.x - pk.x, p.y - pk.y) < 92) {
        interactPrompt =
          pk.kind === 'portal'
            ? 'Walk into Citadel Gate'
            : pk.kind === 'workshop_bench'
              ? 'Press E or walk onto Workshop Bench'
              : 'Walk onto Tactical Module';
      }
    }

    this.cb.onHudUpdate({
      hp: Math.ceil(p.hp),
      maxHp: p.maxHp,
      armor: Math.ceil(p.armor),
      maxArmor: p.maxArmor,
      dashReadyRatio: Math.max(0, Math.min(1, 1 - p.dashCooldown / dashCd)),
      biomeIndex: this.currentBiomeIndex,
      biomeName: this.floor.biome.name,
      roomType: room.type.toUpperCase(),
      roomsClearedInFloor: clearedRooms,
      totalRoomsInFloor: this.floor.rooms.size,
      runSalvage: Math.round(this.runSalvage),
      enemiesRemaining: this.enemies.filter((e) => e.state !== 'death').length,
      bossActive: Boolean(boss),
      bossName: boss ? boss.name : '',
      bossHp: boss ? Math.ceil(boss.hp) : 0,
      bossMaxHp: boss ? boss.maxHp : 1,
      bossPhase: boss ? boss.bossPhase : 1,
      upgradeCount: Object.values(this.installedUpgrades).reduce((a, b) => a + b, 0),
      canInteractPrompt: interactPrompt,
      floor: this.floor,
    });
  }
}
