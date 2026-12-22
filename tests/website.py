"""Offline preview: loopback only; validate clicks, download bytes, permissions, subpaths and viewports."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright
from hashlib import sha256
import functools, json, sys

root = Path(__file__).resolve().parents[1] / 'dist/preview'
release = json.loads((root / 'a/release.json').read_text())
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
server = ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(root)))
Thread(target=server.serve_forever,daemon=True).start()
url = f'http://127.0.0.1:{server.server_port}/a/'
sizes = [(1024,768),(1280,720),(1366,768),(1920,1080),(2560,1440),(375,812)]
with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page()
    errors=[]
    page.on('pageerror',lambda error: errors.append(str(error)))
    page.on('response',lambda r: errors.append(f'{r.url} {r.status}') if r.status>=400 else None)
    page.goto(url+'a')
    page.wait_for_url(url)
    page.wait_for_selector('#primary')
    print('Local alias:',page.url)
    for theme in ['light','dark']:
        page.emulate_media(color_scheme=theme)
        for w,h in sizes:
            page.set_viewport_size({'width':w,'height':h})
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
            rect=page.locator('#primary').bounding_box()
            assert rect['y']+rect['height'] < h, (w,h,rect)
            if len(sys.argv)>1 and (w in [1366,375]):
                page.screenshot(path=str(Path(sys.argv[1])/f'{theme}-{w}.png'))
        print(theme,'primary visible at',sizes)
    page.set_viewport_size({'width':1366,'height':768})
    def change(os,browser,arch=None):
        page.click('#edit'); page.select_option('#os',os);page.select_option('#browser',browser)
        if arch:page.select_option('#arch',arch)
        page.click('#manual button[type=submit]')
    change('windows','chrome','x64')
    def download(selector,kind):
        with page.expect_download(timeout=15000) as d:
            page.click(selector)
        assert sha256(d.value.path().read_bytes()).hexdigest()==release[kind]['sha256']
        assert page.is_visible('#next') and page.is_visible('#again')
        print('Verified download:', d.value.suggested_filename)
    if 'exe' in release:
        download('#primary','exe')
        assert page.locator('#steps code').text_content()=='chrome://extensions'
    change('red8','yandex')
    if 'crx' in release:
        download('#primary','crx')
        assert page.locator('#steps code').text_content()=='browser://tune'
    change('linux','chromium')
    if 'папку' in page.locator('#primary').text_content():
        page.evaluate("window.showDirectoryPicker = async () => { throw new DOMException('','AbortError') }; void 0")
        page.click('#primary')
        page.wait_for_selector('#error:has-text("отменён")')
        assert not page.is_visible('#next')
        page.evaluate("""window.showDirectoryPicker=async()=>({name:'Тест',async *keys(){yield 'other'}}); void 0""")
        page.click('#primary')
        page.wait_for_selector('#error:has-text("не пуста")')
        page.evaluate("""window.wrote=[];
        window.showDirectoryPicker=async()=>({
          name:'Папка для решения',async *keys(){},
          async getFileHandle(name){let data;return {
          async createWritable(){return {async write(b){data=b;wrote.push(name)},async close(){}}},
          async getFile(){return new Blob([data])}
        }} }); void 0""")
        page.click('#primary');page.wait_for_selector('#next:visible')
        assert page.evaluate("wrote.length===14 && wrote.every(name=>!name.includes('/')) && wrote.at(-1)==='manifest.json'")
        assert 'Папка для решения' in page.text_content('#steps')
        if not page.locator('#others').evaluate('(el)=>el.open'): page.click('#others summary')
        download('#alternatives button:has-text("ZIP")','zip')
    else: download('#primary','zip')
    assert 'manifest.json' in page.text_content('#steps') and 'папку TestPad' in page.text_content('#steps')
    change('windows','edge','x64')
    assert 'Windows' not in page.text_content('#primary')
    change('other','other')
    assert not page.is_visible('#primary') and page.is_visible('#summary')
    page.click('#help summary')
    assert not page.is_visible('#restriction')
    page.click('#restricted')
    assert page.is_visible('#restriction')
    page.route('**/release.json',lambda route:route.fulfill(json={'version':'broken'}))
    page.reload();page.wait_for_selector('#summary:has-text("недоступна")')
    assert not page.is_visible('#primary')
    page.route('**/release.json',lambda route:route.fulfill(json={'channel':'pending'}))
    page.reload();page.wait_for_selector('#summary:has-text("Дождитесь публикации")')
    assert not page.is_visible('#primary')
    assert not errors, errors
    print('PASS: overrides, fallback, integrity, admin evidence, error handling, no broken local links')
    browser.close()
server.shutdown()
