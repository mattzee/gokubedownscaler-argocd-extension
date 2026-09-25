// Cluster fixtures: what Argo CD's API would return for the Application's
// Namespace, its workloads and its pods, at a fixed instant. The extension works
// the parking state out from these itself, so a
// fixture is the namespace's annotations plus what is running, not a canned
// status. fake-argo.js serves them.

const TZ = "Pacific/Auckland";
const NS = "demo-parking";
const UPTIME = "Mon-Fri 08:00-20:00 Pacific/Auckland";

// Fixed instants, so times and DST abbreviations are deterministic.
// JAN_NOW: Thu 15 Jan 2026 10:00 NZDT, inside the weekday window.
// JUL_NOW: Wed 15 Jul 2026 22:00 NZST, outside it.
const JAN_NOW = Date.parse("2026-01-14T21:00:00Z");
const JUL_NOW = Date.parse("2026-07-15T10:00:00Z");
const MIN = 60000, HOUR = 60 * MIN;

const iso = (ms) => new Date(ms).toISOString().replace(".000Z", "Z");
const span = (from, to) => `${iso(from)} - ${iso(to)}`;

const ANN = {
  enabled: "environment-parking/enabled",
  uptime: "downscaler/uptime",
  fu: "downscaler/force-uptime",
  fd: "downscaler/force-downtime",
  orig: "downscaler/original-replicas",
};
const base = { [ANN.enabled]: "true", [ANN.uptime]: UPTIME };

function workload(kind, name, desired, ready, extraAnn) {
  return {
    apiVersion: "apps/v1", kind,
    metadata: { name, namespace: NS, annotations: Object.assign({ "argocd.argoproj.io/tracking-id": `demo:apps/${kind}:${NS}/${name}` }, extraAnn || {}) },
    spec: { replicas: desired },
    status: { readyReplicas: ready },
  };
}
const deploy = (n, d, r, a) => workload("Deployment", n, d, r, a);
const sts = (n, d, r, a) => workload("StatefulSet", n, d, r, a);
const parkedDeploy = (n, orig) => deploy(n, 0, 0, { [ANN.orig]: String(orig) });

// A pod as a resource-tree node: Argo gives a "Status Reason" and a "Node",
// never the phase.
const pod = (name, reason, node) => ({
  group: "", version: "v1", kind: "Pod", namespace: NS, name,
  info: [{ name: "Status Reason", value: reason }, { name: "Node", value: node === undefined ? "desktop-worker" : node }, { name: "Containers", value: reason === "Running" ? "1/1" : "0/1" }],
});

const onDemandWindow = (now) => span(now - MIN, now + 2 * HOUR);

const fixtures = {
  scheduled: { now: JAN_NOW, annotations: base, workloads: [deploy("web", 2, 2)], pods: [pod("web-1", "Running"), pod("web-2", "Running")] },
  parked: { now: JUL_NOW, annotations: base, workloads: [parkedDeploy("web", 2)], pods: [] },
  parking: { now: JUL_NOW, annotations: base, workloads: [parkedDeploy("web", 2)], pods: [pod("web-1", "Terminating"), pod("web-2", "Terminating"), pod("data-0", "Terminating")] },
  ondemand: { now: JUL_NOW, annotations: { ...base, [ANN.fu]: onDemandWindow(JUL_NOW) }, workloads: [deploy("web", 2, 2)], pods: [pod("web-1", "Running"), pod("web-2", "Running")] },
  misconfigured: { now: JUL_NOW, annotations: { ...base, [ANN.fu]: onDemandWindow(JUL_NOW), [ANN.fd]: span(JUL_NOW - MIN, JUL_NOW + HOUR) }, workloads: [], pods: [] },
  pinned: { now: JUL_NOW, annotations: { ...base, [ANN.fu]: "true" }, workloads: [deploy("web", 2, 2)], pods: [] },
  notEnabled: { now: JUL_NOW, annotations: { [ANN.uptime]: UPTIME }, workloads: [], pods: [] },
  untracked: { now: JUL_NOW, tracked: false },
  // No schedule at all: on demand only, so times render in the viewer's zone.
  noTimezone: { now: JUL_NOW, annotations: { [ANN.enabled]: "true", [ANN.fu]: onDemandWindow(JUL_NOW) }, workloads: [deploy("web", 1, 1)], pods: [] },
  // Starting (F5/N3): told to be up, the cluster not caught up yet.
  starting: {
    now: JUL_NOW, annotations: { ...base, [ANN.fu]: onDemandWindow(JUL_NOW) },
    workloads: [deploy("web", 2, 2), sts("data", 2, 0), parkedDeploy("worker", 1)],
    pods: [pod("web-1", "Running"), pod("web-2", "Running"), pod("data-0", "ContainerCreating")],
  },
  startingCapacity: {
    now: JUL_NOW, annotations: { ...base, [ANN.fu]: onDemandWindow(JUL_NOW) },
    workloads: [sts("data", 2, 0)],
    pods: [pod("data-0", "Pending", ""), pod("data-1", "Pending", "")],
  },
  settledOnDemand: { now: JUL_NOW, annotations: { ...base, [ANN.fu]: onDemandWindow(JUL_NOW) }, workloads: [deploy("web", 2, 2)], pods: [pod("web-1", "Running"), pod("web-2", "Running")] },
};

// The Application the harness mounts. The Namespace is in status.resources, as
// it is when declared in Git; that is what shouldDisplay checks.
const application = {
  metadata: { name: "demo", namespace: "argocd" },
  spec: { project: "default", destination: { namespace: NS } },
  status: { resources: [{ group: "", version: "v1", kind: "Namespace", name: NS, status: "Synced" }] },
};

module.exports = { fixtures, application, TZ, NS, UPTIME, JAN_NOW, JUL_NOW, MIN, HOUR, ANN, iso, span, deploy, sts, parkedDeploy, pod };
