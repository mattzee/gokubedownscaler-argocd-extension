# Local e2e setup: everything needed to try the extension end to end on Docker
# Desktop's Kubernetes, from a fresh clone, with no credentials.
#
#   make up        registry, Argo CD, extension, demos, both downscalers
#   make smoke     pause, resume and clear through the Argo CD API, on both demos
#   make e2e       pause and resume by clicking the extension in Argo CD,
#                  checking the fork demo's real pods, data services included,
#                  drain and come back. Headless; HEADED=1 opens the browser and
#                  slows each step down so you can watch (PWSLOWMO=ms, default 400)
#   make test      the whole cycle: up, smoke, e2e, then down even if a test
#                  fails. KEEP=1 leaves the e2e setup running afterwards
#   make status | logs | down
#   make purge     remove everything the e2e setup installed, delete-first, and print
#                  an inventory proving the cluster is clean of it
#
# What `up` brings up, in order (each is also a target of its own):
#   registry     a registry:2 on localhost:5000, reused if one already answers
#   extension    EXT=local: build ui/ and load the bundle into a ConfigMap
#   argocd       Argo CD: release argocd in namespace argocd, https://localhost
#                (self-signed), with the actions and RBAC from examples/
#                layered unchanged. It replaces the values of an existing
#                argocd release; `helm get values argocd` first to keep yours.
#   operators    with DATATIER=1, checks the data-tier operators are running.
#                The e2e setup never installs or removes operators itself: it uses
#                the ones on the cluster, and if any is missing it runs
#                GoKubeDownscaler's own setup (E2E_SETUP_ONLY=operators) from
#                DOWNSCALER_DIR, so both projects share them (see operators.sh)
#   demo         the demo chart, pushed to the registry; the dev project and
#                three Applications: pause-demo-upstream, pause-demo-fork
#                (opted in) and pause-demo-optout (not opted in)
#   downscalers  stock GoKubeDownscaler (public chart and image) for the
#                upstream demo, and the fork for the fork demo, built from
#                DOWNSCALER_REPO at DOWNSCALER_REF (or DOWNSCALER_DIR). Each is
#                limited to its own namespace, so both run side by side. With
#                DATATIER=1 the fork first gets GoKubeDownscaler's example
#                DownscaleResources (see downscale-resources)
#
# Settings:
#   ARGOCD=3.5|3.4          Argo CD version (3.4 ships React 16)
#   EXT=local|release       local build, or a published release (TAG=v0.1.0)
#   DATATIER=1|0            data services in the fork demo, from GoKubeDownscaler's
#                           sample namespace (test/e2e/testdata/namespace.yaml)
#   DOWNSCALER_REPO, DOWNSCALER_REF   the fork's git repository and branch
#   DOWNSCALER_DIR=<path>   build from a local checkout instead
#
# Settings go in e2e-setup/.env (git ignores it); copy e2e-setup/.env.example to start.
# Every kubectl and helm call names the docker-desktop context explicitly.

HERE := $(abspath $(dir $(lastword $(MAKEFILE_LIST))))
ROOT := $(abspath $(HERE)/..)
-include $(HERE)/.env

SHELL := bash
.SHELLFLAGS := -eu -o pipefail -c

KCTX           := docker-desktop
KUBECTL        := kubectl --context $(KCTX)
HELM           := helm --kube-context $(KCTX)

ARGOCD         ?= 3.5
EXT            ?= local
TAG            ?=
DATATIER       ?= 1
DOWNSCALER_REPO ?=
DOWNSCALER_REF  ?= main
# Without DOWNSCALER_DIR, the e2e setup builds its own clone of DOWNSCALER_REPO.
DOWNSCALER_CLONE := $(HERE)/.build/GoKubeDownscaler
DOWNSCALER_DIR  ?= $(DOWNSCALER_CLONE)

ARGO_NS        := argocd
ARGO_RELEASE   := argocd
ARGO_URL       := https://localhost
ARGOCD_CHART_3.5 := 10.8.4
ARGOCD_CHART_3.4 := 10.2.2
ARGOCD_CHART   := $(ARGOCD_CHART_$(ARGOCD))

