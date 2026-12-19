-- Pause now: clear force-uptime, and hold the namespace down with force-downtime,
-- in one patch so the two keys are never both present.
-- A bounded window by default: until = the schedule's next wake (the UI works
-- it out), or a duration preset, capped at 14 days. duration "open" pauses it
-- until someone resumes it or sends it back to the schedule: force-downtime
-- "true", which the downscaler keeps until the annotation is removed.
obj.metadata.annotations = obj.metadata.annotations or {}
local value
if actionParams["duration"] == "open" then
  if given(actionParams["until"]) then
    error("give duration or until, not both", 0)
  end
  value = "true"
else
  value = windowFrom(actionParams, 14 * 86400)
end
obj.metadata.annotations["downscaler/force-uptime"] = nil
obj.metadata.annotations["downscaler/force-downtime"] = value
return obj
