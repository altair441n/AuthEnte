'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseEnteCodeUri, generateOtp, formatOtpDisplay } = require('../src/core/otp');

test('parseEnteCodeUri handles TOTP, HOTP, Steam, codeDisplay and legacy quirks', () => {
  const totp = parseEnteCodeUri(
    'id-1',
    'otpauth://totp/GitHub:alice@example.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHubperiod=30&codeDisplay=%7B%22pinned%22%3Atrue%2C%22note%22%3A%22work%22%7D'
  );
  assert.equal(totp.type, 'totp');
  assert.equal(totp.issuer, 'GitHub');
  assert.equal(totp.account, 'alice@example.com');
  assert.equal(totp.pinned, true);
  assert.equal(totp.note, 'work');

  const hotp = parseEnteCodeUri(
    'id-2',
    'otpauth://hotp/Test:bob?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&counter=3'
  );
  assert.equal(hotp.type, 'hotp');
  assert.equal(hotp.counter, 3);

  const steam = parseEnteCodeUri(
    'id-3',
    'otpauth://totp/Steam:gamer?secret=JBSWY3DPEHPK3PXP&encoder=steam'
  );
  assert.equal(steam.type, 'steam');
  assert.equal(steam.digits, 5);
});

test('generateOtp matches RFC 6238 SHA1 test vector and produces nextCode', () => {
  // RFC 6238 secret "12345678901234567890" -> Base32: GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ
  const entry = parseEnteCodeUri(
    'rfc',
    'otpauth://totp/RFC:test?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&digits=8&period=30&algorithm=SHA1'
  );
  const res = generateOtp(entry, 59 * 1000, 0);
  assert.equal(res.code, '94287082');
  assert.equal(res.remaining, 1);
  assert.equal(res.nextCode.length, 8);
  assert.equal(formatOtpDisplay('123456'), '123 456');
  assert.equal(formatOtpDisplay('94287082'), '9428 7082');
});
