# Test rig: GoKubeDownscaler installed by Argo CD on a local docker-desktop
# cluster, from a chart published to an OCI registry, so the extension has a
# real downscaler to drive. Every kubectl call is pinned to KCTX.
#
#   make registry-secrets               once: pull access to CHART_REGISTRY for Argo CD and the kubelet
#   make deploy VERSION=<chart version> install that chart version, wait until healthy
#   make undeploy                       delete the Application; its finalizer removes what it deployed
#   make status | logs | probe
#
# Machine-specific settings go in local.mk next to this file (git ignores it):
#   CHART_REGISTRY = registry.example.com
#   CHART_REGISTRY_HOSTS = registry.example.com releases.registry.example.com
#   PULL_SECRET = my-pull-secret

-include $(dir $(lastword $(MAKEFILE_LIST)))local.mk

KCTX       ?= docker-desktop
KUBECTL    := kubectl --context $(KCTX)
ARGO_NS    ?= argocd
APP        ?= downscaler
NS         ?= downscaler
HERE       := $(abspath $(dir $(lastword $(MAKEFILE_LIST))))
CHART_REGISTRY ?=
CHART_REGISTRY_HOSTS ?= $(CHART_REGISTRY)
PUBLISHED_IMAGE ?= $(CHART_REGISTRY)/gokubedownscaler
PULL_SECRET ?= registry-pull
DEPLOY     := downscaler-go-kube-downscaler

.PHONY: context need-registry registry-secrets repo apply wait deploy undeploy status logs probe

context:
	@$(KUBECTL) version >/dev/null 2>&1 || { echo "kube context $(KCTX) is not reachable"; exit 1; }

need-registry:
	@test -n "$(CHART_REGISTRY)" || { echo "set CHART_REGISTRY (in local.mk or on the command line)"; exit 1; }

# One Argo CD repository Secret per host (named after its first DNS label) and
# one dockerconfigjson Secret covering all hosts, from the login stored by
# `docker login $(CHART_REGISTRY)`. Nothing is printed.
registry-secrets: context need-registry
	@auth=$$(jq -r '.auths["$(CHART_REGISTRY)"].auth // empty' $$HOME/.docker/config.json); \
	test -n "$$auth" || { echo "no stored login for $(CHART_REGISTRY): docker login $(CHART_REGISTRY)"; exit 1; }; \
	userpass=$$(echo "$$auth" | base64 -d); user=$${userpass%%:*}; pass=$${userpass#*:}; \
	$(KUBECTL) create namespace $(NS) --dry-run=client -o yaml | $(KUBECTL) apply --server-side -f - >/dev/null; \
	for host in $(CHART_REGISTRY_HOSTS); do \
	  name=$${host%%.*}; \
	  $(KUBECTL) -n $(ARGO_NS) create secret generic $$name --from-literal=type=helm --from-literal=name=$$name \
	    --from-literal=url=$$host --from-literal=enableOCI=true --from-literal=username="$$user" --from-literal=password="$$pass" \
	    --dry-run=client -o yaml | $(KUBECTL) label -f - --local -o yaml argocd.argoproj.io/secret-type=repository \
	    | $(KUBECTL) apply --server-side --force-conflicts -f - >/dev/null || exit 1; \
	done; \
	jq -n --arg a "$$auth" '{auths: ([$$ARGS.positional[] | {(.): {auth: $$a}}] | add)}' --args $(CHART_REGISTRY_HOSTS) \
	  | $(KUBECTL) -n $(NS) create secret generic $(PULL_SECRET) --type=kubernetes.io/dockerconfigjson \
	    --from-file=.dockerconfigjson=/dev/stdin --dry-run=client -o yaml \
	  | $(KUBECTL) apply --server-side --force-conflicts -f - >/dev/null && \
	echo "Argo CD: $(foreach h,$(CHART_REGISTRY_HOSTS),$(ARGO_NS)/$(firstword $(subst ., ,$(h))))  images: $(NS)/$(PULL_SECRET)"

repo: context need-registry
	@$(KUBECTL) -n $(ARGO_NS) get secret $(firstword $(subst ., ,$(CHART_REGISTRY))) >/dev/null 2>&1 || { echo "Argo CD has no credentials for $(CHART_REGISTRY) yet: run make registry-secrets"; exit 1; }

# The Application is replaced, not applied, so values patched in by hand during
# a test do not survive a redeploy.
apply: context repo
	@test -n "$(VERSION)" || { echo "usage: make deploy VERSION=<chart version>"; exit 1; }
	yq '.spec.source.repoURL = "$(CHART_REGISTRY)" | .spec.source.targetRevision = "$(VERSION)" \
	  | .spec.source.helm.valuesObject = load("$(HERE)/values-local.yaml") \
	  | .spec.source.helm.valuesObject.image.repository = "$(PUBLISHED_IMAGE)" \
	  | .spec.source.helm.valuesObject.imagePullSecrets = [{"name": "$(PULL_SECRET)"}]' \
	  $(HERE)/argocd-application.yaml > $(HERE)/.application.yaml
	$(KUBECTL) replace -f $(HERE)/.application.yaml 2>/dev/null || $(KUBECTL) create -f $(HERE)/.application.yaml
	$(KUBECTL) -n $(ARGO_NS) annotate application $(APP) argocd.argoproj.io/refresh=hard --overwrite >/dev/null

# Wait for Synced/Healthy AND the pods on the new version's image (chart
# version = image tag), so a stale Healthy does not end the wait early.
wait: context
	@for i in $$(seq 1 60); do \
	  s=$$($(KUBECTL) -n $(ARGO_NS) get application $(APP) -o jsonpath='{.status.sync.status}/{.status.health.status}' 2>/dev/null); \
	  img=$$($(KUBECTL) -n $(NS) get deploy $(DEPLOY) -o jsonpath='{.spec.template.spec.containers[0].image}' 2>/dev/null); \
	  echo "  $$s  $$img"; \
	  if [ "$$s" = "Synced/Healthy" ] && [ "$${img##*:}" = "$(VERSION)" ]; then echo "deployed $(VERSION)"; exit 0; fi; \
	  sleep 5; \
	done; echo "timed out waiting for $(APP)"; exit 1

deploy: apply wait

undeploy: context
	$(KUBECTL) -n $(ARGO_NS) delete application $(APP) --ignore-not-found --wait=true

status: context
	@$(KUBECTL) -n $(ARGO_NS) get application $(APP) -o custom-columns=APP:.metadata.name,CHART:.spec.source.targetRevision,SYNC:.status.sync.status,HEALTH:.status.health.status
	@$(KUBECTL) -n $(NS) get pods -o custom-columns=POD:.metadata.name,READY:.status.containerStatuses[0].ready,RESTARTS:.status.containerStatuses[0].restartCount,IMAGE:.spec.containers[0].image

logs: context
	$(KUBECTL) -n $(NS) logs -f deploy/$(DEPLOY)

probe: context
	@$(KUBECTL) -n $(NS) port-forward deploy/$(DEPLOY) 18080:8080 >/dev/null 2>&1 & pf=$$!; sleep 2; \
	for p in healthz readyz; do printf '/%s: ' $$p; curl -s -w ' (%{http_code})\n' localhost:18080/$$p; done; \
	curl -s localhost:18080/metrics | grep -E '^kubedownscaler_(scanning|last_successful|cycle_executions|workload_scan_errors)'; \
	kill $$pf
