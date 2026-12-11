import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PINNED_OPENCODE_TUI_FILES = {
  'packages/tui/src/logo.ts': 'af64c4af3e3e9fa1110abc6647760c85694a8115c1fa7fe6cbd48b869d1dc5fc',
  'packages/tui/src/component/logo.tsx': '7ad79d309f965e74f48cf14c315f4ea4e3387c0235b026b916dece364c1b9680',
  'packages/tui/src/feature-plugins/home/footer.tsx': '5b1b6b7635608a4fc7c0fac23889fa7afcb8bc47f6791b15328b8006d7051102',
  'packages/tui/src/app.tsx': '97520eddff577cfda75caa93d31379f29c965731bf8829c3362800ee47d516e8',
  'packages/tui/src/mini/runtime.lifecycle.ts': '4596f39426b0f940f24fdbdd2e1305a32416dc02bc4bce8ed69e118e52e29a79',
  'packages/tui/src/mini/splash.ts': '5085eac12a9790bd634493d9eca6aec6a394ed9a4c66211fbe47c822580752d5',
  'packages/tui/src/component/error-component.tsx': '8aa5523154028e3b666b727f13d300a1294a05c6dd13b3fb905f16f6ac807924',
  'packages/tui/src/component/dialog-debug.tsx': '09390084d27cccefa4c149797fd1778e2d71d5833a2ecf25d8fb43d7032abe20',
  'packages/tui/src/util/presentation.ts': 'fe5d0d96cae8e33ed947942b1df018aa9495297e9713fbb3bc7ede5bf042194e',
  'packages/tui/src/routes/session/permission.tsx': '8231042655d5e767063a8500a4c1ee7a8241c3602e77f0d5bf2deb07fedc4910',
  'packages/tui/src/mini/footer.permission.tsx': '84934a1f6ff6e10e65ae6811ec567b35c6b0ff8c643d1150b2e2449c8734ebd7',
  'packages/tui/src/mini/footer.prompt.tsx': '4034275bfff856b8a3addb53a55361a5e28b6007eee1fb38b6f8499ca72c7c28',
  'packages/tui/src/attention.ts': 'e6afc7b80e2c6f74577c5eb887827ab83012ebbca157ccb3b98296434324fb70',
};

function sha256(text) {
  return createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
}

function replaceExact(source, target, replacement, label) {
  const first = source.indexOf(target);
  if (first < 0) throw new Error(`Missing expected patch target (${label})`);
  if (source.indexOf(target, first + target.length) >= 0) {
    throw new Error(`Ambiguous patch target (${label})`);
  }
  return source.slice(0, first) + replacement + source.slice(first + target.length);
}

function replaceAllExact(source, target, replacement, expectedCount, label) {
  let count = 0;
  let pos = 0;
  let out = '';
  while (true) {
    const idx = source.indexOf(target, pos);
    if (idx < 0) break;
    out += source.slice(pos, idx) + replacement;
    pos = idx + target.length;
    count += 1;
  }
  out += source.slice(pos);
  if (count !== expectedCount) {
    throw new Error(`Expected ${expectedCount} matches for ${label}, got ${count}`);
  }
  return out;
}