# The one registry, by three names. From this machine, 127.0.0.1: on macOS,
# "localhost" resolves to ::1 first, where AirPlay Receiver answers port 5000
# with 403. Image references use localhost:5000 (see fork-image). Pods (Argo
# CD's repo-server) reach the registry as host.docker.internal:5000.
REGISTRY       := 127.0.0.1:5000
REGISTRY_NODE  := localhost:5000
REGISTRY_POD   := host.docker.internal:5000

DEMOS          := upstream fork optout
# The fork demo's data services are GoKubeDownscaler's sample namespace, so the
# demo chart's version covers that file too.
DATATIER_SRC   := $(DOWNSCALER_DIR)/test/e2e/testdata/namespace.yaml
DEMO_VERSION   := 0.1.0-g$(shell { cd $(HERE)/demo && find . -type f | LC_ALL=C sort | xargs cat; cat $(DATATIER_SRC) 2>/dev/null; } | shasum | cut -c1-10)
DATATIER_BOOL  := $(if $(filter 1,$(DATATIER)),true,false)

# Argo CD reads this OCI repository through the rig-ghcr repository in argocd/values.yaml.
UPSTREAM_REPO    := ghcr.io/caas-team/charts
UPSTREAM_VERSION := 1.4.0

FORK_SHA       := $(shell git -C $(DOWNSCALER_DIR) rev-parse --short HEAD 2>/dev/null)
FORK_DIRTY     := $(shell git -C $(DOWNSCALER_DIR) status --porcelain --untracked-files=no 2>/dev/null | grep -q . && echo -dirty)
FORK_TAG       := local-$(FORK_SHA)$(FORK_DIRTY)
FORK_CHART_VERSION := $(shell yq .version $(DOWNSCALER_DIR)/deployments/chart/Chart.yaml 2>/dev/null)-$(FORK_TAG)

.PHONY: up tools context guard registry extension argocd platform operators demo demo-wait \
        downscalers downscaler-upstream downscaler-fork fork-source fork-install fork-image fork-chart \
        smoke e2e test record status logs down purge downscale-resources

# The demos go in last, once the operators and both downscalers are healthy.
up: tools context guard
	@$(MAKE) --no-print-directory registry
	@$(MAKE) --no-print-directory extension
	@$(MAKE) --no-print-directory argocd
	@$(MAKE) --no-print-directory platform
	@$(MAKE) --no-print-directory demo
	@echo
	@echo "Argo CD: $(ARGO_URL)/applications (self-signed certificate; no sign-in)"
	@echo "Next:    make -C e2e-setup smoke"

# One chart installed by Argo CD in the platform project, from argocd/chart-app.yaml:
# $(call chart_app,name,repoURL,chart,version,release,namespace,values expression)
define chart_app
yq '.metadata.name = "$(1)" | .spec.source.repoURL = "$(2)" | .spec.source.chart = "$(3)" \
  | .spec.source.targetRevision = "$(4)" | .spec.source.helm.releaseName = "$(5)" \
  | .spec.destination.namespace = "$(6)" | .spec.source.helm.valuesObject = $(7)' \
  $(HERE)/argocd/chart-app.yaml | $(KUBECTL) apply -f - >/dev/null
endef

# Wait until each named Application is Synced and Healthy:
# $(call app_wait,names,tries of 5s)
define app_wait
for a in $(1); do \
  for i in $$(seq 1 $(2)); do \
    s=$$($(KUBECTL) -n $(ARGO_NS) get application $$a -o jsonpath='{.status.sync.status}/{.status.health.status}' 2>/dev/null || true); \
    if [ "$$s" = "Synced/Healthy" ]; then echo "  $$a: Synced, Healthy"; break; fi; \
    if [ $$i = $(2) ]; then echo "  $$a: $$s after $$(( $(2) * 5 ))s"; exit 1; fi; sleep 5; \
  done; \
done
endef

# A release Helm installed before Argo CD took over: drop Helm's record of it so
# Argo CD owns the resources, which stay as they are.
define helm_adopt
if $(HELM) -n $(2) status $(1) >/dev/null 2>&1; then \
  $(KUBECTL) -n $(2) delete secret -l owner=helm,name=$(1) >/dev/null; \
  echo "  $(1): Argo CD takes over the Helm release; its resources stay"; fi
endef

tools:
	@for t in docker kubectl helm yq npm curl git; do command -v $$t >/dev/null || { echo "missing tool: $$t"; exit 1; }; done

