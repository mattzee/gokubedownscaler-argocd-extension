# Contributing

Thanks for taking a look. Bug reports, questions and ideas are all useful, so please
[open an issue](https://github.com/mattzee/gokubedownscaler-argocd-extension/issues). For a
bigger change, open one before you start, so we can agree on the approach.

## Making a change

You need Node 24 and Docker. The quickest check needs no cluster:

```bash
(cd ui && npm ci)
make test-unit
```

1. Fork the repo and make a branch from `main`.
2. Make your change, with a test for it. If it changes a screen, update
   [`docs/design`](docs/design) too.
3. Run `make test`.
4. Open a pull request, and fill in the template. Name it like the commits, for example
   `fix: read overnight running hours`. We use
   [Conventional Commits](https://www.conventionalcommits.org).

## Tests

The tests come in four levels:

| Level | What it tests | Where | Run it |
| --- | --- | --- | --- |
| Unit | the ui code on its own | `ui/test/unit` | `make test-unit` |
| Integration | the ui in React 16 and 19 against a fake Argo CD API, and the Lua actions through the argocd CLI | `ui/test/integration`, `actions/test` | `make test-integration` |
| Screens | every screen, in both themes, against its approved picture | `ui/test/screens` | `make test-screens` |
| End to end | pause and resume with the data services, and every situation in the design (running hours, on demand, conflicts, a stuck service, Argo CD out of reach), on real Argo CD and downscalers on a local cluster | `ui/test/e2e`, `e2e-setup/smoke.sh` | `make test-e2e` |

Each level prepares what it needs before it runs, however you start it: from
VS Code's Test Explorer, a terminal or make. You never build first by hand.

| Level | Before it runs, it |
| --- | --- |
| Unit | needs nothing |
| Integration | builds the extension and the test page; installs the React 16 and 19 test hosts the first time; `make test-actions` fetches the pinned argocd CLI into `.build/bin` the first time |
| Screens | builds the extension and the test page, like integration; downloads Playwright's container the first time |
| End to end | checks the e2e setup is up, builds the extension, and loads it into Argo CD if it changed (restarting argocd-server only then) |

> [!WARNING]
> Run the end-to-end tests on a local cluster you can throw away. They replace the settings
> of any Argo CD already there, and `make test-e2e` removes Argo CD at the end.
> `make -C e2e-setup purge` goes further: it deletes every Argo CD Application on the
> cluster, with what they deployed, and all of Argo's resource types.

The end-to-end tests need the e2e setup running, which takes about 6 minutes to bring up:

```bash
make test-e2e-up      # bring up the setup, once
make test-e2e-watch   # run the browser tests, with the browsers open and a video recorded
make test-e2e-clean   # remove the demos and both downscalers when you have finished
```

Copy `e2e-setup/.env.example` to `e2e-setup/.env` first, to say which GoKubeDownscaler to
build. You can stop a test with Ctrl-C: it takes off the pause it set, but leaves the setup
running.

The tests use Docker Desktop's cluster. To use a [kind](https://kind.sigs.k8s.io) cluster
instead, set `KUBE_CONTEXT` in `e2e-setup/.env`, for example `KUBE_CONTEXT=kind-pause`.
Argo CD is then on <https://localhost:8443> rather than <https://localhost>. The cluster needs
at least two worker nodes; [`.github/kind/e2e-cluster.yaml`](.github/kind/e2e-cluster.yaml)
is the one GitHub uses.

`make test-e2e` does it all: it brings the setup up, runs a longer check and the browser
tests, then removes the demos, both downscalers and Argo CD. The database operators and the
local registry stay. Add `HEADED=1` to watch the browser, `PWSLOWMO=2000` to slow each step
to two seconds, and `KEEP=1` to leave the setup running. The top of
[`e2e-setup/Makefile`](e2e-setup/Makefile) lists what it installs and every setting.

`make test` runs unit, integration and screens, the same as CI.

`make all` runs everything: the checks, `make test`, the build, then the end-to-end tests on
your local cluster. It leaves the setup and Argo CD running afterwards. Add `HEADED=1` to
watch the browsers.

When a screen changes, `make test-screens` fails, and `make pictures` shows the approved
picture, the new one and the difference. If the change was meant, run `make approve-screens`,
look at the new pictures and commit them. Both run in Playwright's container, so they need Docker.

`make report` shows the last results in your browser. When a browser test fails, you also
get a screenshot and a trace of it (only the screenshot from an end-to-end test with
`HEADED=1`).
Open a trace with `npx playwright show-trace trace.zip` or on
[trace.playwright.dev](https://trace.playwright.dev). The Lua action tests only print
their results in the terminal.

`make pictures` shows every screen from the last `make test-screens`, and
`make pictures-e2e` every screen the last end-to-end run reached, under its test.

[`docs/test-scenarios.md`](docs/test-scenarios.md) lists every scenario and which ones the
end-to-end tests cover. They run at the same time, each on a small demo of its own. To run
more or fewer at once, set `SMALL_DEMOS` in `e2e-setup/.env` and run `make test-e2e-up` again.

`make test-e2e-watch` records a video, for a presentation for example. With `make test-e2e`,
add `VIDEO=1`. The videos are in `reports/e2e-files/`. The next run replaces them,
so copy the ones you want to keep.

On GitHub, every run lists its tests on the summary page. "Open the test report" there
opens one report with every test in your browser. The screens are attached as
`pictures-of-every-screen`: download it, unzip it and open `index.html`. Once this repo is
public and has GitHub Pages turned on, the screens from `main` are also at
<https://mattzee.github.io/gokubedownscaler-argocd-extension/>.

The end-to-end tests also run on GitHub, on a new kind cluster, when a pull request changes
something they cover. They are in the same test report, with a picture of every screen under
its test, so on those pull requests the report is ready once they finish. The workflow builds GoKubeDownscaler from a fixed commit: to test against a newer one, change `DOWNSCALER_REF`
in [`.github/workflows/e2e.yaml`](.github/workflows/e2e.yaml).

## Commit hooks

Turn on the commit hooks once, after you clone the repo:

```bash
(cd ui && npm ci)
pre-commit install
```

They check the formatting, linting, types and docs before each commit, and that the message
follows [Conventional Commits](https://www.conventionalcommits.org). They need
[pre-commit](https://pre-commit.com). Run them on every file with `pre-commit run --all-files`,
which is what GitHub does.

## Other commands

```bash
make render         # after editing actions/, regenerate examples/values-pause-actions.yaml
make dist VERSION=v0.2.0
```

- [`ui/`](ui): the extension, in TypeScript and React, built with webpack and
  using the React that Argo CD provides.
- [`actions/`](actions): the Lua actions and their offline tests.
- [`e2e-setup/`](e2e-setup): puts Argo CD, demos and two downscalers on a local cluster. One
  is the standard GoKubeDownscaler. The other is built from a fork, because the tests also
  pause Elasticsearch, RabbitMQ and Redis, which the standard one can't scale yet.

## Releasing

Push a tag: `v0.2.0` for a release, `v0.2.0-rc.4` for a pre-release. The
release workflow runs the same checks as CI, builds `extension.tar` (the
`ui/` bundle as its only entry, `resources/extension-parking.js/extensions-parking.js`,
stamped with the version) and
`extension_checksums.txt`, and attaches both to the GitHub release.
