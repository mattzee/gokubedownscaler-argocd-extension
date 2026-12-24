# gokubedownscaler-argocd-extension
#
#   make all               everything: checks, every test below, the build, then the
#                          end-to-end tests on your local cluster. It leaves the setup and
#                          Argo CD running. HEADED=1 and VIDEO=1 work here too
#
# Tests, by level:
#   make test-unit         unit: the ui code on its own (Vitest)
#   make test-integration  integration: the ui against a fake Argo CD API on React 16
#                          and 19 (Playwright), and the Lua actions through the argocd CLI
#   make test-screens      every screen, in both themes, compared with its approved picture
#                          (Playwright's container, so it needs Docker)
#   make approve-screens   take new approved pictures, after a change that was meant
#   make test              all of the above tests; what CI runs
#   make test-e2e          end to end: real Argo CD and downscalers on your local cluster
#                          (e2e-setup/). KUBE_CONTEXT=kind-<name> to use a kind cluster
#                          instead of Docker Desktop, HEADED=1 to watch the browser, KEEP=1 to keep it up,
#                          VIDEO=1 to record videos in reports/e2e-files/
#   make test-e2e-up       only bring up the setup for it, and leave it running
#   make test-e2e-watch    only the browser tests, on a setup that is already up: opens the
#                          browser so you can watch, and records a video
#   make test-e2e-clean    remove the demos and both downscalers afterwards, but keep
#                          Argo CD and the operators
#   make test-actions      only the Lua actions through `argocd admin settings resource-overrides`
#
#   make report          show the last test results in your browser, with screenshots of
#                        what failed (make report-page saves them as one web page)
#   make pictures        show a picture of every screen from the last make test-screens
#   make pictures-e2e    the same, from the last end-to-end run
#
#   make render          regenerate examples/values-pause-actions.yaml from actions/
#   make dist VERSION=v0.2.0   build ui/ into dist/extension.tar and dist/extension_checksums.txt
#   make dist-check      check the tarball, checksum and bundle that make dist produced
#
# The extension itself is built and tested in ui/ (see ui/package.json).

VERSION ?= dev
BUNDLE  := ui/dist/resources/extension-parking.js/extensions-parking.js
# argocd-extension-installer unpacks resources/ into argocd-server's extensions
# directory; argocd-server serves files named ^extension(.*)\.js$.
ENTRY   := resources/extension-parking.js/extensions-parking.js
MAX_BUNDLE_BYTES := 61440

# The argocd CLI the Lua action tests run through. Its version must match the
# Lua sandbox of the Argo CD the actions run in. Fetched into .build/bin the
# first time it is needed, so a fresh clone needs nothing installed; CI uses the
# same version.
ARGOCD_CLI_VERSION ?= v3.5.2
BIN        := $(CURDIR)/.build/bin
ARGOCD_CLI := $(BIN)/argocd-$(ARGOCD_CLI_VERSION)
CLI_OS     := $(shell uname -s | tr '[:upper:]' '[:lower:]')
CLI_ARCH   := $(shell uname -m | sed -e 's/x86_64/amd64/' -e 's/aarch64/arm64/')

.PHONY: all test test-unit test-integration test-screens approve-screens test-e2e test-e2e-up test-e2e-watch test-e2e-clean test-actions render dist dist-check report report-page pictures pictures-e2e

# Shows the test results. npx downloads it the first time.
ALLURE ?= npx --yes allure@3.34.1

# The first line fails fast if the end-to-end tests couldn't run. Not test-e2e, which
# removes Argo CD at the end.
all:
	$(MAKE) -C e2e-setup tools context fork-source
	npm --prefix ui run typecheck
	npm --prefix ui run lint
	$(MAKE) test
	$(MAKE) dist
	$(MAKE) dist-check
	$(MAKE) test-e2e-up
	$(MAKE) -C e2e-setup smoke
	$(MAKE) -C e2e-setup e2e

test: test-unit test-integration test-screens

test-unit:
	npm --prefix ui run test:unit

test-integration: test-actions
	npm --prefix ui run test:integration

# The container's version must match the ui's Playwright.
PLAYWRIGHT = $(shell node -p "require('./ui/package.json').devDependencies['@playwright/test']")
SCREENS = docker run --rm --ipc=host -v "$(CURDIR)":/repo -w /repo/ui mcr.microsoft.com/playwright:v$(PLAYWRIGHT)-noble npm run --silent test:screens

