// Offline HWP/HWPX worker backed by pinned kordoc (MIT) with pure-ZIP XML fallback for HWPX.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';

const reqFile = process.argv[2];
if (!reqFile) throw new Error('Missing request file');
const config = JSON.parse(await readFile(reqFile, 'utf8'));

async function loadKordoc() {
  if (!config.nodeDir) return undefined;
  const candidates = [
    path.join(config.nodeDir, 'node_modules/kordoc/dist/index.js'),
    path.join(config.nodeDir, 'kordoc/dist/index.js'),
  ];
  for (const entry of candidates) {
    try {
      return await import(pathToFileURL(entry).href);
    } catch {}
  }
  return undefined;
}

function toBuffer(val) {
  if (Buffer.isBuffer(val)) return val;
  if (val instanceof ArrayBuffer) return Buffer.from(new Uint8Array(val));
  if (ArrayBuffer.isView(val)) return Buffer.from(val.buffer, val.byteOffset, val.byteLength);
  return Buffer.from(val);
}

function extractHwpxTextFallback(filePath) {
  const py = `
import json, os, re, sys, zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

MAX_TOTAL = 64 * 1024 * 1024
target = Path(sys.argv[1]).resolve(strict=True)
allowed_read = [target.parent, Path(sys.base_prefix).resolve(), Path(sys.prefix).resolve()]

def _inside(file, roots):
    if isinstance(file, int) or file == os.devnull:
        return True
    try:
        p = Path(os.fsdecode(file)).resolve()
        return any(p == r or r in p.parents for r in roots)
    except Exception:
        return False

def _audit(event, args):
    if event == 'open':
        file, mode, flags = args
        writing = (isinstance(mode, str) and any(c in mode for c in 'wax+')) or (
            isinstance(flags, int) and bool(flags & (os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND))
        )
        if writing or not _inside(file, allowed_read):
            raise PermissionError('HWPX fallback read-only boundary blocked access')
    elif event in ('os.remove', 'os.rmdir', 'os.mkdir', 'os.rename', 'os.link', 'os.symlink'):
        raise PermissionError('HWPX fallback filesystem mutation blocked')
    elif event in ('socket.connect', 'socket.connect_ex', 'socket.getaddrinfo', 'socket.gethostbyname', 'socket.sendto'):
        raise PermissionError('Network disabled for offline HWPX fallback')
    elif event in ('os.system', 'os.exec', 'os.fork', 'pty.spawn', 'subprocess.Popen', 'os.posix_spawn'):
        raise PermissionError('Subprocess disabled for offline HWPX fallback')

sys.addaudithook(_audit)

def _read_bounded(z, info, budget):
    if info.file_size > MAX_TOTAL:
        raise ValueError('HWPX ZIP entry exceeds 64 MiB uncompressed limit')
    chunks = []
    with z.open(info, 'r') as f:
        while True:
            chunk = f.read(65536)
            if not chunk:
                break
            budget[0] += len(chunk)
            if budget[0] > MAX_TOTAL:
                raise ValueError('HWPX ZIP total uncompressed bytes exceed 64 MiB limit')
            chunks.append(chunk)
    return b''.join(chunks)

with zipfile.ZipFile(str(target)) as z:
    sections = sorted((info for info in z.infolist() if re.match(r'^Contents/section\\d+\\.xml$', info.filename)), key=lambda i: i.filename)
    paras = []
    total = 0
    budget = [0]
    for info in sections:
        root = ET.fromstring(_read_bounded(z, info, budget))
        for elem in root.iter():
            if elem.tag.endswith('}p') or elem.tag == 'p':
                texts = [t.text for t in elem.iter() if (t.tag.endswith('}t') or t.tag == 't') and t.text]
                if texts:
                    joined = ''.join(texts)
                    paras.append(joined)
                    total += len(joined) + 2
                    if total >= 120000:
                        break
        if total >= 120000:
            break
    print(json.dumps({'markdown': '\\n\\n'.join(paras)[:120000], 'sections': len(sections)}, ensure_ascii=False))
`;
  const out = execFileSync(config.python || 'python3', ['-I', '-c', py, filePath], { encoding: 'utf8' });
  return JSON.parse(out);
}

