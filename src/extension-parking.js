/*
 * Environment-parking UI extension for Argo CD 3.5.x.
 *
 * Hand-written, no bundler: Argo exposes React as a global, so this uses
 * React.createElement directly and registers through window.extensionsAPI.
 * argocd-server serves it from its extensions dir.
 *
 * It has no backend of its own. It reads the Application's Namespace, workloads
 * and pods through Argo's API, works out the parking state here, and writes
 * through Argo resource actions on the
 * Namespace (start, park, clear), so Argo RBAC and Argo's audit events cover
 * every change.
 *
 * Registered here:
 *   - a status-panel item (PARKING pill) + a flyout carrying the on-demand flow
 *   - an app-view extension (the "Parking" view, the 3.5 stand-in for a tab)
 */
((React) => {
  const e = React.createElement;

  // No runtime webfont fetch: in an air-gapped cluster a request to
  // fonts.googleapis.com fails and trips argocd-server's CSP,
  // logging a console error on every Application page. The live UI should match Argo's own font, exactly
  // as the status-panel item already does by inheriting it. Use Argo's system
  // stack for the flyout and app view too.
  const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

  // ---- parking rules ------------------------------------------------------
  // The parking state, worked out from what Argo already knows. Pure functions of their inputs (no fetch, no
  // clock unless passed one), exposed as window.__parkingCore for the tests.
  // The downscaler stays the authority on scaling; this only explains it.
  const core = (() => {
    const ANN = {
      enabled: "environment-parking/enabled",
      uptime: "downscaler/uptime",
      forceUptime: "downscaler/force-uptime",
      forceDowntime: "downscaler/force-downtime",
      originalReplicas: "downscaler/original-replicas",
      tracking: "argocd.argoproj.io/tracking-id",
      hibernation: "cnpg.io/hibernation",
    };
    const MIN = 60000;
    const HORIZON = 8 * 24 * 60 * MIN; // any weekly window repeats within 8 days
    const WEEKDAYS = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

    // Zone offsets, in minutes east of UTC. Intl is the only timezone database
    // a browser has; asking it once per 15-minute bucket keeps a minute-by-minute
    // scan of 8 days cheap, and is exact because every zone's transitions fall on
    // a quarter hour.
    const partsFmt = {};
    const offsets = {};
    let offsetCount = 0;
    function offsetMin(tz, ms) {
      const bucket = Math.floor(ms / (15 * MIN));
      const key = tz + "|" + bucket;
      if (key in offsets) return offsets[key];
      if (++offsetCount > 20000) { for (const k in offsets) delete offsets[k]; offsetCount = 1; }
      const f = partsFmt[tz] || (partsFmt[tz] = new Intl.DateTimeFormat("en-US", {
        timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric",
        hour: "numeric", minute: "numeric", second: "numeric",
      }));
      const t = bucket * 15 * MIN;
      const p = {};
      f.formatToParts(new Date(t)).forEach((x) => { p[x.type] = x.value; });
      const wall = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
      return (offsets[key] = Math.round((wall - t) / MIN));
    }
    // Wall-clock fields of an instant in a zone.
    function local(tz, ms) {
      const d = new Date(ms + offsetMin(tz, ms) * MIN);
      return { y: d.getUTCFullYear(), mo: d.getUTCMonth(), d: d.getUTCDate(), dow: d.getUTCDay(), mins: d.getUTCHours() * 60 + d.getUTCMinutes() };
    }
    // The instant a wall-clock time in a zone happens (two passes settle DST).
    function zonedTime(tz, y, mo, d, h, mi) {
      const wall = Date.UTC(y, mo, d, h || 0, mi || 0);
      let t = wall - offsetMin(tz, wall) * MIN;
      t = wall - offsetMin(tz, t) * MIN;
      return t;
    }
    function validZone(tz) {
      try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch (_) { return false; }
    }
    const viewerZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch (_) { return "UTC"; } };
    // Midnight at the end of today in a zone: the End of day preset.
    function endOfDay(now, tz) {
      const l = local(tz, now);
      return zonedTime(tz, l.y, l.mo, l.d + 1, 0, 0);
    }

    // The downscaler's relative timespan, "Mon-Fri 08:00-20:00 Pacific/Auckland",
    // comma-separated for several. Display only (finding 9): it answers "when
    // does it next come up", it does not decide scaling.
    function parseDays(s) {
      const parts = s.toLowerCase().split("-");
      if (parts.length > 2 || !(parts[0] in WEEKDAYS) || (parts[1] !== undefined && !(parts[1] in WEEKDAYS))) {
        throw new Error(`bad weekday range "${s}"`);
      }
      return [WEEKDAYS[parts[0]], WEEKDAYS[parts[parts.length - 1]]];
    }
    function parseHM(s) {
      const m = /^(\d{1,2}):(\d{2})$/.exec(s);
      if (!m) throw new Error(`bad time "${s}"`);
      const h = +m[1], mi = +m[2];
      if (h === 24 && mi === 0) return 24 * 60; // end of day
      if (h > 23 || mi > 59) throw new Error(`time out of range "${s}"`);
      return h * 60 + mi;
    }
    function parseSpan(s) {
      const f = s.split(/\s+/);
      if (f.length !== 3) throw new Error(`expected 'Days HH:MM-HH:MM TZ', got "${s}"`);
      const [dayStart, dayEnd] = parseDays(f[0]);
      const clock = f[1].split("-");
      if (clock.length !== 2) throw new Error(`bad clock range "${f[1]}"`);
      if (!validZone(f[2])) throw new Error(`bad timezone "${f[2]}"`);
      return { dayStart, dayEnd, from: parseHM(clock[0]), to: parseHM(clock[1]), tz: f[2], raw: s };
    }
    function parseUptime(v) {
      v = (v || "").trim();
      return v ? v.split(",").map((s) => parseSpan(s.trim())) : [];
    }
    const dayInRange = (d, a, b) => (a <= b ? d >= a && d <= b : d >= a || d <= b); // Fri-Mon wraps
    function covers(w, ms) {
      const l = local(w.tz, ms);
      return dayInRange(l.dow, w.dayStart, w.dayEnd) && l.mins >= w.from && l.mins < w.to;
    }
    const isUp = (ws, ms) => ws.some((w) => covers(w, ms));
    const floorMin = (ms) => Math.floor(ms / MIN) * MIN;
    // Next instant at or after `from` the schedule has it up (null: never).
    function nextUptimeStart(ws, from) {
      if (!ws.length) return null;
      if (isUp(ws, from)) return from;
      for (let t = floorMin(from) + MIN; t < from + HORIZON; t += MIN) if (isUp(ws, t)) return t;
      return null;
    }
    // Next instant at or after `from` the schedule takes it down (null: always up).
    function nextScheduledDown(ws, from) {
      if (!ws.length) return null;
      for (let t = floorMin(from); t < from + HORIZON; t += MIN) if (!isUp(ws, t)) return t;
      return null;
    }
    // Park-now's question: parked now, when does the schedule bring it back?
    // Null for an always-up schedule (never goes down) and a never-matching one.
    function nextScheduledWake(ws, from) {
      if (!ws.length) return null;
      let t = floorMin(from);
      const limit = from + HORIZON;
      while (t < limit && isUp(ws, t)) t += MIN;
      if (t >= limit) return null;
      for (; t < limit; t += MIN) if (isUp(ws, t)) return t;
      return null;
    }

    // A force-uptime / force-downtime value, read the way GoKubeDownscaler
    // reads it: an absolute window is active inside it and unset once expired
    // (the V4 fix, so no sweeper is needed); "true"/"false" pin it; a relative
    // span is evaluated like the schedule; a set value that is not active and not
    // expired makes the downscaler ignore the schedule.
    const RFC3339 = "\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d+)?(?:Z|[+-]\\d{2}:\\d{2})";
    const ABSOLUTE = new RegExp(`^(${RFC3339}) *- *(${RFC3339})$`);
    function parseForce(v, now) {
      v = (v || "").trim();
      if (!v) return { set: false };
      const lower = v.toLowerCase();
      if (lower === "true" || lower === "always") return { set: true, raw: v, pinned: true, active: true };
      if (lower === "false" || lower === "never") return { set: true, raw: v, pinned: true, active: false, pending: true };
      const m = ABSOLUTE.exec(v);
      if (m) {
        const from = Date.parse(m[1]), to = Date.parse(m[2]);
        return { set: true, raw: v, absolute: true, from, to, active: from <= now && now < to, expired: to <= now, pending: now < from };
      }
      try {
        const ws = parseUptime(v);
        const active = isUp(ws, now);
        return { set: true, raw: v, pinned: true, relative: true, active, pending: !active };
      } catch (_) {
        return { set: true, raw: v, other: true };
      }
    }

    // One scalable thing: what it should run and what is ready. A workload at
    // zero with a recorded original is still parked (V1); the annotation alone
    // is not enough, because an operator puts its StatefulSet back itself and
    // can leave a stale original-replicas behind (seen in testing).
    const parked = (ann, desired) => !!ann[ANN.originalReplicas] && desired === 0;
    function ownerOf(m) {
      const md = m.metadata || {};
      const ctl = (md.ownerReferences || []).find((o) => o.controller);
      if (ctl) return ctl.kind;
      const id = (md.annotations || {})[ANN.tracking] || "";
      if (id.indexOf(":") > 0) return id.slice(0, id.indexOf(":"));
      return (md.labels || {})["app.kubernetes.io/instance"] || "";
    }
    function workloadOf(m) {
      const md = m.metadata || {}, ann = md.annotations || {}, spec = m.spec || {}, st = m.status || {};
      if (m.kind === "Cluster") { // CloudNativePG
        const hibernated = ann[ANN.hibernation] === "on";
        const desired = hibernated ? 0 : spec.instances || 0;
        return { kind: "Cluster", name: md.name, desired, ready: st.readyInstances || 0, parked: hibernated || parked(ann, desired), owner: ownerOf(m) };
      }
      const desired = spec.replicas == null ? 1 : spec.replicas; // unset means 1
      return { kind: m.kind, name: md.name, desired, ready: st.readyReplicas || 0, parked: parked(ann, desired), owner: ownerOf(m) };
    }
    const byKindName = (a, b) => (a.kind === b.kind ? (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) : a.kind < b.kind ? -1 : 1);

    // Pods, from the resource tree. The tree has no pod phase, only Argo's
    // "Status Reason" (the same word kubectl shows), and "Node" is empty until
    // the scheduler places the pod.
    const FINISHED = /^(Succeeded|Completed|Failed|Error|Evicted|ContainerStatusUnknown)$/;
    const PENDING = /^(Pending|ContainerCreating|PodInitializing|SchedulingGated|ErrImagePull|ImagePullBackOff|CreateContainerConfigError|Init:.*)$/;
    const info = (node, name) => { const i = (node.info || []).find((x) => x.name === name); return i ? i.value || "" : ""; };
    function podCounts(pods) {
      const c = { runningPods: 0, pendingPods: 0, unschedulablePods: 0 };
      (pods || []).forEach((p) => {
        const reason = info(p, "Status Reason");
        if (FINISHED.test(reason)) return; // a Terminating pod still counts while it drains
        c.runningPods++;
        if (PENDING.test(reason)) {
          c.pendingPods++;
          if ((reason === "Pending" || reason === "SchedulingGated") && !info(p, "Node")) c.unschedulablePods++;
        }
      });
      return c;
    }

    // The in-between states the annotations alone cannot show (F5, N3).
    function deriveTransition(state, workloads, runningPods, unschedulablePods) {
      if (state === "scheduled-up" || state === "on-demand-up") {
        if ((workloads || []).some((w) => w.parked || w.ready < w.desired)) {
          return unschedulablePods > 0 ? "starting-capacity" : "starting";
        }
      } else if (state === "parked" && runningPods > 0) {
        return "parking";
      }
      return "";
    }

    const iso = (ms) => new Date(ms).toISOString().replace(/\.000Z$/, "Z");

    // The whole status in one object for the renderers. State is intent, read from the namespace:
    //   disabled | scheduled-up | on-demand-up | parked | pinned | misconfigured
    // Transition is whether the cluster has caught up: starting |
    // starting-capacity | parking | "".
    function deriveStatus(inp) {
      const ann = inp.annotations || {};
      const now = inp.now == null ? Date.now() : inp.now;
      const st = {
        application: inp.application || "", namespace: inp.namespace || "",
        tracked: inp.tracked !== false,
        enabled: inp.tracked !== false && ann[ANN.enabled] === "true",
        uptime: ann[ANN.uptime] || "", timezone: "",
        forceUptime: ann[ANN.forceUptime] || "", forceDowntime: ann[ANN.forceDowntime] || "",
        scheduledUp: false, state: "", onDemand: false, comesDownAt: "", nextWake: "",
        runningPods: 0, pendingPods: 0, unschedulablePods: 0, workloads: [], transition: "", warnings: [],
      };
      if (!st.enabled) { st.state = "disabled"; return st; }

      let ws = [];
      try { ws = parseUptime(st.uptime); } catch (err) { st.warnings.push("unparseable uptime schedule: " + err.message); }
      if (ws.length) st.timezone = ws[0].tz;
      st.scheduledUp = isUp(ws, now);

      const fu = parseForce(st.forceUptime, now);
      const fd = parseForce(st.forceDowntime, now);
      const when = (ms) => new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZoneName: "short", timeZone: st.timezone || undefined }).format(new Date(ms));
      if (fu.active && fd.active) {
        st.state = "misconfigured";
        st.warnings.push("both force-uptime and force-downtime are active; the downscaler refuses to scale this namespace");
      } else if (fd.active) {
        if (fd.absolute) { st.state = "parked"; st.nextWake = iso(fd.to); }
        else { st.state = "pinned"; st.warnings.push(`force-downtime is set to "${fd.raw}", so it stays parked until someone clears it.`); }
      } else if (fu.active) {
        st.onDemand = true;
        if (fu.absolute) { st.state = "on-demand-up"; st.comesDownAt = iso(fu.to); }
        else { st.state = "pinned"; st.warnings.push(`force-uptime is set to "${fu.raw}", so it stays up until someone clears it.`); }
      } else if (fu.other || fd.other) {
        const k = fu.other ? "force-uptime" : "force-downtime";
        st.state = "pinned";
        st.warnings.push(`${k} holds "${(fu.other ? fu : fd).raw}", which this panel cannot read. The downscaler follows it instead of the schedule.`);
      } else if (fu.pending || fd.pending) {
        const f = fu.pending ? fu : fd, k = fu.pending ? "force-uptime" : "force-downtime";
        st.state = "pinned";
        st.warnings.push(f.absolute
          ? `A ${k} window starts ${when(f.from)}. Until then the downscaler leaves the namespace as it is and ignores the schedule.`
          : `${k} is set to "${f.raw}" and not active now. While it is set, the downscaler ignores the schedule.`);
      } else if (st.scheduledUp) {
        st.state = "scheduled-up";
        const down = nextScheduledDown(ws, now);
        if (down != null) st.comesDownAt = iso(down);
      } else {
        st.state = "parked";
      }
      if (st.state === "parked" && !st.nextWake) {
        const next = nextUptimeStart(ws, now + MIN);
        if (next != null) st.nextWake = iso(next);
      }

      st.workloads = (inp.workloads || []).map(workloadOf).sort(byKindName);
      Object.assign(st, podCounts(inp.pods));
      st.transition = deriveTransition(st.state, st.workloads, st.runningPods, st.unschedulablePods);
      return st;
    }

    // What park-now writes (finding 7, F4). Running on demand, pinned or
    // misconfigured: drop the force keys and let the schedule decide. Up on the
    // schedule: hold it down until the schedule next wakes it. No wake ahead
    // (always-up or never-matching schedule): drop the keys, never write an
    // unbounded force-downtime.
    function parkPlan(status, now) {
      if (status.forceUptime || status.state === "misconfigured" || status.state === "pinned") return { action: "clear" };
      let ws = [];
      try { ws = parseUptime(status.uptime); } catch (_) {}
      const wake = nextScheduledWake(ws, now);
      if (wake == null || wake - now < 2 * MIN) return { action: "clear" };
      return { action: "park", params: { until: Math.floor(wake / 1000) } };
    }

    return {
      ANN, parseUptime, isUp, nextUptimeStart, nextScheduledDown, nextScheduledWake, parseForce,
      workloadOf, podCounts, deriveTransition, deriveStatus, parkPlan, endOfDay, zonedTime, viewerZone,
    };
  })();

  // ---- Argo CD API client -------------------------------------------------
  // Everything goes through Argo's own API as the signed-in user, so Argo RBAC
  // decides what each person may see and do. No backend of our own.
  //   read   GET  /api/v1/applications/{app}/resource       the Namespace, each workload
  //          GET  /api/v1/applications/{app}/resource-tree  pods
  //   write  POST /api/v1/applications/{app}/resource/actions/v2
  //          start | park | clear on the Namespace (Lua in argocd-cm; RBAC
  //          action//Namespace/<action>)
  // The Namespace has to be declared in the Application's Git source: Argo only
  // reads or acts on resources that are nodes in the Application's tree.
  const API = "/api/v1";
  // Marks our calls apart from the Argo UI's own, in server logs and in tests.
  const EXT_HEADER = { "X-Argo-Extension": "parking" };

  const appNs = (app) => (app && app.metadata && app.metadata.namespace) || "argocd";
  const appPath = (app) => `${API}/applications/${encodeURIComponent(app.metadata.name)}`;
  const destNamespace = (app) => (app && app.spec && app.spec.destination && app.spec.destination.namespace) || "";
  const query = (o) => Object.keys(o).map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(o[k] == null ? "" : o[k])}`).join("&");

  async function argo(url, init) {
    const res = await fetch(url, Object.assign({ credentials: "same-origin" }, init || {}, {
      headers: Object.assign({ "Content-Type": "application/json" }, EXT_HEADER),
    }));
    const text = await res.text();
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch (_) {}
    if (!res.ok) {
      const err = new Error((body && (body.message || body.error)) || `${res.status} ${res.statusText}`);
      err.status = res.status;
      throw err;
    }
    return body;
  }

  function getResource(app, ref) {
    return argo(`${appPath(app)}/resource?` + query({
      appNamespace: appNs(app), namespace: ref.namespace || "", resourceName: ref.name,
      version: ref.version || "v1", kind: ref.kind, group: ref.group || "",
    })).then((b) => JSON.parse(b.manifest));
  }
  const getTree = (app) => argo(`${appPath(app)}/resource-tree?` + query({ appNamespace: appNs(app) }));

  function runAction(app, action, params) {
    return argo(`${appPath(app)}/resource/actions/v2`, {
      method: "POST",
      body: JSON.stringify({
        name: app.metadata.name, appNamespace: appNs(app),
        namespace: "", resourceName: destNamespace(app), version: "v1", kind: "Namespace", group: "",
        action,
        resourceActionParameters: Object.keys(params || {}).map((k) => ({ name: k, value: String(params[k]) })),
      }),
    });
  }

  const WORKLOAD_KINDS = { "apps/Deployment": true, "apps/StatefulSet": true, "postgresql.cnpg.io/Cluster": true };
  const notTracked = (err) => err && (err.status === 404 || /not found as part of application/i.test(err.message || ""));

  async function getStatus(app) {
    const ns = destNamespace(app);
    const name = app && app.metadata ? app.metadata.name : "";
    if (!ns) throw new Error("This Application has no destination namespace.");
    let nsObj;
    try {
      nsObj = await getResource(app, { version: "v1", kind: "Namespace", name: ns });
    } catch (err) {
      if (notTracked(err)) return core.deriveStatus({ application: name, namespace: ns, tracked: false });
      throw err;
    }
    const annotations = (nsObj.metadata && nsObj.metadata.annotations) || {};
    if (annotations[core.ANN.enabled] !== "true") {
      return core.deriveStatus({ application: name, namespace: ns, annotations });
    }
    const tree = await getTree(app).catch(() => ({ nodes: [] }));
    const inNs = ((tree && tree.nodes) || []).filter((n) => n.namespace === ns);
    const refs = inNs.filter((n) => WORKLOAD_KINDS[`${n.group || ""}/${n.kind}`]);
    const manifests = await Promise.all(refs.map((r) => getResource(app, r).catch(() => null)));
    return core.deriveStatus({
      application: name, namespace: ns, annotations,
      workloads: manifests.filter(Boolean),
      pods: inNs.filter((n) => n.kind === "Pod" && !n.group),
      now: Date.now(),
    });
  }

  // Start for a preset. End of day goes as an explicit end in the schedule's
  // zone, because the Lua sandbox has no timezone data to work it out.
  function doStart(app, status, code) {
    const params = code === "eod"
      ? { until: Math.floor(core.endOfDay(Date.now(), (status && status.timezone) || core.viewerZone()) / 1000) }
      : { duration: code || "1h" };
    return runAction(app, "start", params).then(() => getStatus(app));
  }
  function doPark(app, status) {
    const plan = core.parkPlan(status || {}, Date.now());
    return runAction(app, plan.action, plan.params).then(() => getStatus(app));
  }
  const doClear = (app) => runAction(app, "clear").then(() => getStatus(app));

  // ---- SVG shapes (verbatim from the design's shape()) --------------------
  const SHAPES = {
    heart: { path: "M12 21s-7.5-4.7-9.3-9A5.3 5.3 0 0 1 12 6.6 5.3 5.3 0 0 1 21.3 12c-1.8 4.3-9.3 9-9.3 9z", fill: true },
    dot: { path: "M5 12a7 7 0 1 0 14 0a7 7 0 1 0-14 0", fill: true },
    spin: { path: "M12 3a9 9 0 1 0 9 9", fill: false },
    clock: { path: "M12 21a9 9 0 1 1 0-18a9 9 0 1 1 0 18 M12 7.6v4.8l3 2", fill: false },
    warn: { path: "M12 3.2 2.1 20.3h19.8z M12 9.8v4.6 M12 17.7h.01", fill: false },
  };

  // a11y props for a div/span acting as a control. Adds a role, keyboard
  // focus, and Enter/Space activation so the whole flow isn't mouse-only. Pass
  // role "radio" with `selected` for the duration pills, "button" otherwise.
  function interactive(onClick, opts) {
    opts = opts || {};
    if (!onClick) return { "aria-disabled": true };
    const role = opts.role || "button";
    const props = {
      onClick,
      role,
      tabIndex: 0,
      onKeyDown: (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          onClick(ev);
        }
      },
    };
    if (role === "radio") props["aria-checked"] = !!opts.selected;
    else if (opts.selected !== undefined) props["aria-pressed"] = !!opts.selected;
    return props;
  }

  // Inject the spin keyframes once so the "spin" icon actually rotates. Without
  // this the Parking spinner is a static arc that reads as frozen/stuck.
  //
  // .parking-spin is ours, not Font Awesome's fa-spin: FA 6 switches fa-spin off
  // under prefers-reduced-motion (macOS "Reduce Motion"), which left the
  // Parking/Starting glyph frozen for anyone with that setting. A frozen
  // spinner reads as "stuck", the opposite of what the state means, so we keep
  // it turning and only slow it down when the OS asks for less motion.
  (function ensureSpinKeyframes() {
    try {
      if (document.getElementById("parking-spin-kf")) return;
      const st = document.createElement("style");
      st.id = "parking-spin-kf";
      st.textContent =
        "@keyframes parkingSpin{to{transform:rotate(360deg)}}" +
        ".parking-spin{display:inline-block;animation:parkingSpin 1s linear infinite}" +
        "@media (prefers-reduced-motion:reduce){.parking-spin{animation-duration:2s}}";
      document.head.appendChild(st);
    } catch (_) {}
  })();

  // Renders one of the SHAPES at a given size and colour, matching the
  // fill/stroke treatment the design uses (filled marks vs stroked marks).
  function icon(kind, color, size, extraStyle) {
    const s = SHAPES[kind] || SHAPES.dot;
    // The spin icon rotates; give it the animation + a centered origin.
    const spinStyle =
      kind === "spin"
        ? { animation: "parkingSpin .9s linear infinite", transformOrigin: "center" }
        : null;
    return e(
      "svg",
      {
        width: size,
        height: size,
        viewBox: "0 0 24 24",
        strokeWidth: 2.3,
        strokeLinecap: "round",
        strokeLinejoin: "round",
        fill: s.fill ? color : "none",
        stroke: s.fill ? "none" : color,
        style: Object.assign({}, spinStyle, extraStyle || null),
      },
      e("path", { d: s.path })
    );
  }

  // Phase glyphs are Argo's own Font Awesome (6.7.2 Free; the bare `fa` prefix
  // renders the solid style), so they carry the same visual weight and baseline as
  // the sibling panels' heart and check. icon() above stays for the other chrome.
  function glyph(cls, color, extraStyle) {
    return e("i", { className: "fa " + cls, "aria-hidden": "true", style: Object.assign({ color: color }, extraStyle || null) });
  }

  // ---- time formatting ----------------------------------------------------
  // Argo 3.5 exposes window.Moment (capital M, plain moment — not
  // moment-timezone), so the old window.moment.tz path was dead code and every
  // time silently rendered in the viewer's browser zone, unlabelled. We use
  // Intl instead: no dependency, works in every browser Argo supports, and can
  // render either the viewer's own zone or the schedule's policy zone with an
  // explicit zone label. The NZDT/NZST abbreviation only appears under an
  // NZ-aware locale, so we pass "en-NZ" when formatting the policy zone.
  function fmt(rfc3339, opts) {
    opts = opts || {};
    if (!rfc3339) return "";
    const d = new Date(rfc3339);
    if (isNaN(d.getTime())) return rfc3339;
    const o = { hour: "2-digit", minute: "2-digit", hour12: false, timeZoneName: "short" };
    if (opts.withDay) o.weekday = "short";
    if (opts.tz) o.timeZone = opts.tz;
    try {
      return new Intl.DateTimeFormat(opts.locale, o).format(d);
    } catch (_) {
      // Bad IANA zone in the schedule, etc. Fall back to the viewer's zone.
      delete o.timeZone;
      return new Intl.DateTimeFormat(undefined, o).format(d);
    }
  }
  // Locale that yields NZDT/NZST for NZ zones; otherwise let Intl pick the
  // viewer's locale so the abbreviation matches their expectations.
  const zoneLocale = (tz) => (tz && tz.indexOf("Pacific/Auckland") >= 0 ? "en-NZ" : undefined);

  // An instant rendered in the schedule's policy zone (status.timezone). When
  // the schedule names no zone, this renders the viewer's own zone,
  // still labelled — never an unlabelled time.
  const schedTime = (t, tz) => fmt(t, { tz: tz, locale: zoneLocale(tz) });
  const schedDay = (t, tz) => fmt(t, { withDay: true, tz: tz, locale: zoneLocale(tz) });

  // ---- phase model --------------------------------------------------------
  // Maps a derived state to the design's phase, and derives the phase's
  // colour/icon/label/sub/detail from real status fields (the design's static
  // copy is replaced with values read off the namespace).
  //
  // The in-between phases (parking, starting, starting-capacity; the design
  // canvas calls starting "Waking") come from status.transition in
  // view() below, which reads live pods and each workload's desired vs ready.
  function phaseOf(state) {
    switch (state) {
      case "scheduled-up": return "scheduled";
      case "on-demand-up": return "ondemand";
      case "parked": return "parked";
      case "misconfigured": return "misconfigured";
      case "pinned": return "pinned";
      // An unrecognised, missing, or empty state must not masquerade as
      // "parked" — that is a specific factual claim (workloads at zero) the
      // UI cannot stand behind. Surface it honestly instead.
      default: return "unknown";
    }
  }

  function view(status) {
    let phase = phaseOf(status.state);
    // The annotations say what the namespace should be doing; status.transition
    // says whether the cluster has caught up yet. Argo tree health cannot answer
    // that: a scaled-to-zero workload still reports Healthy (F5).
    const t = status.transition;
    if (t === "parking" || t === "starting" || t === "starting-capacity") {
      phase = t;
    } else if (t === undefined && phase === "parked" && typeof status.runningPods === "number" && status.runningPods > 0) {
      // No transition recorded: infer parking from the pod count.
      phase = "parking";
    }
    const ns = status.namespace || "";
    const tz = status.timezone || "";
    const comesDown = status.comesDownAt ? schedTime(status.comesDownAt, tz) : "";
    const wake = status.nextWake ? schedDay(status.nextWake, tz) : "";
    const warn0 = (status.warnings && status.warnings[0]) || "";

    const base = {
      phase,
      color: "#766F94",
      icon: "fa-moon",
      label: "Parked",
      sub: "",
      detail: "",
      nextTransition: "",
      showStart: false,
      showMisconfig: false,
      showParkLink: false,
      startTitle: "",
      startNote: "",
      actionLabel: "",
      actionBg: "#00A2B3",
      actionColor: "#F8FBFB",
      primary: "start", // start | park | clear | none
    };

    if (phase === "scheduled") {
      return Object.assign(base, {
        color: "#18BE94", icon: "fa-calendar-check", label: "Running",
        sub: comesDown ? `On schedule · parks at ${comesDown}` : "On schedule",
        detail: comesDown
          ? `Running on its recurring schedule. It parks itself at ${comesDown} when the window closes.`
          : "Running on its recurring schedule.",
        nextTransition: comesDown ? `${comesDown}, parks` : "—",
        actionLabel: "PARK NOW", actionBg: "#6D7F8B", primary: "park",
      });
    }
    if (phase === "ondemand") {
      return Object.assign(base, {
        color: "#18BE94", icon: "fa-clock", label: "Running on demand",
        sub: comesDown ? `Up until ${comesDown}.` : "Up on demand.",
        detail: comesDown
          ? `Started on demand. Up until ${comesDown}, then it parks itself because the schedule has it off at this hour.`
          : "Started on demand.",
        nextTransition: comesDown ? `${comesDown}, parks` : "—",
        showStart: true, startTitle: "EXTEND TO",
        startNote: "Extending recomputes the end time from now, not from the current end.",
        showParkLink: true,
        actionLabel: "EXTEND", actionBg: "#00A2B3", primary: "start",
      });
    }
    if (phase === "misconfigured" || phase === "pinned") {
      return Object.assign(base, {
        color: "#E96D76", icon: phase === "pinned" ? "fa-thumbtack" : "fa-triangle-exclamation",
        label: phase === "pinned" ? "Pinned" : "Misconfigured",
        sub: phase === "pinned"
          ? (warn0 || "Pinned by an operator.")
          : "Both force keys set. Nothing will scale.",
        detail: phase === "pinned"
          ? (warn0 || "A non-absolute force value is pinning this namespace.")
          : "This namespace carries both a force-uptime and a force-downtime window.",
        nextTransition: "None. Scaling is suspended",
        showMisconfig: phase === "misconfigured",
        // pinned has one non-absolute force value, not two — "CLEAR BOTH
        // WINDOWS" describes a state it isn't in.
        actionLabel: phase === "pinned" ? "CLEAR FORCE VALUE" : "CLEAR BOTH WINDOWS",
        actionBg: "#c04b4f", primary: "clear",
      });
    }
    // parking — the park is written but workloads are still draining (F5: the
    // tree, not the annotation, tells us they are gone). Spinner + "Parking".
    if (phase === "starting" || phase === "starting-capacity") {
      // Told to be up, not all there yet. Waiting for a node (capacity) takes
      // minutes rather than seconds, so it gets its own glyph and caption (N3).
      const ws = status.workloads || [];
      const done = ws.filter((w) => !w.parked && w.ready >= w.desired).length;
      const waiting = status.unschedulablePods || 0;
      const capacity = phase === "starting-capacity";
      return Object.assign(base, {
        color: "#0DADEA",
        icon: capacity ? "fa-hourglass-half" : "fa-circle-notch parking-spin",
        label: "Starting",
        sub: capacity
          ? `${waiting} pod${waiting === 1 ? "" : "s"} waiting for a node.`
          : ws.length ? `${done} of ${ws.length} workloads ready.` : "Scaling the workloads back up.",
        detail: capacity
          ? "Some pods cannot be scheduled until the cluster adds a node. That usually takes a few minutes, longer than an ordinary start. This becomes Running once every workload is ready."
          : "The downscaler is scaling the workloads back up and their pods are starting. This becomes Running once every workload is ready.",
        nextTransition: comesDown ? `${comesDown}, parks` : "—",
        showStart: false, actionLabel: "", primary: "none",
      });
    }
    if (phase === "parking") {
      return Object.assign(base, {
        color: "#0DADEA", icon: "fa-circle-notch parking-spin", label: "Parking",
        sub: `Scaling to zero — ${status.runningPods} pod${status.runningPods === 1 ? "" : "s"} still terminating.`,
        detail:
          "The park window is written and the downscaler has scaled the workloads to zero; their pods are still terminating. This becomes Parked once the last pod is gone.",
        nextTransition: wake ? `${wake}, wakes` : "—",
        showStart: false, actionLabel: "", primary: "none",
      });
    }
    if (phase === "unknown") {
      return Object.assign(base, {
        color: "#8FA4B1", icon: "fa-question-circle", label: "Unknown",
        sub: status.state ? `Unrecognised state "${status.state}".` : "No state reported.",
        detail:
          "This panel does not recognise the namespace's parking state, so it cannot say whether the environment is running or parked.",
        nextTransition: "—",
        showStart: false, actionLabel: "", primary: "none",
      });
    }
    // parked
    return Object.assign(base, {
      color: "#766F94", icon: "fa-moon", label: "Parked",
      sub: wake ? `Wakes ${wake}.` : "Parked. On-demand start only.",
      detail: wake
        ? `Parked. Workloads are at zero replicas. It wakes on its own at ${wake}.`
        : "Parked. Workloads are at zero replicas. It has no scheduled wake; start it on demand.",
      nextTransition: wake ? `${wake}, wakes` : "—",
      showStart: true, startTitle: "START IT NOW FOR",
      startNote: "Ready in about three minutes from cold. It parks itself again when the window ends.",
      actionLabel: "START", actionBg: "#00A2B3", primary: "start",
    });
  }

  // ---- data hook ----------------------------------------------------------
  function useStatus(application) {
    const [status, setStatus] = React.useState(null);
    const [error, setError] = React.useState(null);
    const [busy, setBusy] = React.useState(false);
    // notice: transient feedback after an action — {kind:'ok'|'warn'|'err', text}
    const [notice, setNotice] = React.useState(null);

    // Argo's Application page re-renders off a watch stream and hands down a
    // fresh `application` object on each render. Memoising refresh on the object
    // identity tore down and recreated the 5s interval on every render, hammering
    // /api/v1/status. Key the callback on a stable primitive (namespace/name) and
    // read the live app through a ref instead.
    const appKey =
      application && application.metadata
        ? `${application.metadata.namespace || "argocd"}/${application.metadata.name}`
        : "";
    const appRef = React.useRef(application);
    appRef.current = application;
    // act() reads the latest status/app through refs so its identity stays stable
    // (no re-subscribe churn) and it never closes over a stale "before" snapshot.
    const statusRef = React.useRef(status);
    statusRef.current = status;
    // Synchronous in-flight flag for the re-entry guard in act() (see below).
    const busyRef = React.useRef(false);

    const refresh = React.useCallback(() => {
      setError(null);
      getStatus(appRef.current)
        .then((s) => {
          // clear a stale ok/warn banner once the state it described has
          // actually moved on (e.g. "pods still terminating" once the tier is
          // parked). Tie it to a real state change rather than a fixed timeout so
          // the message stays put long enough to read but never lingers forever.
          setNotice((n) => {
            if (n && (n.kind === "ok" || n.kind === "warn") && n.atState !== undefined && n.atState !== s.state) {
              return null;
            }
            return n;
          });
          setStatus(s);
        })
        .catch((err) => setError(err.message));
    }, [appKey]);

    React.useEffect(() => {
      refresh();
      const t = setInterval(refresh, 5000);
      return () => clearInterval(t);
    }, [refresh]);

    // act runs a mutation, then reports what actually changed. It compares the
    // force-* annotations before and after so the UI never claims success on a
    // write that did nothing — e.g. park-now on an always-up schedule, which is
    // correctly a no-op (finding 7). N3: the annotation is
    // written, but nothing has scaled yet; say exactly that.
    const act = React.useCallback(
      (fn, label) => {
        // Re-entry guard via a ref, not the `busy` state: two rapid clicks in the
        // same render both see busy===false (React hasn't re-rendered between
        // them), so a state-only gate lets a double-click fire two mutations. The
        // ref flips synchronously on the first call and blocks the second.
        if (busyRef.current) return;
        busyRef.current = true;
        const before = statusRef.current || {};
        setBusy(true);
        setError(null);
        setNotice({ kind: "busy", text: "Applying…" });
        fn(appRef.current, before)
          .then((after) => {
            setStatus(after);
            const fuBefore = before.forceUptime || "";
            const fdBefore = before.forceDowntime || "";
            const fu = after.forceUptime || "";
            const fd = after.forceDowntime || "";
            // stamp the state this notice describes, so the poll can retire
            // it once the environment actually moves on.
            const ok = (text) => setNotice({ kind: "ok", text, atState: after.state });
            const warn = (text) => setNotice({ kind: "warn", text, atState: after.state });
            if (fu === fuBefore && fd === fdBefore) {
              // Nothing changed — explain why rather than silently "succeeding".
              // each intent gets its own honest no-op, keyed on the label.
              if (label === "park" && after.state !== "parked") {
                warn(
                  "Nothing to park. The schedule keeps this environment up around the clock, so there is no window to close. Narrow the Git schedule to give it a park time."
                );
              } else if (label === "clear") {
                warn(
                  "Nothing changed. Both force keys are still set, so the clear did not take. Check the events on the Namespace in Argo CD; it is still misconfigured."
                );
              } else {
                warn("No change — the annotations were already in this state.");
              }
            } else if (fu !== fuBefore && fu) {
              ok("On-demand window written. The downscaler wakes the tier on its next scan — nothing has scaled yet.");
            } else if (fd !== fdBefore && fd) {
              ok("Park window written. The downscaler parks the tier on its next scan — pods are still terminating.");
            } else {
              // Force keys were dropped (start, park-now on always-up, or a clear
              // that removed both). The schedule alone now decides.
              ok("Force annotations cleared; the schedule now decides.");
            }
          })
          .catch((err) => {
            setError(err.message);
            setNotice({ kind: "err", text: err.message });
          })
          .finally(() => {
            busyRef.current = false;
            setBusy(false);
          });
      },
      []
    );

    return { status, error, busy, notice, setNotice, refresh, act };
  }

  const DUR_CODE = { "1h": "1h", "2h": "2h", "4h": "4h", "End of day": "eod" };

  // A feedback banner shown after an action. Colours by kind; always honest —
  // "written, not yet scaled" on success, an explanation on a no-op. Hoisted to
  // module scope so the Flyout and the AppView render identical feedback.
  function noticeBanner(notice) {
    if (!notice) return null;
    const c = {
      busy: { bg: "#EDF3F6", fg: "#495763", bd: "#D6E1E7" },
      ok: { bg: "#E9F7F1", fg: "#1B7A55", bd: "#B7E5D2" },
      warn: { bg: "#FDF6E3", fg: "#8A6D1F", bd: "#F0DFA8" },
      err: { bg: "#FDF1F2", fg: "#C04B4F", bd: "#F3C9CC" },
    }[notice.kind] || { bg: "#EDF3F6", fg: "#495763", bd: "#D6E1E7" };
    return e(
      "div",
      {
        style: {
          background: c.bg,
          color: c.fg,
          border: "1px solid " + c.bd,
          borderRadius: "4px",
          padding: "12px 14px",
          fontSize: "13px",
          lineHeight: 1.5,
        },
      },
      notice.text
    );
  }

  // PARKING label: a verbatim copy of Argo's own sectionLabel() inline style
  // (application-status-panel.tsx, v3.5.2): 12px / 600 / gray-6 / min-height 18px.
  // One definition so the loaded, loading and error states can never disagree.
  function panelLabel() {
    return e(
      "label",
      {
        style: {
          display: "flex",
          alignItems: "flex-start",
          fontSize: "12px",
          fontWeight: 600,
          color: "rgb(109,127,139)",
          minHeight: "18px",
        },
      },
      "PARKING",
      e(
        "span",
        { style: { marginLeft: "5px" } },
        e("span", { style: { fontSize: "smaller" } }, e("i", { className: "fa fa-question-circle help-tip" }))
      )
    );
  }

  // ---- status-panel item --------------------------
  function StatusPanel({ application, openFlyout }) {
    const { status, error } = useStatus(application);

    // Loading and error render inside the same Argo item structure as the
    // siblings, so they inherit Argo's font (Heebo) and the item's 11.2px / 22.4px
    // scale, rather than a hand-picked 13px in a system font stack. The error text
    // sits in __item-name, as Argo's own "Unable to load Progressive Sync status"
    // does. The header row is the same element in every state, so React keeps the
    // label node across loading -> loaded instead of remounting it.
    const headerRow = (...kids) => e("div", { style: { display: "flex", alignItems: "center" } }, ...kids);
    if (error && !status) {
      return e(
        "div",
        { className: "application-status-panel__item" },
        headerRow(panelLabel()),
        e("div", { className: "application-status-panel__item-name", style: { color: "#E96D76", marginTop: 0 } }, error)
      );
    }
    if (!status) {
      return e(
        "div",
        { className: "application-status-panel__item" },
        headerRow(panelLabel()),
        e("div", { className: "application-status-panel__item-value", style: { color: "#8FA4B1" } }, "…")
      );
    }
    if (!status.enabled) return null; // not parking-enabled: render nothing

    const p = view(status);
    // once we have a status, a failing poll used to be swallowed — the pill
    // kept showing the last-known state indefinitely with no cue it was stale.
    // Dim the value and note staleness so the user knows the 5s poll is failing.
    const stale = !!error;
    // Reuse Argo's own status-panel classes so the PARKING label matches the
    // weight, size, letter-spacing and vertical rhythm of APP HEALTH / SYNC
    // STATUS / LAST SYNC exactly, instead of hand-picked values that drift.
    return e(
      "div",
      {
        // No font-family override: inherit Argo's UI font so PARKING reads
        // identically to the sibling panels. (The Heebo font was the design
        // canvas's own; the live panel must match its neighbours, not the mock.)
        className: "application-status-panel__item",
        ...interactive(openFlyout),
        style: { cursor: "pointer" },
      },
      // Label row — verbatim sibling markup: a flex row holding the <label>
      // (12px / 600 / rgb(109,127,139) + help-tip) and the "..." more-button,
      // exactly as the live "LAST SYNC" header renders it.
      headerRow(
        panelLabel(),
        e(
          "button",
          {
            className: "argo-button application-status-panel__more-button",
            onClick: (ev) => {
              ev.stopPropagation();
              openFlyout();
            },
          },
          e("i", { className: "fa fa-ellipsis-h" })
        )
      ),
      // Value — the item-value class gives the exact 22.4px / 500 the siblings'
      // "Sync OK" uses. Only colour and the leading icon are ours.
      e(
        "div",
        {
          className: "application-status-panel__item-value",
          // Layout comes from the class (flex, baseline, 2em = 22.4px), exactly as
          // APP HEALTH renders it. Only colour and staleness are ours.
          style: { color: p.color, opacity: stale ? 0.55 : 1 },
        },
        // A Font Awesome glyph, exactly as APP HEALTH renders its heart: Argo's
        // `.application-status-panel__item-value .fa { font-size: 1em }` sizes it,
        // and being text it sits on the baseline with no offset needed.
        glyph(p.icon, p.color),
        "\u00a0", // Argo separates icon and text with &nbsp;, not a gap
        e("span", null, p.label)
      ),
      // Sub caption — item-name, like "Succeeded 40 minutes ago" under LAST SYNC.
      e(
        "div",
        {
          className: "application-status-panel__item-name",
          // Argo gives __item-name `margin: auto 0`. The siblings resolve it to 0
          // because their Author/Comment rows fill the panel's height; PARKING has
          // no rows, so the auto margin floated this caption into the free space.
          // Pin it under the value, where the siblings' captions sit.
          style: Object.assign({ marginTop: 0 }, stale ? { color: "#E96D76" } : null),
        },
        stale ? "Status may be stale. Cannot reach Argo CD." : p.sub
      )
    );
  }

  // ---- flyout (640px panel) ----------------------------------
  function Flyout({ application }) {
    const { status, error, busy, notice, act } = useStatus(application);
    const [chosen, setChosen] = React.useState("2h");

    if (!status) {
      return e(
        "div",
        { style: { fontFamily: FONT, padding: "30px", color: "#8FA4B1" } },
        error || "Loading…"
      );
    }
    const p = view(status);

    const runPrimary = () => {
      if (p.primary === "start") act((a, s) => doStart(a, s, DUR_CODE[chosen] || "1h"), "start");
      else if (p.primary === "park") act(doPark, "park");
      // Clearing a misconfigured or pinned namespace removes both force keys.
      // force-uptime first (verified), so a park call removes both stale keys.
      // Label it "clear" so a failed repair reports the right thing.
      else if (p.primary === "clear") act(doClear, "clear");
    };

    const presetPill = (label) => {
      const active = label === chosen;
      return e(
        "div",
        {
          key: label,
          ...interactive(() => setChosen(label), { role: "radio", selected: active }),
          style: {
            cursor: "pointer",
            flex: label === "End of day" ? 1.6 : 1,
            textAlign: "center",
            fontSize: "14px",
            fontWeight: 500,
            lineHeight: "38px",
            borderRadius: "20px",
            transition: "all .15s",
            color: active ? "#fff" : "#00A2B3",
            background: active ? "#00A2B3" : "transparent",
            boxShadow: active ? "none" : "inset 0 0 0 1px #1FBDD0",
          },
        },
        label
      );
    };

    const scheduleRow = (k, v, last) =>
      e(
        "div",
        {
          style: {
            display: "flex",
            justifyContent: "space-between",
            fontSize: "13.5px",
            color: "#495763",
            lineHeight: "36px",
            borderBottom: last ? "none" : "1px solid #EDF1F3",
          },
        },
        e("span", { style: { color: "#8FA4B1" } }, k),
        // these had no href and no onClick — a link that does nothing. Until
        // there's a real source URL to point at, render as plain text.
        e("span", { style: { fontWeight: 500 } }, v)
      );

    return e(
      "div",
      {
        style: {
          fontFamily: FONT,
          width: "640px",
          maxWidth: "100%",
          background: "#fff",
          display: "flex",
          flexDirection: "column",
          height: "100%",
          color: "#434C57",
        },
      },
      // header
      e(
        "div",
        {
          style: {
            height: "56px",
            padding: "0 30px",
            background: "#EDF1F3",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexShrink: 0,
          },
        },
        e(
          "div",
          { style: { fontSize: "15px", fontWeight: 600, letterSpacing: ".03em", color: "#495763" } },
          "ENVIRONMENT PARKING"
        )
      ),
      // body
      e(
        "div",
        {
          style: {
            flex: 1,
            padding: "30px",
            overflowY: "auto",
            display: "flex",
            flexDirection: "column",
            gap: "26px",
          },
        },
        // feedback banner (busy / ok / warn / err) after an action
        noticeBanner(notice),
        // headline block
        e(
          "div",
          null,
          e(
            "div",
            { style: { display: "flex", alignItems: "baseline", gap: "11px" } },
            glyph(p.icon, p.color, { fontSize: "22px" }),
            e("span", { style: { fontSize: "26px", fontWeight: 500, color: p.color } }, p.label)
          ),
          e("div", { style: { fontSize: "14px", color: "#495763", marginTop: "9px", lineHeight: 1.5 } }, p.detail),
          e(
            "div",
            { style: { fontSize: "13px", color: "#8FA4B1", marginTop: "5px" } },
            "Namespace ",
            e("span", { style: { color: "#495763", fontWeight: 500 } }, status.namespace)
          ),
          p.showParkLink &&
            e(
              "div",
              { style: { marginTop: "11px" } },
              e(
                "a",
                {
                  // gate the secondary action on busy too, like the footer.
                  style: {
                    fontSize: "13.5px",
                    color: "#00A2B3",
                    cursor: busy ? "default" : "pointer",
                    opacity: busy ? 0.6 : 1,
                  },
                  ...interactive(busy ? null : () => act(doPark, "park")),
                },
                "Park it now instead ›"
              )
            ),
          error &&
            e("div", { style: { fontSize: "13px", color: "#E96D76", marginTop: "9px" } }, error)
        ),
        // misconfig block
        p.showMisconfig &&
          e(
            "div",
            {
              style: {
                background: "#fdf1f2",
                border: "1px solid #f3c9cc",
                borderRadius: "4px",
                padding: "19px 21px",
              },
            },
            e(
              "div",
              { style: { fontSize: "12.5px", fontWeight: 600, color: "#c04b4f", letterSpacing: ".03em", marginBottom: "9px" } },
              "BOTH FORCE KEYS ARE SET"
            ),
            e(
              "div",
              { style: { fontSize: "13.5px", color: "#495763", lineHeight: 1.55 } },
              "The downscaler is refusing to act on this namespace and reports a scaling invalid error. Neither the schedule nor an on-demand window takes effect until one key is removed."
            ),
            e(
              "div",
              {
                style: {
                  fontFamily: "ui-monospace,monospace",
                  fontSize: "12px",
                  color: "#495763",
                  background: "#fff",
                  border: "1px solid #f3c9cc",
                  borderRadius: "3px",
                  padding: "11px 13px",
                  marginTop: "13px",
                  lineHeight: 1.7,
                },
              },
              "downscaler/force-uptime",
              e("br"),
              "downscaler/force-downtime"
            )
          ),
        // start / extend presets
        p.showStart &&
          e(
            "div",
            null,
            e(
              "div",
              { style: { fontSize: "12.5px", fontWeight: 600, color: "#6D7F8B", letterSpacing: ".03em", marginBottom: "13px" } },
              p.startTitle
            ),
            e(
              "div",
              { style: { display: "flex", gap: "9px" } },
              ["1h", "2h", "4h", "End of day"].map(presetPill)
            ),
            e("div", { style: { fontSize: "13px", color: "#8FA4B1", marginTop: "13px", lineHeight: 1.5 } }, p.startNote)
          ),
        // schedule
        e(
          "div",
          { style: { borderTop: "1px solid #E7ECEF", paddingTop: "23px" } },
          e(
            "div",
            { style: { fontSize: "12.5px", fontWeight: 600, color: "#6D7F8B", letterSpacing: ".03em", marginBottom: "13px" } },
            "SCHEDULE"
          ),
          scheduleRow("Uptime", status.uptime || "on demand only"),
          scheduleRow("Next transition", p.nextTransition || "—"),
          scheduleRow("Source", "defined in Git", true)
        )
      ),
      // footer
      e(
        "div",
        {
          style: {
            height: "70px",
            flexShrink: 0,
            borderTop: "1px solid #E7ECEF",
            display: "flex",
            alignItems: "center",
            justifyContent: "flex-end",
            gap: "11px",
            padding: "0 30px",
            background: "#fff",
          },
        },
        p.actionLabel &&
          e(
            "div",
            {
              ...interactive(busy ? null : runPrimary),
              style: {
                cursor: busy ? "default" : "pointer",
                opacity: busy ? 0.6 : 1,
                fontSize: "13px",
                fontWeight: 600,
                letterSpacing: ".03em",
                padding: "9px 19px",
                borderRadius: "18px",
                color: p.actionColor,
                background: p.actionBg,
              },
            },
            p.primary === "start" && (p.phase === "parked" || p.phase === "ondemand")
              ? `${p.actionLabel} ${p.phase === "parked" ? "FOR " : "TO "}${chosen}`.toUpperCase()
              : p.actionLabel
          )
      )
    );
  }

  // ---- app-view -------------------------------------
  function AppView(props) {
    // Argo's AppViewComponentProps is {application, tree}; props.app never
    // exists — take application straight from props.
    const application = props.application;
    const { status, error, busy, notice, act } = useStatus(application);
    const [chosen, setChosen] = React.useState("2h");

    // spread the children as variadic createElement args rather than passing
    // the array as a single child — the latter makes React demand a key on each
    // element and log a warning on every render.
    const wb = (children, extra) =>
      e(
        "div",
        {
          style: Object.assign(
            {
              background: "#fff",
              borderRadius: "5px",
              boxShadow: "0 1px 2px rgba(0,0,0,.14)",
              padding: "28px 32px",
            },
            extra || {}
          ),
        },
        ...(Array.isArray(children) ? children : [children])
      );
    const h6 = (t) =>
      e(
        "div",
        { style: { margin: "0 0 22px", fontSize: "13px", letterSpacing: ".05em", color: "rgb(101,115,127)", fontWeight: 600 } },
        t
      );
    const row = (k, v, color, isLink, last) =>
      e(
        "div",
        {
          style: {
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            fontSize: "15px",
            color: "#434C57",
            lineHeight: "46px",
            borderBottom: last ? "none" : "1px solid #EDF1F3",
          },
        },
        e("span", { style: { color: "#8FA4B1" } }, k),
        // no href/onClick behind these — render as plain text, not a fake link.
        e("span", { style: { fontWeight: 500, color: color || "#434C57" } }, v)
      );

    if (!status) {
      return e(
        "div",
        { style: { fontFamily: FONT, padding: "34px 38px", color: "#8FA4B1" } },
        error || "Loading…"
      );
    }
    // shouldDisplay only knows the Namespace is in the tree, not whether
    // parking is enabled on it, so the enablement guard also lives here. Without
    // it the full parking UI (including a live START) rendered on every
    // Application. Show a friendly empty state instead.
    if (!status.enabled) {
      return e(
        "div",
        { style: { fontFamily: FONT, padding: "34px 38px", color: "#8FA4B1", fontSize: "15px", lineHeight: 1.6, maxWidth: "70ch" } },
        status.tracked === false
          ? `Environment parking is not enabled for ${status.namespace || "this namespace"}: the Namespace is not declared in this Application's Git source, so Argo CD cannot read or act on it. Add the Namespace manifest, with environment-parking/enabled: "true", to use parking.`
          : `Environment parking is not enabled for ${status.namespace || "this namespace"}.`
      );
    }
    const p = view(status);
    const currently =
      p.phase === "parked" ? "Parked by schedule"
      : p.phase === "scheduled" ? "Running on schedule"
      : p.phase === "ondemand" ? "Running on demand"
      : p.label;
    // Every phase already carries its colour. The old mapping painted anything
    // unlisted in the error red, which included Parking and would have caught
    // Starting too.
    const currentlyColor = p.color;

    const pill = (label) => {
      const active = label === chosen;
      return e(
        "div",
        {
          key: label,
          ...interactive(() => setChosen(label), { role: "radio", selected: active }),
          style: {
            cursor: "pointer",
            flex: label === "End of day" ? 1.6 : 1,
            textAlign: "center",
            fontSize: "15px",
            fontWeight: 500,
            lineHeight: "42px",
            borderRadius: "22px",
            color: active ? "#fff" : "#00A2B3",
            background: active ? "#00A2B3" : "transparent",
            boxShadow: active ? "none" : "inset 0 0 0 1px #1FBDD0",
          },
        },
        label
      );
    };

    return e(
      "div",
      {
        style: {
          fontFamily: FONT,
          background: "#F4F6F8",
          padding: "34px 38px",
          display: "flex",
          flexWrap: "wrap",
          gap: "32px",
          color: "#434C57",
          minHeight: "100%",
          boxSizing: "border-box",
        },
      },
      // left column
      e(
        "div",
        { style: { width: "640px", maxWidth: "100%", flexShrink: 0, display: "flex", flexDirection: "column", gap: "32px" } },
        wb([
          h6("SCHEDULE"),
          row("Uptime", status.uptime || "on demand only"),
          row("Timezone", status.timezone || "—"),
          row("Next transition", p.nextTransition || "—"),
          row("Currently", currently, currentlyColor),
          row("Defined in", "Git", null, false, true),
          e(
            "div",
            { style: { marginTop: "20px", fontSize: "14px", color: "#8FA4B1", lineHeight: 1.6 } },
            "The schedule is policy and lives in Git. Changing it goes through review; this view is read only."
          ),
        ]),
        // this card is now driven by the same phase model the flyout uses,
        // so it never contradicts the live state on the left. When the phase
        // offers no start action (parking, misconfigured, unknown), it explains
        // that instead of statically inviting a START that would be refused.
        wb(
          [
            h6("ON DEMAND"),
            // action feedback reaches this view too, via the shared banner.
            notice && e("div", { style: { marginBottom: "18px" } }, noticeBanner(notice)),
            e(
              "div",
              { style: { fontSize: "15px", color: "#495763", lineHeight: 1.6, marginBottom: "22px" } },
              p.showStart
                ? "Starting a window overrides the schedule until it expires, then the schedule takes over again."
                : p.primary === "clear"
                ? "This namespace is misconfigured. Clear the force windows from the status panel before starting an on-demand window."
                : `On-demand start is not available while ${p.label.toLowerCase()}.`
            ),
            p.showStart && e("div", { style: { display: "flex", gap: "10px" } }, ["1h", "2h", "4h", "End of day"].map(pill)),
            p.showStart &&
              e(
                "div",
                { style: { display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: "24px" } },
                e("span", { style: { fontSize: "14px", color: "#8FA4B1" } }, "Ready in about three minutes from cold"),
                e(
                  "span",
                  {
                    // label it "start" and gate on busy so a double-click can't
                    // fire two mutations.
                    ...interactive(busy ? null : () => act((a, s) => doStart(a, s, DUR_CODE[chosen] || "1h"), "start")),
                    style: {
                      cursor: busy ? "default" : "pointer",
                      opacity: busy ? 0.6 : 1,
                      fontSize: "14px",
                      fontWeight: 600,
                      letterSpacing: ".03em",
                      padding: "11px 22px",
                      borderRadius: "22px",
                      color: "#F8FBFB",
                      background: "#00A2B3",
                    },
                  },
                  `${p.startTitle || "START"} ${chosen}`.toUpperCase()
                )
              ),
            error && e("div", { style: { fontSize: "13px", color: "#E96D76", marginTop: "14px" } }, error),
          ]
        ),
      ),
      // right column
      e(
        "div",
        { style: { flex: 1, display: "flex", flexDirection: "column", gap: "32px", minWidth: "280px" } },
        wb(
          [
            h6("WORKLOADS IN " + (status.namespace || "").toUpperCase()),
            e(
              "div",
              { style: { fontSize: "15px", color: "#495763", lineHeight: 1.6 } },
              "Replica counts and readiness live in the Argo resource tree — switch to the ",
              e("span", { style: { fontWeight: 500 } }, "Tree"),
              " or ",
              e("span", { style: { fontWeight: 500 } }, "Pods"),
              " view to see them. When this namespace is parked, its workloads are scaled to zero but Argo still reports the Application ",
              e("span", { style: { fontWeight: 500 } }, "Healthy"),
              ", so this Parking view is the honest signal for the environment's state."
            ),
          ],
          { flex: 1 }
        )
      )
    );
  }

  function shouldDisplay(app) {
    // Synchronous, and only the Application to go on. Parking needs the
    // Namespace declared in the Application (it is the resource the actions
    // run on), so offer the view only when it is in status.resources. Whether
    // parking is enabled on it is a live read; AppView handles that.
    const ns = destNamespace(app);
    const rs = (app && app.status && app.status.resources) || [];
    return !!ns && rs.some((r) => r.kind === "Namespace" && !r.group && r.name === ns);
  }

  // The pure rules, for the tests (ui/test/specs/core.spec.js).
  window.__parkingCore = Object.assign({ view, shouldDisplay }, core);

  // ---- registration -------------------------------------------------------
  if (window.extensionsAPI) {
    window.extensionsAPI.registerStatusPanelExtension(
      StatusPanel,
      "Parking",
      "environment-parking",
      Flyout
    );
    window.extensionsAPI.registerAppViewExtension(
      AppView,
      "Parking",
      "fa-power-off",
      shouldDisplay
    );
  } else {
    // eslint-disable-next-line no-console
    console.error("parking extension: window.extensionsAPI not present");
  }
})(window.React);
