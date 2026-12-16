'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildVaultIndex, queryVault, getEntryDetail } = require('../src/core/vault');
const { validateServerConfig, validateEmail, validateOpenableUrl } = require('../src/core/security');

test('buildVaultIndex filters trashed items, sorts pinned first, supports pinyin search', () => {
  const index = buildVaultIndex([
    {
      id: '1',
      uriString: 'otpauth://totp/GitHub:alice?secret=JBSWY3DPEHPK3PXP&issuer=GitHub'
    },
    {
      id: '2',
      uriString: 'otpauth://totp/阿里云:dev?secret=JBSWY3DPEHPK3PXP&issuer=阿里云&codeDisplay=%7B%22pinned%22%3Atrue%7D'
    },
    {
      id: '3',
      uriString: 'otpauth://totp/Trashed:old?secret=JBSWY3DPEHPK3PXP&codeDisplay=%7B%22trashed%22%3Atrue%7D'
    }
  ]);

  assert.equal(index.counts.total, 2);
  assert.equal(index.counts.pinned, 1);

  const all = queryVault(index, { category: 'all', nowMs: 60000 });
  assert.equal(all.items[0].id, '2');

  const pinyinRes = queryVault(index, { query: 'aly', nowMs: 60000 });
  assert.equal(pinyinRes.items.length, 1);
  assert.equal(pinyinRes.items[0].issuer, '阿里云');

  const detail = getEntryDetail(index, '1', { nowMs: 60000 });
  assert.equal(detail.issuer, 'GitHub');
  assert.equal(detail.code.length, 6);
});

test('security validators enforce HTTPS on public hosts and allow local HTTP when opted in', () => {
  assert.equal(validateServerConfig({ serverType: 'official' }).ok, true);
  assert.equal(validateServerConfig({ serverType: 'self', serverUrl: 'https://api.ente.my.org/' }).config.apiBase, 'https://api.ente.my.org');
  assert.equal(validateServerConfig({ serverType: 'self', serverUrl: 'http://api.ente.my.org', allowInsecureLocalHttp: true }).ok, false);
  assert.equal(validateServerConfig({ serverType: 'self', serverUrl: 'http://192.168.1.10:8080', allowInsecureLocalHttp: true }).ok, true);
  assert.equal(validateEmail('Alice@Example.COM').email, 'alice@example.com');
  assert.equal(validateOpenableUrl('javascript:alert(1)').ok, false);
});
