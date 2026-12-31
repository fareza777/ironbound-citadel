import type { HeroId, RunSummary, UpgradeDef } from '../types';
import { BIOMES, BIOME_ORDER, HERO_LOADOUTS, HERO_ORDER } from '../data/GameData';
import type { AssetLoader } from '../engine/AssetLoader';
import type { AudioEngine } from '../audio/AudioEngine';
import type { InputManager } from '../engine/InputManager';
import type { PortalSDK } from '../sdk/PortalSDK';
import { ACHIEVEMENTS, DAILY_MILESTONES, META_UPGRADES, type SaveSystem } from '../save/SaveSystem';
import type { GameEngine, HudSnapshot } from '../game/GameEngine';
import { renderMinimap } from './MinimapRenderer';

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
  private biomeSelect = document.getElementById('biome-select') as HTMLSelectElement;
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

    // Animate hero preview softly on title screen
    const animPreview = () => {
      if (!this.titleScreen.classList.contains('hidden') && this.assets.loaded) {
        this.previewTimer += 0.032;
        this.drawHeroPreview();
      }
      requestAnimationFrame(animPreview);
    };
    requestAnimationFrame(animPreview);

    // Show interactive onboarding once on first visit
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

    click('btn-play', () => this.startExpedition());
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

    // Touch buttons
    this.input.bindTouchButtons(
      document.getElementById('touch-attack-btn'),
      document.getElementById('touch-dash-btn')
    );
  }

  public applyTheme(theme: 'light' | 'dark'): void {
    this.save.data.settings.theme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    this.engine?.setTheme(theme);
    const btn = document.getElementById('btn-theme-quick');
    if (btn) btn.textContent = theme === 'light' ? '☀ Light' : '☾ Dark';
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
      <div class="stat-cell"><span>HP</span><strong>${hp}</strong></div>
      <div class="stat-cell"><span>Armor</span><strong>${arm}</strong></div>
      <div class="stat-cell"><span>Strike</span><strong>${dmg}</strong></div>
      <div class="stat-cell"><span>Speed</span><strong>${spd}</strong></div>
    `;

    // Populate starting biome dropdown (unlocked biomes)
    const prevIdx = Number(this.biomeSelect.value || 0);
    this.biomeSelect.innerHTML = BIOME_ORDER.map((id, idx) => {
      const b = BIOMES[id];
      const unlocked = idx < this.save.data.unlockedBiomes;
      return `<option value="${idx}" ${unlocked ? '' : 'disabled'}>${idx + 1}. ${b.name}${unlocked ? '' : ' (Locked)'}</option>`;
    }).join('');
    this.biomeSelect.value = String(Math.min(prevIdx, this.save.data.unlockedBiomes - 1));

    // Notification dots
    document.getElementById('badge-daily')!.classList.toggle('hidden', !this.save.canClaimDaily());
    document.getElementById('badge-ach')!.classList.toggle('hidden', this.save.getClaimableAchievements().length === 0);

    // Offline banner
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

    // Remove Ads IAP ($4.99) strictly visible ONLY on standalone build when not yet owned!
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
    this.assets.drawCharacterFrame(ctx, sheet, frame, 56, 98, 92, false);
  }

  private async startExpedition(): Promise<void> {
    this.audio.unlock();
    if (!this.assets.loaded) {
      this.showToast('Loading citadel assets...');
      await this.assets.loadAll();
    }
    const startBiome = Math.max(0, Number(this.biomeSelect.value || 0));
    this.titleScreen.classList.add('hidden');
    this.hud.classList.remove('hidden');
    this.closeModal();
    this.portal.clearMenuBanner();
    this.portal.gameplayStart();
    this.engine.startNewRun(this.save.data.selectedHero, startBiome);
  }

  public updateHud(hud: HudSnapshot): void {
    const set = (id: string, val: string) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };

    const hpPct = Math.max(0, Math.min(100, (hud.hp / Math.max(1, hud.maxHp)) * 100));
    const armPct = Math.max(0, Math.min(100, (hud.armor / Math.max(1, hud.maxArmor)) * 100));
    document.getElementById('hud-hp-fill')!.style.width = `${hpPct}%`;
    document.getElementById('hud-armor-fill')!.style.width = `${armPct}%`;
    document.getElementById('hud-dash-fill')!.style.width = `${hud.dashReadyRatio * 100}%`;

    set('hud-hp-text', `${hud.hp} / ${hud.maxHp}`);
    set('hud-armor-text', `${hud.armor} / ${hud.maxArmor}`);
    set('hud-salvage', String(hud.runSalvage));
    set('hud-mods', String(hud.upgradeCount));
    set('hud-biome-name', `${hud.biomeIndex + 1}. ${hud.biomeName}`);
    set('hud-room-type', hud.roomType);
    set('hud-room-prog', `${hud.roomsClearedInFloor}/${hud.totalRoomsInFloor}`);

    const bossWrap = document.getElementById('hud-boss-wrap')!;
    if (hud.bossActive) {
      bossWrap.classList.remove('hidden');
      set('hud-boss-name', hud.bossName);
      set('hud-boss-phase', `PHASE ${hud.bossPhase}`);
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

  // ==================== MODAL HELPERS ====================

  private openModal(html: string): void {
    this.modalCard.innerHTML = html;
    this.modalBackdrop.classList.remove('hidden');
  }

  public closeModal(): void {
    this.modalBackdrop.classList.add('hidden');
    this.modalCard.innerHTML = '';
  }

  // 1. Tactical Upgrade Modal (1 of 3 non-gacha mechanical modules + optional Rewarded Reroll)
  public openUpgradeModal(choices: UpgradeDef[], source: 'room' | 'armory' | 'challenge'): void {
    this.upgradeRerollUsed = false;
    this.renderUpgradeModal(choices, source);
  }

  private renderUpgradeModal(choices: UpgradeDef[], source: 'room' | 'armory' | 'challenge'): void {
    const title =
      source === 'armory'
        ? 'Armory Tactical Bench'
        : source === 'challenge'
          ? 'Challenge Chamber Reward'
          : 'Chamber Cleared — Select 1 Module';

    this.openModal(`
      <div class="modal-head">
        <h2>${title}</h2>
        <span class="role-tag">Mechanical Blueprint</span>
      </div>
      <div class="modal-body">
        <p class="narrative-text">Choose one calibrated mechanical component to install directly onto your expedition rig. All module adjustments take effect immediately for the remainder of this run.</p>
        <div class="cards-3">
          ${choices
            .map((u) => {
              const stacks = this.engine.installedUpgrades[u.id] || 0;
              return `
                <button class="choice-card" data-upg="${u.id}" type="button">
                  <div>
                    <span class="cat-pill">${u.category} • Lv ${stacks}/${u.maxStacks}</span>
                    <h3>${u.name}</h3>
                    <p>${u.description}</p>
                  </div>
                  <span class="btn small primary">Install Module</span>
                </button>
              `;
            })
            .join('')}
        </div>
      </div>
      <div class="modal-foot">
        ${
          !this.upgradeRerollUsed
            ? `<button id="btn-reroll-upg" class="btn accent small" type="button">↻ Reroll Blueprints (Rewarded)</button>`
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

  // 2. Workshop Room Bench Modal
  public openRoomWorkshopModal(hp: number, maxHp: number): void {
    this.openModal(`
      <div class="modal-head">
        <h2>Field Workshop Bench</h2>
        <span class="role-tag">Hull: ${Math.ceil(hp)} / ${maxHp}</span>
      </div>
      <div class="modal-body">
        <p class="narrative-text">An intact mechanical maintenance station stands clear of hostiles. Select one field calibration service before advancing deeper into the citadel.</p>
        <div class="cards-2">
          <button id="ws-repair" class="choice-card" type="button">
            <div>
              <span class="cat-pill">Maintenance</span>
              <h3>Hull & Armor Repair</h3>
              <p>Restore 50% of Max HP and recharge +25 Barrier Armor plating immediately.</p>
            </div>
            <span class="btn small primary">Repair Rig</span>
          </button>
          <button id="ws-reinforce" class="choice-card" type="button">
            <div>
              <span class="cat-pill">Calibration</span>
              <h3>Temper Alloy Edge</h3>
              <p>Permanently boost weapon damage by +15% and Precision Strike chance by +8% for this run.</p>
            </div>
            <span class="btn small accent">Calibrate Weapon</span>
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

  // 3. Pause Modal
  public openPauseModal(): void {
    if (this.engine.state !== 'playing' && this.engine.state !== 'paused') return;
    this.engine.state = 'paused';
    this.portal.gameplayStop();
    this.openModal(`
      <div class="modal-head">
        <h2>Expedition Paused</h2>
        <span class="role-tag">Safe State</span>
      </div>
      <div class="modal-body">
        <p class="narrative-text">Combat simulation and mechanical timers are suspended. Resume when ready, adjust audio or visual theme settings, or withdraw to Base Camp keeping all gathered Salvage Cores.</p>
        <div class="setting-row">
          <span>Visual Theme</span>
          <button id="pause-theme-btn" class="chip-btn" type="button">${this.save.data.settings.theme === 'light' ? '☀ Light Mode' : '☾ Dark Mode'}</button>
        </div>
        <div class="setting-row">
          <span>SFX Volume</span>
          <input id="pause-sfx" type="range" min="0" max="100" value="${Math.round(this.save.data.settings.sfxVolume * 100)}" />
        </div>
      </div>
      <div class="modal-foot">
        <button id="pause-quit" class="btn secondary" type="button">Retreat to Base Camp</button>
        <button id="pause-resume" class="btn primary" type="button">Resume Expedition</button>
      </div>
    `);

    document.getElementById('pause-theme-btn')?.addEventListener('click', (e) => {
      const next = this.save.data.settings.theme === 'light' ? 'dark' : 'light';
      this.applyTheme(next);
      this.save.save();
      (e.currentTarget as HTMLElement).textContent = next === 'light' ? '☀ Light Mode' : '☾ Dark Mode';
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

  // 4. Optional 1x Field Revive Modal (Rewarded Ad)
  public openReviveModal(summary: RunSummary): void {
    this.portal.gameplayStop();
    this.openModal(`
      <div class="modal-head">
        <h2>Armor Integrity Critical</h2>
        <span class="role-tag">1x Field Revive Available</span>
      </div>
      <div class="modal-body">
        <p class="narrative-text">Your expedition rig has sustained critical damage in ${summary.biomeName}. Deploy an emergency pneumatic repair drop once per run to continue with 65% HP and a brief protective shockwave.</p>
      </div>
      <div class="modal-foot">
        <button id="btn-skip-revive" class="btn secondary" type="button">End Expedition</button>
        <button id="btn-do-revive" class="btn accent" type="button">⚙ Field Revive (Rewarded)</button>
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

  // 5. Run Summary Modal (Victory / Defeat + 2x Salvage Rewarded + Interstitial strictly on menu/retry!)
  public openRunSummaryModal(summary: RunSummary): void {
    this.lastSummary = summary;
    this.portal.gameplayStop();
    if (summary.victory) {
      this.portal.happytime();
    }
    this.renderRunSummaryModal(summary);
  }

  private renderRunSummaryModal(s: RunSummary): void {
    this.openModal(`
      <div class="modal-head">
        <h2>${s.victory ? 'CITADEL CONQUERED!' : 'Expedition Concluded'}</h2>
        <span class="role-tag">Biome ${s.biomeReached}: ${s.biomeName}</span>
      </div>
      <div class="modal-body">
        <p class="narrative-text">${
          s.victory
            ? 'Every guardian across the four mechanical wings has been dismantled. Your architectural survey of the Ironbound Citadel is complete, and a heavy reserve of Salvage Cores has been secured for Base Camp.'
            : 'Your armor rig withdrew to Base Camp with all recovered Salvage Cores intact. Invest salvage in the Base Workshop or unlock specialized armor loadouts before deploying again.'
        }</p>
        <div class="stat-strip">
          <div class="stat-cell"><span>Chambers</span><strong>${s.roomsCleared}</strong></div>
          <div class="stat-cell"><span>Constructs</span><strong>${s.enemiesDefeated}</strong></div>
          <div class="stat-cell"><span>Bosses</span><strong>${s.bossesDefeated}</strong></div>
          <div class="stat-cell"><span>Salvage</span><strong>+${s.salvageEarned}</strong></div>
        </div>
      </div>
      <div class="modal-foot">
        ${
          !s.doubledReward
            ? `<button id="btn-2x-run" class="btn accent" type="button">2x Salvage (+${s.salvageEarned})</button>`
            : ''
        }
        <button id="btn-sum-menu" class="btn secondary" type="button">Base Camp</button>
        <button id="btn-sum-retry" class="btn primary" type="button">Deploy Again</button>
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
      void this.portal.showInterstitial().then(() => {
        this.showTitleScreen();
      });
    });

    document.getElementById('btn-sum-retry')?.addEventListener('click', () => {
      void this.portal.showInterstitial().then(() => {
        this.startExpedition();
      });
    });
  }

  // 6. Interactive 3-Step Onboarding Modal
  public openOnboardingModal(): void {
    this.openModal(`
      <div class="modal-head">
        <h2>Expedition Briefing</h2>
        <span class="role-tag">Quick Guide</span>
      </div>
      <div class="modal-body">
        <p class="narrative-text">Welcome to Ironbound Citadel, a precision top-down mechanical action roguelike. Navigate connected fortress rooms, read enemy strike telegraphs, install tactical modules, and dismantle four multi-phase mechanical bosses.</p>
        <div class="cards-3">
          <div class="choice-card" style="cursor:default">
            <span class="cat-pill">1 • Movement</span>
            <h3>Explore & Position</h3>
            <p>Desktop: WASD or Arrow Keys. Mobile: Drag anywhere on the left half of the screen with the virtual joystick.</p>
          </div>
          <div class="choice-card" style="cursor:default">
            <span class="cat-pill">2 • Combat</span>
            <h3>Aim & Strike</h3>
            <p>Desktop: Aim with Mouse and Left-Click (or J) to attack. Mobile: Tap or hold STRIKE for auto-targeted attacks.</p>
          </div>
          <div class="choice-card" style="cursor:default">
            <span class="cat-pill">3 • Survival</span>
            <h3>Dash i-Frames</h3>
            <p>Press Space, Shift, Right-Click, or DASH to lunge safely through bolts and floor hazards. Clear rooms to pick 1 of 3 upgrades.</p>
          </div>
        </div>
      </div>
      <div class="modal-foot">
        <button id="btn-onboard-done" class="btn primary" type="button">Ready for Expedition</button>
      </div>
    `);
    document.getElementById('btn-onboard-done')?.addEventListener('click', () => {
      this.save.data.settings.onboardingCompleted = true;
      this.save.save();
      this.closeModal();
    });
  }

  // 7. Armor Loadouts Modal (4 Unlockable Hero Suits)
  private openLoadoutsModal(): void {
    const render = () => {
      this.openModal(`
        <div class="modal-head">
          <h2>Armory Loadouts</h2>
          <span class="currency-badge">⚙ <strong>${this.save.data.salvage}</strong></span>
        </div>
        <div class="modal-body">
          <div class="cards-2">
            ${HERO_ORDER.map((id) => {
              const h = HERO_LOADOUTS[id];
              const owned = this.save.data.unlockedHeroes.includes(id);
              const active = this.save.data.selectedHero === id;
              return `
                <div class="choice-card" style="cursor:default; ${active ? 'border-color: var(--accent);' : ''}">
                  <div>
                    <span class="cat-pill">${h.role}</span>
                    <h3>${h.name}</h3>
                    <p>${h.description}</p>
                    <p style="margin-top:6px; font-weight:700; color:var(--ink);">HP ${h.maxHp} • ARM ${h.armor} • DMG ${h.damage} • SPD ${h.speed}</p>
                  </div>
                  <button class="btn small ${active ? 'secondary' : owned ? 'primary' : 'accent'}" data-hero="${id}" type="button" ${
                    active || (!owned && this.save.data.salvage < h.cost) ? 'disabled' : ''
                  }>
                    ${active ? 'Equipped' : owned ? 'Equip Loadout' : `Unlock (⚙ ${h.cost})`}
                  </button>
                </div>
              `;
            }).join('')}
          </div>
        </div>
        <div class="modal-foot">
          <button id="close-mod" class="btn secondary" type="button">Close</button>
        </div>
      `);

      this.modalCard.querySelectorAll<HTMLButtonElement>('[data-hero]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.hero as HeroId;
          const ok = this.save.unlockHero(id, HERO_LOADOUTS[id].cost);
          if (ok) {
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

  // 8. Base Camp Workshop (Permanent Meta-Progression)
  private openWorkshopModal(): void {
    const render = () => {
      this.openModal(`
        <div class="modal-head">
          <h2>Base Camp Workshop</h2>
          <span class="currency-badge">⚙ <strong>${this.save.data.salvage}</strong></span>
        </div>
        <div class="modal-body">
          <p class="narrative-text">Invest recovered Salvage Cores into permanent mechanical enhancements that carry over into every future expedition across all four citadel biomes.</p>
          <div class="cards-2">
            ${META_UPGRADES.map((m) => {
              const lvl = this.save.data.metaLevels[m.id] || 0;
              const maxed = lvl >= m.maxLevel;
              const cost = this.save.getMetaCost(m.id);
              return `
                <div class="choice-card" style="cursor:default">
                  <div>
                    <span class="cat-pill">Rank ${lvl} / ${m.maxLevel} • ${m.effectPerLevel}</span>
                    <h3>${m.name}</h3>
                    <p>${m.description}</p>
                  </div>
                  <button class="btn small ${maxed ? 'secondary' : 'primary'}" data-meta="${m.id}" type="button" ${
                    maxed || this.save.data.salvage < cost ? 'disabled' : ''
                  }>
                    ${maxed ? 'Max Rank' : `Upgrade (⚙ ${cost})`}
                  </button>
                </div>
              `;
            }).join('')}
          </div>
        </div>
        <div class="modal-foot">
          <button id="close-mod" class="btn secondary" type="button">Close</button>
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

  // 9. Daily Rewards (7-Day Deterministic Milestones — NO Gacha)
  private openDailyModal(): void {
    const render = () => {
      const canClaim = this.save.canClaimDaily();
      const completed = this.save.data.dailyStreak % DAILY_MILESTONES.length;
      const nextIdx = completed;

      this.openModal(`
        <div class="modal-head">
          <h2>Daily Expedition Supplies</h2>
          <span class="role-tag">Fixed 7-Day Schedule</span>
        </div>
        <div class="modal-body">
          <p class="narrative-text">Collect guaranteed daily Salvage Core shipments at Base Camp. Every milestone is fixed and deterministic with no chance rolls or random wheels.</p>
          <div class="daily-grid">
            ${DAILY_MILESTONES.map((d, idx) => {
              const cls = idx < completed ? 'claimed' : idx === nextIdx && canClaim ? 'next' : '';
              return `
                <div class="daily-tile ${cls}">
                  <span>${d.label}</span>
                  <strong>⚙ ${d.salvage}</strong>
                  <span>${idx < completed ? 'Claimed' : d.bonusText || ''}</span>
                </div>
              `;
            }).join('')}
          </div>
        </div>
        <div class="modal-foot">
          <button id="close-mod" class="btn secondary" type="button">Close</button>
          <button id="btn-claim-daily" class="btn primary" type="button" ${canClaim ? '' : 'disabled'}>
            ${canClaim ? `Claim Day ${nextIdx + 1} (⚙ ${DAILY_MILESTONES[nextIdx].salvage})` : 'Already Claimed Today'}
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

  // 10. Achievements Modal (16 Tracked Milestones)
  private openAchievementsModal(): void {
    const render = () => {
      this.openModal(`
        <div class="modal-head">
          <h2>Citadel Achievements</h2>
          <span class="role-tag">${this.save.data.claimedAchievements.length} / ${ACHIEVEMENTS.length} Claimed</span>
        </div>
        <div class="modal-body">
          ${ACHIEVEMENTS.map((a) => {
            const val = this.save.data.stats[a.statKey];
            const claimed = this.save.data.claimedAchievements.includes(a.id);
            const ready = !claimed && val >= a.target;
            return `
              <div class="ach-row">
                <div>
                  <h4>${a.title} <span style="color:var(--ink-muted); font-size:0.76rem">(${Math.min(val, a.target)}/${a.target})</span></h4>
                  <p>${a.description}</p>
                </div>
                <button class="btn small ${ready ? 'accent' : 'secondary'}" data-ach="${a.id}" type="button" ${ready ? '' : 'disabled'}>
                  ${claimed ? 'Claimed ✓' : `⚙ ${a.reward}`}
                </button>
              </div>
            `;
          }).join('')}
        </div>
        <div class="modal-foot">
          <button id="close-mod" class="btn secondary" type="button">Close</button>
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

  // 11. Settings Modal (Light/Dark Theme, Non-Musical SFX/Ambient Audio, Touch Controls, Reset)
  private openSettingsModal(): void {
    const s = this.save.data.settings;
    this.openModal(`
      <div class="modal-head">
        <h2>Settings</h2>
        <span class="role-tag">Preferences</span>
      </div>
      <div class="modal-body">
        <div class="setting-row">
          <span>Display Theme (Default: Light)</span>
          <div style="display:flex; gap:6px">
            <button id="set-light" class="btn small ${s.theme === 'light' ? 'primary' : 'secondary'}" type="button">☀ Light</button>
            <button id="set-dark" class="btn small ${s.theme === 'dark' ? 'primary' : 'secondary'}" type="button">☾ Dark</button>
          </div>
        </div>
        <div class="setting-row">
          <span>Tactile Mechanical SFX</span>
          <input id="set-sfx" type="range" min="0" max="100" value="${Math.round(s.sfxVolume * 100)}" />
        </div>
        <div class="setting-row">
          <span>Natural Ambient Soundscape (Non-Musical)</span>
          <input id="set-amb" type="range" min="0" max="100" value="${Math.round(s.ambientVolume * 100)}" />
        </div>
        <div class="setting-row">
          <span>Camera Impact Shake</span>
          <input id="set-shake" type="checkbox" ${s.screenShake ? 'checked' : ''} />
        </div>
        <div class="setting-row">
          <span>Mobile Virtual Controls</span>
          <select id="set-touch" style="padding:5px 8px; border-radius:6px;">
            <option value="auto" ${s.touchControls === 'auto' ? 'selected' : ''}>Auto-Detect</option>
            <option value="on" ${s.touchControls === 'on' ? 'selected' : ''}>Always Show</option>
            <option value="off" ${s.touchControls === 'off' ? 'selected' : ''}>Hidden</option>
          </select>
        </div>
      </div>
      <div class="modal-foot">
        <button id="set-reset" class="btn danger small" type="button">Reset Save</button>
        <button id="close-mod" class="btn primary" type="button">Done</button>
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

  // 12. About Modal (F7 Developer)
  private openAboutModal(): void {
    const version = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.0.0';
    this.openModal(`
      <div class="modal-head">
        <h2>About Ironbound Citadel</h2>
        <span class="role-tag">v${version} • ${this.portal.platform.toUpperCase()}</span>
      </div>
      <div class="modal-body">
        <div style="display:flex; align-items:center; gap:14px;">
          <img src="./assets/branding/game_icon_192.png" alt="Icon" style="width:68px; height:68px; border-radius:12px; border:2px solid var(--gold);" />
          <div>
            <h3>F7 Developer</h3>
            <p style="font-size:0.82rem; color:var(--ink-muted)">Crafted for Web Portals (CrazyGames, Poki, Itch.io & Standalone)</p>
          </div>
        </div>
        <p class="narrative-text">Ironbound Citadel is an original 2D top-down mechanical action roguelike engineered for instant browser play across desktop and mobile devices. Chart procedurally connected fortress wings across the Sandstone Courtyard, Clockwork Foundry, Mossy Cistern, and Obsidian Spire while upgrading your armor rig through purely tactical engineering modules.</p>
        <p class="narrative-text">Built in full compliance with F7 Developer design principles: clear light-first interface with dark theme support, strictly non-musical natural ambient soundscapes and tactile mechanical SFX, deterministic progression without gambling mechanics, and clean faceless armored constructs throughout.</p>
      </div>
      <div class="modal-foot">
        <button id="close-mod" class="btn primary" type="button">Close</button>
      </div>
    `);
    document.getElementById('close-mod')?.addEventListener('click', () => this.closeModal());
  }

  // 13. Rate Modal
  private openRateModal(): void {
    let selected = 5;
    const render = () => {
      this.openModal(`
        <div class="modal-head">
          <h2>Rate Ironbound Citadel</h2>
          <span class="role-tag">F7 Developer</span>
        </div>
        <div class="modal-body">
          <p class="narrative-text">Enjoying your expeditions across the four mechanical wings of the Ironbound Citadel? Select a star rating below to share feedback with F7 Developer and support future biome updates.</p>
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
          <button id="close-mod" class="btn secondary" type="button">Later</button>
          <button id="submit-rate" class="btn primary" type="button">Submit ${selected}★ Rating</button>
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

  // 14. Share Handler
  private async handleShare(): Promise<void> {
    const text = `I reached Biome ${this.save.data.stats.highestBiome} and dismantled ${this.save.data.stats.enemiesDefeated} mechanical constructs in Ironbound Citadel by F7 Developer!`;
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

  // 15. Remove Ads IAP Modal ($4.99 — strictly Standalone/PWA builds only!)
  private openRemoveAdsModal(): void {
    if (!this.portal.allowExternalIAP) return;
    this.openModal(`
      <div class="modal-head">
        <h2>Remove Ads — Standalone Edition</h2>
        <span class="role-tag">USD 4.99 One-Time</span>
      </div>
      <div class="modal-body">
        <p class="narrative-text">Upgrade the standalone web edition of Ironbound Citadel to permanently disable menu banners and between-run interstitial breaks while unlocking instant ad-free access to Field Revive, Reroll Blueprints, and 2x Salvage bonuses.</p>
      </div>
      <div class="modal-foot">
        <button id="close-mod" class="btn secondary" type="button">Cancel</button>
        <button id="confirm-iap" class="btn accent" type="button">Unlock Ad-Free (USD 4.99)</button>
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
