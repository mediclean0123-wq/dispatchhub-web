'use strict';

/**
 * pc-sales.js の行編集＋確定モデル用の純粋関数テスト（2026-12-26）。
 * データは全てダミー（実在の請求先・物件・金額は使わない）。
 */

const assert = require('assert');
const path   = require('path');
const S = require('./_webroot').webRequire('pc-sales.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + e.message); process.exitCode = 1; }
}

console.log('pc-sales.js（行編集＋確定モデル）');

// ── 摘要の形（名前 M/d,d）の見分け ──────────────────────────────────────────

test('parseCleaningName_：清掃形は名前と日付に分ける', () => {
  assert.deepStrictEqual(S.parseCleaningName_('物件P 12/5'),      { ok: true, base: '物件P', datePart: '12/5', suffix: '' });
  assert.deepStrictEqual(S.parseCleaningName_('物件P 12/5,8,10'), { ok: true, base: '物件P', datePart: '12/5,8,10', suffix: '' });
  assert.deepStrictEqual(S.parseCleaningName_('物件 名 1/1'),     { ok: true, base: '物件 名', datePart: '1/1', suffix: '' });
});

test('parseCleaningName_：清掃形でなければ ok:false', () => {
  assert.strictEqual(S.parseCleaningName_('物件P ゴミ回収').ok, false);
  assert.strictEqual(S.parseCleaningName_('管理費').ok, false);
  assert.strictEqual(S.parseCleaningName_('').ok, false);
});

test('countDays_：日付の数が回数', () => {
  assert.strictEqual(S.countDays_('12/5'), 1);
  assert.strictEqual(S.countDays_('12/5,8,10'), 3);
  assert.strictEqual(S.countDays_(''), 0);
});

test('buildCleaningName_：名前＋日付で摘要に戻す', () => {
  assert.strictEqual(S.buildCleaningName_('物件P', '12/5,8'), '物件P 12/5,8');
});

// ── 編集フォームの初期値・調整後の値 ────────────────────────────────────────

test('lineFormModel_：清掃形は cleaning・それ以外は plain', () => {
  const a = S.lineFormModel_({ name: '物件P 12/5,8', unitPrice: 10000, taxRate: '10%' });
  assert.strictEqual(a.mode, 'cleaning');
  assert.strictEqual(a.base, '物件P');
  assert.strictEqual(a.datePart, '12/5,8');
  const b = S.lineFormModel_({ name: '管理費', qty: 1, unitPrice: 5000, taxRate: '10%' });
  assert.strictEqual(b.mode, 'plain');
  assert.strictEqual(b.name, '管理費');
});

test('buildLineEditNewValue_：清掃形は回数を日付の数から入れる', () => {
  const nv = S.buildLineEditNewValue_({ mode: 'cleaning', base: '物件P', datePart: '12/5,8,10', unitPrice: '12000', taxRate: '10%' });
  assert.deepStrictEqual(nv, { name: '物件P 12/5,8,10', qty: 3, unitPrice: 12000, taxRate: '10%' });
});

test('buildLineEditNewValue_：それ以外は摘要・数量・単価・税率をそのまま', () => {
  const nv = S.buildLineEditNewValue_({ mode: 'plain', name: '管理費', qty: '2', unitPrice: '5,000', taxRate: '10%' });
  assert.deepStrictEqual(nv, { name: '管理費', qty: 2, unitPrice: 5000, taxRate: '10%' });
});

test('lineAdjustRequest_：origValue・newValue を JSON 文字列にする', () => {
  const body = S.lineAdjustRequest_({ kind: '行修正', yearMonth: '2026-12', partner: '請求先A',
    ident: { subject: '12月 請負分', name: '物件P 12/5', unitPrice: 10000, qty: 1, occ: 0 },
    newValue: { name: '物件P 12/5', qty: 1, unitPrice: 12000, taxRate: '10%' } });
  assert.strictEqual(body.action, 'addBillingAdjustment');
  assert.strictEqual(body.kind, '行修正');
  assert.strictEqual(body.partner, '請求先A');
  assert.deepStrictEqual(JSON.parse(body.origValue).name, '物件P 12/5');
  assert.deepStrictEqual(JSON.parse(body.newValue).unitPrice, 12000);
});