# Refuse anything but a reachable, local docker-desktop cluster.
context:
	@$(KUBECTL) config get-contexts $(KCTX) >/dev/null 2>&1 || { echo "no kube context $(KCTX): enable Kubernetes in Docker Desktop"; exit 1; }
	@server=$$($(KUBECTL) config view --minify -o jsonpath='{.clusters[0].cluster.server}'); \
	  case "$$server" in *127.0.0.1*|*localhost*|*kubernetes.docker.internal*) ;; \
	    *) echo "context $(KCTX) points at $$server, not a local cluster"; exit 1;; esac
	@$(KUBECTL) get --raw /readyz >/dev/null 2>&1 || { echo "context $(KCTX) is not reachable"; exit 1; }
	@case "$(ARGOCD)" in 3.4|3.5) ;; *) echo "ARGOCD must be 3.4 or 3.5"; exit 1;; esac
	@case "$(EXT)" in local) ;; release) test -n "$(TAG)" || { echo "EXT=release needs TAG=<release tag>"; exit 1; };; \
	  *) echo "EXT must be local or release"; exit 1;; esac

# Another downscaler that scans the demo namespaces would scale them too. One
# limited to other namespaces (--namespace), like GoKubeDownscaler's own e2e
# suite in downscaler-e2e, can stay.
guard: context
	@others=$$($(KUBECTL) get deploy -A -o jsonpath='{range .items[*]}{.metadata.namespace}/{.metadata.name}|{.spec.template.spec.containers[0].image}|{.spec.template.spec.containers[0].args}{"\n"}{end}' \
	  | grep -i gokubedownscaler | grep -v -E '^rig-downscaler-(upstream|fork)/' \
	  | while IFS='|' read -r name image args; do \
	      ns=$$(echo "$$args" | grep -oE -- '--namespace=[^",]*' | cut -d= -f2); \
	      if [ -z "$$ns" ] || echo "$$ns" | grep -q 'pause-demo-'; then echo "$$name (scans $${ns:-every namespace})"; fi; \
	    done); \
	if [ -n "$$others" ]; then echo "Another GoKubeDownscaler would scale the demos too. Remove it, or limit it to other namespaces:"; echo "$$others"; exit 1; fi

registry: tools
	@if curl -fsS -m 3 http://$(REGISTRY)/v2/ >/dev/null 2>&1; then echo "registry: using the one on $(REGISTRY)"; exit 0; fi; \
	docker run -d --restart=always -p 127.0.0.1:5000:5000 --name pause-rig-registry registry:2 >/dev/null; \
	for i in 1 2 3 4 5 6 7 8 9 10; do curl -fsS -m 3 http://$(REGISTRY)/v2/ >/dev/null 2>&1 && break; sleep 1; done; \
	curl -fsS -m 3 http://$(REGISTRY)/v2/ >/dev/null || { echo "registry: pause-rig-registry does not answer on $(REGISTRY)"; exit 1; }; \
	echo "registry: started pause-rig-registry on $(REGISTRY)"

extension: context
	@$(KUBECTL) create namespace $(ARGO_NS) --dry-run=client -o yaml | $(KUBECTL) apply -f - >/dev/null
ifeq ($(EXT),local)
	@test -d $(ROOT)/ui/node_modules || npm --prefix $(ROOT)/ui ci --no-audit --no-fund
	npm --prefix $(ROOT)/ui run build --silent
	@$(KUBECTL) -n $(ARGO_NS) create configmap parking-extension \
	  --from-file=extensions-parking.js=$(ROOT)/ui/dist/resources/extension-parking.js/extensions-parking.js \
	  --dry-run=client -o yaml | $(KUBECTL) apply -f - >/dev/null
	@# A subPath mount does not follow ConfigMap updates: restart the server.
	@if $(KUBECTL) -n $(ARGO_NS) get deploy $(ARGO_RELEASE)-server >/dev/null 2>&1; then \
	  $(KUBECTL) -n $(ARGO_NS) rollout restart deploy/$(ARGO_RELEASE)-server >/dev/null; \
	  $(KUBECTL) -n $(ARGO_NS) rollout status deploy/$(ARGO_RELEASE)-server --timeout=180s; fi
	@echo "extension: loaded the ui/ build"