test-screens:
	$(SCREENS)

approve-screens:
	$(SCREENS) -- --update-snapshots

test-e2e:
	$(MAKE) -C e2e-setup test

test-e2e-up:
	$(MAKE) -C e2e-setup up

test-e2e-watch:
	$(MAKE) -C e2e-setup e2e HEADED=1 VIDEO=1

test-e2e-clean:
	$(MAKE) -C e2e-setup clean

test-actions: $(ARGOCD_CLI)
	@ln -sf $(notdir $(ARGOCD_CLI)) $(BIN)/argocd
	PATH="$(BIN):$$PATH" bash actions/test/run.sh

# Every level saves its results in reports/.
report:
	$(ALLURE) open reports --host 127.0.0.1

report-page:
	$(ALLURE) awesome reports --single-file --output allure-report

pictures:
	cd ui && npx playwright show-report test/screens/playwright-report

pictures-e2e:
	cd ui && npx playwright show-report test/e2e/playwright-report

$(ARGOCD_CLI):
	@mkdir -p $(BIN)
	@echo "fetching argocd $(ARGOCD_CLI_VERSION) ($(CLI_OS)-$(CLI_ARCH)) into .build/bin"
	@curl -sSfL -o $@.tmp "https://github.com/argoproj/argo-cd/releases/download/$(ARGOCD_CLI_VERSION)/argocd-$(CLI_OS)-$(CLI_ARCH)"
	@chmod +x $@.tmp && mv $@.tmp $@

render:
	bash actions/render.sh

# GNU tar (CI) writes a byte-for-byte reproducible archive; BSD tar (macOS) just
# writes a valid one.
TAR_REPRO := $(shell tar --version 2>/dev/null | grep -q GNU && echo --sort=name --owner=0 --group=0 --numeric-owner --mtime=@0)
SHA256    := $(shell command -v sha256sum >/dev/null 2>&1 && echo sha256sum || echo shasum -a 256)

# extension.tar + extension_checksums.txt, the names other Argo CD extensions
# release under. The tarball holds exactly one entry, the built bundle, framed
# with a leading and trailing ";": Argo CD 3.3-3.4 join extension files raw, so
# the framing keeps ours from running into the file before or after it.
dist:
	@test -d ui/node_modules || npm --prefix ui ci --no-audit --no-fund
	npm --prefix ui run build --silent
	rm -rf dist && mkdir -p dist/stage/$(dir $(ENTRY))
	{ printf ';/* gokubedownscaler-argocd-extension %s */\n' "$(VERSION)"; cat $(BUNDLE); printf '\n;\n'; } > dist/stage/$(ENTRY)
	cd dist/stage && COPYFILE_DISABLE=1 tar $(TAR_REPRO) -cf ../extension.tar $(ENTRY)
	cd dist && $(SHA256) extension.tar > extension_checksums.txt && rm -rf stage
	@echo "dist/extension.tar ($(VERSION))"; cat dist/extension_checksums.txt

# What CI checks after make dist.
dist-check:
	@entries=$$(tar -tf dist/extension.tar); \
	  [ "$$entries" = "$(ENTRY)" ] || { echo "dist-check: the tarball must hold only $(ENTRY), got:"; echo "$$entries"; exit 1; }
	@cd dist && $(SHA256) -c extension_checksums.txt >/dev/null || { echo "dist-check: checksum does not match"; exit 1; }
	@size=$$(wc -c < $(BUNDLE) | tr -d ' '); \
	  [ "$$size" -lt $(MAX_BUNDLE_BYTES) ] || { echo "dist-check: bundle is $$size bytes, over $(MAX_BUNDLE_BYTES)"; exit 1; }
	@! grep -q 'jsx-runtime' $(BUNDLE) || { echo "dist-check: the bundle references jsx-runtime"; exit 1; }
	@cd ui && npx webpack --mode production --json 2>/dev/null | node scripts/check-externals.mjs
	@echo "dist-check: one entry, checksum ok, $$(wc -c < $(BUNDLE) | tr -d ' ') bytes, no jsx-runtime, React external"
