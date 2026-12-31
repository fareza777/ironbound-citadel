import type { HeroId, RunSummary, UpgradeDef } from '../types';
import { BIOMES, BIOME_ORDER, BLUEPRINT_SYNERGIES, HERO_LOADOUTS, HERO_ORDER } from '../data/GameData';
import type { AssetLoader } from '../engine/AssetLoader';
import type { AudioEngine } from '../audio/AudioEngine';
import type { InputManager } from '../engine/InputManager';
import type { PortalSDK } from '../sdk/PortalSDK';
import { ACHIEVEMENTS, DAILY_MILESTONES, META_UPGRADES, type SaveSystem } from '../save/SaveSystem';
import type { GameEngine, HudSnapshot } from '../game/GameEngine';
import { renderMinimap } from './MinimapRenderer';

const ROMAN = ['I', 'II', 'III', 'IV'];

export class UIManager {
  private assets: AssetLoader;
  private audio: AudioEngine;
  private input: InputManager;
  private portal: PortalSDK;
  private save: SaveSystem;
  private engine!: GameEngine;

  // DOM refs
  private titleScreen = document.getElementById('title-screen')!;
  private hud = document.getElementById('hud')!;
  private modalBackdrop = document.getElementById('modal-backdrop')!;
  private modalCard = document.getElementById('modal-card')!;
  private toastBox = document.getElementById('toast-box')!;
  private minimapCanvas = document.getElementById('minimap-canvas') as HTMLCanvasElement;
  private heroPreviewCanvas = document.getElementById('hero-preview-canvas') as HTMLCanvasElement;
  private hudHeroMini = document.getElementById('hud-hero-mini') as HTMLCanvasElement | null;
  private biomeSelect = document.getElementById('biome-select') as HTMLSelectElement;
  private overclockSelect = document.getElementById('overclock-select') as HTMLSelectElement;
  private touchControlsEl = document.getElementById('touch-controls')!;

  private toastTimer = 0;
  private previewTimer = 0;
  private lastSummary: RunSummary | null = null;
  private upgradeRerollUsed = false;

  constructor(assets: AssetLoader, audio: AudioEngine, input: InputManager, portal: PortalSDK, save: SaveSystem) {
    this.assets = assets;
    this.audio = audio;
    this.input = input;
    this.portal = portal;
    this.save = save;
  }

  public attachEngine(engine: GameEngine): void {
    this.engine = engine;
    this.applyTheme(this.save.data.settings.theme);
    this.bindStaticButtons();
    this.refreshTitleScreen();

    const animPreview = () => {
      if (!this.titleScreen.classList.contains('hidden') && this.assets.loaded) {
        this.previewTimer += 0.032;
        this.drawHeroPreview();
      }
      requestAnimationFrame(animPreview);
    };
    requestAnimationFrame(animPreview);

    if (!this.save.data.settings.onboardingCompleted) {
      this.openOnboardingModal();
    }
  }

  private bindStaticButtons(): void {
    const click = (id: string, fn: () => void) => {
      const el = document.getElementById(id);
      if (el) {
        el.addEventListener('click', () => {
          this.audio.unlock();
          this.audio.playUiClick();
          fn();
        });
      }
    };

    click('btn-play', () => void this.startExpedition());
    click('btn-theme-quick', () => {
      const next = this.save.data.settings.theme === 'light' ? 'dark' : 'light';
      this.applyTheme(next);
      this.save.save();
    });
    click('btn-settings', () => this.openSettingsModal());
    click('btn-loadouts', () => this.openLoadoutsModal());
    click('btn-workshop', () => this.openWorkshopModal());
    click('btn-daily', () => this.openDailyModal());
    click('btn-achievements', () => this.openAchievementsModal());
    click('btn-how', () => this.openOnboardingModal());
    click('btn-about', () => this.openAboutModal());
    click('btn-rate', () => this.openRateModal());
    click('btn-share', () => void this.handleShare());
    click('btn-remove-ads', () => this.openRemoveAdsModal());
    click('btn-pause', () => this.openPauseModal());

    // Live-switch animated menu backdrop biome when player changes Deployment Wing!
    this.biomeSelect.addEventListener('change', () => {
      const idx = Math.max(0, Math.min(BIOME_ORDER.length - 1, Number(this.biomeSelect.value || 0)));
      this.engine.setMenuPreview(this.save.data.selectedHero, BIOME_ORDER[idx]);
    });

    this.overclockSelect?.addEventListener('change', () => {
      const oc = Math.max(0, Math.min(this.save.data.maxOverclockUnlocked, Number(this.overclockSelect.value || 0)));
      this.save.data.selectedOverclock = oc;
      this.save.save();
    });

    click('hud-skill-btn', () => {
      if (this.engine.state === 'playing') {
        this.input.triggerSkillFromUI();
      }
    });

    click('btn-claim-offline', () => {
      const amt = this.save.claimOfflineRewards(false);
      if (amt > 0) {
        this.audio.playPickup();
        this.showToast(`Claimed +${amt} Offline Salvage Cores!`);
        this.refreshTitleScreen();
      }
    });

    click('btn-claim-offline-2x', () => {
      void this.portal.showRewarded('Double Offline Salvage Supply').then((ok) => {
        if (ok) {
          const amt = this.save.claimOfflineRewards(true);
          this.audio.playPickup();
          this.showToast(`Doubled! Claimed +${amt} Salvage Cores!`);
          this.refreshTitleScreen();
        }
      });
    });

    this.input.bindTouchButtons(
      document.getElementById('touch-attack-btn'),
      document.getElementById('touch-dash-btn'),
      document.getElementById('touch-skill-btn')
    );
  }

  public applyTheme(theme: 'light' | 'dark'): void {
    this.save.data.settings.theme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    this.engine?.setTheme(theme);
    const btn = document.getElementById('btn-theme-quick');
    if (btn) {
      btn.innerHTML =
        theme === 'light'
          ? `<svg class="svg-ico gold-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41m11.32-11.32 1.41-1.41"/></svg><span>Light</span>`
          : `<svg class="svg-ico gold-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79Z"/></svg><span>Dark</span>`;
    }
  }

