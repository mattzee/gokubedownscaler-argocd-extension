-- Pause actions on a Namespace. Shown only where pause is enabled, so a
-- namespace that has not opted in has no buttons (F1). Argo RBAC decides who
-- may run them: action//Namespace/resume, action//Namespace/pause,
-- action//Namespace/clear.
local actions = {}
local ann = obj.metadata.annotations or {}
-- environment-parking/enabled: the opt-in's old name, read for one release.
local enabled = ann["namespace-pause/enabled"] == "true" or ann["environment-parking/enabled"] == "true"
local hasWindow = ann["downscaler/force-uptime"] ~= nil or ann["downscaler/force-downtime"] ~= nil

actions["resume"] = {
  ["displayName"] = "Resume (on demand)",
  ["iconClass"] = "fa fa-fw fa-clock",
  ["disabled"] = not enabled,
  -- duration: 1h | 2h | 4h | 8h, or until: whole Unix seconds (one of the two)
  ["params"] = { { ["name"] = "duration" }, { ["name"] = "until" } },
}
actions["pause"] = {
  ["displayName"] = "Pause now",
  ["iconClass"] = "fa fa-fw fa-pause-circle",
  ["disabled"] = not enabled,
  -- duration preset, "open" (until someone resumes it), or until: whole Unix
  -- seconds (the UI sends the next wake)
  ["params"] = { { ["name"] = "duration" }, { ["name"] = "until" } },
}
actions["clear"] = {
  ["displayName"] = "Clear pause or resume window",
  ["iconClass"] = "fa fa-fw fa-eraser",
  ["disabled"] = not enabled or not hasWindow,
}
return actions
