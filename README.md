# joacofg.github.io

My personal site: one page about me as a software engineer. The systems I have built are the evidence: the first screen runs a small workflow engine and a replay of an LLM router in the browser, and the rest of the page tells the engineering decisions behind them, my path, the tools I use and how to reach me.

It is a static site built with [Astro](https://astro.build) and TypeScript, with no UI framework. The demos are plain TypeScript modules bound to the page by small custom elements.

## Run, build and test

Node 24 (the version used locally and in CI).

```sh
npm install
npm run dev          # local server with reload
npm run build        # static output in dist/
npm run preview      # serve the build
npm test             # unit tests (Vitest)
npm run e2e          # end-to-end tests (Playwright; builds and serves the site itself)
npm run check        # type check (astro check)
```

Playwright needs its browser once: `npx playwright install chromium`. The end-to-end suite runs on a desktop viewport (1440x900) and a touch phone (375x812), and includes a full-page accessibility scan with axe.

`node scripts/capture-og.mjs` retakes the Open Graph image (`public/og.png`) from the resting first screen, after a build.

## Keeping private material out

`scripts/check-public.sh` checks the staged files: no tracked path that `.git/info/exclude` names, no phone number, no count in digits next to a word like runs or clients, and no match for the local, git-excluded `.private-patterns` file (one extended regex per line). It reads the text of every tracked PDF too, so it needs `pdftotext` (poppler). `--history` runs the same checks over every commit reachable from `HEAD`, commit messages included.

Install it as git hooks once per clone, a pre-commit check and a pre-push check over the history (the installer honours `core.hooksPath`):

```sh
bash scripts/install-hooks.sh
bash tests/guard/check-public.test.sh   # the guard's own tests
```

## Deploy

Every push to `main` runs the type check, the unit tests and the build, then publishes `dist/` to GitHub Pages (`.github/workflows/deploy.yml`). A failing check or test stops the deploy.

## How the two engines work

Both engines are pure TypeScript with no DOM access, deterministic, and driven by an injected virtual clock (`src/engine/clock.ts`). Tests run them instantly; the page plays them at a readable speed and can pause, step one event at a time and change speed.

Everything that happens is an event. The page is a set of views over the event stream: the headline, the step strip, the run log, the outbox lane and the run history all reduce the same events (`src/engine/workflow/view.ts`, `src/engine/player.ts`).

**Workflow engine** (`src/engine/workflow/`). In this site's engine, a workflow is a trigger and an ordered list of steps; each step is a read or a write. The executor runs the steps in order. A failed attempt is classified (rate limit, unreachable, timeout, server error, permanent) and only transient failures are retried; a write is retried only when the failure proves nothing took effect, because a timeout or a server error can arrive after the other side acted. The site's default policy (`DEFAULT_POLICY` in `src/engine/workflow/types.ts`) retries in two layers: micro-retries after 1, 4 and 16 seconds, then replays after 1, 5 and 15 minutes that re-run only the failed step inside the same execution. Each fact is written to an outbox, and a dispatcher delivers signed events (HMAC-SHA256) in order, at least once. Because the clock is virtual, a replay that waits a minute takes about a second on screen while the clock still shows engine time.

**Router** (`src/engine/router/`). A two-threshold cascade: given a prompt's two probabilities and the thresholds for a quality target, it sends the prompt to a local, an economy or a frontier model, then sums the cost and compares it with sending every prompt to the frontier model. It is a port of the cascade in Nebula's own console, and the operating points recorded in the data are its test oracle.

## Where the router data comes from

`src/data/router-replay.json` is built from the router replay published in [Nebula](https://github.com/joacofg/nebula.ai), my thesis project: all 1,250 evaluation prompts (1,000 Spanish, 250 English), trimmed to the fields the page uses. The file records the source commit (`583f1e16ba19fc9ae3366279f03b4862e21f63da`). To rebuild it from a local Nebula checkout:

```sh
node scripts/build-router-data.mjs <path-to-nebula> [ref]
```

The prompts come from public datasets: Dolly (CC BY-SA 3.0), GSM8K (MIT) and MBPP (CC BY 4.0). The Spanish prompts are machine translations.

## What is simulated

The workflow engine is a model written for this site. It is modelled on Darwin Workflows, the engine I lead at work: it follows that engine's behaviour and event names and copies none of its code. The workflow, the sample leads, the endpoints, the payloads and the signing secret on the page are invented. The router replay uses Nebula's real evaluation data; it replays recorded decisions and does not call any model.

## Layout

- `src/engine/`: the two engines and the virtual clock, with no DOM access.
- `src/ui/`: custom elements and renderers that bind the engines to the page.
- `src/components/`, `src/pages/`, `src/styles/`: the page.
- `src/content/`: the page's words and data.
- `tests/unit/` (Vitest) and `tests/e2e/` (Playwright).
- `scripts/`: the router data build, the Open Graph capture and a check that keeps private material out of the repository.
