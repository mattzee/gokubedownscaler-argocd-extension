// @ts-check
// Tier 2 — UI-logic tests. Each serves a cluster fixture through a fake Argo CD
// API (fake-argo.js), mounts one component in the harness, and asserts what it
// renders and which Argo resource actions it runs. No cluster. Findings from the
// PR review are cited by their P-number.
const { test, expect } = require("@playwright/test");
const { fixtures, application, JAN_NOW, JUL_NOW } = require("./fixtures");
const { fakeArgo } = require("./fake-argo");

async function open(page, kind) {
  await page.goto("/test/harness.html");
  await page.waitForFunction((k) => window.__parking && window.__parking.registered[k], kind);
  await page.evaluate(({ kind, application }) => window.__mountParking(kind, application), { kind, application });
}

// Serve `cluster`, mount `kind`, return the fake's state (calls, cluster).
async function mount(page, kind, cluster, opts) {
  const fake = await fakeArgo(page, cluster, opts);
  await open(page, kind);
  return fake;
}

test.beforeEach(async ({ page }) => {
  // Surface React warnings (e.g. missing keys) so they can be asserted.
  page.on("console", (msg) => {
    if (msg.type() === "error" || msg.type() === "warning") {
      page.__consoleWarnings = (page.__consoleWarnings || []).concat(msg.text());
    }
  });
});

// ---- timezone formatting -------------------------------------------------
test("scheduled time renders in the policy zone with an NZ abbreviation (DST)", async ({ page }) => {
  await mount(page, "flyout", fixtures.scheduled);
  const body = page.locator("#root");
  // Parks at 20:00 on a January day: NZDT.
  await expect(body).toContainText("20:00 NZDT");
  await expect(body).not.toContainText("undefined");
});

test("parked wake time uses NZST in July and never renders unlabelled", async ({ page }) => {
  await mount(page, "flyout", fixtures.parked); // Wed 22:00 → wakes Thu 08:00
  await expect(page.locator("#root")).toContainText(/Thu.*08:00 NZST/);
});

test("with no schedule zone, times still render labelled (viewer zone)", async ({ page }) => {
  await mount(page, "flyout", fixtures.noTimezone);
  // Some zone label is present (GMT±, or a named abbrev) — never a bare time.
  await expect(page.locator("#root")).toContainText(/\d{2}:\d{2}\s+\S/);
});

// ---- AppView enabled guard ----------------------------------------------
test("AppView shows an empty state when parking is not enabled", async ({ page }) => {
  await mount(page, "appView", fixtures.notEnabled);
  const body = page.locator("#root");
  await expect(body).toContainText(/not enabled/i);
  // And it must NOT render the live START control.
  await expect(body).not.toContainText("START");
});

