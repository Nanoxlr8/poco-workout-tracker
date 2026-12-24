// The published setup: the app on https in a subfolder, the PC on plain http in the home network.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { KEY, inApp, launch, openPhone, serveApp } from './helpers.js';

const PC_ADDRESS = '192.168.77.5'; // Chromium is told below that this is localhost
const FOLDER = '/poco-workout-tracker/';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.css': 'text/css' };
const dir = mkdtempSync(join(tmpdir(), 'poco-https-'));
let site, browser, pc, pcPort;

before(async () => {
  execFileSync('sh', [fileURLToPath(new URL('../../.github/build-site.sh', import.meta.url)), join(dir, 'site'), 'abc123def456']);
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-keyout', join(dir, 'key'), '-out', join(dir, 'cert')], { stdio: 'ignore' });
  site = createServer({ key: readFileSync(join(dir, 'key')), cert: readFileSync(join(dir, 'cert')) }, (request, response) => {
    const { pathname } = new URL(request.url, 'https://x'), file = pathname.startsWith(FOLDER) ? pathname.slice(FOLDER.length) || 'index.html' : 'none';
    try {
      const body = readFileSync(join(dir, 'site', file));
      response.setHeader('Content-Type', TYPES[extname(file)]);
      response.end(body);
    } catch { response.writeHead(404).end(); }
  });
  await new Promise(done => site.listen(0, '127.0.0.1', done));
  pc = await serveApp(`https://localhost:${site.address().port}${FOLDER}`);
  pcPort = new URL(pc.url).port;
  browser = await launch({ args: ['--no-proxy-server', '--ignore-certificate-errors', `--host-resolver-rules=MAP ${PC_ADDRESS} 127.0.0.1`,
    `--ip-address-space-overrides=127.0.0.1:${site.address().port}=public,127.0.0.1:${pcPort}=local`] });
});
after(async () => { await browser.close(); site.close(); await pc.close(); rmSync(dir, { recursive: true, force: true }); });

const EXPECTED = { granted: ['ok', 'ok'], prompt: ['ask', 'ask'], denied: ['blocked', 'blocked'] };
for (const [setting, expected] of Object.entries(EXPECTED)) {
  test(`https app and http PC: permission ${setting} -> ${expected[0]}`, async () => {
    const origin = `https://localhost:${site.address().port}`, page = await openPhone(browser, 'about:blank');
    const { targetInfo } = await (await page.context().newCDPSession(page)).send('Target.getTargetInfo'), cdp = await browser.newBrowserCDPSession();
    for (const name of ['local-network', 'local-network-access']) {
      await cdp.send('Browser.setPermission', { permission: { name }, setting, origin, browserContextId: targetInfo.browserContextId });
    }
    await page.goto(`${origin}${FOLDER}#pair=${PC_ADDRESS}:${pcPort}|${KEY}`);
    const states = await inApp(page, `async app => {
      app.store.saveBodyweight(80);
      app.store.saveSync({ ...app.launch.pairing, device: 'x' });
      return [(await app.sync.syncNow()).state, (await app.sync.syncNow({ interactive: true })).state];
    }`);
    assert.deepEqual(states, expected);
    await page.context().close();
  });
}
