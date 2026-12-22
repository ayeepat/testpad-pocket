import {readFileSync, writeFileSync, mkdirSync, lstatSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {signCrx} from './crx.mjs';
import {runtime,validateManifest} from '../website/files.mjs';

export const hash = b => createHash('sha256').update(b).digest('hex');
export const info = b => ({sha256:hash(b),size:b.length});
export const fileInfo = p => info(readFileSync(p));
const allowed = (object, keys) => object && Object.keys(object).every(key => keys.includes(key));
const canonical = v => typeof v === 'string' && Buffer.from(v,'base64').toString('base64') === v;
const encrypted = e => canonical(e?.data) && canonical(e.iv)
  && Buffer.from(e.data,'base64').length > 16 && Buffer.from(e.iv,'base64').length === 12
  && ['302','polza'].includes(e.provider || '302');
export function publicVault(data) {
  const entries = Array.isArray(data) ? data : [data];
  if (!entries.length) throw Error('Empty vault');
  return entries.map(entry => {
    if (!allowed(entry,['v','provider','kdf','iterations','salt','iv','data','name','prefs','race']) ||
        entry.v !== 1 || entry.kdf !== 'PBKDF2-SHA256' || (!Number.isSafeInteger(entry.iterations) || entry.iterations < 600000) || !canonical(entry.salt) ||
        Buffer.from(entry.salt,'base64').length !== 16 || !encrypted(entry) ||
        (entry.race && (!allowed(entry.race,['provider','iv','data']) || !encrypted(entry.race))) ||
        (entry.prefs && (!allowed(entry.prefs,['302','polza','autofill']) ||
          Object.entries(entry.prefs).some(([id,p]) => id === 'autofill' ? typeof p !== 'boolean' : !allowed(p,['model','effort']) ||
            !/^[\w.\-:/]{1,100}$/.test(p.model || '') || (p.effort && !/^[a-z]{1,12}$/.test(p.effort))))))
      throw Error('Unexpected vault schema; refusing to distribute');
    const {name, ...anonymous} = entry;
    return anonymous;
  });
}

// Use Python's standard ZIP implementation; fixed timestamps keep Windows and Linux identical.
export function zip(files) {
  const env = {...process.env};
  delete env.CRX_PRIVATE_KEY;
  return execFileSync(process.platform === 'win32' ? 'python':'python3', ['-I','-c', [
    'import sys,base64,json,zipfile,io',
    'b=io.BytesIO()',
    'with zipfile.ZipFile(b,"w") as z:',
    ' for name,data in json.load(sys.stdin).items():',
    '  f=zipfile.ZipInfo(name); f.create_system=3; f.external_attr=0o100644<<16',
    '  z.writestr(f,base64.b64decode(data))',
    'sys.stdout.buffer.write(b.getvalue())'
  ].join('\n')], {env, input: JSON.stringify(Object.fromEntries(Object.entries(files).map(([k,v])=>[k,v.toString('base64')]))),maxBuffer:16<<20});
}

export function payload() {
  if (!lstatSync('extension').isDirectory()) throw Error('Expected an extension folder');
  const files = Object.fromEntries(runtime.map(name => {
    const path = 'extension/'+name;
    if (!lstatSync(path).isFile()) throw Error('Expected runtime file: '+path);
    let data = readFileSync(path);
    if (!data.length || data.length > 4<<20) throw Error('Invalid size: '+path);
    if (name === 'vault.json') data = Buffer.from(JSON.stringify(publicVault(JSON.parse(data))));
    if (/\.(js|json|html)$/.test(path) && /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-|pza_)[\w-]{20,}|github_pat_|ghp_[A-Za-z0-9]{20,}/.test(data.toString()))
      throw Error('Possible credential in '+path);
    return [name,data];
  }));
  const manifest = JSON.parse(files['manifest.json']);
  validateManifest(manifest);
  // Loading a GitHub source archive from its root must resolve the same files as loading extension/.
  const expectedRoot = JSON.parse(files['manifest.json'], (_,value) =>
    runtime.includes(value) ? 'extension/'+value : value);
  if (!lstatSync('manifest.json').isFile() || !isDeepStrictEqual(expectedRoot, JSON.parse(readFileSync('manifest.json'))))
    throw Error('Keep manifest.json and extension/manifest.json in sync, with extension/ paths only at the root');
  return {files,manifest};
}

export function build(dir='dist') {
  const {files,manifest} = payload();
  const {version} = manifest;
  if (process.env.RELEASE_TAG && process.env.RELEASE_TAG !== 'v'+version) throw Error('Tag must equal v'+version);
  mkdirSync(dir,{recursive:true});
  const archive = zip(files);
  const checks = Object.fromEntries(runtime.map(k=>[k,info(files[k])]));
  if (process.env.RELEASE_TAG && process.env.APPROVED_VAULT_SHA256 !== checks['vault.json'].sha256)
    throw Error('An owner must review the encrypted public vault and authorize its SHA-256 before release');
  let signed = null;
  if (process.env.CRX_EXTENSION_ID && !process.env.CRX_PRIVATE_KEY)
    throw Error('Missing signing key for the configured extension ID');
  if (process.env.CRX_PRIVATE_KEY) {
    if (!process.env.CRX_EXTENSION_ID) throw Error('Configure CRX_EXTENSION_ID before signing');
    const packed = {...files, 'manifest.json':Buffer.from(JSON.stringify({...manifest,update_url:'https://ayeepat.com/a/updates.xml'}))};
    const {file,id} = signCrx(zip(packed),process.env.CRX_PRIVATE_KEY,process.env.CRX_EXTENSION_ID);
    writeFileSync(dir+'/TestPad.crx',file);
    signed = {id,...info(file)};
  }
  writeFileSync(dir+'/TestPad.zip',archive);
  const integrity={version,archive:info(archive),files:checks,signed};
  writeFileSync(dir+'/integrity.json',JSON.stringify(integrity,null,2)+'\n');
  console.log('TestPad Pocket '+version+' · '+runtime.length+' files · ZIP '+archive.length+' bytes · CRX3 '+(signed?.id||'not configured'));
  return integrity;
}
if (resolve(process.argv[1] || '.') === fileURLToPath(import.meta.url)) build();
