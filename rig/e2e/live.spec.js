// make -C rig e2e. Full e2e on the rig: click the real extension in the
// real Argo CD UI, then assert what the downscaler really did to the pods.
const { test, expect } = require("@playwright/test");
const { execFileSync } = require("child_process");

const ARGO = process.env.ARGO_URL || "https://localhost";
const APP = process.env.ARGO_APP_NAME || "pause-demo-fork";
const NS = process.env.PAUSE_NS || APP;
const CTX = process.env.KUBE_CONTEXT || "docker-desktop";
// The demo's 5 pods plus the 9 data-service pods; make -C rig e2e sets it.
const WANT_UP = Number(process.env.WANT_UP || 14);

const kubectl = (...args) => execFileSync("kubectl", ["--context", CTX, ...args], { encoding: "utf8" });
function pods() {
  const out = kubectl("get", "pods", "-n", NS, "-o",
    "jsonpath={range .items[*]}{.metadata.name}|{.metadata.deletionTimestamp}|{range .status.conditions[?(@.type=='Ready')]}{.status}{end}{'\\n'}{end}");
  const rows = out.split("\n").filter(Boolean).map((l) => l.split("|"));
  return { total: rows.length, ready: rows.filter((r) => !r[1] && r[2] === "True").length, names: rows.map((r) => r[0]) };
}
async function until(desc, fn, timeoutMs) {
  const end = Date.now() + timeoutMs;
  let last;
  while (Date.now() < end) {
    last = fn();
    console.log(`  [kube] ${desc}: ${JSON.stringify(last)}`);
    if (last.ok) return last;
    await new Promise((r) => setTimeout(r, 10_000));
  }
  throw new Error(`timed out waiting for: ${desc} (last=${JSON.stringify(last)})`);
}
function clearWindows() {
  kubectl("annotate", "ns", NS, "downscaler/force-downtime-", "downscaler/force-uptime-", "--overwrite");
}

// The status-panel item is a button whose text is "PAUSE <state> <detail>".
async function openApp(page) {
  // Docker Desktop's LoadBalancer drops the first connection after a quiet spell.
  for (let i = 1; ; i++) {
    try { await page.goto(`${ARGO}/applications/argocd/${APP}`); break; }
    catch (e) { if (i >= 5) throw e; console.log(`  [ui] page load failed (${e.message.split("\n")[0]}), retry ${i}`); await page.waitForTimeout(2_000); }
  }
  const status = page.getByRole("button", { name: /^PAUSE\b/ });
  await expect(status).toBeVisible({ timeout: 60_000 });
  console.log(`  [ui] status panel: "${(await status.innerText()).replace(/\s+/g, " ").trim()}"`);
  return status;
}

// Opens the flyout and clicks the first action button whose name matches.
async function clickAction(page, status, name) {
  await status.click();
  const button = page.getByRole("button", { name }).first();
  await expect(button).toBeVisible({ timeout: 30_000 });
  console.log(`  [ui] clicking "${(await button.innerText()).trim()}"`);
  await button.click();
}

test.describe.configure({ mode: "serial" });
test.setTimeout(20 * 60_000);

test.beforeAll(() => clearWindows());
test.afterAll(() => clearWindows());

test("pause then resume the namespace by clicking the extension in Argo CD", async ({ page }) => {
  await test.step("the namespace is up before the test", async () => {
    await until("all pods ready", () => { const p = pods(); return { ok: p.ready >= WANT_UP, ready: p.ready, total: p.total }; }, 10 * 60_000);
  });

  let status;
  await test.step("the PAUSE panel shows Running", async () => {
    status = await openApp(page);
    await expect(status).toContainText(/Running/);
    await page.screenshot({ path: "test-results/live-1-running.png" });
  });

  await test.step("click PAUSE in the flyout", async () => {
    await clickAction(page, status, /^PAUSE (FOR|UNTIL|INDEFINITELY)/);
    await expect(page.getByText(/pause saved|paused until someone resumes it/i)).toBeVisible({ timeout: 30_000 });
  });

  await test.step("the downscaler drains every pod, data tier included", async () => {
    await until("no pods left", () => { const p = pods(); return { ok: p.total === 0, total: p.total, left: p.names }; }, 8 * 60_000);
  });

  await test.step("the PAUSE panel shows Paused", async () => {
    status = await openApp(page);
    await expect(status).toContainText(/Paused/, { timeout: 60_000 });
    await page.screenshot({ path: "test-results/live-2-paused.png" });
  });

  await test.step("click RESUME in the flyout", async () => {
    await clickAction(page, status, /^RESUME/);
    await expect(page.getByText(/resume saved/i)).toBeVisible({ timeout: 30_000 });
  });

  await test.step("every pod comes back, data tier included", async () => {
    await until("all pods ready", () => { const p = pods(); return { ok: p.ready >= WANT_UP, ready: p.ready, total: p.total }; }, 10 * 60_000);
  });

  await test.step("the PAUSE panel shows Running again", async () => {
    status = await openApp(page);
    await expect(status).toContainText(/Running/, { timeout: 60_000 });
    await page.screenshot({ path: "test-results/live-3-running-again.png" });
  });
});
