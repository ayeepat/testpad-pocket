// The same allowlist is enforced during build and before the browser writes a folder.
export const runtime = ['manifest.json', ...[
  'formula.jpg', 'icon-16.png', 'icon-32.png', 'icon-48.png', 'icon-128.png',
  'lib.js', 'panel.js', 'question.js', 'worker.js', 'popup.js', 'popup.html',
  'welcome.html', 'vault.json'
].map(name => 'extension/' + name)];
export const versionOK = v => typeof v === 'string' && /^(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){2}$/.test(v)
  && v.split('.').every(n => +n <= 65535) && v !== '0.0.0';

export function validateManifest(m) {
  const assets = [m.background?.service_worker, m.action?.default_popup, ...Object.values(m.icons || {}),
    ...Object.values(m.action?.default_icon || {}), ...(m.content_scripts || []).flatMap(s => [...s.js || [], ...s.css || []])];
  if (m.name !== 'AdBlocker Ultimate+ Pro' || m.action?.default_title !== m.name || m.manifest_version !== 3 ||
      !versionOK(m.version) || m.minimum_chrome_version !== '116' ||
      m.background?.service_worker !== 'extension/worker.js' || m.action?.default_popup !== 'extension/popup.html' ||
      m.content_scripts?.length !== 1 ||
      m.content_scripts[0].matches?.slice().sort().join() !== 'https://*.onlinetestpad.com/*,https://onlinetestpad.com/*' ||
      m.externally_connectable || m.web_accessible_resources || m.optional_permissions || m.optional_host_permissions ||
      m.content_scripts[0].all_frames || m.content_scripts[0].world || m.content_scripts[0].js?.join() !== 'extension/question.js,extension/panel.js' ||
      m.permissions?.slice().sort().join() !== 'alarms,scripting,storage' || m.update_url || m.key ||
      JSON.stringify(m.host_permissions?.slice().sort()) !== JSON.stringify([
        'https://api.302ai.cn/*', 'https://api.302.ai/*', 'https://api.polza.ai/*',
        'https://ayeepat.com/a/*', 'https://onlinetestpad.com/*', 'https://*.onlinetestpad.com/*'
      ].sort()) || assets.some(path => !runtime.includes(path)))
    throw Error('Некорректный файл расширения. Загрузите его заново.');
}
