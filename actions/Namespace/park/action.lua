-- Park now: clear force-uptime, and hold the namespace down with a bounded
-- force-downtime. Never an unbounded "true" (F4).
-- The UI passes until = the schedule's next wake, so a park on a weekday
-- evening lasts until the next morning; duration presets are for the Argo
-- action menu. Capped at 14 days (a long weekend plus a public holiday fits).
obj.metadata.annotations = obj.metadata.annotations or {}
obj.metadata.annotations["downscaler/force-uptime"] = nil
obj.metadata.annotations["downscaler/force-downtime"] = windowFrom(actionParams, 14 * 86400)
return obj
