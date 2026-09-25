# argocd-extension-parking
#
#   make test            UI-logic tests and the Lua action tests
#   make test-ui         the extension in a harness with a fake Argo CD API (Playwright)
#   make test-actions    the Lua actions through `argocd admin settings resource-overrides`
#   make render          regenerate examples/values-parking-actions.yaml from actions/
#   make dist VERSION=v0.1.0   build dist/extension.tar.gz and dist/extension_checksums.txt

VERSION ?= dev

.PHONY: test test-ui test-actions render dist

test: test-actions test-ui

test-ui:
	cd test && npm ci --no-audit --no-fund && npx playwright test

test-actions:
	bash actions/test/run.sh

render:
	bash actions/render.sh

# Layout required by argocd-extension-installer: resources/<name>/<file>.js
dist:
	rm -rf dist && mkdir -p dist/stage/resources/parking
	cp src/extension-parking.js dist/stage/resources/parking/extension-parking.js
	cd dist/stage && COPYFILE_DISABLE=1 tar -czf ../extension.tar.gz resources
	cd dist && shasum -a 256 extension.tar.gz > extension_checksums.txt && rm -rf stage
	@echo "dist/extension.tar.gz ($(VERSION))"; cat dist/extension_checksums.txt
