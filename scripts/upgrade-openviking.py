"""Build-PC only: upgrade a verified Python bundle, with fixed offline inputs.

prepare downloads the reviewed artifacts; apply never uses the network. The old
installer and release metadata remain unchanged. Wheel ownership and Windows
dependency markers are checked before a new manifest is accepted.
"""
import argparse
import csv
import email
import hashlib
import io
import json
from pathlib import Path
import shutil
import urllib.request
import zipfile
from packaging.markers import default_environment
from packaging.requirements import Requirement
from packaging.utils import canonicalize_name

ROOT = Path(__file__).resolve().parent.parent
LOCK = ROOT / 'openviking-upgrade-lock.json'
BASE_MANIFEST = '6b62b83f14351ca5450e281410070b0f443e17f0d8a4756706f658ffba339ee7'
TARGET_VERSION = '0.5.7'

def cache_dir(version=TARGET_VERSION):
    return ROOT / f'.cache/openviking/upgrade-{version}'

def digest(value):
    return hashlib.sha256(value).hexdigest()

def save(file, data):
    file.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')

def fetch(item, cache):
    file = cache / item['filename']
    if not file.exists():
        with urllib.request.urlopen(item['url'], timeout=120) as response:
            file.write_bytes(response.read())
    if digest(file.read_bytes()) != item['sha256']:
        raise RuntimeError('Pinned upgrade artifact mismatch: ' + item['filename'])
    return file

def metadata(archive):
    name = next(n for n in archive.namelist() if n.endswith('.dist-info/METADATA'))
    return email.message_from_bytes(archive.read(name))

def prepare():
    lock = json.loads(LOCK.read_text())
    if lock['schemaVersion'] != 1 or lock['version'] != TARGET_VERSION or lock['baselineManifestSha256'] != BASE_MANIFEST:
        raise RuntimeError('Unreviewed upgrade lock')
    cache = cache_dir(lock['version'])
    cache.mkdir(parents=True, exist_ok=True)
    for item in [*lock['packages'], lock['source']]:
        fetch(item, cache)