else
	@echo "extension: EXT=release installs $(TAG) through argocd-extension-installer"
endif

# The Argo CD CRDs are cluster-wide. Install them only if no other Argo CD owns them.
EXT_RELEASE_URL := https://github.com/mattzee/gokubedownscaler-argocd-extension/releases/download/$(TAG)
argocd: context
	helm repo add argo https://argoproj.github.io/argo-helm --force-update >/dev/null
	@owner=$$($(KUBECTL) get crd applications.argoproj.io -o jsonpath='{.metadata.annotations.meta\.helm\.sh/release-name}' 2>/dev/null || true); \
	if $(KUBECTL) get crd applications.argoproj.io >/dev/null 2>&1 && [ "$$owner" != "$(ARGO_RELEASE)" ]; then crds=false; else crds=true; fi; \
	echo "argocd: chart $(ARGOCD_CHART) (Argo CD $(ARGOCD)), CRDs installed by this release: $$crds"; \
	$(HELM) upgrade --install $(ARGO_RELEASE) argo/argo-cd -n $(ARGO_NS) --create-namespace --version $(ARGOCD_CHART) \
	  -f $(HERE)/argocd/values.yaml \
	  -f $(ROOT)/examples/values-pause-actions.yaml \
	  -f $(ROOT)/examples/values-rbac.yaml \
	  -f $(HERE)/argocd/extension-$(EXT).yaml \
	  $(if $(filter release,$(EXT)),--set-string 'server.extensions.extensionList[0].env[1].value=$(EXT_RELEASE_URL)/extension.tar' --set-string 'server.extensions.extensionList[0].env[2].value=$(EXT_RELEASE_URL)/extension_checksums.txt') \
	  --set crds.install=$$crds --wait --timeout 10m >/dev/null
	@echo "argocd: $(ARGO_URL)"

# What the demos run on, installed by Argo CD in the platform project: the
# data-tier operators (DATATIER=1) and both downscalers.
platform: context
	@$(KUBECTL) apply -f $(HERE)/argocd/project-platform.yaml >/dev/null
	@$(if $(filter 1,$(DATATIER)),$(MAKE) --no-print-directory operators,echo "operators: skipped (DATATIER=0)")
	@$(MAKE) --no-print-directory downscalers

# The data-tier operators: used if they are on the cluster, otherwise installed
# by GoKubeDownscaler's own setup. The e2e setup never removes them (see operators.sh).
operators: context fork-source
	@KCTX=$(KCTX) DOWNSCALER_DIR=$(DOWNSCALER_DIR) DEMO_NS=pause-demo-fork bash $(HERE)/operators.sh ensure

# The demo chart goes to the registry; Argo CD installs it from there, so no
# Git server is needed. Each change to e2e-setup/demo is a new chart version.
# The chart is assembled in a new folder under .build each time (make purge
# clears .build).
demo: context registry
	@$(if $(filter 1,$(DATATIER)),test -f $(DATATIER_SRC) || { echo "demo: no $(DATATIER_SRC); DOWNSCALER_DIR must be a GoKubeDownscaler checkout with test/e2e/testdata/namespace.yaml"; exit 1; })
	@mkdir -p $(HERE)/.build; \
	d=$$(mktemp -d $(HERE)/.build/demo.XXXXXX); cp -R $(HERE)/demo/. $$d/; \
	$(if $(filter 1,$(DATATIER)),{ echo '{{- if .Values.dataTier }}'; \
	  echo '# Generated by make demo from GoKubeDownscaler test/e2e/testdata/namespace.yaml. Do not edit.'; \
	  echo '# Its plain Deployments are left out: the demo brings its own.'; \
	  yq 'select(.kind != "Deployment")' $(DATATIER_SRC); echo '{{- end }}'; } > $$d/templates/datatier.yaml;) \
	helm package $$d --version $(DEMO_VERSION) -d $(HERE)/.build >/dev/null
	@out=$$(helm push $(HERE)/.build/pause-demo-$(DEMO_VERSION).tgz oci://$(REGISTRY)/charts --plain-http 2>&1) || { echo "$$out"; exit 1; }
	@$(KUBECTL) apply -f $(HERE)/argocd/project-dev.yaml >/dev/null
	@for d in $(DEMOS); do \
	  case $$d in optout) vals='{"enabled": false, "downscaler": "none"}';; fork) vals='{"dataTier": $(DATATIER_BOOL), "downscaler": "fork"}';; \
	    *) vals='{"downscaler": "upstream"}';; esac; \
	  yq ".metadata.name = \"pause-demo-$$d\" | .spec.destination.namespace = \"pause-demo-$$d\" \
	    | .spec.source.targetRevision = \"$(DEMO_VERSION)\" | .spec.source.helm.valuesObject = $$vals" \
	    $(HERE)/argocd/demo-app.yaml | $(KUBECTL) apply -f - >/dev/null; \
	done
	@$(MAKE) --no-print-directory demo-wait

