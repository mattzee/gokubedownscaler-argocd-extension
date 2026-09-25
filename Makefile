# argocd-extension-parking
#
#   make test            UI-logic tests and the Lua action tests
#   make test-ui         the extension in a harness with a fake Argo CD API (Playwright)
#   make test-actions    the Lua actions through `argocd admin settings resource-overrides`
#   make render          regenerate examples/values-parking-actions.yaml from actions/
#   make dist VERSION=v0.1.0   build dist/extension.tar and dist/extension_checksums.txt

VERSION ?= dev

.PHONY: test test-ui test-actions render dist

test: test-actions test-ui

test-ui:
	cd test && npm ci --no-audit --no-fund && npx playwright test

test-actions:
	bash actions/test/run.sh

render:
	bash actions/render.sh

# GNU tar (CI) writes a byte-for-byte reproducible archive; BSD tar (macOS) just
# writes a valid one.
TAR_REPRO := $(shell tar --version 2>/dev/null | grep -q GNU && echo --sort=name --owner=0 --group=0 --numeric-owner --mtime=@0)
SHA256    := $(shell command -v sha256sum >/dev/null 2>&1 && echo sha256sum || echo shasum -a 256)

# extension.tar + extension_checksums.txt, the names other Argo CD extensions
# release under. Layout required by argocd-extension-installer: a top-level
# resources/ directory holding the extension's .js file.
dist:
	rm -rf dist && mkdir -p dist/stage/resources/parking
	{ echo "/* argocd-extension-parking $(VERSION) */"; cat src/extension-parking.js; } \
	  > dist/stage/resources/parking/extension-parking.js
	cd dist/stage && COPYFILE_DISABLE=1 tar $(TAR_REPRO) -cf ../extension.tar resources
	cd dist && $(SHA256) extension.tar > extension_checksums.txt && rm -rf stage
	@echo "dist/extension.tar ($(VERSION))"; cat dist/extension_checksums.txt
