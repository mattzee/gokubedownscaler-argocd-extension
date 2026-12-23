-- Clear: remove both force keys and hand the namespace back to its schedule.
-- Also the break-glass for a pinned "true" left by an operator.
if obj.metadata.annotations ~= nil then
  obj.metadata.annotations["downscaler/force-uptime"] = nil
  obj.metadata.annotations["downscaler/force-downtime"] = nil
end
return obj
