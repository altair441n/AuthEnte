'use strict';

const crypto = require('crypto');

// RFC 5054 / kong/go-srp 4096-bit group (g = 5, SHA-256)
const N_HEX = (
  'FFFFFFFFFFFFFFFFC90FDAA22168C234C4C6628B80DC1CD129024E08' +
  '8A67CC74020BBEA63B139B22514A08798E3404DDEF9519B3CD3A431B' +
  '302B0A6DF25F14374FE1356D6D51C245E485B576625E7EC6F44C42E9' +
  'A637ED6B0BFF5CB6F406B7EDEE386BFB5A899FA5AE9F24117C4B1FE6' +
  '49286651ECE45B3DC2007CB8A163BF0598DA48361C55D39A69163FA8' +
  'FD24CF5F83655D23DCA3AD961C62F356208552BB9ED529077096966D' +
  '670C354E4ABC9804F1746C08CA18217C32905E462E36CE3BE39E772C' +
  '180E86039B2783A2EC07A28FB5C55DF06F4C52C9DE2BCBF695581718' +
  '3995497CEA956AE515D2261898FA051015728E5A8AAAC42DAD33170D' +
  '04507A33A85521ABDF1CBA64ECFB850458DBEF0A8AEA71575D060C7D' +
  'B3970F85A6E1E4C7ABF5AE8CDB0933D71E8C94E04A25619DCEE3D226' +
  '1AD2EE6BF12FFA06D98A0864D87602733EC86A64521F2B18177B200C' +
  'BBE117577A615D6C770988C0BAD946E208E24FA074E5AB3143DB5BFC' +
  'E0FD108E4B82D120A92108011A723C12A787E6D788719A10BDBA5B26' +
  '99C327186AF4E23C1A946834B6150BDA2583E9CA2AD44CE8DBBBC2DB' +
  '04DE8EF92E8EFC141FBECAA6287C59474E6BC05D99B2964FA090C3A2' +
  '233BA186515BE7ED1F612970CEE2D7AFB81BDD762170481CD0069127' +
  'D5B05AA993B4EA988D8FDDC186FFB7DC90A6C08F4DF435C934063199' +
  'FFFFFFFFFFFFFFFF'
);

const N = BigInt(`0x${N_HEX}`);
const G = 5n;
const N_BYTES = 512;

function sha256(...buffers) {
  const hash = crypto.createHash('sha256');
  for (const buf of buffers) {
    hash.update(buf);
  }
  return hash.digest();
}

function bytesToBigInt(buf) {
  if (!buf || buf.length === 0) return 0n;
  return BigInt(`0x${Buffer.from(buf).toString('hex')}`);
}

function bigIntToBytes(value) {
  if (value === 0n) return Buffer.alloc(0);
  let hex = value.toString(16);
  if (hex.length % 2 === 1) hex = `0${hex}`;
  return Buffer.from(hex, 'hex');
}

function padToN(value) {
  const raw = bigIntToBytes(value);
  if (raw.length === N_BYTES) return raw;
  if (raw.length > N_BYTES) return raw.subarray(raw.length - N_BYTES);
  const out = Buffer.alloc(N_BYTES);
  raw.copy(out, N_BYTES - raw.length);
  return out;
}

function modPow(base, exp, mod) {
  let result = 1n;
  let b = ((base % mod) + mod) % mod;
  let e = exp;
  while (e > 0n) {
    if ((e & 1n) === 1n) {
      result = (result * b) % mod;
    }
    b = (b * b) % mod;
    e >>= 1n;
  }
  return result;
}

const MULTIPLIER_K = bytesToBigInt(sha256(padToN(N), padToN(G)));

function computeX(saltBuf, identityBuf, passwordBuf) {
  const inner = sha256(identityBuf, Buffer.from(':'), passwordBuf);
  return bytesToBigInt(sha256(saltBuf, inner));
}

function computeVerifier(saltBuf, identityBuf, passwordBuf) {
  const x = computeX(saltBuf, identityBuf, passwordBuf);
  const v = modPow(G, x, N);
  return padToN(v);
}

function createSrpClient({ salt, identity, password, secretA }) {
  const saltBuf = Buffer.isBuffer(salt) ? salt : Buffer.from(salt);
  const identityBuf = Buffer.isBuffer(identity) ? identity : Buffer.from(String(identity), 'utf8');
  const passwordBuf = Buffer.isBuffer(password) ? password : Buffer.from(password);
  const aBuf = secretA ? Buffer.from(secretA) : crypto.randomBytes(32);

  const a = bytesToBigInt(aBuf);
  const x = computeX(saltBuf, identityBuf, passwordBuf);
  const A = modPow(G, a, N);
  const ABytes = bigIntToBytes(A);

  let K = null;
  let M1 = null;
  let M2 = null;

  return {
    computeA() {
      return Buffer.from(ABytes);
    },

    setB(serverBBytes) {
      const Bb = Buffer.isBuffer(serverBBytes) ? serverBBytes : Buffer.from(serverBBytes);
      const B = bytesToBigInt(Bb);
      if (B <= 0n || B >= N) {
        throw new Error('服务器返回的 SRP 公钥 B 无效');
      }

      const u = bytesToBigInt(sha256(ABytes, bigIntToBytes(B)));
      const gx = modPow(G, x, N);
      const kgx = (MULTIPLIER_K * gx) % N;
      const base = ((B - kgx) % N + N) % N;
      const exp = a + u * x;
      const SInt = modPow(base, exp, N);
      const S = padToN(SInt);

      K = sha256(S);
      M1 = sha256(ABytes, Bb, S);
      M2 = sha256(ABytes, M1, K);
    },

    computeM1() {
      if (!M1) throw new Error('SRP 尚未设置服务器参数 B');
      return Buffer.from(M1);
    },

    computeK() {
      if (!K) throw new Error('SRP 尚未设置服务器参数 B');
      return Buffer.from(K);
    },

    verifyM2(serverM2Bytes) {
      if (!M2) return false;
      const other = Buffer.isBuffer(serverM2Bytes) ? serverM2Bytes : Buffer.from(serverM2Bytes);
      if (other.length !== M2.length) return false;
      return crypto.timingSafeEqual(M2, other);
    }
  };
}

module.exports = {
  N,
  G,
  N_BYTES,
  MULTIPLIER_K,
  modPow,
  padToN,
  bigIntToBytes,
  bytesToBigInt,
  computeX,
  computeVerifier,
  createSrpClient
};
