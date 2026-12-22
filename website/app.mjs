import {assets,names,systems,detect,override,blocked,isYa,methods,manager,parseRelease,assetURL,verifyFolder,prepareFolder} from './logic.mjs';
const $ = id => document.getElementById(id);
let env,auto,release,active,pending=false;
const picker = window.isSecureContext && typeof window.showDirectoryPicker==='function';
const local = ['localhost','127.0.0.1','[::1]'].includes(location.hostname);
const size = a => (a.size/1048576).toLocaleString('ru',{maximumFractionDigits:2})+' МБ';
const svg = name => {
  const s = document.createElementNS('http://www.w3.org/2000/svg','svg');
  const u = document.createElementNS(s.namespaceURI,'use');
  s.setAttribute('aria-hidden','true');
  u.setAttribute('href','#'+name); s.append(u); return s;
};
async function load(path) {
  const res = await fetch(path,{cache:'no-cache',signal:AbortSignal.timeout(15000)});
  if (!res.ok) throw Error('Сервер временно недоступен. Попробуйте ещё раз.');
  return res;
}
function step(icon,text,addr) {
  const item=document.createElement('li');
  item.append(svg(icon),text);
  if (addr) {
    const code=document.createElement('code'), button=document.createElement('button');
    code.textContent=addr;
    button.textContent='Скопировать адрес';
    button.onclick=async()=>{
      try { await navigator.clipboard.writeText(addr); button.textContent='Адрес скопирован'; }
      catch { const range=document.createRange(); range.selectNodeContents(code); getSelection().removeAllRanges(); getSelection().addRange(range);button.textContent='Скопируйте выделенный адрес вручную'; }
    };
    item.append(code,button);
  }
  $('steps').append(item);
}
function instructions(kind,folderName) {
  const addr=manager(env.browser,kind);
  $('steps').replaceChildren();
  $('next-title').textContent=kind==='folder' ? 'Папка готова. Добавьте расширение' : 'Когда файл скачается';
  if (kind==='exe') {
    step('down','Откройте TestPad-Setup.exe. Прочитайте описание и нажмите «Подготовить файлы».');
    step('window','Вставьте этот адрес в адресную строку Chrome и нажмите Enter.',addr);
    step('switch','Если разрешено, включите «Режим разработчика».');
    step('folder','Нажмите «Загрузить распакованное расширение» и выберите папку Extension из установщика. Путь можно скопировать в его окне.');
  } else {
    if (kind==='zip') step('folder','Извлеките всё из TestPad.zip в отдельную пустую папку TestPad. Проверьте в проводнике, что внутри есть manifest.json и popup.html.');
    step('window','Откройте новую вкладку. Вставьте адрес в адресную строку и нажмите Enter.',addr);
    if (kind==='crx') {
      step('folder','Перетащите скачанный файл TestPad.crx из папки загрузок в окно браузера.');
      step('check','Проверьте название и разрешения. Если браузер предложит установку, подтвердите её.');
    } else {
      step('switch','Если браузер разрешает локальную установку, включите «Режим разработчика».');
      step('folder','Нажмите «Загрузить распакованное расширение» и выберите '+(folderName ? 'папку «'+folderName+'». Не удаляйте её.' : 'папку TestPad, даже если в окне выбора не видны файлы. Сохраните папку после установки.'));
    }
  }
  step('check','В меню расширений откройте AdBlocker Ultimate+ Pro с красным значком. Введите пароль TestPad Pocket.');
  $('next').hidden=false;
  $('again').textContent=kind==='folder' ? 'Подготовить другую папку' : 'Скачать повторно';
  $('next-title').focus({preventScroll:true});
  $('next').scrollIntoView({block:'nearest'});
}
async function act(kind) {
  active=kind; $('error').textContent='';
  if (kind!=='folder') {
    const link=document.createElement('a');
    link.href=assetURL(release,kind);
    link.download=assets[kind];
    link.rel='noopener noreferrer'; link.target='_blank';
    document.body.append(link); link.click(); link.remove();
    instructions(kind);
    return;
  }
  $('next').hidden=true;
  $('edit').disabled=true; $('manual').hidden=true; $('edit').setAttribute('aria-expanded','false');
  const buttons=$('choice').querySelectorAll('button');
  buttons.forEach(b=>b.disabled=true);
  $('summary').textContent='Выберите отдельную пустую папку. После проверки запишем в неё файлы расширения.';
  try {
    const folder=await showDirectoryPicker({mode:'readwrite'});
    $('summary').textContent='Проверяем и сохраняем файлы…';
    const bytes=await (await load('./files-'+release.version+'.json')).arrayBuffer();
    const files=await verifyFolder(bytes,release);
    await prepareFolder(folder,files);
    instructions('folder',folder.name);
  } catch(e) {
    $('error').textContent = e.name==='AbortError' ? 'Выбор отменён. Можно повторить или скачать ZIP.' :
      e.name==='NotAllowedError' || e.name==='SecurityError' ? 'Нет разрешения на запись. Выберите другую пустую папку или скачайте ZIP.' :
      e.message.startsWith('Папка не пуста.') ? e.message : 'Не удалось подготовить папку. Не подключайте её. Проверьте сеть и свободное место, выберите новую пустую папку или скачайте ZIP.';
    $('others').open=true;
  } finally {
    buttons.forEach(b=>b.disabled=false); $('edit').disabled=false;
    $('summary').textContent='';
  }
}
function label(k) {
  return {exe:'Скачать установщик Windows',crx:isYa(env.browser)?'Скачать для Яндекс Браузера':'Скачать расширение Chrome',
    folder:'Подготовить папку без архива',zip:'Скачать ZIP'}[k];
}
function render() {
  $('platform').textContent=env.mobile ? 'Мобильное устройство' : systems[env.os]+' · '+names[env.browser];
  $('platform').title=[env.version,env.engine?'Chromium '+env.engine:'',env.arch!=='unknown'?env.arch:''].filter(Boolean).join(' · ');
  $('choice').hidden=$('manual').hidden=$('next').hidden=true;
  $('edit').setAttribute('aria-expanded','false');
  $('error').textContent='';
  $('summary').textContent=blocked(env)||(pending?'Установка пока недоступна. Дождитесь публикации проверенной версии.':!release?'Загрузка сейчас недоступна. Проверьте соединение и обновите страницу.':'');
  const [first,...more]=methods(env,release,picker);
  if (!first) return;
  $('choice').hidden=false;
  $('primary').replaceChildren(svg(first==='folder'?'folder':'down'),label(first));
  $('primary').onclick=()=>act(first);
  $('file').textContent='Версия '+release.version+' · '+(first==='folder'?'Пустая папка · ':'')+size(release[first==='folder'?'bundle':first]);
  $('notice').textContent=(first==='crx' ? '' : 'Локальная установка в режиме разработчика. ')+
    (isYa(env.browser) ? 'Дополнение может отключиться при перезапуске. Учитывайте правила вашей организации.' :
      first==='folder' ? 'Выберите отдельную пустую папку.' : first==='exe'?'Для Windows x64. Подтвердите добавление в браузере.':'');
  $('others').hidden=more.length===0;
  $('others').open=false;
  $('alternatives').replaceChildren();
  for (const k of more) {
    const b=document.createElement('button');
    b.append(svg(k==='folder'?'folder':'down'),label(k)+(k==='folder'?' · пустая папка':' · '+size(release[k])));
    b.onclick=()=>act(k);
    $('alternatives').append(b);
  }
}
for (const [id,options] of [['os',systems],['browser',names]]) {
  for (const [value,name] of Object.entries(options)) $(id).add(new Option(name,value));
}
$('edit').disabled=true;
$('edit').onclick=()=>{
  for (const id of ['os','browser','arch']) $(id).value=env[id];
  $('os').onchange(); $('manual').hidden=!$('manual').hidden;
  $('edit').setAttribute('aria-expanded',String(!$('manual').hidden));
};
$('os').onchange=()=> $('machine').hidden=$('os').value!=='windows';
$('manual').onsubmit=e=>{e.preventDefault();env=override(auto,$('os').value,$('browser').value,$('arch').value);render();};
$('auto').onclick=()=>{env=auto;render();};
$('again').onclick=()=>act(active);
$('restricted').onclick=()=>{$('restriction').hidden=false;};
if (location.hash==='#help') $('help').open=true;
async function init() {
  const h=navigator.userAgentData;
  const metadata=load('./release.json').then(r=>r.json()).then(d=>{pending=d?.channel==='pending'; return pending?null:parseRelease(d,local);}).catch(()=>null);
  const hints=await h?.getHighEntropyValues?.(['architecture','bitness','wow64']).catch(()=>null);
  env=auto=detect(navigator.userAgent,hints||h||{},navigator.maxTouchPoints);
  release=await metadata;
  $('edit').disabled=false;render();
}
init();
