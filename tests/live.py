"""Read-only post-publication check: stable release metadata, HTTPS, both real paths, real asset bytes."""
import json, hashlib
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

expected = json.loads(Path('dist/release.json').read_text())
assert expected['channel'] == 'stable'
canonical = 'https://ayeepat.com/a/'
with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page()
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.on('response',lambda r:errors.append(r.url) if r.status>=400 else None)
    for address in [canonical.rstrip('/'),canonical+'a']:
        response=page.goto(address,wait_until='domcontentloaded')
        assert response.ok
        page.wait_for_url(canonical)
        page.wait_for_selector('#primary:visible')
        assert 'Версия '+expected['version'] in page.text_content('#file')
        assert page.evaluate("getComputedStyle(document.getElementById('primary')).display")!='none'
    assert page.request.get(canonical+'release.json').json()==expected
    for key, name in [('bundle','files-'+expected['version']+'.json'),('exe','TestPad-Setup.exe'),
                      ('crx','TestPad.crx'),('zip','TestPad.zip')]:
        if not expected.get(key): continue
        url = canonical+name if key=='bundle' else 'https://github.com/ayeepat/testpad-pocket/releases/download/v'+expected['version']+'/'+name
        response = page.request.get(url,timeout=120000)
        assert response.ok and urlsplit(response.url).scheme=='https', name
        assert hashlib.sha256(response.body()).hexdigest()==expected[key]['sha256'], name
    if 'crx' in expected:
        assert page.request.get(canonical+'updates.xml').body()==Path('dist/updates.xml').read_bytes()
    assert not errors,errors
    browser.close()
    print('HTTPS and release assets verified:',canonical,expected['version'])
