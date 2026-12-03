import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';

const text = file => readFile(new URL('../' + file, import.meta.url), 'utf8');
const {version} = JSON.parse(await text('package.json'));
const {count} = JSON.parse(await text('skills-lock.json'));
const manifest = JSON.parse(await text('vendor/skills/manifest.json'));
const manifestIds = manifest.skills.map(s => s.id);
assert.equal(manifestIds.length, count, 'vendor/skills/manifest.json count must match skills-lock.json');
const manifestSet = new Set(manifestIds);

const currentDocs = [
  'docs/requirements.md',
  'docs/ned-architecture.md',
  'docs/offline-setup.md',
  'docs/ned-user-guide.md',
  'docs/ned-introduction.md',
  'docs/ned-vs-zed.md',
  'docs/ned-auto-routing-guide.md',
  'README.md',
];

for (const file of currentDocs) {
  const guide = await text(file);
  assert.ok(new RegExp(`(?:스킬|스킬 \\S+) ${count}(?:개|종)`).test(guide), `Versioned skill count has drifted in ${file}`);
  assert.ok(guide.includes(version), `Current version is absent in ${file}`);
}

for (const file of [...currentDocs, 'docs/bundled-skills.md', 'docs/windows-acceptance.md']) {
  const body = await text(file);
  assert.ok(!/(?:기본\s+)?스킬\s+(?:74|78|79)\s*(?:개|종)/.test(body), `Stale skill count found in ${file}`);
  if (file !== 'docs/requirements.md') {
    assert.ok(!/MarkItDown MCP|Chrome DevTools MCP|개발 MCP 6종/.test(body), `Removed MCP reference found in ${file}`);
  }
}

// Verify docs/ned-user-guide.md skill catalog matches vendor/skills/manifest.json 1:1
const userGuide = await text('docs/ned-user-guide.md');
const guideMatches = [...userGuide.matchAll(/^### (\d+)\. .+ — `([a-z0-9-]+)`$/gm)];
assert.equal(guideMatches.length, count, `docs/ned-user-guide.md must document exactly ${count} skills (found ${guideMatches.length})`);
const guideIds = [];
guideMatches.forEach((m, idx) => {
  const expectedNum = String(idx + 1).padStart(2, '0');
  assert.equal(m[1], expectedNum, `Skill numbering drifted at index ${idx} (${m[2]}): expected ${expectedNum}, got ${m[1]}`);
  guideIds.push(m[2]);
  assert.ok(userGuide.includes(`<a id="skill-${m[2]}"></a>`), `Missing anchor for skill ${m[2]} in docs/ned-user-guide.md`);
});
const guideSet = new Set(guideIds);
assert.equal(guideSet.size, count, 'Duplicate skill entries found in docs/ned-user-guide.md');
for (const id of manifestIds) {
  assert.ok(guideSet.has(id), `Active skill ${id} missing from docs/ned-user-guide.md`);
}
for (const id of guideIds) {
  assert.ok(manifestSet.has(id), `Removed skill ${id} still present in docs/ned-user-guide.md`);
}
for (const m of userGuide.matchAll(/\(#(skill-[a-z0-9-]+)\)/g)) {
  assert.ok(userGuide.includes(`<a id="${m[1]}"></a>`), `Broken internal skill link #${m[1]} in docs/ned-user-guide.md`);
}

// Verify docs/bundled-skills.md table matches vendor/skills/manifest.json 1:1
const bundledDoc = await text('docs/bundled-skills.md');
const bundledIds = [...bundledDoc.matchAll(/^\| ([a-z0-9-]+) \|/gm)].map(m => m[1]).filter(id => !/^-+$/.test(id));
assert.equal(bundledIds.length, count, `docs/bundled-skills.md must list exactly ${count} skills (found ${bundledIds.length})`);
for (const id of manifestIds) {
  assert.ok(bundledIds.includes(id), `Active skill ${id} missing from docs/bundled-skills.md`);
}

const linkFreeGuide = await text('docs/ned-auto-routing-guide.md');
assert.ok(!/\[[^\]]+\]\([^)]+\)|https?:\/\//i.test(linkFreeGuide), 'docs/ned-auto-routing-guide.md must remain strictly link-free');
