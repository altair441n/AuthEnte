'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const {
  N,
  G,
  MULTIPLIER_K,
  modPow,
  padToN,
  bigIntToBytes,
  bytesToBigInt,
  computeVerifier,
  createSrpClient
} = require('../src/core/srp');

function sha256(...buffers) {
  const hash = crypto.createHash('sha256');
  for (const buf of buffers) hash.update(buf);
  return hash.digest();
}

test('SRP-6a 4096-bit client↔server handshake matches kong/go-srp math', () => {
  const salt = crypto.randomBytes(16);
  const identity = Buffer.from('550e8400-e29b-41d4-a716-446655440000', 'utf8');
  const password = crypto.randomBytes(16);

  const verifierBytes = computeVerifier(salt, identity, password);
  const v = bytesToBigInt(verifierBytes);

  const client = createSrpClient({ salt, identity, password });
  const ABytes = client.computeA();
  const A = bytesToBigInt(ABytes);

  // Simulate kong/go-srp server
  const b = bytesToBigInt(crypto.randomBytes(32));
  const B = ((MULTIPLIER_K * v) % N + modPow(G, b, N)) % N;
  const BBytes = padToN(B);

  client.setB(BBytes);
  const clientM1 = client.computeM1();
  const clientK = client.computeK();

  const u = bytesToBigInt(sha256(ABytes, bigIntToBytes(B)));
  const serverSInt = modPow((A * modPow(v, u, N)) % N, b, N);
  const serverS = padToN(serverSInt);
  const serverK = sha256(serverS);
  const serverM1 = sha256(ABytes, BBytes, serverS);
  const serverM2 = sha256(ABytes, serverM1, serverK);

  assert.deepEqual(clientK, serverK);
  assert.deepEqual(clientM1, serverM1);
  assert.equal(client.verifyM2(serverM2), true);
  assert.equal(client.verifyM2(crypto.randomBytes(32)), false);
});