  public showToast(msg: string): void {
    this.toastBox.textContent = msg;
    this.toastBox.classList.remove('hidden');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastBox.classList.add('hidden');
    }, 2800);
  }

  public showTitleScreen(): void {
    this.portal.gameplayStop();
    this.hud.classList.add('hidden');
    this.titleScreen.classList.remove('hidden');
    this.closeModal();
    this.engine.state = 'menu';
    this.refreshTitleScreen();
    this.portal.showMenuBanner('menu-banner-slot');
  }

  public refreshTitleScreen(): void {
    const hero = HERO_LOADOUTS[this.save.data.selectedHero];
    document.getElementById('menu-salvage')!.textContent = String(this.save.data.salvage);
    document.getElementById('title-hero-name')!.textContent = hero.name;
    document.getElementById('title-hero-role')!.textContent = hero.role;
    document.getElementById('title-hero-desc')!.textContent = hero.description;

    const meta = this.save.data.metaLevels;
    const hp = Math.round(hero.maxHp + (meta.hull_plating || 0) * 18);
    const arm = Math.round(hero.armor + (meta.aegis_plates || 0) * 15);
    const dmg = Math.round(hero.damage * (1 + (meta.forged_alloy || 0) * 0.12));
    const spd = Math.round(hero.speed * (1 + (meta.pneumatic_springs || 0) * 0.06));
    document.getElementById('title-hero-stats')!.innerHTML = `
      <div class="stat-cell"><span>Hull HP</span><strong>${hp}</strong></div>
      <div class="stat-cell"><span>Plating</span><strong>${arm}</strong></div>
      <div class="stat-cell"><span>Strike</span><strong>${dmg}</strong></div>
      <div class="stat-cell"><span>Agility</span><strong>${spd}</strong></div>
    `;

    const skillBar = document.getElementById('title-hero-skill');
    if (skillBar) {
      skillBar.innerHTML = `<span class="skill-preview-cap">Q SKILL</span><div><strong>${hero.skill.name}</strong><span>(${hero.skill.cooldown}s) — ${hero.skill.description}</span></div>`;
    }

    const prevIdx = Number(this.biomeSelect.value || 0);
    this.biomeSelect.innerHTML = BIOME_ORDER.map((id, idx) => {
      const b = BIOMES[id];
      const unlocked = idx < this.save.data.unlockedBiomes;
      return `<option value="${idx}" ${unlocked ? '' : 'disabled'}>${ROMAN[idx]}. ${b.name}${unlocked ? '' : ' (Locked)'}</option>`;
    }).join('');
    const selIdx = Math.min(prevIdx, this.save.data.unlockedBiomes - 1);
    this.biomeSelect.value = String(selIdx);
    this.engine.setMenuPreview(this.save.data.selectedHero, BIOME_ORDER[selIdx]);

    if (this.overclockSelect) {
      const maxOc = this.save.data.maxOverclockUnlocked || 0;
      const ocLabels = ['Standard', 'Overclock I (+25%)', 'Overclock II (+50%)', 'Overclock III (+75%)', 'Overclock IV (+100%)', 'Overclock V (+125%)'];
      this.overclockSelect.innerHTML = ocLabels
        .map((lbl, idx) => `<option value="${idx}" ${idx <= maxOc ? '' : 'disabled'}>${lbl}${idx <= maxOc ? '' : ' (Win IV)'}</option>`)
        .join('');
      const selOc = Math.min(this.save.data.selectedOverclock || 0, maxOc);
      this.overclockSelect.value = String(selOc);
    }

    document.getElementById('badge-daily')!.classList.toggle('hidden', !this.save.canClaimDaily());
    document.getElementById('badge-ach')!.classList.toggle('hidden', this.save.getClaimableAchievements().length === 0);

    const offEl = document.getElementById('offline-banner')!;
    if (this.save.pendingOfflineSalvage > 0) {
      offEl.classList.remove('hidden');
      const hrs = Math.floor(this.save.offlineMinutesAway / 60);
      const mins = this.save.offlineMinutesAway % 60;
      const tStr = hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;
      document.getElementById('offline-detail')!.textContent = `+${this.save.pendingOfflineSalvage} Salvage Cores (${tStr} away)`;
    } else {
      offEl.classList.add('hidden');
    }

    const iapBtn = document.getElementById('btn-remove-ads')!;
    if (this.portal.allowExternalIAP && !this.save.data.removeAdsOwned) {
      iapBtn.classList.remove('hidden');
    } else {
      iapBtn.classList.add('hidden');
    }

    this.drawHeroPreview();
  }

  private drawHeroPreview(): void {
    const ctx = this.heroPreviewCanvas.getContext('2d');
    if (!ctx || !this.assets.loaded) return;
    ctx.clearRect(0, 0, this.heroPreviewCanvas.width, this.heroPreviewCanvas.height);
    const sheet = this.assets.heroes[this.save.data.selectedHero];
    if (!sheet) return;
    const frame = Math.floor(this.previewTimer * 2.4) % 2;
    this.assets.drawCharacterFrame(ctx, sheet, frame, 56, 98, 94, false);
  }

  private drawHudHeroMini(): void {
    if (!this.hudHeroMini || !this.assets.loaded) return;
    const ctx = this.hudHeroMini.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, this.hudHeroMini.width, this.hudHeroMini.height);
    const sheet = this.assets.heroes[this.save.data.selectedHero];
    if (!sheet) return;
    this.assets.drawCharacterFrame(ctx, sheet, 0, 22, 42, 40, false);
  }

  private async startExpedition(): Promise<void> {
    this.audio.unlock();
    if (!this.assets.loaded) {
      this.showToast('Loading citadel assets...');
      await this.assets.loadAll();
    }
    const startBiome = Math.max(0, Number(this.biomeSelect.value || 0));
    const maxOc = this.save.data.maxOverclockUnlocked || 0;
    const overclock = Math.min(maxOc, Math.max(0, Number(this.overclockSelect?.value || 0)));
    this.titleScreen.classList.add('hidden');
    this.hud.classList.remove('hidden');
    this.closeModal();
    this.drawHudHeroMini();
    this.portal.clearMenuBanner();
    this.portal.gameplayStart();
    this.engine.startNewRun(this.save.data.selectedHero, startBiome, overclock);
  }

  public updateHud(hud: HudSnapshot): void {
    const set = (id: string, val: string) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };

    const hpPct = Math.max(0, Math.min(100, (hud.hp / Math.max(1, hud.maxHp)) * 100));
    const armPct = Math.max(0, Math.min(100, (hud.armor / Math.max(1, hud.maxArmor)) * 100));
    document.getElementById('hud-hp-fill')!.style.width = `${hpPct}%`;
    const lag = document.getElementById('hud-hp-lag');
    if (lag) lag.style.width = `${hpPct}%`;
    document.getElementById('hud-armor-fill')!.style.width = `${armPct}%`;
    document.getElementById('hud-dash-fill')!.style.width = `${hud.dashReadyRatio * 100}%`;

    set('hud-hp-text', `${hud.hp} / ${hud.maxHp}`);
    set('hud-armor-text', `${hud.armor} / ${hud.maxArmor}`);
    set('hud-salvage', String(hud.runSalvage));
    set('hud-mods', String(hud.upgradeCount));
    set('hud-biome-name', `${ROMAN[hud.biomeIndex] || hud.biomeIndex + 1}. ${hud.biomeName}`);
    set('hud-room-type', hud.roomType);
    set('hud-room-prog', `${hud.roomsClearedInFloor}/${hud.totalRoomsInFloor}`);

    // Signature Skill Medallion & Touch Button sync
    const skillReady = hud.skillReadyRatio >= 0.999;
    set('hud-skill-name', hud.skillName);
    set('hud-skill-cd', skillReady ? 'RDY' : `${hud.skillCooldownLeft}s`);
    const skillFill = document.getElementById('hud-skill-fill');
    if (skillFill) skillFill.style.width = `${hud.skillReadyRatio * 100}%`;
    document.getElementById('hud-skill-btn')?.classList.toggle('ready', skillReady);
    document.getElementById('touch-skill-btn')?.classList.toggle('cooling', !skillReady);

    // Blueprint Synergies & Overclock badges
    const synWrap = document.getElementById('hud-synergies-wrap');
    if (synWrap) {
      synWrap.classList.toggle('hidden', hud.synergyCount <= 0);
      set('hud-synergies', String(hud.synergyCount));
    }
    const ocBadge = document.getElementById('hud-overclock-badge');
    if (ocBadge) {
      ocBadge.classList.toggle('hidden', hud.overclockLevel <= 0);
      ocBadge.textContent = `OC ${['I', 'II', 'III', 'IV', 'V'][hud.overclockLevel - 1] || hud.overclockLevel}`;
    }

    const bossWrap = document.getElementById('hud-boss-wrap')!;
    if (hud.bossActive) {
      bossWrap.classList.remove('hidden');
      set('hud-boss-name', hud.bossName.toUpperCase());
      set('hud-boss-sub', hud.bossTitle);
      set('hud-boss-phase', `PHASE ${ROMAN[hud.bossPhase - 1] || hud.bossPhase}`);
      document.getElementById('hud-boss-fill')!.style.width = `${Math.max(0, (hud.bossHp / Math.max(1, hud.bossMaxHp)) * 100)}%`;
    } else {
      bossWrap.classList.add('hidden');
    }

    const promptEl = document.getElementById('hud-prompt')!;
    if (hud.canInteractPrompt) {
      promptEl.textContent = hud.canInteractPrompt;
      promptEl.classList.remove('hidden');
    } else {
      promptEl.classList.add('hidden');
    }

    this.touchControlsEl.classList.toggle('hidden', !this.input.touchState.visible);
    renderMinimap(this.minimapCanvas, hud.floor, this.save.data.settings.theme);
  }

  // ==================== CRAFTED MODALS ====================

  private openModal(html: string): void {
    this.modalCard.innerHTML = html;
    this.modalBackdrop.classList.remove('hidden');
  }

  public closeModal(): void {
    this.modalBackdrop.classList.add('hidden');
    this.modalCard.innerHTML = '';
  }

  public openUpgradeModal(choices: UpgradeDef[], source: 'room' | 'armory' | 'challenge' | 'shop'): void {
    this.upgradeRerollUsed = false;
    this.renderUpgradeModal(choices, source);
  }

  private renderUpgradeModal(choices: UpgradeDef[], source: 'room' | 'armory' | 'challenge' | 'shop'): void {
    const title =
      source === 'armory'
        ? 'Armory Tactical Bench'
        : source === 'challenge'
          ? 'Challenge Chamber Cache'
          : source === 'shop'
            ? 'Quartermaster Blueprint Cache'
            : 'Chamber Cleared — Select 1 Module';

    this.openModal(`
      <div class="modal-head">
        <h2>${title}</h2>
        <span class="role-emblem">Mechanical Blueprint</span>
      </div>
      <div class="modal-body">
        <p class="narrative-text">Choose one calibrated mechanical module to install directly onto your expedition armor rig. Pairing compatible modules automatically activates high-impact Blueprint Synergies.</p>
        <div class="cards-3">
          ${choices
            .map((u) => {
              const stacks = this.engine.installedUpgrades[u.id] || 0;
              const synMatch = BLUEPRINT_SYNERGIES.find(
                (s) =>
                  !this.engine.activeSynergies.has(s.id) &&
                  ((s.requires[0] === u.id && (this.engine.installedUpgrades[s.requires[1]] || 0) > 0) ||
                    (s.requires[1] === u.id && (this.engine.installedUpgrades[s.requires[0]] || 0) > 0))
              );
              return `
                <button class="choice-card cat-${u.category}" data-upg="${u.id}" type="button">
                  <div>
                    <span class="cat-pill">${u.category} • Rank ${stacks}/${u.maxStacks}</span>
                    <h3>${u.name}</h3>
                    <p>${u.description}</p>
                    ${synMatch ? `<span class="synergy-badge">SYNERGY: ${synMatch.name}</span>` : ''}
                  </div>
                  <span class="forge-btn small primary">Install Module</span>
                </button>
              `;
            })
            .join('')}
        </div>
      </div>
      <div class="modal-foot">
        ${
          !this.upgradeRerollUsed
            ? `<button id="btn-reroll-upg" class="forge-btn gold small" type="button">Reroll Blueprints (Rewarded)</button>`
            : ''
        }
      </div>
    `);

    this.modalCard.querySelectorAll<HTMLButtonElement>('[data-upg]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.audio.playUiClick();
        const id = btn.dataset.upg!;
        this.closeModal();
        this.engine.applyUpgrade(id);
      });
    });

    document.getElementById('btn-reroll-upg')?.addEventListener('click', () => {
      this.audio.playUiClick();
      void this.portal.showRewarded('Reroll Tactical Modules').then((ok) => {
        if (ok) {
          this.upgradeRerollUsed = true;
          this.renderUpgradeModal(this.engine.rollUpgradeChoices(3), source);
        }
      });
    });
  }

  public openRoomWorkshopModal(hp: number, maxHp: number): void {
    this.openModal(`
      <div class="modal-head">
        <h2>Field Workshop Bench</h2>
        <span class="role-emblem">Hull: ${Math.ceil(hp)} / ${maxHp}</span>
      </div>
      <div class="modal-body">
        <p class="narrative-text">An intact mechanical maintenance station stands clear of hostiles. Select one field calibration service before advancing deeper into the citadel.</p>
        <div class="cards-2">
          <button id="ws-repair" class="choice-card cat-defense" type="button">
            <div>
              <span class="cat-pill">Maintenance</span>
              <h3>Hull & Plate Repair</h3>
              <p>Restore 50% of Max HP and recharge +25 Barrier Plating immediately.</p>
            </div>
            <span class="forge-btn small primary">Repair Rig</span>
          </button>
          <button id="ws-reinforce" class="choice-card cat-offense" type="button">
            <div>
              <span class="cat-pill">Calibration</span>
              <h3>Temper Alloy Edge</h3>
              <p>Permanently boost weapon damage by +15% and Precision Strike chance by +8% for this run.</p>
            </div>
            <span class="forge-btn small gold">Calibrate Weapon</span>
          </button>
        </div>
      </div>
    `);
    document.getElementById('ws-repair')?.addEventListener('click', () => {
      this.closeModal();
      this.engine.applyWorkshopChoice('repair');
    });
    document.getElementById('ws-reinforce')?.addEventListener('click', () => {
      this.closeModal();
      this.engine.applyWorkshopChoice('reinforce');
    });
  }

  public openShopModal(runSalvage: number, purchases: { repair: boolean; armor: boolean; module: boolean }): void {
    const render = (salvage: number) => {
      this.openModal(`
        <div class="modal-head">
          <h2>Quartermaster Field Counter</h2>
          <span class="salvage-crest"><strong>${salvage} Run Cores</strong></span>
        </div>
        <div class="modal-body">
          <p class="narrative-text">Exchange Salvage Cores recovered during this expedition for deterministic field supplies. Every stock item carries a fixed cost with zero randomized draws.</p>
          <div class="cards-3">
            <button id="shop-repair" class="choice-card cat-defense" type="button" ${purchases.repair || salvage < 25 ? 'disabled' : ''}>
              <div>
                <span class="cat-pill">25 Run Cores</span>
                <h3>Field Repair Pack</h3>
                <p>Restore 45% of your maximum Hull HP immediately before advancing.</p>
              </div>
              <span class="forge-btn small ${purchases.repair ? 'ghost' : 'primary'}">${purchases.repair ? 'Purchased' : 'Buy (25)'}</span>
            </button>
            <button id="shop-armor" class="choice-card cat-utility" type="button" ${purchases.armor || salvage < 30 ? 'disabled' : ''}>
              <div>
                <span class="cat-pill">30 Run Cores</span>
                <h3>Barrier Bulkhead Plate</h3>
                <p>Increase Max Barrier Armor by +20 and recharge +35 Armor immediately.</p>
              </div>
              <span class="forge-btn small ${purchases.armor ? 'ghost' : 'primary'}">${purchases.armor ? 'Purchased' : 'Buy (30)'}</span>
            </button>
            <button id="shop-module" class="choice-card cat-offense" type="button" ${purchases.module || salvage < 45 ? 'disabled' : ''}>
              <div>
                <span class="cat-pill">45 Run Cores</span>
                <h3>Tactical Blueprint</h3>
                <p>Inspect and install 1 of 3 calibrated mechanical modules directly onto your rig.</p>
              </div>
              <span class="forge-btn small ${purchases.module ? 'ghost' : 'gold'}">${purchases.module ? 'Purchased' : 'Buy (45)'}</span>
            </button>
          </div>
        </div>
        <div class="modal-foot">
          <button id="close-shop" class="forge-btn primary" type="button">Return to Chamber</button>
        </div>
      `);

      document.getElementById('shop-repair')?.addEventListener('click', () => {
        if (this.engine.buyShopItem('repair')) {
          render(Math.max(0, salvage - 25));
        }
      });
      document.getElementById('shop-armor')?.addEventListener('click', () => {
        if (this.engine.buyShopItem('armor')) {
          render(Math.max(0, salvage - 30));
        }
      });
      document.getElementById('shop-module')?.addEventListener('click', () => {
        this.engine.buyShopItem('module');
      });
      document.getElementById('close-shop')?.addEventListener('click', () => {
        this.audio.playUiClick();
        this.closeModal();
        this.engine.closeShop();
      });
    };
    render(runSalvage);
  }

  public openPauseModal(): void {
    if (this.engine.state !== 'playing' && this.engine.state !== 'paused') return;
    this.engine.state = 'paused';
    this.portal.gameplayStop();
    this.openModal(`
      <div class="modal-head">
        <h2>Expedition Paused</h2>
        <span class="role-emblem">Suspended</span>
      </div>
      <div class="modal-body">
        <p class="narrative-text">Combat simulation and mechanical timers are safely paused. Resume whenever ready, switch Light or Dark display mode, or return to Base Camp with all Salvage Cores recovered so far.</p>
        <div class="setting-row">
          <span>Display Theme</span>
          <button id="pause-theme-btn" class="engraved-chip" type="button">${this.save.data.settings.theme === 'light' ? 'Light Mode' : 'Dark Mode'}</button>
        </div>
        <div class="setting-row">
          <span>Tactile Mechanical SFX</span>
          <input id="pause-sfx" type="range" min="0" max="100" value="${Math.round(this.save.data.settings.sfxVolume * 100)}" />
        </div>
      </div>
      <div class="modal-foot">
        <button id="pause-quit" class="forge-btn ghost" type="button">Retreat to Base Camp</button>
        <button id="pause-resume" class="forge-btn primary" type="button">Resume Expedition</button>
      </div>
    `);

    document.getElementById('pause-theme-btn')?.addEventListener('click', (e) => {
      const next = this.save.data.settings.theme === 'light' ? 'dark' : 'light';
      this.applyTheme(next);
      this.save.save();
      (e.currentTarget as HTMLElement).textContent = next === 'light' ? 'Light Mode' : 'Dark Mode';
    });

    document.getElementById('pause-sfx')?.addEventListener('input', (e) => {
      const v = Number((e.target as HTMLInputElement).value) / 100;
      this.save.data.settings.sfxVolume = v;
      this.audio.setVolumes(v, this.save.data.settings.ambientVolume);
      this.save.save();
    });

    document.getElementById('pause-resume')?.addEventListener('click', () => {
      this.audio.playUiClick();
      this.closeModal();
      this.engine.state = 'playing';
      this.portal.gameplayStart();
    });

    document.getElementById('pause-quit')?.addEventListener('click', () => {
      this.audio.playUiClick();
      this.engine.finalizeDefeat();
    });
  }

  public openReviveModal(summary: RunSummary): void {
    this.portal.gameplayStop();
    this.openModal(`
      <div class="modal-head">
        <h2>Armor Integrity Critical</h2>
        <span class="role-emblem">1x Field Revive Ready</span>
      </div>
      <div class="modal-body">
        <p class="narrative-text">Your armor rig sustained critical structural damage inside ${summary.biomeName}. Deploy an emergency pneumatic supply drop once per expedition to resume with 65% HP and a defensive shockwave.</p>
      </div>
      <div class="modal-foot">
        <button id="btn-skip-revive" class="forge-btn ghost" type="button">Conclude Run</button>
        <button id="btn-do-revive" class="forge-btn gold" type="button">Field Revive (Rewarded)</button>
      </div>
    `);

    document.getElementById('btn-skip-revive')?.addEventListener('click', () => {
      this.closeModal();
      this.engine.finalizeDefeat();
    });

    document.getElementById('btn-do-revive')?.addEventListener('click', () => {
      void this.portal.showRewarded('Emergency 1x Field Revive').then((ok) => {
        if (ok) {
          this.closeModal();
          this.portal.gameplayStart();
          this.engine.revivePlayer();
        } else {
          this.showToast('Revive supply cancelled.');
        }
      });
    });
  }

  public openRunSummaryModal(summary: RunSummary): void {
    this.lastSummary = summary;
    this.portal.gameplayStop();
    if (summary.victory) this.portal.happytime();
    this.renderRunSummaryModal(summary);
  }

  private renderRunSummaryModal(s: RunSummary): void {
    const ocTag = s.overclockLevel > 0 ? ` • Overclock ${['I', 'II', 'III', 'IV', 'V'][s.overclockLevel - 1] || s.overclockLevel}` : '';
    this.openModal(`
      <div class="modal-head">
        <h2>${s.victory ? 'CITADEL CONQUERED' : 'Expedition Concluded'}</h2>
        <span class="role-emblem">Wing ${ROMAN[s.biomeReached - 1] || s.biomeReached}: ${s.biomeName}${ocTag}</span>
      </div>
      <div class="modal-body">
        <p class="narrative-text">${
          s.victory
            ? 'Every mechanical guardian across all four wings has been dismantled. Your expedition survey of the Ironbound Citadel stands complete, and a full reserve of Salvage Cores has been transported to Base Camp.'
            : 'Your expedition rig safely extracted to Base Camp with every recovered Salvage Core preserved. Reinforce permanent systems in the Base Workshop or equip a specialized armor suit before redeploying.'
        }</p>
        <div class="metrics-strip">
          <div class="stat-cell"><span>Chambers</span><strong>${s.roomsCleared}</strong></div>
          <div class="stat-cell"><span>Constructs</span><strong>${s.enemiesDefeated}</strong></div>
          <div class="stat-cell"><span>Bosses</span><strong>${s.bossesDefeated}</strong></div>
          <div class="stat-cell"><span>Salvage</span><strong>+${s.salvageEarned}</strong></div>
        </div>
      </div>
      <div class="modal-foot">
        ${
          !s.doubledReward
            ? `<button id="btn-2x-run" class="forge-btn gold" type="button">2x Salvage (+${s.salvageEarned})</button>`
            : ''
        }
        <button id="btn-sum-menu" class="forge-btn ghost" type="button">Base Camp</button>
        <button id="btn-sum-retry" class="forge-btn primary" type="button">Deploy Again</button>
      </div>
    `);

    document.getElementById('btn-2x-run')?.addEventListener('click', () => {
      void this.portal.showRewarded('Double Expedition Salvage').then((ok) => {
        if (ok && this.lastSummary && !this.lastSummary.doubledReward) {
          this.save.addSalvage(this.lastSummary.salvageEarned);
          this.save.save();
          this.lastSummary.salvageEarned *= 2;
          this.lastSummary.doubledReward = true;
          this.audio.playPickup();
          this.renderRunSummaryModal(this.lastSummary);
        }
      });
    });

    document.getElementById('btn-sum-menu')?.addEventListener('click', () => {
      void this.portal.showInterstitial().then(() => this.showTitleScreen());
    });

    document.getElementById('btn-sum-retry')?.addEventListener('click', () => {
      void this.portal.showInterstitial().then(() => void this.startExpedition());
    });
  }

  public openOnboardingModal(): void {
    this.openModal(`
      <div class="modal-head">
        <h2>Expedition Briefing</h2>
        <span class="role-emblem">Field Manual</span>
      </div>
      <div class="modal-body">
        <p class="narrative-text">Welcome to Ironbound Citadel, a precision 2D mechanical action roguelike. Advance through procedurally connected chambers, chain 3-hit combos, trigger your hero's Signature Skill, detonate pressurized barrels, and bait charging Bosses into stone pillars to stun them.</p>
        <div class="cards-3">
          <div class="choice-card cat-mobility" style="cursor:default">
            <span class="cat-pill">I • Movement & Dash</span>
            <h3>Navigate & Evade</h3>
            <p>Desktop: WASD/Arrows to move, Space/Shift/Right-Click to dash through bolts for Perfect Evades. Mobile: Left joystick + DASH.</p>
          </div>
          <div class="choice-card cat-offense" style="cursor:default">
            <span class="cat-pill">II • Combat & Q Skill</span>
            <h3>Combos & Signature Skill</h3>
            <p>Aim with Mouse & Left-Click (or J) for 3-hit finishers. Press Q / K (or SKILL) to unleash each suit's unique mechanical Signature Skill.</p>
          </div>
          <div class="choice-card cat-defense" style="cursor:default">
            <span class="cat-pill">III • Synergies & Arena</span>
            <h3>Barrels, Shops & Pillars</h3>
            <p>Pair compatible modules to activate Blueprint Synergies, visit Quartermaster Counters, and smash red barrels or stun charging Bosses on stone pillars.</p>
          </div>
        </div>
      </div>
      <div class="modal-foot">
        <button id="btn-onboard-done" class="forge-btn primary" type="button">Begin Expedition</button>
      </div>
    `);
    document.getElementById('btn-onboard-done')?.addEventListener('click', () => {
      this.save.data.settings.onboardingCompleted = true;
      this.save.save();
      this.closeModal();
    });
  }

  private openLoadoutsModal(): void {
    const render = () => {
      this.openModal(`
        <div class="modal-head">
          <h2>Armory Loadouts</h2>
          <span class="salvage-crest"><strong>${this.save.data.salvage} Cores</strong></span>
        </div>
        <div class="modal-body">
          <div class="cards-2">
            ${HERO_ORDER.map((id) => {
              const h = HERO_LOADOUTS[id];
              const owned = this.save.data.unlockedHeroes.includes(id);
              const active = this.save.data.selectedHero === id;
              return `
                <div class="choice-card cat-${id === 'bastion' ? 'defense' : id === 'strider' ? 'mobility' : id === 'engineer' ? 'utility' : 'offense'}" style="cursor:default; ${active ? 'border-color: var(--border-brass);' : ''}">
                  <div class="loadout-card-top">
                    <div>
                      <span class="cat-pill">${h.role}</span>
                      <h3>${h.name}</h3>
                    </div>
                    <div class="loadout-mini-stage">
                      <canvas data-hero-canvas="${id}" width="64" height="64"></canvas>
                    </div>
                  </div>
                  <div>
                    <p>${h.description}</p>
                    <p style="margin-top:5px; font-size:0.75rem; color:var(--steel); font-weight:700;">Q Skill — ${h.skill.name} (${h.skill.cooldown}s): ${h.skill.description}</p>
                    <p style="margin-top:5px; font-weight:800; color:var(--ink);">HP ${h.maxHp} • ARM ${h.armor} • DMG ${h.damage} • SPD ${h.speed}</p>
                  </div>
                  <button class="forge-btn small ${active ? 'ghost' : owned ? 'primary' : 'gold'}" data-hero="${id}" type="button" ${
                    active || (!owned && this.save.data.salvage < h.cost) ? 'disabled' : ''
                  }>
                    ${active ? 'Equipped' : owned ? 'Equip Loadout' : `Unlock (${h.cost} Cores)`}
                  </button>
                </div>
              `;
            }).join('')}
          </div>
        </div>
        <div class="modal-foot">
          <button id="close-mod" class="forge-btn ghost" type="button">Close</button>
        </div>
      `);

      // Render crisp Hero sprite portraits inside every Loadout card
      this.modalCard.querySelectorAll<HTMLCanvasElement>('[data-hero-canvas]').forEach((cv) => {
        const hid = cv.dataset.heroCanvas as HeroId;
        const sheet = this.assets.heroes[hid];
        const ctx = cv.getContext('2d');
        if (sheet && ctx) {
          ctx.clearRect(0, 0, cv.width, cv.height);
          this.assets.drawCharacterFrame(ctx, sheet, 0, 32, 60, 56, false);
        }
      });

      this.modalCard.querySelectorAll<HTMLButtonElement>('[data-hero]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.hero as HeroId;
          if (this.save.unlockHero(id, HERO_LOADOUTS[id].cost)) {
            this.audio.playPickup();
            this.refreshTitleScreen();
            render();
          }
        });
      });
      document.getElementById('close-mod')?.addEventListener('click', () => this.closeModal());
    };
    render();
  }

  private openWorkshopModal(): void {
    const render = () => {
      this.openModal(`
        <div class="modal-head">
          <h2>Base Camp Workshop</h2>
          <span class="salvage-crest"><strong>${this.save.data.salvage} Cores</strong></span>
        </div>
        <div class="modal-body">
          <p class="narrative-text">Invest recovered Salvage Cores into permanent mechanical enhancements that persist across every future expedition in all four citadel wings.</p>
          <div class="cards-2">
            ${META_UPGRADES.map((m) => {
              const lvl = this.save.data.metaLevels[m.id] || 0;
              const maxed = lvl >= m.maxLevel;
              const cost = this.save.getMetaCost(m.id);
              return `
                <div class="choice-card cat-utility" style="cursor:default">
                  <div>
                    <span class="cat-pill">Rank ${lvl} / ${m.maxLevel} • ${m.effectPerLevel}</span>
                    <h3>${m.name}</h3>
                    <p>${m.description}</p>
                  </div>
                  <button class="forge-btn small ${maxed ? 'ghost' : 'primary'}" data-meta="${m.id}" type="button" ${
                    maxed || this.save.data.salvage < cost ? 'disabled' : ''
                  }>
                    ${maxed ? 'Max Rank' : `Upgrade (${cost} Cores)`}
                  </button>
                </div>
              `;
            }).join('')}
          </div>
        </div>
        <div class="modal-foot">
          <button id="close-mod" class="forge-btn ghost" type="button">Close</button>
        </div>
      `);

      this.modalCard.querySelectorAll<HTMLButtonElement>('[data-meta]').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (this.save.buyMetaUpgrade(btn.dataset.meta!)) {
            this.audio.playPickup();
            this.refreshTitleScreen();
            render();
          }
        });
      });
      document.getElementById('close-mod')?.addEventListener('click', () => this.closeModal());
    };
    render();
  }

  private openDailyModal(): void {
    const render = () => {
      const canClaim = this.save.canClaimDaily();
      const completed = this.save.data.dailyStreak % DAILY_MILESTONES.length;
      const nextIdx = completed;

      this.openModal(`
        <div class="modal-head">
          <h2>Daily Expedition Supplies</h2>
          <span class="role-emblem">Deterministic 7-Day Track</span>
        </div>
        <div class="modal-body">
          <p class="narrative-text">Collect guaranteed daily Salvage Core shipments at Base Camp. Every daily milestone is fixed and transparent with zero chance spins or gambling mechanics.</p>
          <div class="daily-grid">
            ${DAILY_MILESTONES.map((d, idx) => {
              const cls = idx < completed ? 'claimed' : idx === nextIdx && canClaim ? 'next' : '';
              return `
                <div class="daily-tile ${cls}">
                  <span>${d.label}</span>
                  <strong>+${d.salvage}</strong>
                  <span>${idx < completed ? 'Claimed' : d.bonusText || ''}</span>
                </div>
              `;
            }).join('')}
          </div>
        </div>
        <div class="modal-foot">
          <button id="close-mod" class="forge-btn ghost" type="button">Close</button>
          <button id="btn-claim-daily" class="forge-btn primary" type="button" ${canClaim ? '' : 'disabled'}>
            ${canClaim ? `Claim Day ${nextIdx + 1} (+${DAILY_MILESTONES[nextIdx].salvage} Cores)` : 'Claimed Today'}
          </button>
        </div>
      `);

      document.getElementById('btn-claim-daily')?.addEventListener('click', () => {
        const res = this.save.claimDailyReward();
        if (res) {
          this.audio.playPickup();
          this.showToast(`Daily Supply Claimed: +${res.salvage} Salvage Cores!`);
          this.refreshTitleScreen();
          render();
        }
      });
      document.getElementById('close-mod')?.addEventListener('click', () => this.closeModal());
    };
    render();
  }

  private openAchievementsModal(): void {
    const render = () => {
      this.openModal(`
        <div class="modal-head">
          <h2>Citadel Achievements</h2>
          <span class="role-emblem">${this.save.data.claimedAchievements.length} / ${ACHIEVEMENTS.length} Claimed</span>
        </div>
        <div class="modal-body">
          ${ACHIEVEMENTS.map((a) => {
            const val = this.save.data.stats[a.statKey];
            const claimed = this.save.data.claimedAchievements.includes(a.id);
            const ready = !claimed && val >= a.target;
            return `
              <div class="ach-row">
                <div>
                  <h4>${a.title} <span style="color:var(--ink-muted); font-size:0.75rem">(${Math.min(val, a.target)}/${a.target})</span></h4>
                  <p>${a.description}</p>
                </div>
                <button class="forge-btn small ${ready ? 'gold' : 'ghost'}" data-ach="${a.id}" type="button" ${ready ? '' : 'disabled'}>
                  ${claimed ? 'Claimed' : `+${a.reward}`}
                </button>
              </div>
            `;
          }).join('')}
        </div>
        <div class="modal-foot">
          <button id="close-mod" class="forge-btn ghost" type="button">Close</button>
        </div>
      `);

      this.modalCard.querySelectorAll<HTMLButtonElement>('[data-ach]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const rew = this.save.claimAchievement(btn.dataset.ach!);
          if (rew > 0) {
            this.audio.playPickup();
            this.showToast(`Achievement Claimed: +${rew} Salvage Cores!`);
            this.refreshTitleScreen();
            render();
          }
        });
      });
      document.getElementById('close-mod')?.addEventListener('click', () => this.closeModal());
    };
    render();
  }

  private openSettingsModal(): void {
    const s = this.save.data.settings;
    this.openModal(`
      <div class="modal-head">
        <h2>Settings</h2>
        <span class="role-emblem">Preferences</span>
      </div>
      <div class="modal-body">
        <div class="setting-row">
          <span>Display Theme (Default: Light)</span>
          <div style="display:flex; gap:6px">
            <button id="set-light" class="forge-btn small ${s.theme === 'light' ? 'primary' : 'ghost'}" type="button">Light</button>
            <button id="set-dark" class="forge-btn small ${s.theme === 'dark' ? 'primary' : 'ghost'}" type="button">Dark</button>
          </div>
        </div>
        <div class="setting-row">
          <span>Tactile Mechanical SFX</span>
          <input id="set-sfx" type="range" min="0" max="100" value="${Math.round(s.sfxVolume * 100)}" />
        </div>
        <div class="setting-row">
          <span>Natural Environmental Ambience (Non-Musical)</span>
          <input id="set-amb" type="range" min="0" max="100" value="${Math.round(s.ambientVolume * 100)}" />
        </div>
        <div class="setting-row">
          <span>Camera Impact Shake</span>
          <input id="set-shake" type="checkbox" ${s.screenShake ? 'checked' : ''} />
        </div>
        <div class="setting-row">
          <span>Mobile Virtual Controls</span>
          <select id="set-touch" style="padding:5px 8px;">
            <option value="auto" ${s.touchControls === 'auto' ? 'selected' : ''}>Auto-Detect</option>
            <option value="on" ${s.touchControls === 'on' ? 'selected' : ''}>Always Show</option>
            <option value="off" ${s.touchControls === 'off' ? 'selected' : ''}>Hidden</option>
          </select>
        </div>
      </div>
      <div class="modal-foot">
        <button id="set-reset" class="forge-btn danger small" type="button">Reset Save</button>
        <button id="close-mod" class="forge-btn primary" type="button">Done</button>
      </div>
    `);

    document.getElementById('set-light')?.addEventListener('click', () => {
      this.applyTheme('light');
      this.save.save();
      this.openSettingsModal();
    });
    document.getElementById('set-dark')?.addEventListener('click', () => {
      this.applyTheme('dark');
      this.save.save();
      this.openSettingsModal();
    });
    document.getElementById('set-sfx')?.addEventListener('input', (e) => {
      const v = Number((e.target as HTMLInputElement).value) / 100;
      this.save.data.settings.sfxVolume = v;
      this.audio.setVolumes(v, this.save.data.settings.ambientVolume);
      this.save.save();
    });
    document.getElementById('set-amb')?.addEventListener('input', (e) => {
      const v = Number((e.target as HTMLInputElement).value) / 100;
      this.save.data.settings.ambientVolume = v;
      this.audio.setVolumes(this.save.data.settings.sfxVolume, v);
      this.save.save();
    });
    document.getElementById('set-shake')?.addEventListener('change', (e) => {
      this.save.data.settings.screenShake = (e.target as HTMLInputElement).checked;
      this.save.save();
    });
    document.getElementById('set-touch')?.addEventListener('change', (e) => {
      const val = (e.target as HTMLSelectElement).value as 'auto' | 'on' | 'off';
      this.save.data.settings.touchControls = val;
      this.input.setTouchPreference(val);
      this.save.save();
    });
    document.getElementById('set-reset')?.addEventListener('click', () => {
      this.save.resetProgress();
      this.showToast('Save data reset.');
      this.refreshTitleScreen();
      this.closeModal();
    });
    document.getElementById('close-mod')?.addEventListener('click', () => this.closeModal());
  }

  private openAboutModal(): void {
    const version = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.0.0';
    this.openModal(`
      <div class="modal-head">
        <h2>About Ironbound Citadel</h2>
        <span class="role-emblem">v${version} • ${this.portal.platform.toUpperCase()}</span>
      </div>
      <div class="modal-body">
        <div style="display:flex; align-items:center; gap:14px;">
          <img src="./assets/branding/game_icon_192.png" alt="Icon" style="width:66px; height:66px; border-radius:10px; border:2px solid var(--border-brass);" />
          <div>
            <h3>F7 Developer</h3>
            <p style="font-size:0.8rem; color:var(--ink-muted)">Built for CrazyGames, Poki, Itch.io & Standalone Web Portals</p>
          </div>
        </div>
        <p class="narrative-text">Ironbound Citadel is an original 2D top-down mechanical action roguelike engineered for instant browser play across desktop and mobile devices. Chart procedurally connected fortress wings across the Sandstone Courtyard, Clockwork Foundry, Mossy Cistern, and Obsidian Spire while enhancing your armor rig with purely tactical engineering modules.</p>
        <p class="narrative-text">Engineered to F7 Developer standards: light-first architectural typography with dark mode support, strictly non-musical natural ambient soundscapes and layered tactile SFX, deterministic progression without gambling mechanics, and clean faceless armored constructs throughout.</p>
      </div>
      <div class="modal-foot">
        <button id="close-mod" class="forge-btn primary" type="button">Close</button>
      </div>
    `);
    document.getElementById('close-mod')?.addEventListener('click', () => this.closeModal());
  }

  private openRateModal(): void {
    let selected = 5;
    const render = () => {
      this.openModal(`
        <div class="modal-head">
          <h2>Rate Ironbound Citadel</h2>
          <span class="role-emblem">F7 Developer</span>
        </div>
        <div class="modal-body">
          <p class="narrative-text">Enjoying your expeditions across the four mechanical wings of the Ironbound Citadel? Choose a star rating below to share feedback with F7 Developer and support future updates.</p>
          <div class="stars-row">
            ${[1, 2, 3, 4, 5]
              .map(
                (n) =>
                  `<button class="star-btn ${n <= selected ? 'lit' : ''}" data-star="${n}" type="button" aria-label="${n} Stars">★</button>`
              )
              .join('')}
          </div>
        </div>
        <div class="modal-foot">
          <button id="close-mod" class="forge-btn ghost" type="button">Later</button>
          <button id="submit-rate" class="forge-btn primary" type="button">Submit ${selected}★ Rating</button>
        </div>
      `);
      this.modalCard.querySelectorAll<HTMLButtonElement>('[data-star]').forEach((b) => {
        b.addEventListener('click', () => {
          selected = Number(b.dataset.star);
          render();
        });
      });
      document.getElementById('submit-rate')?.addEventListener('click', () => {
        this.save.data.ratedApp = true;
        this.save.save();
        this.showToast(`Thank you for rating Ironbound Citadel ${selected}/5!`);
        this.closeModal();
      });
      document.getElementById('close-mod')?.addEventListener('click', () => this.closeModal());
    };
    render();
  }

  private async handleShare(): Promise<void> {
    const text = `I reached Wing ${this.save.data.stats.highestBiome} and dismantled ${this.save.data.stats.enemiesDefeated} mechanical constructs in Ironbound Citadel by F7 Developer!`;
    const url = window.location.href;
    try {
      if (navigator.share) {
        await navigator.share({ title: 'Ironbound Citadel', text, url });
        this.showToast('Expedition link shared!');
        return;
      }
      await navigator.clipboard.writeText(`${text} ${url}`);
      this.showToast('Share text copied to clipboard!');
    } catch {
      this.showToast(text);
    }
  }

  private openRemoveAdsModal(): void {
    if (!this.portal.allowExternalIAP) return;
    this.openModal(`
      <div class="modal-head">
        <h2>Remove Ads — Standalone Edition</h2>
        <span class="role-emblem">USD 4.99 One-Time</span>
      </div>
      <div class="modal-body">
        <p class="narrative-text">Upgrade the standalone web edition of Ironbound Citadel to permanently disable menu banners and between-run interstitial breaks while unlocking instant ad-free access to Field Revive, Reroll Blueprints, and 2x Salvage bonuses.</p>
      </div>
      <div class="modal-foot">
        <button id="close-mod" class="forge-btn ghost" type="button">Cancel</button>
        <button id="confirm-iap" class="forge-btn gold" type="button">Unlock Ad-Free (USD 4.99)</button>
      </div>
    `);
    document.getElementById('confirm-iap')?.addEventListener('click', () => {
      this.save.data.removeAdsOwned = true;
      this.save.save();
      this.portal.setAdsRemoved(true);
      this.audio.playPickup();
      this.showToast('Ad-Free Standalone Edition activated!');
      this.refreshTitleScreen();
      this.closeModal();
    });
    document.getElementById('close-mod')?.addEventListener('click', () => this.closeModal());
  }
}
