'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  ensureSodium,
  toBase64,
  deriveEnteKek,
  deriveEnteLoginKey,
  encryptSecretBox,
  decryptSecretBox,
  encryptSecretStreamJson,
  decryptSecretStreamJson,
  decryptAccountSecrets,
  sealJsonWithPassword,
  openJsonWithPassword
} = require('../src/core/crypto');

test('Ente Argon2id KEK + loginKey + secretbox + secretstream + sealedbox roundtrip', async () => {
  const s = await ensureSodium();
  const saltB64 = toBase64(s.randombytes_buf(s.crypto_pwhash_SALTBYTES));

  const kek = await deriveEnteKek(
    'correct-horse-battery',
    saltB64,
    s.crypto_pwhash_OPSLIMIT_MIN,
    s.crypto_pwhash_MEMLIMIT_MIN
  );
  assert.equal(kek.length, 32);

  const loginKey = await deriveEnteLoginKey(kek);
  assert.equal(loginKey.length, 16);

  const masterKey = Buffer.from(s.crypto_secretbox_keygen());
  const keyPair = s.crypto_box_keypair();
  const rawToken = Buffer.concat([Buffer.from('auth-token'), Buffer.from(s.randombytes_buf(32))]);

  const encMaster = await encryptSecretBox(masterKey, kek);
  const encSecret = await encryptSecretBox(keyPair.privateKey, masterKey);
  const sealedToken = s.crypto_box_seal(new Uint8Array(rawToken), keyPair.publicKey);

  const secrets = await decryptAccountSecrets(
    {
      encryptedToken: toBase64(sealedToken),
      keyAttributes: {
        encryptedKey: encMaster.encryptedData,
        keyDecryptionNonce: encMaster.nonce,
        encryptedSecretKey: encSecret.encryptedData,
        secretKeyDecryptionNonce: encSecret.nonce,
        publicKey: toBase64(keyPair.publicKey)
      }
    },
    kek
  );

  assert.deepEqual(secrets.masterKey, masterKey);
  assert.deepEqual(secrets.tokenBytes, rawToken);
  assert.equal(secrets.authToken.length, 56);

  // Secretstream JSON roundtrip for /authenticator/entity/diff
  const authKey = Buffer.from(s.crypto_secretbox_keygen());
  const uri = 'otpauth://totp/GitHub:alice?secret=JBSWY3DPEHPK3PXP&issuer=GitHub';
  const encryptedEntity = await encryptSecretStreamJson(uri, authKey);
  const decryptedUri = await decryptSecretStreamJson(
    encryptedEntity.encryptedData,
    encryptedEntity.header,
    authKey
  );
  assert.equal(decryptedUri, uri);

  // Wrong key throws
  await assert.rejects(() => decryptSecretBox(encMaster.encryptedData, encMaster.nonce, authKey));
});

test('Local AES-256-GCM credential envelope seals and opens with password', async () => {
  const envelope = await sealJsonWithPassword({ authToken: 'tok-123', masterKeyB64: 'abc' }, 'my-pass', 10000);
  const opened = await openJsonWithPassword(envelope, 'my-pass');
  assert.equal(opened.authToken, 'tok-123');
  assert.equal(opened.masterKeyB64, 'abc');
  await assert.rejects(() => openJsonWithPassword(envelope, 'wrong-pass'));
});
