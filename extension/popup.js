import {provider, modelFor} from './lib.js';

const $ = id => document.getElementById(id);
const msg = (text, ok = false) => { $('msg').textContent = text; $('msg').className = ok ? 'ok' : ''; };

function pretty(shortcut) {
  if (!shortcut) return '<small>не назначено</small>';
  const parts = shortcut.includes('+') ? shortcut.split('+') : [...shortcut]; // Mac reports "⌃⇧8"
  return parts.map(k => `<kbd>${k.replace('MacCtrl', 'Control')}</kbd>`).join(' ');
}

// Chrome can close a message port without a reply, or leave it open while a worker starts.
async function request(message, timeout = 5000) {
  let timer;
  try {
    return await Promise.race([
      chrome.runtime.sendMessage(message),
      new Promise(resolve => { timer = setTimeout(() => resolve(null), timeout); }),
    ]);
  } catch { return null; }
  finally { clearTimeout(timer); }
}

async function showShortcuts() {
  try {
    const commands = await chrome.commands.getAll();
    const key = name => commands.find(c => c.name === name)?.shortcut;
    $('k-solve').innerHTML = pretty(key('solve'));
    $('k-toggle').innerHTML = pretty(key('toggle-panel'));
    $('shortcuts').hidden = false;
  } catch { /* Optional on Chromium variants. */ }
}

const unavailable = 'Расширение не отвечает. Повторите попытку или обновите расширение в меню браузера.';

async function refresh() {
  $('go').disabled = true;
  const keys = await request({account: true});
  $('go').disabled = false;
  const {unlocked, remembered, needsPassword, model, effort, raceOff} = keys || {};
  $('title').className = unlocked === true ? 'on' : '';
  $('unlock').hidden = unlocked === true;
  $('ready').hidden = unlocked !== true;
  $('cancel-refresh').hidden = true;
  if (unlocked !== true) {
    $('state').textContent = unlocked === false ? 'Заблокировано' : 'TestPad Pocket';
    if (unlocked !== false) msg(unavailable);
    $('pass').focus();
    return;
  }
  $('pass').value = '';
  $('state').textContent = remembered ? 'Готово' : 'Готово до закрытия браузера';
  $('refresh-account').hidden = !needsPassword;
  $('remember').checked = remembered;
  const prov = provider(keys.provider);
  // The account's own model (if it has one) is what an empty field means.
  const own = modelFor(keys.provider, {prefs: keys.prefs});
  // An account with a second key: both providers answer every question, unless turned off here.
  $('race-row').hidden = $('race-help').hidden = !keys.raceProvider;
  if (keys.raceProvider) {
    const other = modelFor(keys.raceProvider, {prefs: keys.prefs, main: false});
    $('race-label').textContent = `Сразу два: ${prov.name} и ${provider(keys.raceProvider).name}`;
    $('race-models').textContent = `${provider(keys.raceProvider).name}: ${other.model}`;
    $('race').checked = !raceOff;
  }
  $('model-label').textContent = 'Модель ' + prov.name;
  $('model').placeholder = own.model;
  $('model').value = model && model !== own.model ? model : '';
  $('effort').value = effort || own.effort;
  $('autofill').checked = keys.autofill === true;
  $('autofill').onchange = async () => {
    if (!keys.autofillKey) return;
    const box = $('autofill');
    box.disabled = true;
    try {
      await chrome.storage.local.set({[keys.autofillKey]: box.checked});
      msg('Сохранено.', true);
    } catch {
      box.checked = !box.checked;
      msg('Не удалось сохранить настройку.');
    } finally { box.disabled = false; }
  };
  showRoute();
}

$('refresh-account').addEventListener('click', () => {
  $('ready').hidden = true;
  $('unlock').hidden = $('cancel-refresh').hidden = false;
  msg('Введите пароль аккаунта, чтобы загрузить его настройки.');
  $('pass').focus();
});

$('cancel-refresh').addEventListener('click', () => {
  $('pass').value = '';
  msg('');
  refresh();
});

$('unlock').addEventListener('submit', async e => {
  e.preventDefault();
  if ($('go').disabled) return;
  $('go').disabled = $('cancel-refresh').disabled = true;
  msg('Проверяю…', true);
  // The worker does the work, so closing this popup mid-way is harmless.
  const res = await request({unlock: {password: $('pass').value, remember: $('remember').checked}}, 60000);
  $('go').disabled = $('cancel-refresh').disabled = false;
  if (!res?.ok) return msg(res?.error || unavailable);
  $('pass').value = '';
  msg('Открыто. Окно можно закрыть.', true);
  refresh();
});

$('lock').addEventListener('click', async () => {
  $('lock').disabled = true;
  const res = await request({lock: true});
  $('lock').disabled = false;
  if (!res?.ok) return msg('Не удалось подтвердить выход. Повторите попытку.');
  msg('Ключ удалён с этого компьютера.', true);
  refresh();
});

async function saveSetting(key, value) {
  try {
    if (value) await chrome.storage.local.set({[key]: value});
    else await chrome.storage.local.remove(key);
    msg('Сохранено.', true);
    if (key === 'raceOff') showRoute();
  } catch {
    msg('Не удалось сохранить настройку.');
    refresh();
  }
}
$('model').addEventListener('change', () => saveSetting('model', $('model').value.trim()));
$('race').addEventListener('change', () => saveSetting('raceOff', !$('race').checked));
$('effort').addEventListener('change', () => saveSetting('effort', $('effort').value));

async function showRoute(fresh = false) {
  $('route').textContent = fresh ? 'проверяю…' : '…';
  const r = await request({route: {fresh}}, 15000);
  $('route').textContent = !r ? '—' : !r.host ? 'нет связи ни с одним' :
    new URL(r.host).host + (r.ms != null ? ` · ${(r.ms / 1000).toFixed(1).replace('.', ',')} с` : '') +
    (r.also ? ' + ' + new URL(r.also).host : '');
}
$('reroute').addEventListener('click', e => { e.preventDefault(); showRoute(true); });

msg('');
refresh();
showShortcuts();

// Also check for a manually replaced folder.
request({checkUpdate: true}, 10000).then(info => {
  if (!info || info.reloading) return;

  $('ver').textContent = info.updatedTo ? `Обновлено до ${info.updatedTo}.`
    : info.latest ? `Есть версия ${info.latest}. Инструкция: ayeepat.com/a.`
    : 'Версия ' + info.current;
});
