// Build an offline-metadata release site and an isolated localhost preview.
import {readFileSync,writeFileSync,copyFileSync,mkdirSync,existsSync,lstatSync,readdirSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';
import {fileInfo,hash,info,payload,zip} from './package.mjs';
import {verifyCrx} from './crx.mjs';
import {assets,parseRelease} from '../website/logic.mjs';

const {files,manifest}=payload();
const {version}=manifest;
const index=JSON.parse(readFileSync('dist/integrity.json'));
const archive=readFileSync('dist/TestPad.zip');
if (!archive.equals(zip(files)) || index.version!==version || index.archive.sha256!==hash(archive))
  throw Error('Source changed after packaging; rebuild first');
const exe='dist/windows/TestPad-Setup.exe';
const hasExe=existsSync(exe) && !process.argv.includes('--zip-only');
if (hasExe) {
  if (process.argv.includes('--require-exe') && !existsSync('dist/windows/source.sha256'))
    throw Error('Use tools/windows.mjs to bind the installer to this ZIP');
  if (!existsSync('dist/windows/source.sha256') ||
      readFileSync('dist/windows/source.sha256','utf8')!==index.archive.sha256+' '+fileInfo(exe).sha256)
    throw Error('Rebuild installer with tools/windows.mjs');
  copyFileSync(exe,'dist/'+assets.exe);
}
if (index.signed) {
  const crx=readFileSync('dist/TestPad.crx');
  if (hash(crx)!==index.signed.sha256) throw Error('CRX digest mismatch');
  verifyCrx(crx,zip({...files,'manifest.json':Buffer.from(JSON.stringify({...manifest,update_url:'https://ayeepat.com/a/updates.xml'}))}),index.signed.id);
}
if (process.argv.includes('--require-exe') && !hasExe) throw Error('Windows installer is missing');
const bundle=Buffer.from(JSON.stringify(Object.fromEntries(Object.entries(files).map(([n,b])=>[n,b.toString('base64')]))));
const release={channel:'stable',version,zip:info(archive),bundle:info(bundle),
  ...(hasExe?{exe:fileInfo(exe)}:{}),...(index.signed?{crx:index.signed}:{})};
parseRelease(release);
const json=value=>JSON.stringify(value,null,2)+'\n';
writeFileSync('dist/release.json',json(release));
const artifacts=Object.keys(assets).filter(k=>release[k]).map(k=>assets[k]);
if (index.signed) {
  const url='https://github.com/ayeepat/testpad-pocket/releases/download/v'+version+'/TestPad.crx';
  writeFileSync('dist/updates.xml','<?xml version="1.0" encoding="UTF-8"?>\n<gupdate xmlns="http://www.google.com/update2/response" protocol="2.0">\n  <app appid="'+index.signed.id+'"><updatecheck codebase="'+url+'" version="'+version+'"/></app>\n</gupdate>\n');
  artifacts.push('updates.xml');
}
artifacts.push('release.json','integrity.json');
writeFileSync('dist/SHA256SUMS',artifacts.map(n=>fileInfo('dist/'+n).sha256+'  '+n+'\n').join(''));
writeFileSync('dist/asset-names.txt',[...artifacts,'SHA256SUMS'].join('\n')+'\n');

function emit(dir,preview=false,ready=true) {
  mkdirSync(dir+'/a',{recursive:true});
  for (const f of ['index.html','a/index.html','style.css','app.mjs','logic.mjs','files.mjs']) copyFileSync('website/'+f,dir+'/'+f);
  copyFileSync('extension/icon-128.png',dir+'/icon.png');
  if (!ready) {
    writeFileSync(dir+'/release.json',json({channel:'pending'}));
    return;
  }
  writeFileSync(dir+'/files-'+version+'.json',bundle);
  if (index.signed) copyFileSync('dist/updates.xml',dir+'/updates.xml');
  if (preview) {
    mkdirSync(dir+'/assets',{recursive:true});
    for (const name of artifacts) copyFileSync('dist/'+name,dir+'/assets/'+name);
  }
  writeFileSync(dir+'/release.json',json({...release,channel:preview?'preview':'stable'}));
}
emit('dist/site/a');
emit('dist/preview/a',true);
if (process.argv.includes('--portfolio')) {
  const parent=resolve(process.argv[process.argv.indexOf('--portfolio')+1]);
  const repo=execFileSync('git',['-C',parent,'remote','get-url','origin'],{encoding:'utf8'}).trim();
  if (!/^(?:https:\/\/github\.com\/|git@github\.com:)ayeepat\/ayeepat(?:\.git)?$/.test(repo) ||
      readFileSync(parent+'/CNAME','utf8').trim()!=='ayeepat.com') throw Error('Wrong site checkout or CNAME');
  const target=parent+'/a';
  const authorized=process.argv.includes('--public-release');
  if (authorized && (process.env.APPROVED_VAULT_SHA256!==hash(files['extension/vault.json']) ||
      process.env.RELEASE_TAG!=='v'+version || !hasExe))
    throw Error('Publishing requires the approved vault digest, exact tag and complete installer');
  // Only touch our own generated route. Do not follow a pre-existing link or replace an unrelated site.
  const check=(p,root=true)=>{
    for (const ent of readdirSync(p,{withFileTypes:true})) {
      if (ent.isSymbolicLink()) throw Error('Unexpected link under /a');
      if (ent.isDirectory() && root && ent.name==='a') check(p+'/a',false);
      else if (!ent.isFile() || !(root ? /^(?:index\.html|style\.css|icon\.png|app\.mjs|logic\.mjs|files\.mjs|release\.json|updates\.xml|files-[0-9.]+\.json)$/ : /^index\.html$/).test(ent.name))
        throw Error('Unrelated content under /a');
    }
  };
  if (existsSync(target)) {
    if (!lstatSync(target).isDirectory()) throw Error('Unsafe /a directory');
    check(target);
    if (readdirSync(target).length && !readFileSync(target+'/index.html','utf8').includes('TestPad Pocket · Установка расширения'))
      throw Error('Existing /a route not owned by TestPad Pocket');
    if (!authorized && readdirSync(target).some(n=>/^files-|^updates\.xml$/.test(n)))
      throw Error('Existing release in portfolio: protected from unpublished changes');
    if (existsSync(target+'/release.json') && JSON.parse(readFileSync(target+'/release.json')).channel!=='pending') {
      if (!authorized) throw Error('Refusing to replace a published release with a pending page');
      const prev=parseRelease(JSON.parse(readFileSync(target+'/release.json')));
      if (prev.version.localeCompare(version,'en',{numeric:true})>0 || (prev.crx && prev.crx.id!==release.crx?.id))
        throw Error('Refusing downgrade or changed signing identity');
    }
  }
  emit(target,false,authorized);
}
console.log('Site: dist/site/a · preview: dist/preview/a · version '+version);