demo-wait: context
	@for d in $(DEMOS); do \
	  for i in $$(seq 1 60); do \
	    s=$$($(KUBECTL) -n $(ARGO_NS) get application pause-demo-$$d -o jsonpath='{.status.sync.status}/{.status.operationState.phase}' 2>/dev/null || true); \
	    if [ "$$s" = "Synced/Succeeded" ]; then echo "demo: pause-demo-$$d synced ($(DEMO_VERSION))"; break; fi; \
	    if [ $$i = 60 ]; then echo "demo: pause-demo-$$d did not sync ($$s)"; exit 1; fi; sleep 5; \
	  done; \
	done

# Each downscaler is limited to its demo namespace and creates its Role there,
# so the namespaces exist first: empty, with no pause annotations, so the
# downscalers leave them alone until the demos arrive.
downscalers: context
	@for d in $(DEMOS); do $(KUBECTL) create namespace pause-demo-$$d --dry-run=client -o yaml | $(KUBECTL) apply -f - >/dev/null; done
	@$(MAKE) --no-print-directory downscaler-upstream downscaler-fork

downscaler-upstream: context
	@$(call helm_adopt,rig-downscaler-upstream,rig-downscaler-upstream)
	@$(call chart_app,downscaler-upstream,$(UPSTREAM_REPO),go-kube-downscaler,$(UPSTREAM_VERSION),rig-downscaler-upstream,rig-downscaler-upstream,\
	  load("$(HERE)/downscaler/common.yaml") * load("$(HERE)/downscaler/upstream.yaml") * {"constrainedNamespaces": ["pause-demo-upstream"]})
	@$(call app_wait,downscaler-upstream,60)
	@echo "downscaler: stock $(UPSTREAM_VERSION) scales pause-demo-upstream"

fork-image: registry
	@test -f $(DOWNSCALER_DIR)/build/kubedownscaler/Dockerfile || { echo "DOWNSCALER_DIR=$(DOWNSCALER_DIR) is not a GoKubeDownscaler checkout"; exit 1; }
	@# Docker Desktop's Kubernetes pulls through its registry mirror, which
	@# serves the image from this Docker engine by its exact name, so tag it as
	@# the pods reference it (localhost:5000) as well as pushing it.
	docker build -q -f $(DOWNSCALER_DIR)/build/kubedownscaler/Dockerfile \
	  -t $(REGISTRY)/gokubedownscaler:$(FORK_TAG) -t $(REGISTRY_NODE)/gokubedownscaler:$(FORK_TAG) $(DOWNSCALER_DIR) >/dev/null
	docker push -q $(REGISTRY)/gokubedownscaler:$(FORK_TAG) >/dev/null

