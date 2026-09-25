// @ts-check
// The parking rules, as pure functions (window.__parkingCore): the schedule
// parser and next-transition maths, how force values are read, workload and pod
// counting, the Starting/Parking transitions, park-now's plan and End of day.
// Expired windows count as unset (as GoKubeDownscaler treats them), and park-now
// needs an explicit end.
const { test, expect } = require("@playwright/test");
const { fixtures, application, JAN_NOW, JUL_NOW, MIN, HOUR, ANN, span, deploy, sts, parkedDeploy, pod } = require("./fixtures");

let page;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  await page.goto("/test/harness.html");
  await page.waitForFunction(() => !!window.__parkingCore);
});
test.afterAll(() => page.close());

// Run fn(core, ...args) in the page.
const run = (fn, ...args) => page.evaluate(({ src, args }) => new Function("core", "args", `return (${src})(core, ...args)`)(window.__parkingCore, args), { src: fn.toString(), args });
const T = (s) => Date.parse(s);

// ---- schedule ----------------------------------------------------------------
test("parseUptime: days, clock and zone", async () => {
  const ws = await run((c) => c.parseUptime("Mon-Fri 08:00-20:00 UTC"));
  expect(ws).toEqual([{ dayStart: 1, dayEnd: 5, from: 480, to: 1200, tz: "UTC", raw: "Mon-Fri 08:00-20:00 UTC" }]);
});

test("parseUptime: rejects what the downscaler would reject", async () => {
  for (const bad of ["Mon-Fri 08:00-20:00", "Xxx 08:00-20:00 UTC", "Mon 25:00-26:00 UTC", "Mon 08:00 UTC", "Mon 08:00-20:00 Not/AZone"]) {
    const threw = await run((c, v) => { try { c.parseUptime(v); return false; } catch (_) { return true; } }, bad);
    expect(threw, bad).toBe(true);
  }
});

test("isUp: inside, before open, at close (exclusive), weekend", async () => {
  const cases = [["2026-09-14T09:00:00Z", true], ["2026-09-14T07:59:00Z", false], ["2026-09-14T20:00:00Z", false], ["2026-09-13T12:00:00Z", false]];
  for (const [when, want] of cases) {
    expect(await run((c, t) => c.isUp(c.parseUptime("Mon-Fri 08:00-20:00 UTC"), t), T(when)), when).toBe(want);
  }
});

test("isUp: 00:00-24:00 every day is always up", async () => {
  expect(await run((c, t) => c.isUp(c.parseUptime("Mon-Sun 00:00-24:00 Pacific/Auckland"), t), JUL_NOW)).toBe(true);
});

test("nextUptimeStart: Saturday → Monday 08:00; inside the window → now", async () => {
  const ws = "Mon-Fri 08:00-20:00 UTC";
  expect(await run((c, w, t) => c.nextUptimeStart(c.parseUptime(w), t), ws, T("2026-09-12T12:00:00Z"))).toBe(T("2026-09-14T08:00:00Z"));
  expect(await run((c, w, t) => c.nextUptimeStart(c.parseUptime(w), t), ws, T("2026-09-14T10:00:00Z"))).toBe(T("2026-09-14T10:00:00Z"));
});

test("nextUptimeStart: an empty schedule never comes up", async () => {
  expect(await run((c, t) => c.nextUptimeStart([], t), JUL_NOW)).toBe(null);
});

test("NZ daylight time: wall-clock windows hold across the September change", async () => {
  // NZ moves to NZDT on 2026-09-27, 02:00 → 03:00. 10:00 NZDT that Sunday is 21:00 UTC Saturday.
  expect(await run((c, t) => c.isUp(c.parseUptime("Mon-Sun 09:00-17:00 Pacific/Auckland"), t), T("2026-09-26T21:00:00Z"))).toBe(true);
  // Parked on Saturday in NZST, wakes Monday 09:00 NZDT = Sunday 20:00 UTC.
  expect(await run((c, t) => c.nextUptimeStart(c.parseUptime("Mon-Fri 09:00-17:00 Pacific/Auckland"), t), T("2026-09-26T00:00:00Z"))).toBe(T("2026-09-27T20:00:00Z"));
});

test("nextScheduledDown / nextScheduledWake: weekday close, weekend wake, always-up has neither", async () => {
  const ws = "Mon-Fri 08:00-20:00 Pacific/Auckland";
  // Fri 17 Jul 2026 10:00 NZST: down Fri 20:00, wakes Mon 08:00.
  const fri = T("2026-07-16T22:00:00Z");
  expect(await run((c, w, t) => c.nextScheduledDown(c.parseUptime(w), t), ws, fri)).toBe(T("2026-07-17T08:00:00Z"));
  expect(await run((c, w, t) => c.nextScheduledWake(c.parseUptime(w), t), ws, fri)).toBe(T("2026-07-19T20:00:00Z"));
  expect(await run((c, t) => c.nextScheduledWake(c.parseUptime("Mon-Sun 00:00-24:00 UTC"), t), fri)).toBe(null);
});