function writeHwpxFallback(reqPath) {
  const py = `
import json, os, sys, zipfile
from pathlib import Path

MAX_TOTAL = 64 * 1024 * 1024
req_file = Path(sys.argv[1]).resolve(strict=True)
work = req_file.parent
req = json.loads(req_file.read_text(encoding='utf-8'))
tpl = req.get('template')
out = Path(req['output']).resolve()
spec = req.get('spec') or {}
allowed_read = [work, out.parent, Path(sys.base_prefix).resolve(), Path(sys.prefix).resolve()]
if tpl:
    allowed_read.append(Path(tpl).resolve().parent)

def _inside(file, roots):
    if isinstance(file, int) or file == os.devnull:
        return True
    try:
        p = Path(os.fsdecode(file)).resolve()
        return any(p == r or r in p.parents for r in roots)
    except Exception:
        return False

def _audit(event, args):
    if event == 'open':
        file, mode, flags = args
        writing = (isinstance(mode, str) and any(c in mode for c in 'wax+')) or (
            isinstance(flags, int) and bool(flags & (os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND))
        )
        if not _inside(file, [work] if writing else allowed_read):
            raise PermissionError('HWPX fallback file access outside work directory blocked')
    elif event in ('os.remove', 'os.rmdir', 'os.mkdir', 'os.rename', 'os.link', 'os.symlink'):
        if not _inside(args[0], [work]):
            raise PermissionError('HWPX fallback filesystem mutation outside work blocked')
    elif event in ('socket.connect', 'socket.connect_ex', 'socket.getaddrinfo', 'socket.gethostbyname', 'socket.sendto'):
        raise PermissionError('Network disabled for offline HWPX fallback')
    elif event in ('os.system', 'os.exec', 'os.fork', 'pty.spawn', 'subprocess.Popen', 'os.posix_spawn'):
        raise PermissionError('Subprocess disabled for offline HWPX fallback')

sys.addaudithook(_audit)

def _read_bounded(z, info, budget):
    if info.file_size > MAX_TOTAL:
        raise ValueError('HWPX template ZIP entry exceeds 64 MiB uncompressed limit')
    chunks = []
    with z.open(info, 'r') as f:
        while True:
            chunk = f.read(65536)
            if not chunk:
                break
            budget[0] += len(chunk)
            if budget[0] > MAX_TOTAL:
                raise ValueError('HWPX template ZIP total uncompressed bytes exceed 64 MiB limit')
            chunks.append(chunk)
    return b''.join(chunks)

out.parent.mkdir(parents=True, exist_ok=True)
if tpl:
    replacements = spec.get('replacements') or {}
    budget = [0]
    with zipfile.ZipFile(tpl, 'r') as zin, zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as zout:
        for item in zin.infolist():
            data = _read_bounded(zin, item, budget)
            if item.filename.startswith('Contents/section') and item.filename.endswith('.xml'):
                text = data.decode('utf-8', errors='replace')
                for k, v in replacements.items():
                    esc = str(v).replace('&','&amp;').replace('<','&lt;').replace('>','&gt;')
                    text = text.replace('{{' + str(k) + '}}', esc)
                data = text.encode('utf-8')
            zout.writestr(item, data)
    print(json.dumps({'status': 'ok', 'engine': 'hwpx-template-fallback', 'bytes': out.stat().st_size}))
else:
    lines = []
    if spec.get('title'): lines.append(str(spec['title']))
    if spec.get('markdown'):
        lines.extend([l.lstrip('# ').strip() for l in str(spec['markdown']).splitlines() if l.strip()])
    for p in spec.get('paragraphs') or []:
        lines.append(str(p))
    esc = lambda s: s.replace('&','&amp;').replace('<','&lt;').replace('>','&gt;')
    p_xml = ''.join(f'<hp:p><hp:run><hp:t>{esc(line)}</hp:t></hp:run></hp:p>' for line in (lines or ['']))
    section_xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><hs:sec xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section">' + p_xml + '</hs:sec>'
    content_hpf = '<?xml version="1.0" encoding="UTF-8"?><opf:package xmlns:opf="http://www.idpf.org/2007/opf/"><opf:manifest><opf:item id="section0" href="Contents/section0.xml" media-type="application/xml"/></opf:manifest></opf:package>'
    version_xml = '<?xml version="1.0" encoding="UTF-8"?><hv:HCFVersion xmlns:hv="http://www.hancom.co.kr/hwpml/2011/version" major="5" minor="0"/>'
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as zout:
        zout.writestr('mimetype', 'application/hwp+zip', compress_type=zipfile.ZIP_STORED)
        zout.writestr('version.xml', version_xml)
        zout.writestr('Contents/content.hpf', content_hpf)
        zout.writestr('Contents/section0.xml', section_xml)
    print(json.dumps({'status': 'ok', 'engine': 'hwpx-minimal-fallback', 'bytes': out.stat().st_size}))
`;
  const out = execFileSync(config.python || 'python3', ['-I', '-c', py, reqPath], { encoding: 'utf8' });
  return JSON.parse(out);
}