// ── 状態バッジ・絞り込み・集計 ──────────────────────────────────────────────

test('partnerBadge_：状態ごとのバッジ', () => {
  // 一覧のバッジは短く1行（詳しい文言はプレビューのバナー）
  assert.deepStrictEqual(S.partnerBadge_({ state: '未' }), { label: '未チェック', cls: 'todo' });
  assert.deepStrictEqual(S.partnerBadge_({ state: '未', hasUnmatched: true }), { label: '要確認', cls: 'warn' });
  assert.deepStrictEqual(S.partnerBadge_({ state: '確定' }), { label: 'チェック済み', cls: 'ok' });
  assert.deepStrictEqual(S.partnerBadge_({ state: '確定', changedAfterFinalize: true }), { label: '要確認', cls: 'warn' });
  assert.deepStrictEqual(S.partnerBadge_({ state: '対象外' }), { label: '送付なし', cls: 'warn' });
});

test('filterPartners_：未確定だけ／要確認だけ', () => {
  const ps = [
    { billingName: 'A', state: '確定' },
    { billingName: 'B', state: '未' },
    { billingName: 'C', state: '確定', changedAfterFinalize: true },
    { billingName: 'D', state: '未', hasUnmatched: true },
    { billingName: 'E', state: '対象外' }
  ];
  assert.deepStrictEqual(S.filterPartners_(ps, '').map(p => p.billingName), ['A', 'B', 'C', 'D', 'E']);
  assert.deepStrictEqual(S.filterPartners_(ps, 'unconfirmed').map(p => p.billingName), ['B', 'D']);
  assert.deepStrictEqual(S.filterPartners_(ps, 'attention').map(p => p.billingName), ['C', 'D']);
});

test('confirmedCounts_：確定/対象外の数・要確認の数・合計', () => {
  const ps = [
    { state: '確定', total: 1000 },
    { state: '対象外', total: 0 },
    { state: '未', total: 500, hasUnmatched: true },
    { state: '確定', total: 2000, changedAfterFinalize: true }
  ];
  const c = S.confirmedCounts_(ps);
  assert.strictEqual(c.partnerCount, 4);
  assert.strictEqual(c.confirmedCount, 3);   // 確定2＋対象外1
  assert.strictEqual(c.attentionCount, 2);   // 当たらない修正1＋確定後変更1
  assert.strictEqual(c.totalAmount, 3500);
});

// ── 確定後の変更の表示・CSV ゲート ──────────────────────────────────────────

test('changeDetailText_：増えた/減った/変わった行を文にする', () => {
  const t = S.changeDetailText_({
    added:   [{ n: '鍵交換', q: 1, u: 8000, t: '10%' }],
    removed: [{ n: 'ゴミ回収', q: 1, u: 5000, t: '10%' }],
    changed: [{ name: '物件P 12/5', from: { n: '物件P 12/5', q: 1, u: 10000, t: '10%' }, to: { n: '物件P 12/5', q: 1, u: 11000, t: '10%' } }]
  });
  assert.strictEqual(t.added.length, 1);
  assert.ok(t.added[0].indexOf('鍵交換') >= 0);
  assert.ok(t.removed[0].indexOf('ゴミ回収') >= 0);
  assert.ok(t.changed[0].indexOf('→') >= 0);
});

test('csvDownloadReason_：全て確定なら空・そうでなければ理由', () => {
  assert.strictEqual(S.csvDownloadReason_({ ok: true, allConfirmed: true }), '');
  assert.ok(S.csvDownloadReason_({ ok: true, allConfirmed: false, reason: 'has_unfinalized' }).indexOf('未チェック') >= 0);
  assert.ok(S.csvDownloadReason_({ ok: true, allConfirmed: false, reason: 'no_partners' }).indexOf('請求先') >= 0);
  assert.ok(S.csvDownloadReason_(null).length > 0);
});

console.log('  —— ' + passed + ' passed');