def apply(target, record=False):
    lock = json.loads(LOCK.read_text())
    manifest = target / 'manifest.json'
    if lock['schemaVersion'] != 1 or lock['version'] != TARGET_VERSION or lock['baselineManifestSha256'] != BASE_MANIFEST:
        raise RuntimeError('Unreviewed upgrade lock')
    cache = cache_dir(lock['version'])
    before = json.loads(manifest.read_text())
    if digest(manifest.read_bytes()) != BASE_MANIFEST or before['version'] != '0.5.4':
        raise RuntimeError('Upgrade requires the exact verified unoptimized 0.5.4 baseline')
    for item in before['files']:
        if digest((target / item['path']).read_bytes()) != item['sha256']:
            raise RuntimeError('Baseline file changed: ' + item['path'])
    expected = {item['path'] for item in before['files']}
    actual = {p.relative_to(target).as_posix() for p in target.rglob('*') if p.is_file() and p != manifest and '__pycache__' not in p.parts}
    # The historical builder excluded these two nested manifest.json files.
    # They belong to OpenViking and are replaced by the pinned new wheel below.
    historical_extras = {'python/Lib/site-packages/openviking/system_assets/manifest.json',
                         'python/Lib/site-packages/openviking/web_studio/dist/manifest.json'}
    if expected - actual or actual - expected - historical_extras:
        raise RuntimeError('Baseline contains unexpected or missing files')
    site = target / 'python/Lib/site-packages'
    old_lock = json.loads((ROOT / 'python-runtime-lock.json').read_text())
    packages = {canonicalize_name(p['name']): p for p in old_lock['packages']}
    for item in lock['packages']:
        wheel = cache / item['filename']
        if digest(wheel.read_bytes()) != item['sha256']:
            raise RuntimeError('Offline upgrade wheel missing or corrupt: ' + item['filename'])
        with zipfile.ZipFile(wheel) as archive:
            meta = metadata(archive)
            if canonicalize_name(meta['Name']) != item['name'] or meta['Version'] != item['version']:
                raise RuntimeError('Wheel metadata mismatch')
            old_meta = []
            for file in site.glob('*.dist-info/METADATA'):
                m = email.message_from_bytes(file.read_bytes())
                if canonicalize_name(m['Name']) == item['name']:
                    old_meta.append(file.parent)
            if len(old_meta) > 1:
                raise RuntimeError('Ambiguous installed distribution: ' + item['name'])
            if len(old_meta) == 1:
                record_file = old_meta[0] / 'RECORD'
                for row in csv.reader(io.StringIO(record_file.read_text())):
                    rel = row[0]
                    # Entry-point scripts are not shipped/used by Ned. Never follow
                    # RECORD paths outside the reviewed site-packages directory.
                    if not rel or '..' in Path(rel).parts or Path(rel).is_absolute():
                        continue
                    file = site / rel
                    if file.is_file():
                        file.unlink()
                shutil.rmtree(old_meta[0])
            for entry in archive.infolist():
                name = entry.filename
                if entry.is_dir():
                    continue
                if not name.isascii() or '..' in Path(name).parts or Path(name).is_absolute() or '\\' in name:
                    raise RuntimeError('Unsafe or non-ASCII wheel member')
                if '.data/' in name:
                    _, section, *rest = Path(name).parts
                    if section not in ('purelib', 'platlib'):
                        continue
                    name = '/'.join(rest)
                file = site / name
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_bytes(archive.read(entry))
            packages[item['name']] = dict(name=meta['Name'], version=item['version'], url=item['url'], sha256=item['sha256'],
                                          license=meta.get('License-Expression') or meta.get('License') or 'See bundled license')
    # Evaluate the full installed dependency graph for the target Windows Python.
    environment = default_environment()
    environment.update(sys_platform='win32', platform_system='Windows', os_name='nt', platform_machine='AMD64', python_version='3.12', python_full_version='3.12.16')
    for file in site.glob('*.dist-info/METADATA'):
        meta = email.message_from_bytes(file.read_bytes())
        dist_name = canonicalize_name(meta['Name'])
        extras = ['', 'mcp'] if dist_name == 'graphifyy' else ['', 'asyncio'] if dist_name == 'sqlalchemy' else ['']
        for text in meta.get_all('Requires-Dist', []):
            req = Requirement(text)
            if req.marker and not any(req.marker.evaluate({**environment, 'extra': extra}) for extra in extras):
                continue
            dependency = packages.get(canonicalize_name(req.name))
            if dependency is None or dependency['version'] not in req.specifier:
                raise RuntimeError('Windows dependency closure failed: ' + meta['Name'] + ': ' + text)
    source = cache / lock['source']['filename']
    if digest(source.read_bytes()) != lock['source']['sha256']:
        raise RuntimeError('Corresponding source hash mismatch')
    previous = target / 'licenses/openviking-0.5.4-source.tar.gz'
    previous.unlink()
    shutil.copyfile(source, target / f'licenses/openviking-{lock["version"]}-source.tar.gz')
    for script in ['openviking-launch.py', 'analysis-worker.py', 'sidecar-supervisor.py']:
        source_script = ROOT / 'scripts' / script
        baseline = lock.get('supervisorBaseline') if script == 'sidecar-supervisor.py' else lock.get('launcherBaseline') if script == 'openviking-launch.py' else None
        if baseline:
            source_script = ROOT / baseline['file']
            if digest(source_script.read_bytes()) != baseline['sha256']:
                raise RuntimeError('Reviewed baseline preimage differs: ' + script)
        shutil.copyfile(source_script, target / script.replace('openviking-launch.py', 'launch.py'))
    updated = {**old_lock, 'openViking': {'version': lock['version'], 'source': lock['source']},
               'packages': sorted(packages.values(), key=lambda p: p['name'].lower())}
    save(target / 'licenses/packages.json', updated['packages'])
    files = [dict(path=p.relative_to(target).as_posix(), sha256=digest(p.read_bytes())) for p in sorted(target.rglob('*'))
             if p.is_file() and p != manifest and '__pycache__' not in p.parts]
    save(manifest, {**before, 'version': lock['version'], 'files': files})
    updated['manifestSha256'] = digest(manifest.read_bytes())
    if record:
        save(ROOT / 'python-runtime-lock.json', updated)
    elif updated['manifestSha256'] != old_lock['manifestSha256']:
        raise RuntimeError('Upgraded runtime differs from the reviewed target manifest')
    print(json.dumps(dict(version=lock['version'], packages=len(updated['packages']), files=len(files), manifestSha256=updated['manifestSha256'])))

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('mode', choices=['prepare', 'apply'])
    parser.add_argument('target', nargs='?', type=Path)
    parser.add_argument('--record', action='store_true')
    args = parser.parse_args()
    if args.mode == 'prepare':
        prepare()
    else:
        if args.target is None:
            parser.error('apply requires an isolated staging directory')
        apply(args.target.resolve(), args.record)
