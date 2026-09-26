-- Parking actions on a Namespace. Shown only where parking is enabled, so a
-- namespace that has not opted in has no buttons (F1). Argo RBAC decides who
-- may run them: action//Namespace/start, action//Namespace/park,
-- action//Namespace/clear.
local actions = {}
local ann = obj.metadata.annotations or {}
local enabled = ann["environment-parking/enabled"] == "true"
local hasWindow = ann["downscaler/force-uptime"] ~= nil or ann["downscaler/force-downtime"] ~= nil

actions["start"] = {
  ["displayName"] = "Start (on demand)",
  ["iconClass"] = "fa fa-fw fa-clock",
  ["disabled"] = not enabled,
  -- duration: 1h | 2h | 4h | 8h, or until: whole Unix seconds (one of the two)
  ["params"] = { { ["name"] = "duration" }, { ["name"] = "until" } },
}
actions["park"] = {
  ["displayName"] = "Park now",
  ["iconClass"] = "fa fa-fw fa-moon",
  ["disabled"] = not enabled,
  -- duration preset, "open" (until someone starts it), or until: whole Unix
  -- seconds (the UI sends the next wake)
  ["params"] = { { ["name"] = "duration" }, { ["name"] = "until" } },
}
actions["clear"] = {
  ["displayName"] = "Clear on-demand window",
  ["iconClass"] = "fa fa-fw fa-eraser",
  ["disabled"] = not enabled or not hasWindow,
}
return actions