test("a Namespace missing from the Application's Git source says how to fix it", async ({ page }) => {
  await mount(page, "appView", fixtures.untracked);
  const body = page.locator("#root");
  await expect(body).toContainText(/not declared in this Application's Git source/i);
  await expect(body).not.toContainText("START");
});

// ---- AppView ON DEMAND card is phase-driven ------------------------------
test("on an on-demand namespace, AppView does not claim 'No window is active'", async ({ page }) => {
  await mount(page, "appView", fixtures.ondemand);
  await expect(page.locator("#root")).toContainText("Running on demand");
  await expect(page.locator("#root")).not.toContainText("No window is active");
});

test("AppView offers START only when the phase allows it (parked)", async ({ page }) => {
  await mount(page, "appView", fixtures.parked);
  await expect(page.locator("#root")).toContainText("START"); // parked → showStart
});

test("AppView hides START on a misconfigured namespace", async ({ page }) => {
  await mount(page, "appView", fixtures.misconfigured);
  await expect(page.locator("#root")).toContainText("Misconfigured");
  await expect(page.locator("#root")).not.toContainText("START FOR");
});

// ---- action feedback + double-click guard --------------------------------
test("a double-click while a start is in flight fires exactly one start action", async ({ page }) => {
  // The guard protects against a second click landing WHILE the first action is
  // in flight, so hold the action for 500ms to make the two clicks overlap.
  const fake = await mount(page, "appView", fixtures.parked, { actionDelayMs: 500 });
  const start = page.getByText(/START IT NOW FOR/i);
  await start.click();
  await start.click({ force: true }).catch(() => {});
  await page.waitForTimeout(900);
  expect(fake.calls.start).toBe(1);
});

test("AppView renders the action feedback banner after START", async ({ page }) => {
  await mount(page, "appView", fixtures.parked);
  await page.getByText(/START IT NOW FOR/i).click();
  await expect(page.locator("#root")).toContainText(/window written|scaled|schedule now decides/i);
});

// ---- Actions: what each control asks Argo to run -----------------------------
test("actions: START FOR 2h runs start with the 2h preset on the Namespace", async ({ page }) => {
  const fake = await mount(page, "flyout", fixtures.parked);
  await page.getByRole("button", { name: /START FOR 2H/i }).click();
  await expect.poll(() => fake.calls.actions.length).toBe(1);
  expect(fake.calls.actions[0]).toEqual({ action: "start", params: { duration: "2h" }, resourceName: "demo-parking", kind: "Namespace" });
});

test("actions: End of day runs start until midnight in the schedule's zone", async ({ page }) => {
  const fake = await mount(page, "flyout", fixtures.parked); // Wed 22:00 NZST
  await page.getByRole("radio", { name: "End of day" }).click();
  await page.getByRole("button", { name: /START FOR END OF DAY/i }).click();
  await expect.poll(() => fake.calls.actions.length).toBe(1);
  // Thu 00:00 NZST = Wed 12:00 UTC.
  expect(fake.calls.actions[0].params).toEqual({ until: String(Date.parse("2026-07-15T12:00:00Z") / 1000) });
});

test("actions: PARK NOW on schedule holds it down until the schedule next wakes it", async ({ page }) => {
  const fake = await mount(page, "flyout", fixtures.scheduled); // Thu 10:00 NZDT, up until 20:00
  await page.getByRole("button", { name: /PARK NOW/i }).click();
  await expect.poll(() => fake.calls.actions.length).toBe(1);
  // Next wake: Fri 08:00 NZDT = Thu 19:00 UTC.
  expect(fake.calls.actions[0]).toMatchObject({ action: "park", params: { until: String(Date.parse("2026-01-15T19:00:00Z") / 1000) } });
  await expect(page.locator("#root")).toContainText(/Park window written/i);
});

test("actions: 'Park it now instead' on demand clears the window and lets the schedule park it", async ({ page }) => {
  const fake = await mount(page, "flyout", fixtures.ondemand);
  await page.getByRole("button", { name: /Park it now instead/i }).click();
  await expect.poll(() => fake.calls.actions.length).toBe(1);
  expect(fake.calls.actions[0].action).toBe("clear");
  await expect(page.locator("#root")).toContainText(/schedule now decides/i);
});

test("actions: CLEAR BOTH WINDOWS runs clear", async ({ page }) => {
  const fake = await mount(page, "flyout", fixtures.misconfigured);
  await page.getByRole("button", { name: /CLEAR BOTH WINDOWS/i }).click();
  await expect.poll(() => fake.calls.actions.length).toBe(1);
  expect(fake.calls.actions[0].action).toBe("clear");
});

test("actions: an action Argo refuses shows Argo's message", async ({ page }) => {
  await fakeArgo(page, fixtures.parked);
  await page.route("**/resource/actions/v2", (route) =>
    route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "permission denied", message: "permission denied: applications, action//Namespace/start, default/demo" }) })
  );
  await open(page, "flyout");
  await page.getByRole("button", { name: /START FOR 2H/i }).click();
  await expect(page.locator("#root")).toContainText("permission denied: applications, action//Namespace/start");
});

// ---- StatusPanel stale cue on poll failure ------------------------------
test("StatusPanel shows a stale cue when the poll starts failing after data", async ({ page }) => {
  const fake = await mount(page, "statusPanel", fixtures.parked);
  await expect(page.locator("#root")).toContainText("Parked");
  fake.failReads = true;
  // Poll interval is 5s; wait for a failing poll to land.
  await expect(page.locator("#root")).toContainText(/stale/i, { timeout: 8000 });
});

