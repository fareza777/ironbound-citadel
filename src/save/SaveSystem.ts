import type {
  AchievementDef,
  DailyMilestone,
  HeroId,
  MetaUpgradeDef,
  SaveData,
  SaveStats,
} from '../types';
import type { PortalSDK } from '../sdk/PortalSDK';

const SAVE_KEY = 'ironbound_citadel_save_v1';

export const META_UPGRADES: MetaUpgradeDef[] = [
  {
    id: 'hull_plating',
    name: 'Riveted Hull Plating',
    description: 'Reinforces expedition armor chassis with +18 Max HP per rank.',
    maxLevel: 5,
    baseCost: 60,
    costStep: 55,
    effectPerLevel: '+18 Max HP',
  },
  {
    id: 'forged_alloy',
    name: 'Tempered Alloy Edge',
    description: 'Hones mechanical strikers and blades for +12% Base Damage per rank.',
    maxLevel: 5,
    baseCost: 70,
    costStep: 65,
    effectPerLevel: '+12% Damage',
  },
  {
    id: 'pneumatic_springs',
    name: 'Pneumatic Stride Springs',
    description: 'Boosts footwork velocity (+6% Move Speed) and trims dash cooldown (-8%).',
    maxLevel: 5,
    baseCost: 65,
    costStep: 60,
    effectPerLevel: '+6% Speed / -8% Dash CD',
  },
  {
    id: 'aegis_plates',
    name: 'Start Shield Plates',
    description: 'Equips +15 rechargeable Barrier Plating at the start of every expedition.',
    maxLevel: 5,
    baseCost: 75,
    costStep: 70,
    effectPerLevel: '+15 Start Armor',
  },
  {
    id: 'salvage_extractor',
    name: 'Salvage Magnet & Sifter',
    description: 'Increases Salvage Cores gathered during runs by +15% per rank.',
    maxLevel: 5,
    baseCost: 55,
    costStep: 55,
    effectPerLevel: '+15% Salvage Gain',
  },
  {
    id: 'offline_collector',
    name: 'Automated Salvage Rig',
    description: 'Base Camp mechanical rig gathers Salvage Cores passively while you are offline.',
    maxLevel: 5,
    baseCost: 80,
    costStep: 75,
    effectPerLevel: '+10 Cores/hr Offline',
  },
];

export const DAILY_MILESTONES: DailyMilestone[] = [
  { day: 1, label: 'Day 1', salvage: 80, bonusText: 'Field Rations' },
  { day: 2, label: 'Day 2', salvage: 120, bonusText: 'Brass Spares' },
  { day: 3, label: 'Day 3', salvage: 180, bonusText: 'Alloy Ingots' },
  { day: 4, label: 'Day 4', salvage: 240, bonusText: 'Gear Assembly' },
  { day: 5, label: 'Day 5', salvage: 320, bonusText: 'Piston Core' },
  { day: 6, label: 'Day 6', salvage: 450, bonusText: 'Citadel Cache' },
  { day: 7, label: 'Day 7', salvage: 700, bonusText: 'Master Reserve' },
];

