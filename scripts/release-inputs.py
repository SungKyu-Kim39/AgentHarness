"""Build machine only: restore immutable inputs, never regenerate pins from the network."""
import hashlib
import json
from pathlib import Path
import sys
import urllib.request

ROOT = Path(__file__).resolve().parent.parent

def fetch(url, target, expected, size=None):
    target.parent.mkdir(parents=True, exist_ok=True)
    if not target.exists() or target.stat().st_size < 512 and target.read_bytes().startswith(b'version https://git-lfs.github.com/spec/v1'):
        part = target.with_suffix(target.suffix + '.part')
        with urllib.request.urlopen(url, timeout=180) as response, part.open('wb') as output:
            while chunk := response.read(1024 * 1024):
                output.write(chunk)
        part.replace(target)
    h = hashlib.sha256()
    with target.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            h.update(chunk)
    if h.hexdigest() != expected or size is not None and target.stat().st_size != size:
        raise RuntimeError('Release input integrity mismatch: ' + target.name)
    print('Verified input:', target.name, target.stat().st_size)

if __name__ == '__main__':
    astryx_only = '--astryx-only' in sys.argv[1:]
    astryx = json.loads((ROOT / 'astryx-offline-lock.json').read_text())['archive']
    fetch(astryx['url'], ROOT / 'downloads/astryx' / astryx['name'], astryx['sha256'], astryx['bytes'])
    if astryx_only:
        sys.exit(0)
    baseline = json.loads((ROOT / 'scripts/ned-bootstrap-lock.json').read_text())
    fetch(baseline['url'], ROOT / '.cache/ned/bootstrap/installer.exe', baseline['sha256'], baseline['bytes'])
    lock = json.loads((ROOT / 'openviking-upgrade-lock.json').read_text())
    for item in [*lock['packages'], lock['source']]:
        fetch(item['url'], ROOT / f'.cache/openviking/upgrade-{lock["version"]}' / item['filename'], item['sha256'])
    electron = json.loads((ROOT / 'electron-runtime-lock.json').read_text())
    fetch(electron['artifact']['url'], ROOT / '.cache/ned/electron' / electron['artifact']['file'], electron['artifact']['sha256'], electron['artifact']['bytes'])
    desktop = json.loads((ROOT / 'desktop-runtime-lock.json').read_text())
    opencode_win = next(p for p in desktop['packages'] if p['name'] == '@opencode/cli-windows-x64-baseline')
    fetch(opencode_win['url'], ROOT / '.cache/ned/opencode' / f"cli-windows-x64-baseline-{opencode_win['version']}.tgz", opencode_win['sha256'])
    agent_desktop = json.loads((ROOT / 'agent-desktop-lock.json').read_text())
    for item in agent_desktop['artifacts']:
        if item.get('platform') in (None, 'windows-x64'):
            fetch(item['url'], ROOT / '.cache/agent-desktop' / item['file'], item['sha256'])
    pkg_version = json.loads((ROOT / 'package.json').read_text())['version']
    minor = int(pkg_version.split('.')[1])
    if minor < 6:
        zed = json.loads((ROOT / 'ned-runtime-lock.json').read_text())
        zed_linux = next(a for a in zed['artifacts'] if a['file'] == 'zed-linux-x86_64.tar.gz')
        fetch(zed_linux['url'], ROOT / '.cache/ned/archives' / zed_linux['file'], zed_linux['sha256'], zed_linux['bytes'])