test("endOfDay: midnight in the schedule's zone, including the 23-hour DST day", async () => {
  expect(await run((c, t) => c.endOfDay(t, "Pacific/Auckland"), JUL_NOW)).toBe(T("2026-07-15T12:00:00Z")); // Thu 00:00 NZST
  expect(await run((c, t) => c.endOfDay(t, "Pacific/Auckland"), T("2026-09-26T21:00:00Z"))).toBe(T("2026-09-27T11:00:00Z")); // Mon 00:00 NZDT
});

// ---- transitions (from transition_test.go) --------------------------------------
test("deriveTransition: the states F5 and N3 must tell apart", async () => {
  const ready = { kind: "Deployment", name: "web", desired: 2, ready: 2 };
  const comingUp = { kind: "StatefulSet", name: "data", desired: 2, ready: 0 };
  const notYetWoken = { kind: "Deployment", name: "worker", desired: 0, ready: 0, parked: true };
  const zeroByDesign = { kind: "Deployment", name: "off", desired: 0, ready: 0 };
  const cases = [
    ["on demand, everything ready: running", "on-demand-up", [ready], 2, 0, ""],
    ["start written, downscaler not yet acted: starting", "on-demand-up", [ready, notYetWoken], 2, 0, "starting"],
    ["on demand, pods coming up: starting", "on-demand-up", [ready, comingUp], 4, 0, "starting"],
    ["schedule opened, pods coming up: starting", "scheduled-up", [comingUp], 2, 0, "starting"],
    ["pods coming up, some unschedulable: waiting for capacity", "on-demand-up", [comingUp], 2, 2, "starting-capacity"],
    ["everything ready, a stray pod unschedulable: still running", "on-demand-up", [ready], 3, 1, ""],
    ["a workload at zero by design is not a start in progress", "scheduled-up", [ready, zeroByDesign], 2, 0, ""],
    ["no workloads at all: nothing to wait for", "on-demand-up", [], 0, 0, ""],
    ["parked, pods still terminating: parking", "parked", [notYetWoken], 3, 0, "parking"],
    ["parked, every pod gone: parked", "parked", [notYetWoken], 0, 0, ""],
    ["pinned never transitions", "pinned", [comingUp], 2, 2, ""],
    ["misconfigured never transitions", "misconfigured", [comingUp], 2, 0, ""],
    ["disabled never transitions", "disabled", [comingUp], 2, 0, ""],
  ];
  for (const [name, state, ws, running, unsched, want] of cases) {
    expect(await run((c, s, w, r, u) => c.deriveTransition(s, w, r, u), state, ws, running, unsched), name).toBe(want);
  }
});

test("workloadOf: a stale original-replicas on a running workload is not parked", async () => {
  // Seen in testing: rabbitmq-server and redis at 1/1 still carrying the annotation.
  const w = await run((c, m) => c.workloadOf(m), sts("rabbitmq-server", 1, 1, { [ANN.orig]: "1" }));
  expect(w).toMatchObject({ desired: 1, ready: 1, parked: false });
  expect(await run((c, m) => c.workloadOf(m), parkedDeploy("web", 2))).toMatchObject({ desired: 0, parked: true });
});

test("workloadOf: CloudNativePG hibernation is parked; unset replicas means 1", async () => {
  const cnpg = { apiVersion: "postgresql.cnpg.io/v1", kind: "Cluster", metadata: { name: "pg", annotations: { "cnpg.io/hibernation": "on" } }, spec: { instances: 3 }, status: { readyInstances: 0 } };
  expect(await run((c, m) => c.workloadOf(m), cnpg)).toMatchObject({ kind: "Cluster", desired: 0, parked: true });
  const d = deploy("web", 1, 1); delete d.spec.replicas;
  expect(await run((c, m) => c.workloadOf(m), d)).toMatchObject({ desired: 1 });
});

test("podCounts: finished pods don't count, terminating ones do, unscheduled pending ones wait for a node", async () => {
  const pods = [pod("a", "Running"), pod("b", "Completed"), pod("c", "Terminating"), pod("d", "Pending", ""), pod("e", "ContainerCreating")];
  expect(await run((c, p) => c.podCounts(p), pods)).toEqual({ runningPods: 4, pendingPods: 2, unschedulablePods: 1 });
});

// ---- state (how the downscaler reads the namespace) -------------------
const status = (cluster) => run((c, x) => c.deriveStatus(x), { application: "demo", namespace: "demo-parking", ...cluster });

