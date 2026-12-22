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
            assert '/' not in name, 'extracting the ZIP must not create a nested folder'
            assert '\\' not in name and '..' not in name and ':' not in name
            data = z.read(name)
            assert hashlib.sha256(data).hexdigest() == info['sha256']
        z.extractall(folder)
    assert (folder / 'manifest.json').is_file()
    ctx = p.chromium.launch_persistent_context(str(Path(tmp)/'profile'),channel='chromium',headless=True,
        offline=True,args=[f'--disable-extensions-except={folder}',f'--load-extension={folder}'])
    worker = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')
    assert worker.evaluate('chrome.runtime.getManifest().version') == index['version']
    assert worker.evaluate('chrome.runtime.getManifest().name') == 'AdBlocker Ultimate+ Pro'
    assert worker.evaluate('chrome.action.getTitle({})') == 'AdBlocker Ultimate+ Pro'
    base = worker.evaluate("chrome.runtime.getURL('')")
    assert worker.url == base+'worker.js'
    assert worker.evaluate('chrome.runtime.getManifest().action.default_popup') == 'popup.html'
    for _ in range(100):
        if any(t.url == base+'welcome.html' for t in ctx.pages): break
        ctx.pages[0].wait_for_timeout(100)
    welcome = [t for t in ctx.pages if t.url == base+'welcome.html']
    assert len(welcome)==1 and 'TestPad Pocket установлен' in welcome[0].inner_text('h1')
    assert 'AdBlocker Ultimate+ Pro' in welcome[0].inner_text('main')
    # Check the browser-sized toolbar popup itself, including clipping at the bottom.
    welcome[0].bring_to_front()
    worker.evaluate('chrome.action.openPopup()')
    welcome[0].wait_for_function("""() => {
        const [view] = chrome.extension.getViews({type: 'popup'});
        const field = view?.document.querySelector('#pass');
        const button = view?.document.querySelector('#go:enabled');
        return field?.type === 'password' && !field.value && field.offsetWidth > 0 &&
            button?.offsetHeight > 0 && button.getBoundingClientRect().bottom <= view.innerHeight;
    }""", timeout=8000)
    welcome[0].evaluate("chrome.extension.getViews({type:'popup'})[0].close()")

    # A missing shortcut API or a failed worker must never leave just the title and help link.
    errors = []
    for setup, disconnected in [
        ('', False),
        ("chrome.commands.getAll = async () => { throw Error('unavailable') }", False),
        ('chrome.commands.getAll = () => new Promise(() => {})', False),
        ('chrome.runtime.sendMessage = async () => undefined', True),
        ("chrome.runtime.sendMessage = async () => { throw Error('offline') }", True),
        ('chrome.runtime.sendMessage = () => new Promise(() => {})', True),
    ]:
        popup = ctx.new_page()
        popup.on('pageerror', lambda e: errors.append(str(e)))
        popup.add_init_script(setup)
        popup.goto(base+'popup.html')
        popup.wait_for_selector('#pass:visible', timeout=2000)
        assert popup.get_attribute('#pass', 'type') == 'password'
        assert not popup.input_value('#pass') and not popup.is_visible('#ready')
        popup.wait_for_selector('#go:enabled', timeout=8000)
        if disconnected:
            assert 'не отвечает' in popup.text_content('#msg')
        else:
            assert popup.text_content('#state') == 'Заблокировано'
        popup.close()
    assert not errors, errors
    ctx.close()
print('PACKAGED ZIP OK: Cyrillic path, first install, login; no network or credentials')
