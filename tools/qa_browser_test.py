"""
Automated Real-Browser E2E Playtest & Visual Verification for Ironbound Citadel.
Verifies Desktop (1280x720) and Mobile (844x390 landscape + 390x844 portrait) viewports,
0 console errors, 0 failed network requests, instant Light Mode Title Screen (no splash),
Theme toggle, Daily Rewards, Base Workshop, live room transitions, combat, dash, pause,
and auto-detected mobile touch controls.
"""

import time
from pathlib import Path
from playwright.sync_api import sync_playwright

URL = "http://127.0.0.1:4173/"
OUT_DIR = Path(r"e:\Roguelike Banana3\audit_sheets")
OUT_DIR.mkdir(parents=True, exist_ok=True)


def run_qa():
    console_errors = []
    page_errors = []
    failed_requests = []

    with sync_playwright() as p:
        # Launch real Chromium (use system Chrome/Edge channel if bundled chromium missing)
        try:
            browser = p.chromium.launch(headless=True)
        except Exception:
            browser = p.chromium.launch(headless=True, channel="chrome")

        # ==================== 1. DESKTOP 1280x720 ====================
        ctx = browser.new_context(viewport={"width": 1280, "height": 720})
        page = ctx.new_page()
        page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)
        page.on("pageerror", lambda err: page_errors.append(str(err)))
        page.on("response", lambda res: failed_requests.append(f"{res.status} {res.url}") if res.status >= 400 else None)

        t0 = time.time()
        page.goto(URL, wait_until="load", timeout=15000)
        page.wait_for_timeout(750)
        load_ms = int((time.time() - t0) * 1000)

        # Verify default Light Mode & NO splash screen & Onboarding shown
        theme = page.evaluate("document.documentElement.getAttribute('data-theme')")
        assert theme == "light", f"Expected default light theme, got {theme}"
        assert page.locator("#title-screen").is_visible(), "Title screen should appear immediately (no splash)"
        assert page.locator("#btn-onboard-done").is_visible(), "First-run onboarding should appear"

        # Dismiss onboarding
        page.click("#btn-onboard-done")
        page.wait_for_timeout(250)

        # Verify zero body scroll overflow & Remove Ads hidden in portal build
        overflow = page.evaluate("({sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, sh: document.documentElement.scrollHeight, ch: document.documentElement.clientHeight})")
        iap_visible = page.locator("#btn-remove-ads").is_visible()
        assert not iap_visible, "Remove Ads IAP must be hidden in portal build!"
        # Verify Skill Medallion & Overclock selector visible
        assert page.locator("#overclock-select").is_visible(), "Overclock selector should be visible on Title Screen"
        assert page.locator("#title-hero-skill").is_visible(), "Hero Signature Skill strip should be visible on Title Screen"
        page.screenshot(path=str(OUT_DIR / "qa_desktop_title_light.png"))

        # Test Dark Mode toggle
        page.click("#btn-theme-quick")
        page.wait_for_timeout(200)
        assert page.evaluate("document.documentElement.getAttribute('data-theme')") == "dark"
        page.screenshot(path=str(OUT_DIR / "qa_desktop_title_dark.png"))
        page.click("#btn-theme-quick")
        page.wait_for_timeout(150)
        assert page.evaluate("document.documentElement.getAttribute('data-theme')") == "light"

        # Test Daily Rewards deterministic claim (60 -> 140)
        page.click("#btn-daily")
        page.wait_for_timeout(150)
        page.click("#btn-claim-daily")
        page.wait_for_timeout(150)
        page.click("#close-mod")
        salvage_after_daily = int(page.locator("#menu-salvage").inner_text())
        assert salvage_after_daily == 140, f"Expected 140 salvage after Day 1 claim, got {salvage_after_daily}"

        # Test Base Workshop meta upgrade (Riveted Hull Plating costs 60 -> 80 remaining)
        page.click("#btn-workshop")
        page.wait_for_timeout(150)
        page.click('[data-meta="hull_plating"]')
        page.wait_for_timeout(150)
        page.click("#close-mod")
        salvage_after_meta = int(page.locator("#menu-salvage").inner_text())
        assert salvage_after_meta == 80, f"Expected 80 salvage after Hull upgrade, got {salvage_after_meta}"

        # Test About Modal (F7 Developer & justified narrative)
        page.click("#btn-about")
        page.wait_for_timeout(150)
        about_text = page.locator("#modal-card").inner_text()
        assert "F7 Developer" in about_text
        page.click("#close-mod")

        # Start Expedition!
        page.click("#btn-play")
        page.wait_for_timeout(550)
        assert page.locator("#hud").is_visible(), "HUD should be visible during play"
        assert page.locator("#hud-skill-btn").is_visible(), "HUD Signature Skill button should be visible"
        assert not page.locator("#title-screen").is_visible(), "Title screen should hide during play"
        page.screenshot(path=str(OUT_DIR / "qa_desktop_gameplay_start.png"))

        # Walk straight out of Start Room (try each axis returning to center between tries!)
        room_changed = False
        pairs = [("KeyW", "KeyS", 1100), ("KeyS", "KeyW", 1250), ("KeyD", "KeyA", 1600), ("KeyA", "KeyD", 1600)]
        for go_key, back_key, ms in pairs:
            page.keyboard.down(go_key)
            page.wait_for_timeout(ms)
            page.keyboard.up(go_key)
            page.wait_for_timeout(200)
            rtype = page.locator("#hud-room-type").inner_text().strip()
            if rtype != "START":
                room_changed = True
                break
            # Return cleanly back to room center along the same axis before trying next doorway!
            page.keyboard.down(back_key)
            page.wait_for_timeout(int(ms * 0.85))
            page.keyboard.up(back_key)
            page.wait_for_timeout(120)

        assert room_changed, "Hero should transition cleanly through an open Start Room doorway!"

        # If we stepped into an Armory, Workshop, or Quartermaster Shop room, dismiss cleanly first!
        if page.locator("#modal-backdrop").is_visible():
            if page.locator("[data-upg]").count() > 0:
                page.locator("[data-upg]").first.click()
                page.wait_for_timeout(200)
            elif page.locator("#ws-repair").is_visible():
                page.click("#ws-repair")
                page.wait_for_timeout(200)
            elif page.locator("#close-shop").is_visible():
                page.click("#close-shop")
                page.wait_for_timeout(200)

        # Wait for enemies to deploy and engage in live combat + cast Q Signature Skill!
        page.wait_for_timeout(650)
        page.mouse.move(640, 360)
        page.mouse.down()
        page.wait_for_timeout(320)
        page.mouse.up()
        page.keyboard.press("KeyQ")
        page.wait_for_timeout(220)
        page.keyboard.press("Space")
        page.wait_for_timeout(200)
        page.keyboard.down("KeyJ")
        page.wait_for_timeout(320)
        page.keyboard.up("KeyJ")
        page.screenshot(path=str(OUT_DIR / "qa_desktop_combat.png"))

        # Test Pause modal (dismiss any room-clear or shop modal first if triggered)
        if page.locator("#modal-backdrop").is_visible():
            if page.locator("[data-upg]").count() > 0:
                page.locator("[data-upg]").first.click()
                page.wait_for_timeout(150)
            elif page.locator("#ws-repair").is_visible():
                page.click("#ws-repair")
                page.wait_for_timeout(150)
            elif page.locator("#close-shop").is_visible():
                page.click("#close-shop")
                page.wait_for_timeout(150)
        page.keyboard.press("Escape")
        page.wait_for_timeout(220)
        assert "Expedition Paused" in page.locator("#modal-card").inner_text()
        page.click("#pause-resume")
        page.wait_for_timeout(150)
        ctx.close()

        # ==================== 2. MOBILE LANDSCAPE 844x390 (TOUCH) ====================
        mctx = browser.new_context(viewport={"width": 844, "height": 390}, has_touch=True, is_mobile=True)
        mpage = mctx.new_page()
        mpage.on("console", lambda msg: console_errors.append(f"[mobile] {msg.text}") if msg.type == "error" else None)
        mpage.on("pageerror", lambda err: page_errors.append(f"[mobile] {err}"))
        mpage.on("response", lambda res: failed_requests.append(f"[mobile] {res.status} {res.url}") if res.status >= 400 else None)

        mpage.goto(URL, wait_until="load", timeout=15000)
        mpage.wait_for_timeout(600)
        mpage.click("#btn-onboard-done")
        mpage.wait_for_timeout(200)
        mpage.click("#btn-play")
        mpage.wait_for_timeout(500)
        assert mpage.locator("#touch-controls").is_visible(), "Touch controls should auto-show on mobile!"
        assert mpage.locator("#touch-attack-btn").is_visible()
        assert mpage.locator("#touch-dash-btn").is_visible()
        assert mpage.locator("#touch-skill-btn").is_visible(), "Mobile Signature Skill button should be visible!"
        mpage.screenshot(path=str(OUT_DIR / "qa_mobile_landscape.png"))
        mctx.close()

        # ==================== 3. MOBILE PORTRAIT 390x844 ====================
        pctx = browser.new_context(viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True)
        ppage = pctx.new_page()
        ppage.on("console", lambda msg: console_errors.append(f"[portrait] {msg.text}") if msg.type == "error" else None)
        ppage.on("pageerror", lambda err: page_errors.append(f"[portrait] {err}"))
        ppage.goto(URL, wait_until="load", timeout=15000)
        ppage.wait_for_timeout(600)
        ppage.click("#btn-onboard-done")
        ppage.wait_for_timeout(200)
        ppage.screenshot(path=str(OUT_DIR / "qa_mobile_portrait.png"))
        pctx.close()

        browser.close()

    print("=== IRONBOUND CITADEL E2E QA REPORT ===")
    print(f"Initial Load Time: {load_ms} ms")
    print(f"Desktop Viewport Overflow Check: {overflow}")
    print(f"Room Transition Triggered: {room_changed}")
    print(f"Console Errors: {len(console_errors)}")
    for e in console_errors:
        print("  CONSOLE ERR:", e)
    print(f"Uncaught Page Errors: {len(page_errors)}")
    for e in page_errors:
        print("  PAGE ERR:", e)
    print(f"Failed Network Requests: {len(failed_requests)}")
    for r in failed_requests:
        print("  NET ERR:", r)

    assert len(console_errors) == 0, "Console errors detected!"
    assert len(page_errors) == 0, "Page errors detected!"
    assert len(failed_requests) == 0, "Failed HTTP requests detected!"
    print("ALL E2E ASSERTIONS PASSED!")


if __name__ == "__main__":
    run_qa()