// ---- a11y — controls are keyboard reachable ----------------------------
test("flyout duration pills expose radio semantics", async ({ page }) => {
  await mount(page, "flyout", fixtures.parked);
  const radios = page.locator("#root [role='radio']");
  await expect(radios.first()).toBeVisible();
  expect(await radios.count()).toBeGreaterThan(0);
  expect(await page.locator("#root [role='radio'][aria-checked='true']").count()).toBe(1);
});

test("the primary action is a keyboard-activatable button", async ({ page }) => {
  const fake = await mount(page, "flyout", fixtures.parked);
  const btn = page.getByRole("button", { name: /START FOR/i });
  await btn.focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => fake.calls.actions.length).toBeGreaterThan(0);
});

// ---- no missing-key React warnings -------------------------------------
test("mounting the AppView logs no React key warnings", async ({ page }) => {
  await mount(page, "appView", fixtures.parked);
  await expect(page.locator("#root")).toContainText("Parked");
  const warnings = (page.__consoleWarnings || []).join("\n");
  expect(warnings).not.toMatch(/unique "key" prop/i);
});

// ---- a no-op clear reports the right thing (not the park no-op copy) -----
test("clearing a still-misconfigured namespace reports the clear failed, not a park no-op", async ({ page }) => {
  // The action answers OK but changes nothing, so act() hits the no-op branch;
  // it must use the clear-specific message.
  await mount(page, "flyout", fixtures.misconfigured, { noop: true });
  await page.getByRole("button", { name: /CLEAR BOTH WINDOWS/i }).click();
  await expect(page.locator("#root")).toContainText(/still set|did not take|still misconfigured/i);
  await expect(page.locator("#root")).not.toContainText(/around the clock/i);
});

// ---- pinned gets its own action label -----------------------------------
test("a pinned namespace shows CLEAR FORCE VALUE, not CLEAR BOTH WINDOWS", async ({ page }) => {
  await mount(page, "flyout", fixtures.pinned);
  const body = page.locator("#root");
  await expect(body).toContainText("CLEAR FORCE VALUE");
  await expect(body).not.toContainText("CLEAR BOTH WINDOWS");
  // N2: says what is pinned and why, not a raw lower-case warning.
  await expect(body).toContainText('force-uptime is set to "true", so it stays up until someone clears it.');
});

// ---- the 5s poll is not recreated on parent re-render -------------------
test("re-rendering the panel with a fresh application object does not multiply polls", async ({ page }) => {
  const fake = await fakeArgo(page, fixtures.parked);
  await page.goto("/test/harness.html");
  await page.waitForFunction(() => window.__parking && window.__parking.registered.statusPanel);
  // Mount, then re-render 5 times with a NEW application object each time (as
  // Argo's watch stream does). A per-object-identity effect would fire a burst
  // of refreshes; the primitive-key effect must not.
  await page.evaluate((application) => {
    for (let i = 0; i < 6; i++) window.__mountParking("statusPanel", JSON.parse(JSON.stringify(application)));
  }, application);
  await page.waitForTimeout(1500);
  // One read of the Namespace per status refresh.
  expect(fake.calls.namespaceReads).toBeLessThanOrEqual(8);
});

// ---- "defined in Git" is not a fake link -------------------------------
test("schedule source is plain text, not a dead link", async ({ page }) => {
  await mount(page, "flyout", fixtures.parked);
  await expect(page.locator("#root")).toContainText("defined in Git");
  expect(await page.locator("#root a", { hasText: /Git/i }).count()).toBe(0);
});

// ---- a success/no-op banner clears once state moves on ------------------
test("the action banner clears after the state changes", async ({ page }) => {
  // Start → the fake writes force-uptime, the banner says so. Then the window
  // goes away (as if it expired) → the next poll reads parked, a different
  // state, and the banner retires.
  const fake = await mount(page, "flyout", fixtures.parked);
  await page.getByRole("button", { name: /START FOR/i }).click();
  await expect(page.locator("#root")).toContainText(/window written/i, { timeout: 10000 });
  delete fake.cluster.annotations["downscaler/force-uptime"];
  await expect(page.locator("#root")).not.toContainText(/window written/i, { timeout: 15000 });
});

// ---- no runtime Google Fonts fetch -------------------------------------
test("the extension makes no request to fonts.googleapis.com", async ({ page }) => {
  const fontReqs = [];
  page.on("request", (r) => {
    if (r.url().includes("fonts.googleapis.com") || r.url().includes("fonts.gstatic.com")) fontReqs.push(r.url());
  });
  await mount(page, "flyout", fixtures.parked);
  await page.waitForTimeout(500);
  expect(fontReqs, "no webfont fetch (air-gapped clusters block it)").toEqual([]);
});

