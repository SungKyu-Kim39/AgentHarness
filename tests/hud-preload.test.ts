import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
// @ts-expect-error JS build smoke helper has no TypeScript declarations
import { verifyHudPreload } from '../scripts/ned-host-smoke.mjs';

const nodeRequire = createRequire(import.meta.url);

test('hud-preload.ts bundles cleanly with electron-only dependency and passes verifyHudPreload', async () => {
  const result = await build({
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    entryPoints: [path.resolve('distribution/ned/hud-preload.ts')],
    external: ['electron'],
  });
  const check = verifyHudPreload(Buffer.from(result.outputFiles[0].contents));
  assert.equal(check.passed, true);
  assert.equal(check.exposed, 'nedHud');
});

test('hud-window.ts inline script parses cleanly and hudTargetHeight scales cleanly for concurrent sessions', async () => {
  const result = await build({
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    entryPoints: [path.resolve('distribution/ned/hud-window.ts')],
    external: ['electron'],
  });
  const mod: { exports: Record<string, any> } = { exports: {} };
  const stubElectron = { app: {}, BrowserWindow: class {}, ipcMain: {}, screen: {}, session: {} };
  const fn = new Function('require', 'module', 'exports', Buffer.from(result.outputFiles[0].contents).toString('utf8'));
  fn((id: string) => id === 'electron' ? stubElectron : nodeRequire(id), mod, mod.exports);

  const { hudHtml, hudTargetHeight } = mod.exports;
  assert.equal(typeof hudHtml, 'function');
  assert.equal(typeof hudTargetHeight, 'function');
  assert.ok(hudTargetHeight(0) < hudTargetHeight(1));
  assert.ok(hudTargetHeight(1) < hudTargetHeight(2));
  assert.ok(hudTargetHeight(2) < hudTargetHeight(3));
  assert.ok(hudTargetHeight(3) < hudTargetHeight(4));
  assert.equal(hudTargetHeight(4), hudTargetHeight(6));

  const html: string = hudHtml('testnonce123');
  const match = /<script nonce="testnonce123">([\s\S]*?)<\/script>/.exec(html);
  assert.ok(match, 'HUD HTML must include nonce-guarded inline script');
  assert.doesNotThrow(() => new vm.Script(match[1], { filename: 'hud-inline.js' }));
  assert.doesNotMatch(match[1], /innerHTML/, 'HUD renderer must avoid innerHTML with dynamic data');
});
