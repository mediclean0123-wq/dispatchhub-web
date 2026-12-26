'use strict';

/**
 * pc-customer-property.js（顧客・物件タブ CP-2）の純関数テスト。
 * API（getProperty / getCustomer）の返事を、表示用の行づくりに正しく変換できるか確かめる。
 * 入室情報（Password・CheckinTime）は物件詳細の行に出す／連絡先は freee の全列を空除きで出す 等。
 * 実在の物件名・オーナー名・金額・住所は使わない（すべてダミー）。
 */

const assert = require('assert');
const {
  formatYen_, fmtVal_,
  propEntryRows_, propBillingRows_, mismatchNote_,
  custContactRows_, billingStatusView_
} = require('./_webroot').webRequire('pc-customer-property.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

console.log('\npc-customer-property（CP-2 表示変換）');

// ── 金額・空値 ───────────────────────────────────────────────────────────────

test('formatYen_: 数値・文字列・空', function () {
  assert.strictEqual(formatYen_(10000), '¥10,000');
  assert.strictEqual(formatYen_('12,000'), '¥12,000');
  assert.strictEqual(formatYen_(''), '—');
  assert.strictEqual(formatYen_(null), '—');
});

test('fmtVal_: 空は —', function () {
  assert.strictEqual(fmtVal_('あり'), 'あり');
  assert.strictEqual(fmtVal_(''), '—');
  assert.strictEqual(fmtVal_(null), '—');
  assert.strictEqual(fmtVal_(0), '0');
});

// ── 物件詳細 ───────────────────────────────────────────────────────────────

const PROP = {
  ok: true,
  propertyName: '物件X',
  ical: { checkinTime: '15:00', password: 'DUMMYPW', area: 'エリアA', active: 'TRUE', billingTo: '請求先1' },
  billing: { found: true, fields: { '単価': 10000, '請求先': '請求先9', 'リネン': 'あり', '請求書グループ': '', '備品代行': '', 'ごみ回収': '', '備考': '' } },
  billingMismatch: { mismatch: true, icalBillingTo: '請求先1', billingMasterPartner: '請求先9' }
};

test('propEntryRows_: 入室情報（Password・CheckinTime）を行として出す', function () {
  const rows = propEntryRows_(PROP);
  const pw = rows.find(r => r.label === 'パスワード');
  const ci = rows.find(r => r.label === 'チェックイン');
  assert.ok(pw && pw.value === 'DUMMYPW', 'パスワードを表示（詳細のみ）');
  assert.ok(pw.sensitive === true, 'sensitive 印が付く');
  assert.strictEqual(ci.value, '15:00');
});

test('propEntryRows_: 空でも行は必ず返る（— 表示）', function () {
  const rows = propEntryRows_({ ical: {} });
  assert.strictEqual(rows.length, 2);
  assert.strictEqual(rows.find(r => r.label === 'パスワード').value, '—');
});

test('propBillingRows_: 単価は ¥ 表示・請求先は isPartner 印', function () {
  const rows = propBillingRows_(PROP);
  assert.strictEqual(rows.find(r => r.label === '単価').value, '¥10,000');
  const p = rows.find(r => r.label === '請求先');
  assert.strictEqual(p.isPartner, true, '請求先は相互リンク対象');
  assert.strictEqual(p.partner, '請求先9', '正本（物件請求マスタ）の請求先');
});

test('mismatchNote_: 食い違いがあれば両方の請求先を含む注意文', function () {
  const note = mismatchNote_(PROP);
  assert.ok(note.indexOf('請求先1') >= 0 && note.indexOf('請求先9') >= 0);
  assert.strictEqual(mismatchNote_({ billingMismatch: { mismatch: false } }), '');
});

// ── 顧客詳細 ───────────────────────────────────────────────────────────────

test('custContactRows_: freee の全列を空・キー列を除いて出す', function () {
  const d = { freee: { found: true, fields: {
    '名前（通称）': '請求先1',          // キー列 → 出さない
    '取引先名称': '株式会社ダミー',
    '取引先郵便番号': '',               // 空 → 出さない
    '取引先担当者氏名': '担当甲'
  } } };
  const rows = custContactRows_(d);
  const labels = rows.map(r => r.label);
  assert.ok(labels.indexOf('名前（通称）') < 0, 'キー列は出さない');
  assert.ok(labels.indexOf('取引先郵便番号') < 0, '空は出さない');
  assert.deepStrictEqual(labels, ['取引先名称', '取引先担当者氏名']);
});

test('custContactRows_: freee が無ければ空配列', function () {
  assert.deepStrictEqual(custContactRows_({ freee: { found: false, fields: {} } }), []);
  assert.deepStrictEqual(custContactRows_({}), []);
});

test('billingStatusView_: 請求データ無しは muted', function () {
  const v = billingStatusView_({ billing: { available: false } });
  assert.strictEqual(v.cls, 'muted');
});

test('billingStatusView_: チェック済みは ok・未チェックは warn・合計を含む', function () {
  const ok = billingStatusView_({ billing: { available: true, found: true, yearMonth: '2026-12', total: 10000, detailCount: 2, checked: true, warnings: [] } });
  assert.strictEqual(ok.cls, 'ok');
  assert.ok(ok.text.indexOf('¥10,000') >= 0);
  assert.ok(ok.text.indexOf('チェック済み') >= 0);
  const warn = billingStatusView_({ billing: { available: true, found: true, yearMonth: '2026-12', total: 10000, detailCount: 2, checked: false, warnings: ['要確認1'] } });
  assert.strictEqual(warn.cls, 'warn');
  assert.deepStrictEqual(warn.warnings, ['要確認1']);
});

console.log('  ' + passed + ' passed');
