-- Shared by resume, pause and clear: refuse a namespace that has not opted in.
-- discovery.lua marks the actions disabled there, but Argo CD does not check
-- `disabled` when an action runs through the API or CLI, so anyone with the
-- RBAC grant could otherwise run them on any Namespace in the Application.
-- environment-parking/enabled is the old name of the opt-in, still read for one
-- release so namespaces annotated before the rename keep working.
do
  local ann = obj.metadata.annotations
  if ann == nil or (ann["namespace-pause/enabled"] ~= "true" and ann["environment-parking/enabled"] ~= "true") then
    error("Pause is not turned on for this namespace. Ask your platform team to add the annotation namespace-pause/enabled: \"true\".", 0)
  end
end
