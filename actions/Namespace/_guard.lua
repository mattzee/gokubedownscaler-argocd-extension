-- Shared by start, park and clear: refuse a namespace that has not opted in.
-- discovery.lua marks the actions disabled there, but Argo CD does not check
-- `disabled` when an action runs through the API or CLI, so anyone with the
-- RBAC grant could otherwise run them on any Namespace in the Application.
do
  local ann = obj.metadata.annotations
  if ann == nil or ann["environment-parking/enabled"] ~= "true" then
    error("parking is not enabled on this namespace: it needs the annotation environment-parking/enabled: \"true\"", 0)
  end
end