test("state: on schedule, parked by schedule, on demand", async () => {
  expect(await status(fixtures.scheduled)).toMatchObject({ state: "scheduled-up", scheduledUp: true, comesDownAt: "2026-01-15T07:00:00Z", timezone: "Pacific/Auckland" });
  expect(await status(fixtures.parked)).toMatchObject({ state: "parked", nextWake: "2026-07-15T20:00:00Z" });
  expect(await status(fixtures.ondemand)).toMatchObject({ state: "on-demand-up", onDemand: true, comesDownAt: "2026-07-15T12:00:00Z" });
});

test("state: an expired window counts as unset, so the schedule takes over with no sweeper", async () => {
  const expired = (now) => span(now - 3 * HOUR, now - HOUR);
  expect(await status({ now: JUL_NOW, annotations: { ...fixtures.parked.annotations, [ANN.fu]: expired(JUL_NOW) } })).toMatchObject({ state: "parked" });
  expect(await status({ now: JAN_NOW, annotations: { ...fixtures.scheduled.annotations, [ANN.fd]: expired(JAN_NOW) } })).toMatchObject({ state: "scheduled-up" });
});

test("state: a window that has not started yet holds the namespace and ignores the schedule", async () => {
  const s = await status({ now: JAN_NOW, annotations: { ...fixtures.scheduled.annotations, [ANN.fd]: span(JAN_NOW + HOUR, JAN_NOW + 2 * HOUR) } });
  expect(s.state).toBe("pinned");
  expect(s.warnings[0]).toMatch(/A force-downtime window starts .* ignores the schedule/);
});

test("state: both windows active is misconfigured; one expired and one active is not", async () => {
  expect((await status(fixtures.misconfigured)).state).toBe("misconfigured");
  const s = await status({ now: JUL_NOW, annotations: { ...fixtures.parked.annotations, [ANN.fu]: span(JUL_NOW - 3 * HOUR, JUL_NOW - HOUR), [ANN.fd]: span(JUL_NOW - MIN, JUL_NOW + HOUR) } });
  expect(s).toMatchObject({ state: "parked", nextWake: "2026-07-15T11:00:00Z" });
});

test("state: force values an operator pins", async () => {
  expect(await status(fixtures.pinned)).toMatchObject({ state: "pinned", onDemand: true });
  expect(await status({ now: JUL_NOW, annotations: { ...fixtures.parked.annotations, [ANN.fd]: "true" } })).toMatchObject({ state: "pinned" });
});

test("state: not enabled, and a Namespace Argo does not track", async () => {
  expect(await status(fixtures.notEnabled)).toMatchObject({ state: "disabled", enabled: false, tracked: true });
  expect(await status(fixtures.untracked)).toMatchObject({ state: "disabled", enabled: false, tracked: false });
});

test("state: an unparseable schedule is a warning, not a crash", async () => {
  const s = await status({ now: JUL_NOW, annotations: { [ANN.enabled]: "true", [ANN.uptime]: "weekdays 9 to 5" } });
  expect(s.state).toBe("parked");
  expect(s.warnings[0]).toMatch(/unparseable uptime schedule/);
});

// ---- park-now (finding 7, F4) ------------------------------------------------
test("parkPlan: on schedule → park until the next wake; on demand, pinned, always-up → clear", async () => {
  const plan = (cluster, now) => run((c, x, n) => c.parkPlan(c.deriveStatus(x), n), { application: "demo", namespace: "demo-parking", ...cluster }, now);
  expect(await plan(fixtures.scheduled, JAN_NOW)).toEqual({ action: "park", params: { until: T("2026-01-15T19:00:00Z") / 1000 } });
  expect(await plan(fixtures.ondemand, JUL_NOW)).toEqual({ action: "clear" });
  expect(await plan(fixtures.pinned, JUL_NOW)).toEqual({ action: "clear" });
  expect(await plan(fixtures.misconfigured, JUL_NOW)).toEqual({ action: "clear" });
  expect(await plan({ now: JUL_NOW, annotations: { [ANN.enabled]: "true", [ANN.uptime]: "Mon-Sun 00:00-24:00 UTC" } }, JUL_NOW)).toEqual({ action: "clear" });
});

// ---- view and display -----------------------------------------------------------
test("an unrecognised state renders Unknown, never Parked", async () => {
  const v = await run((c) => c.view({ state: "some-new-state", enabled: true }));
  expect(v.label).toBe("Unknown");
  expect(v.detail).not.toMatch(/backend/i);
});

test("shouldDisplay: only when the Namespace is declared in the Application", async () => {
  expect(await run((c, a) => c.shouldDisplay(a), application)).toBe(true);
  expect(await run((c, a) => c.shouldDisplay({ ...a, status: { resources: [] } }), application)).toBe(false);
});
