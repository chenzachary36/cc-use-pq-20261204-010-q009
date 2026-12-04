import { createPublicKey, createHmac, verify } from 'node:crypto';
import { canonical, digest, need, shape, same } from './shape.mjs';

export function base64(value, minimum, maximum) {
  need(typeof value === 'string' && value.length <= Math.ceil(maximum * 4 / 3) &&
    /^[A-Za-z0-9_-]+$/.test(value), 'encoding', '签名材料须为规范的 base64url');
  const data = Buffer.from(value, 'base64url');
  need(data.length >= minimum && data.length <= maximum && data.toString('base64url') === value,
    'encoding', '签名材料长度或编码不合规');
  return data;
}

export function publicKey(value) {
  const bytes = base64(value, 44, 44);
  let key;
  try {
    key = createPublicKey({ key: bytes, type: 'spki', format: 'der' });
  } catch {
    need(false, 'public_key', '无法读取公钥');
  }
  need(key.asymmetricKeyType === 'ed25519' && key.export({ format: 'der', type: 'spki' }).equals(bytes),
    'public_key', '公钥须为规范的 Ed25519 公钥');
  return key;
}

export function fingerprint(value) {
  publicKey(value);
  return digest({ algorithm: 'Ed25519', key: value });
}

export function message(purpose, payload) {
  return Buffer.from(canonical({ scheme: 'blind-practice-review/1', purpose, payload }), 'utf8');
}

export function prove(raw, purpose, key, expected) {
  shape(raw, ['payload', 'signature']);
  need(same(raw.payload, expected), 'proof_binding', '签名声明没有对应本次业务对象或授权内容');
  need(verify(null, message(purpose, expected), publicKey(key), base64(raw.signature, 64, 64)),
    'signature', '签名没有通过核验');
  return digest(raw);
}

export function alias(secret, namespace, ...fields) {
  return createHmac('sha256', base64(secret, 32, 32))
    .update(canonical([namespace, ...fields]), 'utf8').digest('hex').slice(0, 24);
}
