import {runtime,validateManifest,versionOK} from './files.mjs';
export const names = {chrome:'Google Chrome',yandex:'Яндекс Браузер',corporate:'Яндекс Браузер для организаций',chromium:'Chromium',edge:'Microsoft Edge',other:'Другой браузер'};
export const systems = {windows:'Windows',linux:'Linux',red7:'РЕД ОС 7.3',red8:'РЕД ОС 8',alt:'Альт',astra:'Astra Linux',ubuntu:'Ubuntu',debian:'Debian',fedora:'Fedora',mac:'macOS',other:'Другая система'};
export const assets = {zip:'TestPad.zip', crx:'TestPad.crx', exe:'TestPad-Setup.exe'};
export const isLinux = id => Object.hasOwn(systems,id) && !['windows','mac','other'].includes(id);
export const isYa = id => ['yandex','corporate'].includes(id);
export function detect(ua = '', hints = {}, touch = 0) {
  const mobile = !!hints.mobile || /Android|iPhone|iPad|Mobile|Windows Phone/i.test(ua) || (/Macintosh/.test(ua) && touch>1);
  const os = /Windows/i.test(ua) ? 'windows' : /CrOS/.test(ua) ? 'other' :
    /Linux/i.test(ua) ? 'linux' : /Macintosh|Mac OS X/.test(ua) ? 'mac' : 'other';
  const nt = /Windows NT ([\d.]+)/.exec(ua)?.[1];
  const brands = hints.brands || [];
  const engine = +(brands.find(b=>b.brand==='Chromium')?.version?.split('.')[0] ||
    /(?:Chrome|Chromium)\/(\d+)/.exec(ua)?.[1] || 0);
  const browser = (/YaBrowser\//.test(ua) || brands.some(b=>/Yandex|YaBrowser/.test(b.brand))) ? 'yandex'
    : /Edg\//.test(ua) || brands.some(b=>b.brand==='Microsoft Edge') ? 'edge'
    : /OPR\/|Vivaldi\/|SamsungBrowser\/|Firefox\/|UCBrowser\/|Brave\//.test(ua) ? 'other'
    : /Chromium\//.test(ua) || (brands.some(b=>b.brand==='Chromium') && !brands.some(b=>b.brand==='Google Chrome')) ? 'chromium'
    : /\bChrome\//.test(ua) ? 'chrome' : 'other';
  const version = (isYa(browser) ? /YaBrowser\/([\d.]+)/ : browser==='edge' ? /Edg\/([\d.]+)/ : /(?:Chrome|Chromium)\/([\d.]+)/).exec(ua)?.[1];
  const arch = hints.architecture==='arm' || /arm64|aarch64/i.test(ua) ? 'arm' :
    hints.architecture==='x86' && hints.bitness ? (hints.bitness==='64' || hints.wow64 ? 'x64' : 'x86') :
    /Win64|x64|x86_64|WOW64/i.test(ua) ? 'x64' : 'unknown';
  return {os, browser, engine, version, arch, mobile, legacy: !!nt && parseFloat(nt)<10};
}
export function override(d,os,browser,arch) {
  return {...d,os,browser,arch,version:browser===d.browser ? d.version : null};
}
export function blocked(env) {
  if (env.mobile) return 'Для установки откройте эту страницу на компьютере.';
  if (env.legacy) return 'Нужна Windows 10 или 11. На другом компьютере откройте эту страницу заново.';
  if (env.engine && env.engine<116) return 'Нужен Chromium 116 или новее. Обновите браузер и вернитесь сюда.';
  if (!Object.hasOwn(names,env.browser) || env.browser==='other') return 'Откройте страницу в Chrome, Яндекс Браузере, Edge или Chromium.';
  if (!Object.hasOwn(systems,env.os) || env.os==='other') return 'Установка доступна на Windows, Linux и macOS. Проверьте выбранную систему.';
  return '';
}
export function methods(env, release, picker) {
  if (blocked(env) || !release) return [];
  const list=[];
  if (release.crx && (isYa(env.browser) || (env.browser==='chrome' && isLinux(env.os)))) list.push('crx');
  if (release.exe && env.os==='windows' && env.browser==='chrome' && env.arch==='x64') list.push('exe');
  if (picker && release.bundle) list.push('folder');
  if (release.zip) list.push('zip');
  return list;
}
export function manager(browser,method) {
  return isYa(browser) ? (method==='crx' ? 'browser://tune' : 'browser://extensions') :
    browser==='edge' ? 'edge://extensions' : 'chrome://extensions';
}
const digest = a => a && /^[a-f0-9]{64}$/.test(a.sha256) && Number.isSafeInteger(a.size) && a.size>0 && a.size<=180*1024*1024;
const bad = () => {throw Error('Не удалось проверить файлы. Обновите страницу и повторите.');};
export function parseRelease(data, local=false) {
  if (!data || !versionOK(data.version) || (data.channel !== 'stable' && !(local && data.channel==='preview')) ||
    !digest(data.zip) || (data.crx && (!digest(data.crx) || !/^[a-p]{32}$/.test(data.crx.id))) ||
    (data.exe && !digest(data.exe)) || (data.bundle && (!digest(data.bundle) || data.bundle.size>8*1024*1024))) bad();
  return data;
}
export function assetURL(release,method) {
  if (!Object.hasOwn(assets,method) || !release[method] || !versionOK(release.version)) bad();
  const base = release.channel==='preview' ? './assets/' :
    'https://github.com/ayeepat/testpad-pocket/releases/download/v'+release.version+'/';
  return base+assets[method];
}
export async function checkBytes(bytes,expected) {
  if (bytes.byteLength!==expected.size) bad();
  const sum = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  if (Array.from(sum,n=>n.toString(16).padStart(2,'0')).join('')!==expected.sha256) bad();
}
export async function verifyFolder(bytes,release) {
  await checkBytes(bytes,release.bundle);
  const contents=JSON.parse(new TextDecoder().decode(bytes));
  if (Object.keys(contents).length!==runtime.length) bad();
  const files = new Map();
  for (const name of runtime) {
    if (typeof contents[name]!=='string' || !contents[name]) bad();
    files.set(name,Uint8Array.from(atob(contents[name]), c=>c.charCodeAt(0)));
  }
  const m=JSON.parse(new TextDecoder().decode(files.get('manifest.json')));
  validateManifest(m);
  if (m.version!==release.version) bad();
  return files;
}
export async function prepareFolder(folder,files) {
  // Never merge into an existing tree, and write manifest last so partial output isn't loadable.
  for await (const _ of folder.keys()) throw Error('Папка не пуста. Создайте отдельную пустую папку TestPad Pocket и выберите её.');
  if (files.size!==runtime.length || runtime.some(name=>!files.has(name))) bad();
  const extension = await folder.getDirectoryHandle('extension',{create:true});
  for (const path of [...runtime.slice(1),'manifest.json']) {
    const parent = path==='manifest.json' ? folder : extension;
    const name = path.split('/').pop();
    for await (const key of parent.keys()) if (key===name) bad();
    const file=await parent.getFileHandle(name,{create:true});
    const stream=await file.createWritable({keepExistingData:false});
    try { await stream.write(files.get(path)); await stream.close(); }
    catch(e) { await stream.abort().catch(()=>{}); throw e; }
    const verified = new Uint8Array(await (await file.getFile()).arrayBuffer());
    const src=files.get(path);
    if (verified.length!==src.length || verified.some((v,i)=>v!==src[i])) bad();
  }
}