const PATCHERS = {
  'packages/tui/src/logo.ts': () =>
    [
      'export const logo = {',
      '  left: ["", "", "", ""],',
      '  right: ["             ▄", "█▀▀▄ █▀▀█ █▀▀█", "█__█ █^^^ █__█", "▀~~▀ ▀▀▀▀ ▀▀▀▀"],',
      '}',
      '',
      'export const go = {',
      '  left: ["    ", "█▀▀▄", "█__█", "▀~~▀"],',
      '  right: ["    ", "█▀▀▄", "█__█", "▀~~▀"],',
      '}',
      '',
    ].join('\n'),

  'packages/tui/src/component/logo.tsx': (src) =>
    replaceExact(
      src,
      `      {dimensions().height < 12 ? null : dimensions().width < 22 ? (
        <For each={go.right.slice(1)}>
          {(line) => <box flexDirection="row">{renderLine(line, theme.text.base, true)}</box>}
        </For>
      ) : dimensions().width < 44 ? (
        <>
          <For each={logo.left.slice(1)}>
            {(line) => <box flexDirection="row">{renderLine(line, theme.text.muted, false)}</box>}
          </For>
          <For each={logo.right}>
            {(line) => <box flexDirection="row">{renderLine(line, theme.text.base, true)}</box>}
          </For>
        </>
      ) : (
        <For each={logo.left}>
          {(line, index) => (
            <box flexDirection="row" gap={1}>
              <box flexDirection="row">{renderLine(line, theme.text.muted, false)}</box>
              <box flexDirection="row">{renderLine(logo.right[index()], theme.text.base, true)}</box>
            </box>
          )}
        </For>
      )}`,
      `      {dimensions().height < 12 ? null : dimensions().width < 18 ? (
        <For each={go.right.slice(1)}>
          {(line) => <box flexDirection="row">{renderLine(line, theme.text.base, true)}</box>}
        </For>
      ) : (
        <For each={logo.right}>
          {(line) => <box flexDirection="row">{renderLine(line, theme.text.base, true)}</box>}
        </For>
      )}`,
      'logo.tsx render block',
    ),

  'packages/tui/src/feature-plugins/home/footer.tsx': (src) =>
    replaceExact(
      src,
      '<text fg={props.context.theme.text.muted}>{props.context.app.version}</text>',
      '<text fg={props.context.theme.text.muted}>{process.env.NED_CLI_VERSION || "Ned"}</text>',
      'home/footer.tsx version text',
    ),

  'packages/tui/src/app.tsx': (src) => {
    let out = replaceAllExact(
      src,
      'setTerminalTitle(renderer, "OpenCode")',
      'setTerminalTitle(renderer, "Ned")',
      2,
      'app.tsx OpenCode title',
    );
    out = replaceExact(
      out,
      'setTerminalTitle(renderer, `OC | ${title.length > 40 ? title.slice(0, 37) + "…" : title}`)',
      'setTerminalTitle(renderer, `Ned | ${title.length > 40 ? title.slice(0, 37) + "…" : title}`)',
      'app.tsx session title',
    );
    out = replaceExact(
      out,
      'setTerminalTitle(renderer, `OC | ${route.data.name}`)',
      'setTerminalTitle(renderer, `Ned | ${route.data.name}`)',
      'app.tsx plugin title',
    );
    return out;
  },

  'packages/tui/src/mini/runtime.lifecycle.ts': (src) => {
    let out = replaceExact(
      src,
      'if (!title || isFallbackTitle(title)) return setTerminalTitle(renderer, "OpenCode")',
      'if (!title || isFallbackTitle(title)) return setTerminalTitle(renderer, "Ned")',
      'mini/runtime.lifecycle.ts fallback title',
    );
    out = replaceExact(
      out,
      'setTerminalTitle(renderer, `OC | ${title.length > 40 ? title.slice(0, 37) + "…" : title}`)',
      'setTerminalTitle(renderer, `Ned | ${title.length > 40 ? title.slice(0, 37) + "…" : title}`)',
      'mini/runtime.lifecycle.ts session title',
    );
    return out;
  },

  'packages/tui/src/mini/splash.ts': (src) => {
    let out = replaceExact(
      src,
      'const mark = input.mono ? ["[O]"] : go.right.slice(1)',
      'const mark = input.mono ? ["[N]"] : go.right.slice(1)',
      'mini/splash.ts mark',
    );
    out = replaceExact(
      out,
      'const command = `opencode mini -s ${meta.session_id}`',
      'const command = `ned -s ${meta.session_id}`',
      'mini/splash.ts continue command',
    );
    out = replaceExact(
      out,
      'let layout = { label: Locale.takeWidth("oc mini", input.width), version: "", path: "", metadata: "" }',
      'let layout = { label: Locale.takeWidth("ned", input.width), version: "", path: "", metadata: "" }',
      'mini/splash.ts fallback label',
    );
    out = replaceExact(
      out,
      '{ label: `${input.mono ? "[O]" : "▪"} oc mini` },',
      '{ label: `${input.mono ? "[N]" : "▪"} ned` },',
      'mini/splash.ts stage label',
    );
    return out;
  },

  'packages/tui/src/component/error-component.tsx': (src) => {
    let out = replaceExact(
      src,
      'OpenCode crashed',
      'Ned CLI crashed',
      'error-component.tsx headline',
    );
    out = replaceExact(
      out,
      '<text fg={colors.muted}>OpenCode {app.version}</text>',
      '<text fg={colors.muted}>{process.env.NED_CLI_VERSION || "Ned"}</text>',
      'error-component.tsx footer version',
    );
    return out;
  },

  'packages/tui/src/component/dialog-debug.tsx': (src) =>
    replaceExact(
      src,
      '{ label: "Version", value: `${app.version} (${app.channel})` },',
      '{ label: "Version", value: process.env.NED_CLI_VERSION ? `${process.env.NED_CLI_VERSION} (engine ${app.version})` : `${app.version} (${app.channel})` },',
      'dialog-debug.tsx version',
    ),

  'packages/tui/src/util/presentation.ts': (src) => {
    let out = replaceExact(
      src,
      `  return logo.left.map((line, index) => {
    const left = draw(line, dim, "\\x1b[38;5;235m", "\\x1b[48;5;235m")
    const right = draw(logo.right[index] ?? "", reset, "\\x1b[38;5;238m", "\\x1b[48;5;238m")
    return \`\${pad}\${left} \${right}\`
  })`,
      `  return logo.right.map((line) => {
    const right = draw(line, reset, "\\x1b[38;5;238m", "\\x1b[48;5;238m")
    return \`\${pad}\${right}\`
  })`,
      'presentation.ts wordmark',
    );
    out = replaceExact(
      out,
      'Run ${reset}${bold}opencode${reset}',
      'Run ${reset}${bold}ned${reset}',
      'presentation.ts run hint',
    );
    out = replaceExact(
      out,
      'row("Continue", `opencode -s ${input.session.sessionID}`)',
      'row("Continue", `ned -s ${input.session.sessionID}`)',
      'presentation.ts continue hint',
    );
    return out;
  },

  'packages/tui/src/routes/session/permission.tsx': (src) =>
    replaceExact(
      src,
      '<text fg={theme.text.muted}>Tell OpenCode what to do differently</text>',
      '<text fg={theme.text.muted}>Tell Ned what to do differently</text>',
      'permission.tsx prompt text',
    ),

  'packages/tui/src/mini/footer.permission.tsx': (src) =>
    replaceAllExact(
      src,
      'Tell OpenCode what to do differently',
      'Tell Ned what to do differently',
      2,
      'mini/footer.permission.tsx prompt text',
    ),

  'packages/tui/src/mini/footer.prompt.tsx': (src) =>
    replaceExact(
      src,
      'description: "close OpenCode"',
      'description: "close Ned"',
      'mini/footer.prompt.tsx exit description',
    ),

  'packages/tui/src/attention.ts': (src) =>
    replaceExact(
      src,
      'const DEFAULT_TITLE = "OpenCode"',
      'const DEFAULT_TITLE = "Ned"',
      'attention.ts default title',
    ),
};