fork-chart: registry
	@mkdir -p $(HERE)/.build
	@helm package $(DOWNSCALER_DIR)/deployments/chart --version $(FORK_CHART_VERSION) --app-version $(FORK_TAG) -d $(HERE)/.build >/dev/null
	@out=$$(helm push $(HERE)/.build/go-kube-downscaler-$(FORK_CHART_VERSION).tgz oci://$(REGISTRY)/charts --plain-http 2>&1) || { echo "$$out"; exit 1; }

# Clone or update the fork. Skipped when DOWNSCALER_DIR names your own checkout.
fork-source:
ifeq ($(DOWNSCALER_DIR),$(DOWNSCALER_CLONE))
	@test -n "$(DOWNSCALER_REPO)" || { echo "set DOWNSCALER_REPO in e2e-setup/.env (see e2e-setup/.env.example), or DOWNSCALER_DIR"; exit 1; }
	@if [ -d $(DOWNSCALER_CLONE)/.git ]; then \
	  git -C $(DOWNSCALER_CLONE) remote set-url origin $(DOWNSCALER_REPO); \
	else mkdir -p $(HERE)/.build && git clone -q $(DOWNSCALER_REPO) $(DOWNSCALER_CLONE); fi
	@git -C $(DOWNSCALER_CLONE) fetch -q origin $(DOWNSCALER_REF)
	@git -C $(DOWNSCALER_CLONE) checkout -q --detach FETCH_HEAD
	@echo "fork: $(DOWNSCALER_REPO) $(DOWNSCALER_REF) at $$(git -C $(DOWNSCALER_CLONE) rev-parse --short HEAD)"
else
	@echo "fork: building from $(DOWNSCALER_DIR)"
endif

# The version variables read the checkout, so build in a fresh make after fork-source.
downscaler-fork: context fork-source
	@$(MAKE) --no-print-directory fork-install

FORK_VALUES := load("$(HERE)/downscaler/common.yaml") * load("$(HERE)/downscaler/fork.yaml") \
  $(if $(filter 1,$(DATATIER)),* load("$(HERE)/downscaler/fork-datatier.yaml")) \
  * {"constrainedNamespaces": ["pause-demo-fork"], "image": {"repository": "$(REGISTRY_NODE)/gokubedownscaler", "tag": "$(FORK_TAG)"}}

fork-install: fork-image fork-chart $(if $(filter 1,$(DATATIER)),downscale-resources)
	@$(call helm_adopt,rig-downscaler-fork,rig-downscaler-fork)
	@$(call chart_app,downscaler-fork,$(REGISTRY_POD)/charts,go-kube-downscaler,$(FORK_CHART_VERSION),rig-downscaler-fork,rig-downscaler-fork,$(FORK_VALUES))
	@$(call app_wait,downscaler-fork,60)
	@echo "downscaler: fork $(FORK_TAG) from $(DOWNSCALER_DIR) scales pause-demo-fork"

# With DATATIER=1 the fork scales the data services through GoKubeDownscaler's
# example DownscaleResources and the ClusterRole for them. DownscaleResources are
# cluster-wide, so they are applied with kubectl and not through the fork's chart:
# GoKubeDownscaler's own e2e suite applies the same ones, and both can share them
# in any order. The e2e setup never deletes them, as they may be in use.
DSR_APPLY := $(KUBECTL) apply --server-side --field-manager=pause-e2e-setup
downscale-resources: context
	@$(DSR_APPLY) -f $(DOWNSCALER_DIR)/deployments/chart/crds >/dev/null
	@helm template examples $(DOWNSCALER_DIR)/deployments/chart --show-only templates/downscaleresources.yaml \
	  -f $(DOWNSCALER_DIR)/deployments/chart/examples/downscale-resources.yaml | $(DSR_APPLY) -f - >/dev/null
	@$(DSR_APPLY) -f $(DOWNSCALER_DIR)/test/e2e/testdata/downscale-resources-rbac.yaml >/dev/null
	@echo "downscale resources: $$($(KUBECTL) get downscaleresources -o name | sed 's#.*/##' | tr '\n' ' ')"

# On macOS, caffeinate keeps the machine awake for the run: sleep pauses
# Docker Desktop and fails every call in flight.
KEEPAWAKE := $(if $(shell command -v caffeinate 2>/dev/null),caffeinate -i)
smoke: context
	@ARGO_URL=$(ARGO_URL) ARGO_NS=$(ARGO_NS) KCTX=$(KCTX) DATATIER=$(DATATIER) $(KEEPAWAKE) bash $(HERE)/smoke.sh

# Save real Argo CD API responses as fixtures for the e2e fake.
# The browser test: a Chromium window clicks PAUSE and RESUME in the extension on
# the fork demo, and kubectl checks every pod, data tier included, drains and
# comes back. The test is ui/test/e2e and uses the ui's Playwright, installed on
# the first run.
HEADED ?=
# Ready pods in the fork demo when it runs: the demo's own 5, plus the data
# services from GoKubeDownscaler's sample namespace (RabbitMQ 1,
# Elasticsearch 1, Redis 2, sentinels 3, Postgres 1, MongoDB 1).
WANT_UP := $(if $(filter 1,$(DATATIER)),14,5)
e2e: context
	@cd $(ROOT)/ui && { [ -d node_modules/@playwright/test ] || { npm ci --no-audit --no-fund --silent && npx playwright install chromium; }; }
	@cd $(ROOT)/ui && ARGO_URL=$(ARGO_URL) KUBE_CONTEXT=$(KCTX) WANT_UP=$(WANT_UP) HEADED=$(HEADED) $(KEEPAWAKE) npm run --silent test:e2e

# The whole cycle. down runs even when a step fails, unless KEEP=1; the exit
# code is the first failure's.
KEEP ?=
test: tools context
	@rc=0; \
	$(MAKE) --no-print-directory up || rc=$$?; \
	if [ $$rc = 0 ]; then $(MAKE) --no-print-directory smoke || rc=$$?; fi; \
	if [ $$rc = 0 ]; then $(MAKE) --no-print-directory e2e || rc=$$?; fi; \
	if [ "$(KEEP)" = 1 ]; then echo "test: KEEP=1, leaving the e2e setup running (make -C e2e-setup down when done)"; \
	else $(MAKE) --no-print-directory down || true; fi; \
	if [ $$rc = 0 ]; then echo "test: passed"; else echo "test: FAILED (exit $$rc)"; fi; \
	exit $$rc

record: context
	@ARGO_URL=$(ARGO_URL) ARGO_NS=$(ARGO_NS) KCTX=$(KCTX) RECORD_DIR=$(ROOT)/ui/test/integration/fixtures/recorded bash $(HERE)/smoke.sh --record-only

status: context
	@$(KUBECTL) -n $(ARGO_NS) get applications -o custom-columns='APP:.metadata.name,PROJECT:.spec.project,SYNC:.status.sync.status,HEALTH:.status.health.status,CHART:.spec.source.targetRevision' 2>/dev/null || true
	@for d in upstream fork; do echo "--- rig-downscaler-$$d"; \
	  $(KUBECTL) -n rig-downscaler-$$d get deploy -o custom-columns='NAME:.metadata.name,READY:.status.readyReplicas,IMAGE:.spec.template.spec.containers[0].image' 2>/dev/null || true; done
	@for d in $(DEMOS); do echo "--- pause-demo-$$d"; \
	  $(KUBECTL) get ns pause-demo-$$d -o jsonpath='{.metadata.annotations}{"\n"}' 2>/dev/null || true; \
	  $(KUBECTL) -n pause-demo-$$d get deploy,sts -o custom-columns='KIND:.kind,NAME:.metadata.name,WANT:.spec.replicas,READY:.status.readyReplicas' 2>/dev/null || true; done

WHICH ?= fork
logs: context
	$(KUBECTL) -n rig-downscaler-$(WHICH) logs -l application=rig-downscaler-$(WHICH)-go-kube-downscaler --tail=100

# Removes what the e2e setup installed. Leaves the argocd namespace (other things may
# live there), the registry container, the data-tier operators (never the
# e2e setup's to remove) and the Argo CD CRDs.
down: context
	-for d in $(DEMOS); do $(KUBECTL) -n $(ARGO_NS) delete application pause-demo-$$d --wait --timeout=180s; done
	-for d in $(DEMOS); do $(KUBECTL) delete namespace pause-demo-$$d --wait --timeout=300s; done
	-for a in downscaler-upstream downscaler-fork; do $(KUBECTL) -n $(ARGO_NS) delete application $$a --wait --timeout=180s; done
	-$(KUBECTL) -n $(ARGO_NS) delete appproject dev platform --ignore-not-found
	-$(HELM) uninstall $(ARGO_RELEASE) -n $(ARGO_NS) --wait
	-$(KUBECTL) delete namespace rig-downscaler-upstream rig-downscaler-fork --wait --timeout=300s

# Everything the e2e setup installed, gone: Argo CD, the operators, both downscalers,
# the demos, their namespaces, CRDs, webhooks, cluster roles and bindings, the
# registry container the e2e setup started, and e2e-setup/.build. Anything else stays.
purge: context
	@KCTX=$(KCTX) ARGO_NS=$(ARGO_NS) bash $(HERE)/purge.sh