// ---- Every call goes to Argo's own API --------------------------------------
test("the extension calls only Argo's API, marked as its own, and nothing else", async ({ page }) => {
  const seen = [];
  page.on("request", (r) => { if (r.url().includes("/api/") || r.url().includes("/extensions/")) seen.push({ url: r.url(), ext: r.headers()["x-argo-extension"] }); });
  await mount(page, "flyout", fixtures.parked);
  await page.getByRole("button", { name: /START FOR/i }).click();
  await expect(page.locator("#root")).toContainText(/window written/i);
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.filter((s) => s.url.includes("/extensions/parking"))).toEqual([]);
  expect(seen.every((s) => new URL(s.url).pathname.startsWith("/api/v1/applications/demo/") && s.ext === "parking")).toBe(true);
});

// ---- Starting (F5, N3) — written from the spec's state list, not from phaseOf() ----
async function panelText(page, cluster) {
  await mount(page, "statusPanel", cluster);
  const item = page.locator("#root .application-status-panel__item");
  await expect(item).not.toContainText("…");
  return item;
}

test("F5: told to be up with workloads not ready shows Starting, not Running", async ({ page }) => {
  const item = await panelText(page, fixtures.starting);
  await expect(item).toContainText("Starting");
  await expect(item).toContainText("1 of 3 workloads ready.");
  await expect(item).not.toContainText("Running");
  await expect(item.locator("i.fa-circle-notch")).toHaveCount(1);
});

test("N3: pods waiting for a node show Starting with the hourglass, told apart from an ordinary start", async ({ page }) => {
  const item = await panelText(page, fixtures.startingCapacity);
  await expect(item).toContainText("Starting");
  await expect(item).toContainText("2 pods waiting for a node.");
  await expect(item.locator("i.fa-hourglass-half")).toHaveCount(1);
  await expect(item.locator("i.fa-circle-notch")).toHaveCount(0);
});

test("F5: once every workload is ready the panel says Running on demand", async ({ page }) => {
  const item = await panelText(page, fixtures.settledOnDemand);
  await expect(item).toContainText("Running on demand");
  await expect(item).not.toContainText("Starting");
});

test("F5: Starting offers no START in the AppView, and says why", async ({ page }) => {
  await mount(page, "appView", fixtures.starting);
  await expect(page.locator("#root")).toContainText("Starting");
  await expect(page.getByRole("button", { name: /^START$/ })).toHaveCount(0);
});

test("parking: pods still terminating after the park show Parking", async ({ page }) => {
  const item = await panelText(page, fixtures.parking);
  await expect(item).toContainText("Parking");
  await expect(item).toContainText("3 pods still terminating.");
});

// The Parking and Starting glyphs must keep turning under the OS "Reduce
// Motion" setting. Font Awesome's fa-spin is switched off by its own
// prefers-reduced-motion rule, which left the spinner frozen — and a frozen
// spinner reads as stuck. We animate it ourselves and only slow it down.
for (const [name, fixture] of [["parking", fixtures.parking], ["starting", fixtures.starting]]) {
  test(`spinner: the ${name} glyph is animated even with Reduce Motion on`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const item = await panelText(page, fixture);
    const glyph = item.locator("i.fa-circle-notch");
    await expect(glyph).toHaveCount(1);
    await expect(glyph).toHaveClass(/parking-spin/);
    await expect(glyph).not.toHaveClass(/fa-spin/);
    const anim = await glyph.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { name: cs.animationName, duration: cs.animationDuration, count: cs.animationIterationCount };
    });
    expect(anim.name).toBe("parkingSpin");
    expect(anim.count).toBe("infinite");
    expect(anim.duration).toBe("2s"); // slowed, not stopped, when the OS asks for less motion
  });
}

test("spinner: at full motion the glyph turns once a second", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const item = await panelText(page, fixtures.parking);
  const duration = await item.locator("i.fa-circle-notch").evaluate((el) => getComputedStyle(el).animationDuration);
  expect(duration).toBe("1s");
});