export const ACHIEVEMENTS: AchievementDef[] = [
  { id: 'first_sortie', title: 'First Expedition', description: 'Launch your first expedition into the Ironbound Citadel.', reward: 50, target: 1, statKey: 'runsStarted' },
  { id: 'room_sweeper', title: 'Courtyard Clearer', description: 'Clear 10 chambers across expeditions.', reward: 80, target: 10, statKey: 'roomsCleared' },
  { id: 'room_veteran', title: 'Citadel Cartographer', description: 'Clear 40 chambers across expeditions.', reward: 180, target: 40, statKey: 'roomsCleared' },
  { id: 'scrap_collector', title: 'Automaton Dismantler', description: 'Deactivate 30 mechanical constructs.', reward: 75, target: 30, statKey: 'enemiesDefeated' },
  { id: 'scrap_master', title: 'Master Scrapper', description: 'Deactivate 150 mechanical constructs.', reward: 220, target: 150, statKey: 'enemiesDefeated' },
  { id: 'dash_expert', title: 'Pneumatic Reflex', description: 'Execute 40 evasive dashes.', reward: 60, target: 40, statKey: 'dashesPerformed' },
  { id: 'first_boss', title: 'Warden Breaker', description: 'Defeat your first Citadel Boss.', reward: 150, target: 1, statKey: 'bossesDefeated' },
  { id: 'four_bosses', title: 'Siege Engineer', description: 'Defeat 4 Citadel Bosses.', reward: 350, target: 4, statKey: 'bossesDefeated' },
  { id: 'reach_foundry', title: 'Into the Foundry', description: 'Reach Biome 2: Clockwork Foundry.', reward: 100, target: 2, statKey: 'highestBiome' },
  { id: 'reach_cistern', title: 'Deep Aqueducts', description: 'Reach Biome 3: Mossy Cistern.', reward: 160, target: 3, statKey: 'highestBiome' },
  { id: 'reach_obsidian', title: 'Spire Ascent', description: 'Reach Biome 4: Obsidian Spire.', reward: 240, target: 4, statKey: 'highestBiome' },
  { id: 'citadel_conqueror', title: 'Ironbound Conqueror', description: 'Complete a full expedition through all 4 biomes.', reward: 500, target: 1, statKey: 'runsCleared' },
  { id: 'tinkerer', title: 'Field Tactician', description: 'Install 15 tactical room upgrades.', reward: 90, target: 15, statKey: 'upgradesInstalled' },
  { id: 'challenge_victor', title: 'Trial By Iron', description: 'Survive and clear 3 Challenge Chambers.', reward: 160, target: 3, statKey: 'challengeRoomsCleared' },
  { id: 'core_hoarder', title: 'Salvage Quartermaster', description: 'Collect 1,000 total Salvage Cores.', reward: 150, target: 1000, statKey: 'salvageCollected' },
  { id: 'expedition_vet', title: 'Seasoned Explorer', description: 'Complete or embark on 10 expeditions.', reward: 140, target: 10, statKey: 'runsStarted' },
];

