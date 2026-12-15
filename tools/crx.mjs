// CRX3 field numbers and signature framing: chromium/src/components/crx_file/crx3.proto.
import {createPrivateKey, createPublicKey, createHash, sign, verify} from 'node:crypto';

const magic = Buffer.from('Cr24\x03\0\0\0');
const prefix = Buffer.from('CRX3 SignedData\0');
const sha = bytes => createHash('sha256').update(bytes).digest().subarray(0,16);
const idOf = bytes => bytes.toString('hex').replace(/./g, c => 'abcdefghijklmnop'[parseInt(c,16)]);
function u32(n) {
  const b = Buffer.alloc(4); b.writeUInt32LE(n); return b;
}
function varint(n) {
  const a = [];
  while (n >= 128) { a.push((n & 127) | 128); n >>>= 7; }
  return Buffer.from([...a, n]);
}
const field = (number, data) => Buffer.concat([varint(number * 8 + 2), varint(data.length), data]);
const payload = (signed, zip) => Buffer.concat([prefix, u32(signed.length), signed, zip]);

// Verify exactly the canonical single-RSA-proof format produced here, not arbitrary CRXs.
function fields(buffer, numbers) {
  let pos = 0;
  function integer() {
    let value = 0;
    for (let shift=0; shift<28 && pos<buffer.length; shift+=7) {
      const n = buffer[pos++]; value += (n & 127) * 2 ** shift;
      if (!(n & 128)) return value;
    }
    throw Error('Invalid CRX3 header');
  }
  const out = numbers.map(n => {
    if (integer() !== n * 8 + 2) throw Error('Invalid CRX3 field');
    const length = integer();
    if (!length || length > buffer.length - pos) throw Error('Truncated CRX3 field');
    pos += length;
    return buffer.subarray(pos - length, pos);
  });
  if (pos !== buffer.length) throw Error('Extra CRX3 data');
  return out;
}
export function verifyCrx(file, expectedZip, expectedId) {
  if (file.length < 12 || !magic.equals(file.subarray(0,8))) throw Error('Invalid CRX3');
  const start = 12 + file.readUInt32LE(8);
  const [proof, signed] = fields(file.subarray(12,start),[2,10000]);
  const [der, sig] = fields(proof,[1,2]);
  const [id] = fields(signed,[1]);
  const zip = file.subarray(start);
  if (!id.equals(sha(der)) || expectedId !== idOf(id) || !zip.equals(expectedZip) ||
      !verify('sha256',payload(signed,zip),{key:der,format:'der',type:'spki'},sig))
    throw Error('CRX3 identity or signature mismatch');
  return expectedId;
}
export function signCrx(zip, pem, expectedId) {
  const privateKey = createPrivateKey(pem);
  if (privateKey.asymmetricKeyType !== 'rsa' || privateKey.asymmetricKeyDetails.modulusLength < 2048)
    throw Error('Use an RSA key of 2048 bits or more');
  const pub = createPublicKey(privateKey).export({format:'der',type:'spki'});
  const id = sha(pub), signed = field(1,id);
  const proof = Buffer.concat([field(1,pub),field(2,sign('sha256',payload(signed,zip),privateKey))]);
  const header = Buffer.concat([field(2,proof),field(10000,signed)]);
  const file = Buffer.concat([magic,u32(header.length),header,zip]);
  verifyCrx(file, zip, expectedId || idOf(id));
  return {file,id:idOf(id)};
}
