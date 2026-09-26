# argocd-extension-parking
#
#   make test            the Lua action tests and the old UI-logic tests
#   make test-ui         the old hand-written extension in its harness (Playwright), until src/ and test/ go
#   make test-actions    the Lua actions through `argocd admin settings resource-overrides`
#   make render          regenerate examples/values-parking-actions.yaml from actions/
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

.PHONY: test test-ui test-actions render dist dist-check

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
# release under. The tarball holds exactly one entry, the built bundle, framed
# with a leading and trailing ";": Argo CD 3.3-3.4 join extension files raw, so
# the framing keeps ours from running into the file before or after it.
dist:
	@test -d ui/node_modules || npm --prefix ui ci --no-audit --no-fund
	npm --prefix ui run build --silent
	rm -rf dist && mkdir -p dist/stage/$(dir $(ENTRY))
	{ printf ';/* argocd-extension-parking %s */\n' "$(VERSION)"; cat $(BUNDLE); printf '\n;\n'; } > dist/stage/$(ENTRY)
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
	@cd ui && npx webpack --mode production --json 2>/dev/null | node -e ' \
	  let s = ""; process.stdin.on("data", d => (s += d)).on("end", () => { \
	    const names = JSON.parse(s).modules.map(m => m.name); \
	    if (!names.some(n => n === "external \"React\"")) { console.error("dist-check: React is not a webpack external"); process.exit(1); } \
	    if (names.some(n => /node_modules\/react(-dom)?\//.test(n))) { console.error("dist-check: React or ReactDOM is bundled"); process.exit(1); } \
	  });'
	@echo "dist-check: one entry, checksum ok, $$(wc -c < $(BUNDLE) | tr -d ' ') bytes, no jsx-runtime, React external"