function todayKey(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function createDefaultSave(): SaveData {
  return {
    version: 1,
    salvage: 60,
    selectedHero: 'vanguard',
    unlockedHeroes: ['vanguard'],
    unlockedBiomes: 1,
    maxOverclockUnlocked: 0,
    selectedOverclock: 0,
    metaLevels: {
      hull_plating: 0,
      forged_alloy: 0,
      pneumatic_springs: 0,
      aegis_plates: 0,
      salvage_extractor: 0,
      offline_collector: 1,
    },
    stats: {
      runsStarted: 0,
      runsCleared: 0,
      enemiesDefeated: 0,
      bossesDefeated: 0,
      roomsCleared: 0,
      dashesPerformed: 0,
      salvageCollected: 0,
      upgradesInstalled: 0,
      highestBiome: 1,
      challengeRoomsCleared: 0,
    },
    claimedAchievements: [],
    dailyStreak: 0,
    lastDailyClaimDate: '',
    lastActiveTimestamp: Date.now(),
    removeAdsOwned: false,
    ratedApp: false,
    settings: {
      theme: 'light', // F7 Developer Standard: Default Light Mode
      sfxVolume: 0.72,
      ambientVolume: 0.45,
      screenShake: true,
      touchControls: 'auto',
      onboardingCompleted: false,
    },
  };
}

export class SaveSystem {
  public data: SaveData;
  private portal: PortalSDK;
  public pendingOfflineSalvage = 0;
  public offlineMinutesAway = 0;

  constructor(portal: PortalSDK) {
    this.portal = portal;
    this.data = this.load();
    this.computeOfflineRewards();
  }

  private load(): SaveData {
    const fallback = createDefaultSave();
    let raw: string | null = null;
    try {
      raw = this.portal.cloudGetItem(SAVE_KEY) || localStorage.getItem(SAVE_KEY);
    } catch {
      raw = null;
    }

    if (!raw) return fallback;
    try {
      const parsed = JSON.parse(raw) as Partial<SaveData>;
      return {
        ...fallback,
        ...parsed,
        metaLevels: { ...fallback.metaLevels, ...(parsed.metaLevels || {}) },
        stats: { ...fallback.stats, ...(parsed.stats || {}) },
        settings: { ...fallback.settings, ...(parsed.settings || {}) },
        unlockedHeroes: Array.isArray(parsed.unlockedHeroes) && parsed.unlockedHeroes.length > 0
          ? (parsed.unlockedHeroes as HeroId[])
          : ['vanguard'],
        claimedAchievements: Array.isArray(parsed.claimedAchievements) ? parsed.claimedAchievements : [],
      };
    } catch {
      return fallback;
    }
  }

  public save(): void {
    this.data.lastActiveTimestamp = Date.now();
    try {
      const serialized = JSON.stringify(this.data);
      localStorage.setItem(SAVE_KEY, serialized);
      this.portal.cloudSetItem(SAVE_KEY, serialized);
    } catch {
      // Storage quota/private mode guard
    }
  }

  private computeOfflineRewards(): void {
    const now = Date.now();
    const last = this.data.lastActiveTimestamp || now;
    const elapsedMs = Math.max(0, now - last);
    const minutes = Math.floor(elapsedMs / 60_000);
    // Grant offline salvage if away >= 10 minutes (capped at 12 hours = 720 min)
    if (minutes >= 10) {
      const cappedMin = Math.min(720, minutes);
      const rigLevel = Math.max(1, this.data.metaLevels.offline_collector || 1);
      const ratePerHour = 12 + (rigLevel - 1) * 10;
      const earned = Math.max(5, Math.floor((cappedMin / 60) * ratePerHour));
      this.offlineMinutesAway = cappedMin;
      this.pendingOfflineSalvage = earned;
    }
  }

  public claimOfflineRewards(doubled = false): number {
    const amount = this.pendingOfflineSalvage * (doubled ? 2 : 1);
    if (amount <= 0) return 0;
    this.addSalvage(amount);
    this.pendingOfflineSalvage = 0;
    this.offlineMinutesAway = 0;
    this.save();
    return amount;
  }

  public canClaimDaily(): boolean {
    return this.data.lastDailyClaimDate !== todayKey();
  }

  public getNextDailyMilestone(): DailyMilestone {
    const nextIdx = this.data.dailyStreak % DAILY_MILESTONES.length;
    return DAILY_MILESTONES[nextIdx];
  }

  public claimDailyReward(): DailyMilestone | null {
    if (!this.canClaimDaily()) return null;
    const milestone = this.getNextDailyMilestone();
    this.data.dailyStreak = (this.data.dailyStreak % DAILY_MILESTONES.length) + 1;
    this.data.lastDailyClaimDate = todayKey();
    this.addSalvage(milestone.salvage);
    this.save();
    return milestone;
  }

  public addSalvage(amount: number): void {
    const safe = Math.max(0, Math.floor(amount));
    this.data.salvage += safe;
    this.data.stats.salvageCollected += safe;
  }

  public getMetaCost(id: string): number {
    const def = META_UPGRADES.find((m) => m.id === id);
    if (!def) return 99999;
    const lvl = this.data.metaLevels[id] || 0;
    return def.baseCost + lvl * def.costStep;
  }

  public buyMetaUpgrade(id: string): boolean {
    const def = META_UPGRADES.find((m) => m.id === id);
    if (!def) return false;
    const lvl = this.data.metaLevels[id] || 0;
    if (lvl >= def.maxLevel) return false;
    const cost = this.getMetaCost(id);
    if (this.data.salvage < cost) return false;
    this.data.salvage -= cost;
    this.data.metaLevels[id] = lvl + 1;
    this.save();
    return true;
  }

  public unlockHero(id: HeroId, cost: number): boolean {
    if (this.data.unlockedHeroes.includes(id)) {
      this.data.selectedHero = id;
      this.save();
      return true;
    }
    if (this.data.salvage < cost) return false;
    this.data.salvage -= cost;
    this.data.unlockedHeroes.push(id);
    this.data.selectedHero = id;
    this.save();
    return true;
  }

  public incrementStat(key: keyof SaveStats, delta = 1): void {
    if (key === 'highestBiome') {
      this.data.stats.highestBiome = Math.max(this.data.stats.highestBiome, delta);
      this.data.unlockedBiomes = Math.max(this.data.unlockedBiomes, Math.min(4, delta));
    } else {
      this.data.stats[key] += delta;
    }
  }

  public getClaimableAchievements(): AchievementDef[] {
    return ACHIEVEMENTS.filter(
      (a) =>
        !this.data.claimedAchievements.includes(a.id) &&
        this.data.stats[a.statKey] >= a.target
    );
  }

  public claimAchievement(id: string): number {
    const def = ACHIEVEMENTS.find((a) => a.id === id);
    if (!def) return 0;
    if (this.data.claimedAchievements.includes(id)) return 0;
    if (this.data.stats[def.statKey] < def.target) return 0;
    this.data.claimedAchievements.push(id);
    this.addSalvage(def.reward);
    this.save();
    return def.reward;
  }

  public resetProgress(): void {
    const keepTheme = this.data.settings.theme;
    const keepRemoveAds = this.data.removeAdsOwned;
    this.data = createDefaultSave();
    this.data.settings.theme = keepTheme;
    this.data.removeAdsOwned = keepRemoveAds;
    this.save();
  }
}
