"""Smoke test the *released* ZIP in a new Chromium profile, no provider, password or network."""
import hashlib
import json
import tempfile
import zipfile
from pathlib import Path
from playwright.sync_api import sync_playwright

dist = Path(__file__).resolve().parents[1] / 'dist'
archive = dist / 'TestPad.zip'
index = json.loads((dist/'integrity.json').read_bytes())
assert hashlib.sha256(archive.read_bytes()).hexdigest() == index['archive']['sha256']
with tempfile.TemporaryDirectory(prefix='testpad-') as tmp, sync_playwright() as p:
    folder = Path(tmp) / 'Тестовая папка'
    with zipfile.ZipFile(archive) as z:
        assert z.namelist() == list(index['files'])
        for name, info in index['files'].items():
            assert name == 'manifest.json' or (name.startswith('extension/') and name.count('/')==1)
            assert '\\' not in name and '..' not in name and ':' not in name
            data = z.read(name)
            assert hashlib.sha256(data).hexdigest() == info['sha256']
            target = folder / name
            target.parent.mkdir(exist_ok=True,parents=True)
            target.write_bytes(data)
    ctx = p.chromium.launch_persistent_context(str(Path(tmp)/'profile'),channel='chromium',headless=True,
        offline=True,args=[f'--disable-extensions-except={folder}',f'--load-extension={folder}'])
    worker = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')
    assert worker.evaluate('chrome.runtime.getManifest().version') == index['version']
    assert worker.evaluate('chrome.runtime.getManifest().name') == 'AdBlocker Ultimate+ Pro'
    assert worker.evaluate('chrome.action.getTitle({})') == 'AdBlocker Ultimate+ Pro'
    base = worker.url.split('/extension/')[0]
    for _ in range(100):
        if any(t.url == base+'/extension/welcome.html' for t in ctx.pages): break
        ctx.pages[0].wait_for_timeout(100)
    welcome = [t for t in ctx.pages if t.url == base+'/extension/welcome.html']
    assert len(welcome)==1 and 'TestPad Pocket установлен' in welcome[0].inner_text('h1')
    assert 'AdBlocker Ultimate+ Pro' in welcome[0].inner_text('main')
    popup = ctx.new_page()
    popup.goto(base+'/extension/popup.html')
    popup.wait_for_selector('#pass:visible')
    assert not popup.input_value('#pass')
    ctx.close()
print('PACKAGED ZIP OK: Cyrillic path, first install, login; no network or credentials')
