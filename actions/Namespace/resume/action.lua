-- Resume: one patch that sets an absolute force-uptime and removes
-- force-downtime, so the two keys are never both present (V5). Extending is
-- running resume again: the end is recomputed from now (F3).
-- duration is a preset (1h, 2h, 4h, 8h); until is an explicit end the UI works
-- out for "End of day" in the schedule's zone, capped at 26h (a DST day is 25h).
obj.metadata.annotations = obj.metadata.annotations or {}
obj.metadata.annotations["downscaler/force-uptime"] = windowFrom(actionParams, 26 * 3600)
obj.metadata.annotations["downscaler/force-downtime"] = nil
return obj