async function emitResult(payload) {
  const json = JSON.stringify(payload);
  if (config.resultFile) {
    await writeFile(config.resultFile, json, 'utf8');
  } else {
    console.log(json);
  }
}

const kordoc = await loadKordoc();

if (config.action === 'read') {
  const inputPath = config.input;
  if (kordoc && typeof kordoc.parse === 'function') {
    const buf = await readFile(inputPath);
    const res = await kordoc.parse(buf, { ocr: false });
    const markdown = typeof res === 'string' ? res : res?.markdown ?? res?.text ?? JSON.stringify(res);
    await emitResult({ status: 'ok', engine: 'kordoc', format: res?.format, markdown: String(markdown).slice(0, 120000) });
  } else if (inputPath.toLowerCase().endsWith('.hwpx')) {
    const res = extractHwpxTextFallback(inputPath);
    await emitResult({ status: 'ok', engine: 'hwpx-xml-fallback', markdown: res.markdown.slice(0, 120000), sections: res.sections });
  } else {
    throw new Error('바이너리 .hwp 읽기를 위한 kordoc 런타임이 준비되지 않았습니다.');
  }
} else if (config.action === 'write') {
  const { template, output, spec } = config;
  await mkdir(path.dirname(output), { recursive: true });
  if (kordoc && !template && typeof kordoc.markdownToHwpx === 'function') {
    const md = spec.markdown || [spec.title ? `# ${spec.title}` : '', ...(spec.paragraphs || [])].filter(Boolean).join('\n\n');
    const ab = await kordoc.markdownToHwpx(md, { title: spec.title });
    const buf = toBuffer(ab);
    await writeFile(output, buf);
    await emitResult({ status: 'ok', format: 'hwpx', engine: 'kordoc', bytes: buf.length });
  } else if (kordoc && template && typeof kordoc.fillHwpx === 'function' && spec.fields && !spec.replacements) {
    const tplBuf = await readFile(template);
    const ab = tplBuf.buffer.slice(tplBuf.byteOffset, tplBuf.byteOffset + tplBuf.byteLength);
    const res = await kordoc.fillHwpx(ab, spec.fields);
    const buf = toBuffer(res.buffer);
    await writeFile(output, buf);
    await emitResult({ status: 'ok', format: 'hwpx', engine: 'kordoc-fill', bytes: buf.length, filled: res.filled?.length ?? 0, unmatched: res.unmatched ?? [] });
  } else {
    const res = writeHwpxFallback(reqFile);
    await emitResult({ ...res, format: 'hwpx' });
  }
} else {
  throw new Error('Unsupported kordoc action: ' + config.action);
}
