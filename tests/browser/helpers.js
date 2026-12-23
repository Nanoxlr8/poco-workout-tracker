// Runs the real app in Chromium against server/serve.py on a private copy of the app files.
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const KEY = 'TESTKEY23456';

/** Copy the deployed files and serve them. `restart()` keeps the port, like the PC being rebooted. */
export async function serveApp(appAddress = 'https://someone.github.io/gym/') {
  const dir = mkdtempSync(join(tmpdir(), 'poco-app-')), app = join(dir, 'app');
  for (const file of [...JSON.parse(readFileSync(join(ROOT, 'app-files.json'))), 'sw.js', 'app-files.json']) {
    mkdirSync(dirname(join(app, file)), { recursive: true });
    cpSync(join(ROOT, file), join(app, file));
  }
  let child, port = 0;
  const start = async () => {
    const code = `
import sys; sys.path.insert(0, ${JSON.stringify(join(ROOT, 'server'))})
import serve
s = serve.Server(("127.0.0.1", ${port}), serve.Storage(${JSON.stringify(dir)}, ${JSON.stringify(app)}), "${KEY}", ${JSON.stringify(appAddress)}, ${JSON.stringify(app)})
print(s.server_address[1], flush=True)
s.serve_forever()`;
    child = spawn('python3', ['-c', code], { stdio: ['ignore', 'pipe', 'inherit'] });
    port = await new Promise(done => child.stdout.once('data', d => done(parseInt(d))));
  };
  const stop = () => new Promise(done => { child.once('exit', done); child.kill(); });
  await start();
  return {
    app, start, stop, get url() { return `http://127.0.0.1:${port}/`; }, get pc() { return `127.0.0.1:${port}`; },
    async close() { if (child.exitCode === null && child.signalCode === null) await stop(); rmSync(dir, { recursive: true, force: true }); },
  };
}

export const launch = (options = {}) => chromium.launch({ args: ['--no-proxy-server'], ...options });

/** A phone-sized page whose console errors fail the test through page.problems. */
export async function openPhone(browser, url, options = {}) {
  const context = await browser.newContext({
    viewport: { width: 393, height: 786 }, isMobile: true, hasTouch: true, locale: 'ar-EG', timezoneId: 'Asia/Riyadh', ...options,
  });
  const page = await context.newPage();
  page.problems = [];
  page.on('console', m => { if (m.type() === 'error') page.problems.push(m.text()); });
  page.on('pageerror', e => page.problems.push(e.message));
  await page.goto(url);
  return page;
}

/** Run a function in the page with the booted app (see js/main.js) and the workout functions. */
export const inApp = (page, fn, arg) => page.evaluate(`(async () => {
  const { ready } = await import('./js/main.js'), W = await import('./js/workout.js');
  return (${fn})(await ready, W, ${JSON.stringify(arg ?? null)});
})()`);
