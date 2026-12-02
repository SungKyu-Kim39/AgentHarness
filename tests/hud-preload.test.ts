import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { build } from 'esbuild';
// @ts-expect-error JS build smoke helper has no TypeScript declarations
import { verifyHudPreload } from '../scripts/ned-host-smoke.mjs';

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
