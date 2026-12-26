'use strict';
// pc-sales.js の表示整形（支払期日・税率・対象月）の純関数テスト。
// 値はすべてダミー。実在の請求先名・物件名・金額・メールアドレスは使わない。

const assert = require('assert');
const m = require('./_webroot').webRequire('pc-sales.js');

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log('  ok - ' + name);
}

// ── formatDueDate_（issue #1）─────────────────────────────────────────────────
console.log('formatDueDate_');

check('JS Date.toString() 文字列 → YYYY-MM-DD', () => {
  assert.strictEqual(
    m.formatDueDate_('Sun Jan 17 2027 00:00:00 GMT+0900 (日本標準時)'),
    '2027-01-17');
});

check('別の月名・2桁日も整形できる', () => {
  assert.strictEqual(
    m.formatDueDate_('Wed Nov 25 2026 00:00:00 GMT+0900 (日本標準時)'),
    '2026-11-25');
});

check('1桁の日は 0 埋めする', () => {
  assert.strictEqual(
    m.formatDueDate_('Mon Dec 7 2026 00:00:00 GMT+0900 (日本標準時)'),
    '2026-12-07');
});

check('すでに YYYY-MM-DD はそのまま通す', () => {
  assert.strictEqual(m.formatDueDate_('2027-01-17'), '2027-01-17');
});

check('空欄・null・undefined は空文字', () => {
  assert.strictEqual(m.formatDueDate_(''), '');
  assert.strictEqual(m.formatDueDate_('   '), '');
  assert.strictEqual(m.formatDueDate_(null), '');
  assert.strictEqual(m.formatDueDate_(undefined), '');
});

check('想定外の文字列はそのまま通す（壊さない）', () => {
  assert.strictEqual(m.formatDueDate_('未定'), '未定');
  assert.strictEqual(m.formatDueDate_('2027/01/17'), '2027/01/17');
});

// ── formatTaxRate_（issue #2）─────────────────────────────────────────────────
console.log('formatTaxRate_');

check('0.1（数値）→ 10%', () => {
  assert.strictEqual(m.formatTaxRate_(0.1), '10%');
});

check('"0.1"（文字列）→ 10%', () => {
  assert.strictEqual(m.formatTaxRate_('0.1'), '10%');
});

check('0 / "0" → 0%', () => {
  assert.strictEqual(m.formatTaxRate_(0), '0%');
  assert.strictEqual(m.formatTaxRate_('0'), '0%');
});

check('0.08 → 8%（他の割合も）', () => {
  assert.strictEqual(m.formatTaxRate_(0.08), '8%');
});

check('空・null・undefined → —', () => {
  assert.strictEqual(m.formatTaxRate_(''), '—');
  assert.strictEqual(m.formatTaxRate_('   '), '—');
  assert.strictEqual(m.formatTaxRate_(null), '—');
  assert.strictEqual(m.formatTaxRate_(undefined), '—');
});

check('すでに「10%」等の % 付き文字列はそのまま', () => {
  assert.strictEqual(m.formatTaxRate_('10%'), '10%');
  assert.strictEqual(m.formatTaxRate_('8%'), '8%');
});

check('1 より大きい想定外の値はそのまま', () => {
  assert.strictEqual(m.formatTaxRate_(10), '10');
  assert.strictEqual(m.formatTaxRate_('10'), '10');
  assert.strictEqual(m.formatTaxRate_(1.5), '1.5');
});

check('数字でない文字列はそのまま', () => {
  assert.strictEqual(m.formatTaxRate_('非課税'), '非課税');
});

// ── resolveYearMonth_（issue #3）──────────────────────────────────────────────
console.log('resolveYearMonth_');

check('data.yearMonth が有効ならそれを使う', () => {
  assert.strictEqual(
    m.resolveYearMonth_({ yearMonth: '2026-12' }, { yearMonth: '2026-11' }),
    '2026-12');
});

check('data.yearMonth が空なら status.yearMonth で補う', () => {
  assert.strictEqual(
    m.resolveYearMonth_({ yearMonth: '' }, { yearMonth: '2026-12' }),
    '2026-12');
});

check('data.yearMonth が無い（最終形ビュー）でも status で補う', () => {
  assert.strictEqual(
    m.resolveYearMonth_({ ok: true, partners: [] }, { yearMonth: '2026-12' }),
    '2026-12');
});

check('どちらも無ければ空文字（呼び出し側で — にする）', () => {
  assert.strictEqual(m.resolveYearMonth_({}, {}), '');
  assert.strictEqual(m.resolveYearMonth_(null, null), '');
});

check('data が YYYY-MM でない値でも status が有効ならそちらを優先', () => {
  assert.strictEqual(
    m.resolveYearMonth_({ yearMonth: '2026' }, { yearMonth: '2026-12' }),
    '2026-12');
});

console.log('\npc-sales 表示整形: ' + passed + ' 件すべて通過');
