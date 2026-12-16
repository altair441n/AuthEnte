'use strict';

const PinyinMatch = require('pinyin-match');
const { parseEnteCodeUri, generateOtp, formatOtpDisplay } = require('./otp');

function normalizeText(value) {
  return String(value || '').trim().toLowerCase();
}

function matchText(target, query) {
  if (!query) return true;
  if (!target) return false;
  const hay = String(target);
  if (hay.toLowerCase().includes(query)) return true;
  try {
    return Boolean(PinyinMatch.match(hay, query));
  } catch (_) {
    return false;
  }
}

function scoreEntry(entry, query) {
  if (!query) return 0;
  const q = query.toLowerCase();
  const issuer = normalizeText(entry.issuer);
  const account = normalizeText(entry.account);
  const note = normalizeText(entry.note);

  if (issuer === q) return 100;
  if (issuer.startsWith(q)) return 85;
  if (account === q) return 80;
  if (account.startsWith(q)) return 70;
  if (issuer.includes(q)) return 60;
  if (account.includes(q)) return 50;
  if (note.includes(q)) return 30;
  if (matchText(entry.issuer, q)) return 45;
  if (matchText(entry.account, q)) return 35;
  if (matchText(entry.note, q)) return 20;
  return -1;
}

function buildVaultIndex(rawDecryptedEntities = []) {
  const entries = [];
  const byId = new Map();
  const tagSet = new Set();

  for (const item of rawDecryptedEntities) {
    if (!item || !item.id || typeof item.uriString !== 'string') continue;
    try {
      const parsed = parseEnteCodeUri(item.id, item.uriString);
      if (parsed.trashed) continue;
      parsed.updatedAt = Number(item.updatedAt) || 0;
      for (const t of parsed.tags || []) {
        tagSet.add(t);
      }
      entries.push(parsed);
      byId.set(parsed.id, parsed);
    } catch (_) {
      // 跳过无法解析的历史异常条目
    }
  }

  entries.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    const issuerCmp = String(a.issuer || '').localeCompare(String(b.issuer || ''), 'zh-CN', { sensitivity: 'base' });
    if (issuerCmp !== 0) return issuerCmp;
    return String(a.account || '').localeCompare(String(b.account || ''), 'zh-CN', { sensitivity: 'base' });
  });

  const tags = [...tagSet].sort((a, b) => a.localeCompare(b, 'zh-CN', { sensitivity: 'base' }));

  return {
    entries,
    byId,
    tags,
    counts: computeCounts(entries)
  };
}

function computeCounts(entries) {
  const counts = {
    total: entries.length,
    pinned: 0,
    totp: 0,
    hotp: 0,
    steam: 0
  };
  for (const e of entries) {
    if (e.pinned) counts.pinned += 1;
    if (e.type === 'totp') counts.totp += 1;
    else if (e.type === 'hotp') counts.hotp += 1;
    else if (e.type === 'steam') counts.steam += 1;
  }
  return counts;
}

function matchesCategory(entry, category) {
  if (!category || category === 'all') return true;
  if (category === 'pinned') return Boolean(entry.pinned);
  return entry.type === category;
}

function queryVault(index, options = {}) {
  if (!index || !Array.isArray(index.entries)) {
    return { items: [], tags: [], counts: computeCounts([]), total: 0 };
  }

  const category = options.category || 'all';
  const tag = String(options.tag || '').trim();
  const query = String(options.query || '').trim().toLowerCase();
  const recents = options.recents && typeof options.recents === 'object' ? options.recents : {};
  const showRecents = options.showRecents !== false;
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const timeOffsetMs = Number.isFinite(options.timeOffsetMs) ? options.timeOffsetMs : 0;

  const matched = [];
  for (const entry of index.entries) {
    if (!matchesCategory(entry, category)) continue;
    if (tag === '__none__') {
      if (Array.isArray(entry.tags) && entry.tags.length > 0) continue;
    } else if (tag && !(Array.isArray(entry.tags) && entry.tags.includes(tag))) {
      continue;
    }
    const score = query ? scoreEntry(entry, query) : 0;
    if (query && score < 0) continue;
    matched.push({
      entry,
      score,
      recentAt: showRecents ? (Number(recents[entry.id]) || 0) : 0
    });
  }

  matched.sort((a, b) => {
    if (query && a.score !== b.score) return b.score - a.score;
    if (!query && a.entry.pinned !== b.entry.pinned) return a.entry.pinned ? -1 : 1;
    if (!query && showRecents && a.recentAt !== b.recentAt) return b.recentAt - a.recentAt;
    const issuerCmp = String(a.entry.issuer || '').localeCompare(String(b.entry.issuer || ''), 'zh-CN', { sensitivity: 'base' });
    if (issuerCmp !== 0) return issuerCmp;
    return String(a.entry.account || '').localeCompare(String(b.entry.account || ''), 'zh-CN', { sensitivity: 'base' });
  });

  const items = matched.map(({ entry, recentAt }) => {
    let otp = null;
    try {
      otp = generateOtp(entry, nowMs, timeOffsetMs);
    } catch (_) {}
    return {
      id: entry.id,
      type: entry.type,
      issuer: entry.issuer,
      account: entry.account,
      pinned: entry.pinned,
      note: entry.note,
      iconSrc: entry.iconSrc || '',
      iconID: entry.iconID || '',
      isRecent: recentAt > 0,
      code: otp ? otp.code : '------',
      formattedCode: otp ? formatOtpDisplay(otp.code) : '--- ---',
      nextCode: otp ? otp.nextCode : '',
      formattedNextCode: otp ? formatOtpDisplay(otp.nextCode) : '',
      period: otp ? otp.period : entry.period,
      remaining: otp ? otp.remaining : 0,
      digits: entry.digits,
      algorithm: entry.algorithm,
      counter: entry.counter
    };
  });

  return {
    items,
    tags: Array.isArray(index.tags) ? index.tags : [],
    counts: index.counts,
    total: index.entries.length
  };
}

function getEntryDetail(index, id, options = {}) {
  if (!index || !index.byId || !id) return null;
  const entry = index.byId.get(id);
  if (!entry) return null;

  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const timeOffsetMs = Number.isFinite(options.timeOffsetMs) ? options.timeOffsetMs : 0;
  let otp = null;
  try {
    otp = generateOtp(entry, nowMs, timeOffsetMs);
  } catch (_) {}

  return {
    id: entry.id,
    type: entry.type,
    issuer: entry.issuer,
    account: entry.account,
    pinned: entry.pinned,
    note: entry.note,
    iconSrc: entry.iconSrc || '',
    iconID: entry.iconID || '',
    digits: entry.digits,
    period: entry.period,
    algorithm: entry.algorithm.toUpperCase(),
    counter: entry.counter,
    updatedAt: entry.updatedAt,
    code: otp ? otp.code : '------',
    formattedCode: otp ? formatOtpDisplay(otp.code) : '--- ---',
    nextCode: otp ? otp.nextCode : '',
    formattedNextCode: otp ? formatOtpDisplay(otp.nextCode) : '',
    remaining: otp ? otp.remaining : 0,
    hasSecret: Boolean(entry.secret)
  };
}

module.exports = {
  buildVaultIndex,
  computeCounts,
  queryVault,
  getEntryDetail
};
