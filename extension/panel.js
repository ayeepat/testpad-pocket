(() => {
  // A restored tab may receive both the manifest script and onInstalled injection.
  // One isolated-world controller per document prevents duplicate panels and paid requests.
  if (globalThis.__testPadPocketActive) return;
  globalThis.__testPadPocketActive = true;
  let unlocked = false;         // wait for the worker to confirm a valid session
  let hidden = true;            // the user's independent hide/show preference
  let stateRequest = 0;
  let reveal = false;           // eye: answer opens only when clicked; every new answer starts folded
  let shownKey = '';            // question signature the output belongs to
  let job = null;               // {key, port, timer}
  let view = 0;                 // with two providers: 0 = the first answer, 1 = the other one
  // signature -> {answer, work, note, error, by, ms, twin}
  // twin (two providers): {by, pending} until the slower one settles, then {by, ms, answer, work, error, same, lit}
  const results = new Map();
  const life = new AbortController();

  const EYE = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';

  const host = document.createElement('div');
  const shadow = host.attachShadow({mode: 'closed'});
  // Keep the action and origin unmistakable on every page.
  shadow.innerHTML = `<style>
:host{all:initial;position:fixed!important;z-index:2147483000!important;display:block}
.card{box-sizing:border-box;width:max-content;max-width:var(--w,360px);background:#fff;border-radius:8px;box-shadow:0 1px 3px #0000001f;font:13px/1.35 -apple-system,"YS Text","Segoe UI",Arial,sans-serif;color:#1f1f1f;text-align:left;overflow:hidden}
header{display:flex;align-items:center;gap:6px;padding:5px 7px 4px 9px;position:relative}
.lbl{font-size:12px;font-weight:600;color:#183547;margin-right:4px}
.card{display:flex;flex-direction:column}
.card.br{flex-direction:column-reverse}.card.br header{justify-content:flex-end}.card.br output{padding:8px 10px 0}
button{all:unset;cursor:pointer;color:#125a51;font-size:12px;line-height:14px;padding:0 3px;border-radius:3px;position:relative}
button:hover{color:#555;background:#f2f2f2}
button.eye{display:flex;align-items:center;height:18px;padding:0 4px}
button.go{font-size:12px;font-weight:600;padding:7px 9px;background:#006856;color:white;border-radius:7px}
button:focus-visible{outline:2px solid #066}button:disabled{cursor:default;opacity:.3;background:none!important;color:#9a9a9a!important}
button.eye.dot::after{content:"";position:absolute;top:0;right:1px;width:5px;height:5px;border-radius:50%;background:#5fae7a}
button.eye.err::after{background:#d07a7a}
output{display:block;overflow:auto;max-height:var(--h,34vh);padding:0 10px 8px}
output:empty,output[hidden]{display:none}
.a{font-weight:600;white-space:pre-wrap}.w{white-space:pre-wrap;color:#444;margin-top:3px;font-size:12px}.n{color:#8a6a2a;margin-top:3px;font-size:11px}.e{color:#a33;white-space:pre-wrap;font-size:12px}
.sw{display:flex;gap:2px;margin:0 0 3px -3px;font-size:10px}
.sw button{font-size:10px;color:#b0b0b0}
.sw button.on{color:#555}
.sw button.wait{cursor:default;opacity:.45;background:none!important}
.sw i{font-style:normal;margin-left:3px;font-weight:600}
.sw .ok{color:#5fae7a}.sw .no{color:#d07a7a}.sw .na{color:#c9a25a}
.sw button.lit{animation:lit 1.6s ease-out}
@keyframes lit{0%,30%{background:#e7f2ea;color:#333}100%{background:none}}
</style><div class="card"><header><span class="lbl">TestPad Pocket</span><button class="eye" type="button" title="Показать или свернуть ответ" aria-label="Показать или свернуть ответ"></button><button class="go" type="button" title="Отправить условие и рисунки ИИ">Решить с ИИ</button></header><output></output></div>`;
  const $ = s => shadow.querySelector(s);
  const card = $('.card'), eye = $('.eye'), go = $('.go'), output = $('output');

  function line(cls, text) { const d = document.createElement('div'); d.className = cls; d.textContent = text; return d; }

  const secs = ms => ms == null ? '' : (ms / 1000).toFixed(1).replace('.', ',') + ' с';

  // Two providers: a tiny switch over the answer. The first one to answer is on the left and shown
  // by default; the other stays faded until it answers, then lights up with ✓ (same answer),
  // ✗ (a different one) or ! (it failed).
  function tabs(r) {
    const t = r.twin, row = document.createElement('div');
    row.className = 'sw';
    const tab = (i, text, title) => {
      const b = document.createElement('button');
      b.type = 'button'; b.dataset.v = i; b.textContent = text; b.title = title;
      b.className = 't' + i + (view === i ? ' on' : '');
      return row.appendChild(b);
    };
    tab(0, r.by, `Ответил первым · ${secs(r.ms)}`);
    const b = tab(1, t.by, t.pending ? 'Ещё думает…' : `${t.error ? 'Ошибка' : 'Ответил'} · ${secs(t.ms)}`);
    if (t.pending) { b.classList.add('wait'); b.append('…'); return row; }
    const [cls, mark, why] = t.error ? ['na', '!', 'ошибка'] : t.same === true ? ['ok', '✓', 'ответы совпали']
      : t.same === false ? ['no', '✗', 'ответы разные'] : ['na', '?', 'не сравнить'];
    const i = document.createElement('i');
    i.className = cls; i.textContent = mark; b.append(i);
    b.title += ' · ' + why;
    if (t.lit) { b.classList.add('lit'); t.lit = false; } // lights up once, the first time it is seen
    return row;
  }

  function render() {
    go.disabled = !!job && job.key === shownKey;   // "?" fades and can't be pressed while sent
    const r = results.get(shownKey);
    go.textContent = go.disabled ? 'ИИ решает…' : 'Решить с ИИ';
    eye.innerHTML = EYE;   // same icon either way, so nothing shifts
    eye.classList.toggle('dot', !!r);                // green = answer ready, red = error
    eye.classList.toggle('err', !!r?.error);
    output.hidden = !reveal;
    output.replaceChildren();
    if (!r || !reveal) return;
    if (r.twin) output.append(tabs(r));
    const s = r.twin && view === 1 ? r.twin : r;
    if (s.error) return output.append(line('e', s.error));
    if (s.answer) output.append(line('a', 'Ответ: ' + s.answer));
    if (s.work) output.append(line('w', s.work));
    if (s === r && r.note) output.append(line('n', r.note));
    if (s !== r) output.append(line('n', 'Не вписан — для сверки.'));
  }

  function place() {
    if (!chrome.runtime?.id) return teardown();
    const root = unlocked && !hidden && otp.current();
    if (!root) { if (host.isConnected) host.remove(); return; }
    if (root !== lastRoot || dirty) {
      lastRoot = root; dirty = false;
      const key = otp.read(root).key;
      if (key !== shownKey) { shownKey = key; reveal = false; view = 0; render(); }
    }
    if (!host.isConnected) document.documentElement.append(host);
    const s = host.style;
    s.setProperty('right', '12px', 'important');
    s.setProperty('bottom', '12px', 'important');
    card.classList.add('br');
    card.style.setProperty('--w', 'min(380px,94vw)');
  }

  function finish(key, value) {
    results.set(key, value);
    if (key === shownKey) { reveal = false; view = 0; }   // never pop open by itself
    if (job?.key === key) { clearTimeout(job.timer); job = null; }
    render();
  }

  // The slower provider's answer: attach it to the first one, unless that was replaced meanwhile.
  // The view is left as it is, open or folded; only the switch lights up.
  function twin(key, entry, value) {
    if (results.get(key) !== entry || !entry.twin?.pending) return;
    entry.twin = {...value, by: entry.twin.by, lit: true};
    if (key === shownKey) render();
  }

  async function solve() {
    if (!unlocked) return;
    const root = otp.current();
    if (!root) return;
    if (hidden) {
      await syncPanel(false);
      return; // first shortcut restores the panel; require a new, visible action to send
    }
    if (!host.isConnected) return;
    const snap = otp.read(root);
    if (job) { if (job.key === snap.key) return; job.port?.disconnect(); clearTimeout(job.timer); job = null; }
    const me = job = {key: snap.key, port: null,
      timer: setTimeout(() => { if (job === me) { me.port?.disconnect(); finish(snap.key, {error: 'Нет ответа. Нажмите «Решить с ИИ» ещё раз.'}); } }, 100000)};
    results.delete(snap.key);
    render();
    const {images, skipped} = await otp.pictures(snap.visual);
    if (job !== me) return;
    let port, entry = null;
    try { port = me.port = chrome.runtime.connect({name: 'solve'}); }
    catch { return finish(snap.key, {error: 'Расширение обновилось — обновите страницу (F5).'}); }
    port.onMessage.addListener(msg => {
      if (msg.twin) { port.disconnect(); const {result, ...t} = msg.twin; return twin(snap.key, entry, {...t, ...result}); }
      if (job !== me) return;
      if (!msg.rival) port.disconnect();   // with two providers, stay open for the slower one
      if (msg.error) return finish(snap.key, {error: msg.error});
      const r = msg.result;
      const notes = [];
      const fresh = msg.autofill && root.isConnected ? otp.read(root) : null;
      if (msg.autofill !== true) notes.push('Автозаполнение отключено.');
      else if (!hidden && host.isConnected && fresh?.key === snap.key) {
        const {filled, total} = otp.fill(fresh, r.values);
        if (total && filled < total) notes.push(filled ? `Заполнено ${filled} из ${total} — остальное вручную.` : 'Внесите ответ вручную.');
      } else notes.push('Задание изменилось или панель закрыта. Ответ не внесён.');
      if (skipped) notes.push(`Не удалось прочитать рисунков: ${skipped}.`);
      entry = {answer: r.answer, work: r.work, note: notes.join(' '), by: msg.by, ms: msg.ms,
        twin: msg.rival ? {by: msg.rival, pending: true} : null};
      finish(snap.key, entry);
    });
    port.onDisconnect.addListener(() => {
      if (job === me) finish(snap.key, {error: 'Соединение прервано. Нажмите ещё раз.'});
      else if (entry) twin(snap.key, entry, {error: 'Не дождались ответа.'});
    });
    port.postMessage({solve: {question: snap.question, fields: snap.fields, images}});
  }

  const last = {};
  function once(name, fn, source='browser') {
    // The command and keydown for one shortcut can arrive far apart on a busy PC.
    const now = performance.now(), prev = last[name];
    if (prev && prev.source !== source && now - prev.time < 2000) {
      delete last[name]; // matched pair; don't suppress the next deliberate press
      return;
    }
    if (prev && now - prev.time < 250) return;
    last[name] = {time:now, source};
    fn();
  }
  function resetSession() {
    stateRequest++;
    unlocked = false;
    host.remove();
    if (job) {
      clearTimeout(job.timer);
      job.port?.disconnect();
      job = null;
    }
    results.clear();
    shownKey = '';
    reveal = false;
    dirty = true;
    render();
  }

  async function syncPanel(nextHidden) {
    const request = ++stateRequest;
    const state = await chrome.runtime.sendMessage({panel: true, hidden: nextHidden}).catch(() => null);
    if (request !== stateRequest) return; // a newer sign-in or sign-out superseded this reply
    if (!state?.unlocked) return resetSession();
    if (!unlocked) chrome.runtime.sendMessage({warm: true}).catch(() => {});
    unlocked = true;
    hidden = state.hidden;
    place();
  }

  const toggle = () => syncPanel(!hidden);
  const onCommand = msg => {
    if (msg.refreshPanel) {
      if (msg.sessionChanged) resetSession();
      syncPanel();
      return;
    }
    if (!unlocked) return;
    if (msg.command === 'toggle-panel') once('toggle', toggle);
    if (msg.command === 'solve') once('solve', solve);
  };

  chrome.runtime.onMessage.addListener(onCommand);
  syncPanel();
  // A tab restored from the back/forward cache may have missed a sign-out.
  addEventListener('pagehide', e => { if (e.persisted) resetSession(); }, {signal: life.signal});
  addEventListener('pageshow', e => { if (e.persisted) syncPanel(); }, {signal: life.signal});
  // Fallback when the browser shortcut is taken or unassigned on this PC.
  addEventListener('keydown', e => {
    if (!unlocked || !e.isTrusted || e.repeat || !e.ctrlKey || !e.shiftKey || e.altKey || e.metaKey) return;
    if (!chrome.runtime?.id) return teardown();
    if (e.code === 'Digit8') { e.preventDefault(); e.stopPropagation(); once('toggle', toggle, 'page'); }
    if (e.code === 'Digit9') { e.preventDefault(); e.stopPropagation(); once('solve', solve, 'page'); }
  }, {capture: true, signal: life.signal});
  go.addEventListener('click', e => { if (e.isTrusted) solve(); });
  eye.addEventListener('click', e => { if (e.isTrusted) { reveal = !reveal; view = 0; render(); } }); // opens on the first answer
  output.addEventListener('click', e => {
    const b = e.isTrusted && e.target.closest?.('.sw button');
    if (!b || b.classList.contains('wait') || view === +b.dataset.v) return;
    view = +b.dataset.v; render();
  });

  let scheduled = false;
  const schedule = () => { if (!scheduled) { scheduled = true; requestAnimationFrame(() => { scheduled = false; place(); }); } };
  let lastRoot = null, dirty = true;
  const observer = new MutationObserver(records => {
    let relevant = false;
    for (const r of records) {
      if (r.target === host) continue;
      relevant = true;
      const el = r.target.nodeType === 1 ? r.target : r.target.parentElement;
      if (el?.closest('.otp-item-view-question')) dirty = true;   // ads changing don't count
    }
    if (relevant) schedule();
  });
  observer.observe(document.documentElement, {subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'class', 'src', 'style']});
  addEventListener('scroll', schedule, {passive: true, capture: true, signal: life.signal});
  addEventListener('resize', schedule, {signal: life.signal});
  const watchdog = setInterval(() => { if (!chrome.runtime?.id) teardown(); }, 2000);

  // After the extension updates itself, this copy loses its connection; the new copy takes over.
  function teardown() {
    delete globalThis.__testPadPocketActive;
    life.abort(); observer.disconnect(); clearInterval(watchdog);
    if (job) clearTimeout(job.timer);
    host.remove();
  }
})();