export async function patchOpenCodeCliTui(sourceRoot) {
  const changes = [];
  for (const [relativePath, expectedSha] of Object.entries(PINNED_OPENCODE_TUI_FILES)) {
    const fullPath = path.join(sourceRoot, relativePath);
    const raw = (await readFile(fullPath, 'utf8')).replace(/\r\n/g, '\n');
    const actualSha = sha256(raw);
    if (actualSha !== expectedSha) {
      throw new Error(`Pinned OpenCode TUI source mismatch for ${relativePath}: expected ${expectedSha}, got ${actualSha}`);
    }
    const patched = PATCHERS[relativePath](raw);
    if (patched === raw) {
      throw new Error(`No changes applied to ${relativePath}`);
    }
    await writeFile(fullPath, patched, 'utf8');
    changes.push({
      file: relativePath,
      originalSha256: actualSha,
      sha256: sha256(patched),
    });
  }
  return {
    schemaVersion: 1,
    upstreamVersion: '2.4.4',
    changes,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const targetDir = process.argv[2];
  if (!targetDir) {
    console.error('Usage: node scripts/patch-ned-cli-tui.mjs <opencode-source-dir>');
    process.exit(2);
  }
  const result = await patchOpenCodeCliTui(path.resolve(targetDir));
  console.log(JSON.stringify(result, null, 2));
}
