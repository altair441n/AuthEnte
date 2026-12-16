'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { createStorage } = require('../src/core/storage');
const { createSessionManager } = require('../src/core/session');
const {
  ensureSodium,
  toBase64,
  deriveEnteKek,
  encryptSecretBox,
  encryptSecretStreamJson
} = require('../src/core/crypto');

test('session manager supports Email OTP -> 2FA -> decrypt -> sync -> lock -> PIN unlock', async () => {
  const s = await ensureSodium();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'authente-test-'));
  const storage = createStorage({ localDir: tmpDir });

  let copied = '';
  const host = {
    copyText(text) { copied = text; },
    readClipboard() { return copied; },
    hideMainWindow() {},
    hideMainWindowTypeString() {},
    openExternal() {}
  };

  const password = 'test-master-password';
  const kekSaltB64 = toBase64(s.randombytes_buf(s.crypto_pwhash_SALTBYTES));
  const opsLimit = s.crypto_pwhash_OPSLIMIT_MIN;
  const memLimit = s.crypto_pwhash_MEMLIMIT_MIN;
  const kek = await deriveEnteKek(password, kekSaltB64, opsLimit, memLimit);
  const masterKey = Buffer.from(s.crypto_secretbox_keygen());
  const authKey = Buffer.from(s.crypto_secretbox_keygen());
  const keyPair = s.crypto_box_keypair();
  const rawToken = Buffer.concat([Buffer.from('auth-token'), Buffer.from(s.randombytes_buf(32))]);

  const encMaster = await encryptSecretBox(masterKey, kek);
  const encSecret = await encryptSecretBox(keyPair.privateKey, masterKey);
  const encAuthKey = await encryptSecretBox(authKey, masterKey);
  const sealedToken = s.crypto_box_seal(new Uint8Array(rawToken), keyPair.publicKey);
  const encEntity = await encryptSecretStreamJson(
    'otpauth://totp/Cloudflare:ops@example.com?secret=JBSWY3DPEHPK3PXP&issuer=Cloudflare',
    authKey
  );

  let diffCalls = 0;
  const mockApi = {
    async getSrpAttributes() {
      return { isEmailMFAEnabled: true };
    },
    async sendLoginOtt() {
      return { ok: true };
    },
    async verifyEmailOtt(_base, _email, ott) {
      assert.equal(ott, '123456');
      return { twoFactorSessionID: '2fa-sess-1' };
    },
    async verifyTwoFactorTotp(_base, sessId, code) {
      assert.equal(sessId, '2fa-sess-1');
      assert.equal(code, '654321');
      return {
        id: 42,
        encryptedToken: toBase64(sealedToken),
        keyAttributes: {
          kekSalt: kekSaltB64,
          opsLimit,
          memLimit,
          encryptedKey: encMaster.encryptedData,
          keyDecryptionNonce: encMaster.nonce,
          encryptedSecretKey: encSecret.encryptedData,
          secretKeyDecryptionNonce: encSecret.nonce,
          publicKey: toBase64(keyPair.publicKey)
        }
      };
    },
    async getAuthenticatorKey() {
      return { encryptedKey: encAuthKey.encryptedData, header: encAuthKey.nonce };
    },
    async getAuthenticatorDiff(_base, _token, sinceTime) {
      diffCalls += 1;
      if (sinceTime === 0) {
        return {
          diff: [{
            id: 'ent-1',
            encryptedData: encEntity.encryptedData,
            header: encEntity.header,
            isDeleted: false,
            updatedAt: 1000
          }],
          timestamp: Date.now() * 1000
        };
      }
      return { diff: [], timestamp: Date.now() * 1000 };
    }
  };

  const session = createSessionManager({ storage, host, api: mockApi });
  assert.equal(session.getStatusSummary().status, 'unconfigured');

  const step1 = await session.beginLogin({
    serverType: 'official',
    email: 'ops@example.com',
    masterPassword: password
  });
  assert.equal(step1.step, 'email_otp');

  const step2 = await session.submitLoginStep({ code: '123456' });
  assert.equal(step2.step, 'totp_2fa');

  const step3 = await session.submitLoginStep({ code: '654321' });
  assert.equal(step3.step, 'done');
  assert.equal(step3.summary.status, 'unlocked');
  assert.equal(step3.summary.itemCount, 1);
  assert.ok(diffCalls >= 1);

  const list = session.queryItems({ query: 'cloudflare' });
  assert.equal(list.items.length, 1);
  assert.equal(list.items[0].issuer, 'Cloudflare');

  session.copyItemField('ent-1', 'primary');
  assert.match(copied, /^\d{6}$/);

  await session.enablePin({ masterPassword: password, pin: '2468' });
  session.lock('manual');
  assert.equal(session.getStatusSummary().status, 'locked');

  const unlocked = await session.unlockAuto('2468');
  assert.equal(unlocked.summary.status, 'unlocked');
  assert.equal(unlocked.summary.itemCount, 1);

  await session.resetAccount();
  assert.equal(session.getStatusSummary().status, 'unconfigured');
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
