import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {detect,blocked,override,methods,manager,assetURL,parseRelease,verifyFolder,prepareFolder} from '../website/logic.mjs';
import {validateManifest,runtime} from '../website/files.mjs';
import {payload,info,zip,publicVault} from '../tools/package.mjs';
import {signCrx,verifyCrx} from '../tools/crx.mjs';

const {files,manifest}=payload();
const data=Buffer.from(JSON.stringify(Object.fromEntries(Object.entries(files).map(([n,b])=>[n,b.toString('base64')]))));
const digest=info(zip(files));
const r={channel:'stable',version:manifest.version,zip:digest,exe:digest,bundle:info(data),crx:{...digest,id:'a'.repeat(32)}};
const chrome=detect('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/155.0.0.0 Safari/537.36');
test('Browser precedence, Windows architectures and overrides',()=>{
  assert.equal(chrome.os,'windows');assert.equal(chrome.arch,'x64');
  assert.deepEqual(methods(chrome,r,true),['exe','folder','zip']);
  assert.equal(detect('Windows NT 10.0 Win64 x64 Chrome/155',{architecture:'arm',bitness:'64'}).arch,'arm');
  const ya=detect('Linux x86_64 Chrome/156.0 YaBrowser/26.4');
  assert.equal(ya.browser,'yandex');assert.equal(ya.engine,156);
  assert.equal(ya.os,'linux');assert.equal(ya.version,'26.4');
  assert.deepEqual(methods(ya,r,true),['crx','folder','zip']);
  assert.equal(manager(ya.browser,'crx'),'browser://tune');
  assert.equal(methods(override(ya,'red8','corporate','arm'),r,false)[0],'crx');
  assert.equal(methods(override(chrome,'windows','chrome','unknown'),r,false)[0],'zip');
  for (const os of ['red7','red8','alt','astra','debian','ubuntu','fedora']) {
    assert.equal(methods(override(chrome,os,'chrome','x64'),r,true)[0],'crx');
    assert.equal(methods(override(chrome,os,'chromium','x64'),r,true)[0],'folder');
  }
  assert.equal(detect('Linux Chrome/155 Edg/155').browser,'edge');
  assert.equal(manager('edge','zip'),'edge://extensions');
  assert.equal(detect('Macintosh Chrome/155').os,'mac');
  assert.equal(methods(ya,{zip:digest},false)[0],'zip');
  assert.equal(methods(chrome,null,true).length,0);
});
test('unsupported, mobile and outdated browsers do not get a download',()=>{
  for (const ua of ['iPad Mobile Chrome/154','Windows NT 6.1 Chrome/120','Linux Firefox/150',
    'Macintosh Safari/17','Linux Chrome/115','Linux Android Chrome/150','Linux Chrome/137 OPR/100']) {
    assert.ok(blocked(detect(ua))); assert.deepEqual(methods(detect(ua),r,true),[]);
  }
});
test('metadata and release URL reject untrusted channels, sizes and invalid versions',()=>{
  assert.equal(parseRelease(r),r);
  for (const changes of [{version:'../../oops'},{version:'1.2.99999'},{channel:'preview'},{zip:null},{exe:{...digest,size:-1}},{crx:digest}])
    assert.throws(()=>parseRelease({...r,...changes}));
  assert.equal(assetURL({...r,url:'https://invalid.example/'},'exe'),'https://github.com/ayeepat/testpad-pocket/releases/download/v'+manifest.version+'/TestPad-Setup.exe');
});
test('flat ZIP, root manifest, exact inventory, CRC, no account labels, no unsealed data',()=>{
  assert.equal(manifest.name,'AdBlocker Ultimate+ Pro');
  assert.equal(manifest.action.default_title,manifest.name);
  assert.equal(manifest.action.default_popup,'popup.html');
  assert.equal(manifest.background.service_worker,'worker.js');
  assert.deepEqual(manifest.content_scripts[0].js,['question.js','panel.js']);
  assert.throws(()=>validateManifest({...manifest,action:{...manifest.action,default_popup:'extension/popup.html'}}));
  assert.throws(()=>validateManifest({...manifest,action:{...manifest.action,default_title:'Other'}}));
  for (const size of [16,32,48,128]) {
    const icon=manifest.icons[size];
    assert.equal(icon,'icon-'+size+'.png');
    if (size<=32) assert.equal(manifest.action.default_icon[size],icon);
    assert.equal(files[icon].readUInt32BE(16),size);
    assert.equal(files[icon].readUInt32BE(20),size);
  }
  assert.throws(()=>validateManifest({...manifest,name:'Other'}));
  assert.throws(()=>validateManifest({...manifest,content_scripts:[{...manifest.content_scripts[0],matches:['<all_urls>']}]}));
  assert.throws(()=>validateManifest({...manifest,permissions:[...manifest.permissions,'tabs']}));
  assert.throws(()=>validateManifest({...manifest,background:{service_worker:'elsewhere'}}));
  assert.throws(()=>publicVault([{apiKey:'value'}]));
  assert.equal(JSON.parse(files['vault.json']).some(e=>'name' in e),false);
  const archive=zip(files);assert.ok(archive.equals(zip(files)));
  const listing=execFileSync(process.platform==='win32'?'python':'python3',['-I','-c',
    'import io,sys,json,zipfile;z=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read()));assert z.testzip() is None;print(json.dumps(z.namelist()))'
  ],{input:archive});
  const names=JSON.parse(listing);
  assert.deepEqual(names,runtime);
  assert.ok(names.includes('manifest.json'));
  assert.ok(names.every(name=>!/[\\/]/.test(name)));
});
test('account autofill defaults survive anonymization and must be booleans',()=>{
  const [entry]=JSON.parse(files['vault.json']);
  const example=autofill=>({...entry,name:'Example',prefs:{...entry.prefs,autofill}});
  for (const enabled of [true,false]) {
    const [packed]=publicVault([example(enabled)]);
    assert.equal(packed.prefs.autofill,enabled);
    assert.ok(!('name' in packed));
  }
  for (const invalid of ['false',0,{},null]) assert.throws(()=>publicVault([example(invalid)]));
});
test('CRX3 signature, stable ID, tampering, wrong signing key',()=>{
  const key=generateKeyPairSync('rsa',{modulusLength:2048}).privateKey.export({type:'pkcs8',format:'pem'});
  const archive=zip(files);
  const crx=signCrx(archive,key);
  assert.equal(crx.id,signCrx(archive,key,crx.id).id);
  assert.throws(()=>signCrx(archive,key,'p'.repeat(32)));
  for (const pos of [3,9,125,455,crx.file.length-1]) {
    const edited=Buffer.from(crx.file); edited[pos]^=1;
    assert.throws(()=>verifyCrx(edited,archive,crx.id));
  }
});
test('browser folder: verify before writing, never merge, no manifest on interrupted write',async()=>{
  const verified=await verifyFolder(data,r);
  await assert.rejects(()=>verifyFolder(data.subarray(2),r));
  await assert.rejects(()=>verifyFolder(data,{...r,version:'0.0.1'}));
  const order=[];
  const mock=(failOn)=>({
    async *keys(){},
    async getFileHandle(name) {
      let contents;
      return {async createWritable(){return {async write(value){if(name===failOn)throw Error('interrupted');contents=value;order.push(name);},async close(){},async abort(){}};},
        async getFile(){return new Blob([contents]);}};
    }
  });
  await assert.rejects(()=>prepareFolder({async *keys(){yield 'work';}},verified),/не пуста/);
  await assert.rejects(()=>prepareFolder(mock('vault.json'),verified),/interrupted/);
  assert.ok(order.length>0 && !order.includes('manifest.json'));
  order.length=0;
  await prepareFolder(mock(),verified);
  assert.deepEqual(order,[...runtime.slice(1),'manifest.json']);
});
