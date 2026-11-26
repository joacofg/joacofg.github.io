// Takes the Open Graph image: the resting first screen (the name as the
// statement) at 1200x630, saved to public/og.png.
//
// Run after a build: `npm run build && node scripts/capture-og.mjs`.
// It serves the build with the local `astro preview` on a port of its own,
// captures the page with Playwright's Chromium, then closes the browser and
// stops the server, also when the capture fails.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const port = 4331;
const url = `http://localhost:${port}/`;
const root = fileURLToPath(new URL('..', import.meta.url));
const astro = fileURLToPath(new URL('../node_modules/astro/bin/astro.mjs', import.meta.url));
const out = fileURLToPath(new URL('../public/og.png', import.meta.url));

// The local astro binary itself, no npx in between, in a process group of its own so the whole group can be stopped.
const server = spawn(process.execPath, [astro, 'preview', '--port', String(port), '--ignore-lock'], {
  cwd: root,
  stdio: 'ignore',
  detached: true,
});

function stopServer() {
  try {
    process.kill(-server.pid, 'SIGTERM');
  } catch {
    // already gone
  }
}

async function waitForServer() {
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw new Error(`astro preview exited with ${server.exitCode}`);
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`no server at ${url}`);
}

let browser;
try {
  await waitForServer();
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  await page.goto(url);
  await page.locator('run-stage[data-ready]').waitFor();
  await page.evaluate(() => document.fonts.ready);
  // Let the statement settle in its fitted size before the capture.
  await page.waitForTimeout(500);
  await page.screenshot({ path: out });
  console.log(`saved ${out}`);
} finally {
  await browser?.close();
  stopServer();
}
