'use strict';

const crypto = require('crypto');
const sodium = require('libsodium-wrappers-sumo');

const LOGIN_SUBKEY_LEN = 32;
const LOGIN_SUBKEY_ID = 1;
const LOGIN_SUBKEY_CONTEXT = 'loginctx';

let sodiumReadyPromise = null;

async function ensureSodium() {
  if (!sodiumReadyPromise) {
    sodiumReadyPromise = sodium.ready.then(() => sodium);
  }
  return sodiumReadyPromise;
}

function toBase64(bytes) {
  return Buffer.from(bytes).toString('base64');
}

function fromBase64(b64) {
  return new Uint8Array(Buffer.from(String(b64 || ''), 'base64'));
}

function toUrlSafeBase64(bytes) {
  return Buffer.from(bytes)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

async function deriveEnteKek(password, kekSaltB64, opsLimit, memLimit) {
  const s = await ensureSodium();
  const saltBytes = fromBase64(kekSaltB64);
  if (saltBytes.length !== s.crypto_pwhash_SALTBYTES) {
    throw new Error('Ente KEK salt 长度无效');
  }
  if (!Number.isFinite(opsLimit) || opsLimit < 1 || !Number.isFinite(memLimit) || memLimit < 1024) {
    throw new Error('Ente Argon2id 参数无效');
  }
  const derived = s.crypto_pwhash(
    s.crypto_secretbox_KEYBYTES,
    s.from_string(String(password || '')),
    saltBytes,
    opsLimit,
    memLimit,
    s.crypto_pwhash_ALG_ARGON2ID13
  );
  return Buffer.from(derived);
}

async function deriveEnteLoginKey(kekBytes) {
  const s = await ensureSodium();
  const keyArr = new Uint8Array(kekBytes);
  const subKey = s.crypto_kdf_derive_from_key(
    LOGIN_SUBKEY_LEN,
    LOGIN_SUBKEY_ID,
    LOGIN_SUBKEY_CONTEXT,
    keyArr
  );
  // Ente 服务端 SRP 密码使用派生子密钥的前 16 字节
  return Buffer.from(subKey.slice(0, 16));
}

async function decryptSecretBox(encryptedB64, nonceB64, keyBytes) {
  const s = await ensureSodium();
  try {
    const plain = s.crypto_secretbox_open_easy(
      fromBase64(encryptedB64),
      fromBase64(nonceB64),
      new Uint8Array(keyBytes)
    );
    return Buffer.from(plain);
  } catch (_) {
    throw new Error('解密密钥失败，请检查主密码是否正确');
  }
}

async function encryptSecretBox(plainBytes, keyBytes) {
  const s = await ensureSodium();
  const nonce = s.randombytes_buf(s.crypto_secretbox_NONCEBYTES);
  const cipher = s.crypto_secretbox_easy(
    new Uint8Array(plainBytes),
    nonce,
    new Uint8Array(keyBytes)
  );
  return {
    encryptedData: toBase64(cipher),
    nonce: toBase64(nonce)
  };
}

async function decryptSealedBox(encryptedB64, publicKeyB64, secretKeyBytes) {
  const s = await ensureSodium();
  try {
    const plain = s.crypto_box_seal_open(
      fromBase64(encryptedB64),
      fromBase64(publicKeyB64),
      new Uint8Array(secretKeyBytes)
    );
    return Buffer.from(plain);
  } catch (_) {
    throw new Error('解密登录令牌失败');
  }
}

async function decryptSecretStreamJson(encryptedDataB64, headerB64, keyBytes) {
  const s = await ensureSodium();
  try {
    const state = s.crypto_secretstream_xchacha20poly1305_init_pull(
      fromBase64(headerB64),
      new Uint8Array(keyBytes)
    );
    const pulled = s.crypto_secretstream_xchacha20poly1305_pull(
      state,
      fromBase64(encryptedDataB64),
      null
    );
    if (!pulled || !pulled.message) {
      throw new Error('流解密返回空内容');
    }
    const text = Buffer.from(pulled.message).toString('utf8');
    return JSON.parse(text);
  } catch (err) {
    throw new Error(`解密验证码条目失败: ${err.message}`);
  }
}

async function encryptSecretStreamJson(value, keyBytes) {
  const s = await ensureSodium();
  const { state, header } = s.crypto_secretstream_xchacha20poly1305_init_push(
    new Uint8Array(keyBytes)
  );
  const plain = Buffer.from(JSON.stringify(value), 'utf8');
  const cipher = s.crypto_secretstream_xchacha20poly1305_push(
    state,
    new Uint8Array(plain),
    null,
    s.crypto_secretstream_xchacha20poly1305_TAG_FINAL
  );
  return {
    encryptedData: toBase64(cipher),
    header: toBase64(header)
  };
}

async function decryptAccountSecrets(authResp, keyEncKey) {
  if (!authResp || !authResp.keyAttributes || !authResp.encryptedToken) {
    throw new Error('登录响应缺少密钥属性或令牌，请先在 Ente 官方客户端完成账号初始化');
  }
  const attrs = authResp.keyAttributes;
  const masterKey = await decryptSecretBox(
    attrs.encryptedKey,
    attrs.keyDecryptionNonce,
    keyEncKey
  );
  const secretKey = await decryptSecretBox(
    attrs.encryptedSecretKey,
    attrs.secretKeyDecryptionNonce,
    masterKey
  );
  const tokenBytes = await decryptSealedBox(
    authResp.encryptedToken,
    attrs.publicKey,
    secretKey
  );

  return {
    masterKey,
    secretKey,
    tokenBytes,
    authToken: toUrlSafeBase64(tokenBytes)
  };
}

// ---------- 本机 / uTools 同步凭据封装（主密码派生的本地 AES-256-GCM） ----------

function deriveLocalWrapKey(secret, saltBuf, iterations = 210000) {
  return new Promise((resolve, reject) => {
    crypto.pbkdf2(String(secret || ''), saltBuf, iterations, 32, 'sha256', (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
}

async function sealJsonWithPassword(payload, password, iterations = 210000) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = await deriveLocalWrapKey(password, salt, iterations);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plain = Buffer.from(JSON.stringify(payload), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  key.fill(0);

  return {
    v: 1,
    alg: 'PBKDF2-SHA256-AES-256-GCM',
    iterations,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: ciphertext.toString('base64')
  };
}

async function openJsonWithPassword(envelope, password) {
  if (!envelope || !envelope.salt || !envelope.iv || !envelope.tag || !envelope.ciphertext) {
    throw new Error('本地加密凭据格式无效');
  }
  const salt = Buffer.from(envelope.salt, 'base64');
  const iv = Buffer.from(envelope.iv, 'base64');
  const tag = Buffer.from(envelope.tag, 'base64');
  const ciphertext = Buffer.from(envelope.ciphertext, 'base64');
  const iterations = Number(envelope.iterations) || 210000;
  const key = await deriveLocalWrapKey(password, salt, iterations);

  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return JSON.parse(plain.toString('utf8'));
  } catch (_) {
    throw new Error('主密码或 PIN 不正确');
  } finally {
    key.fill(0);
  }
}

module.exports = {
  ensureSodium,
  toBase64,
  fromBase64,
  toUrlSafeBase64,
  deriveEnteKek,
  deriveEnteLoginKey,
  decryptSecretBox,
  encryptSecretBox,
  decryptSealedBox,
  decryptSecretStreamJson,
  encryptSecretStreamJson,
  decryptAccountSecrets,
  sealJsonWithPassword,
  openJsonWithPassword
};
