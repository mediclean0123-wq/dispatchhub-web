'use strict';

/**
 * pc-customer-property.js（物件画面の編集 CP-4c）の純関数テスト。
 * 物件請求マスタ（prop_billing_master）の「請求書グループ・請求先」を既存 masterSheetUpdate で
 * 編集するための差分（changes）・リクエスト組み立て・請求先の自由入力警告、
 * および請求先の食い違い（ICalLinks.BillingTo ≠ 物件請求マスタ.請求先）を直す 2 本の
 * リクエスト組み立て（masterUpdateProperty / masterSheetUpdate）を確かめる。
 *
 * 公開リポジトリのため、実在の物件名・請求先名・金額は使わない（すべてダミー）。
 */

const assert = require('assert');
const {
  PROP_BILLING_EDIT_SPECS_,
  propBillingDiffChanges_,
  buildPropBillingUpdateRequest_,
  partnerNameWarning_,
  mismatchFixView_,
  buildAlignIcalToMaster_,
  buildAlignMasterToIcal_
} = require('./_webroot').webRequire('pc-customer-property.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

console.log('\npc-customer-property（CP-4c 物件画面の編集・食い違い直し）');

// getProperty が返す billing 行の形（CP-4a で rowToken 付き）
function dummyBilling() {
  return {
    found: true,
    rowNumber: 5,
    rowToken: 'tok-billing-1',
    fields: {
      '物件名':         '物件ダミー',
      '単価':           8000,
      '請求先':         '請求先ダミーA',
      '請求書グループ': 'グループA',
      'リネン':         'あり',
      '備品代行':       'なし',
      'ごみ回収':       'なし',
      '備考':           'メモ'
    }
  };
}

// ── 仕様（specs）────────────────────────────────────────────────────────────

test('PROP_BILLING_EDIT_SPECS_: 編集対象は 請求書グループ・請求先 の 2 項目だけ（キー列は含めない）', function () {
  const cols = PROP_BILLING_EDIT_SPECS_.map(s => s.col);
  assert.deepStrictEqual(cols, ['請求書グループ', '請求先']);
  assert.ok(cols.indexOf('物件名') < 0, '物件名（キー列）は編集フォームに出さない');
  assert.ok(cols.indexOf('単価') < 0, '単価は CP-4c の範囲外');
});

// ── 差分（changes）──────────────────────────────────────────────────────────

test('propBillingDiffChanges_: 何も変えなければ空', function () {
  const b = dummyBilling();
  const form = { '請求書グループ': 'グループA', '請求先': '請求先ダミーA' };
  assert.deepStrictEqual(propBillingDiffChanges_(b.fields, form), {});
});

test('propBillingDiffChanges_: 請求書グループだけ変えれば請求書グループだけ返る', function () {
  const b = dummyBilling();
  const form = { '請求書グループ': 'グループB', '請求先': '請求先ダミーA' };
  assert.deepStrictEqual(propBillingDiffChanges_(b.fields, form), { '請求書グループ': 'グループB' });
});

test('propBillingDiffChanges_: 請求先を変えれば請求先だけ返る（前後の空白は落とす）', function () {
  const b = dummyBilling();
  const form = { '請求書グループ': 'グループA', '請求先': '  請求先ダミーB  ' };
  assert.deepStrictEqual(propBillingDiffChanges_(b.fields, form), { '請求先': '請求先ダミーB' });
});

test('propBillingDiffChanges_: キー列（物件名）がフォームに混ざっても changes に出ない', function () {
  const b = dummyBilling();
  const form = { '請求書グループ': 'グループA', '請求先': '請求先ダミーA', '物件名': '別物件', '単価': '9999' };
  assert.deepStrictEqual(propBillingDiffChanges_(b.fields, form), {});
});

// ── リクエスト組み立て（masterSheetUpdate prop_billing_master）───────────────

test('buildPropBillingUpdateRequest_: 正しい本文（sheetId・物件名キー・rowToken・changes）', function () {
  const b = dummyBilling();
  const body = buildPropBillingUpdateRequest_('物件ダミー', b, { '請求書グループ': 'グループB' });
  assert.deepStrictEqual(body, {
    action: 'masterSheetUpdate',
    sheetId: 'prop_billing_master',
    rowNumber: 5,
    expectedKey: { '物件名': '物件ダミー' },
    rowToken: 'tok-billing-1',
    changes: { '請求書グループ': 'グループB' }
  });
  assert.ok(!('物件名' in body.changes), 'キー列は changes に入れない（ロック）');
});

test('buildPropBillingUpdateRequest_: 変更なし／行なしは null', function () {
  const b = dummyBilling();
  assert.strictEqual(buildPropBillingUpdateRequest_('物件ダミー', b, {}), null);
  assert.strictEqual(buildPropBillingUpdateRequest_('物件ダミー', { found: false }, { '請求先': 'x' }), null);
  assert.strictEqual(buildPropBillingUpdateRequest_('', b, { '請求先': 'x' }), null);
});

// ── 請求先の自由入力警告 ──────────────────────────────────────────────────────

test('partnerNameWarning_: マスタに在る名前・空は警告なし', function () {
  const known = ['請求先ダミーA', '請求先ダミーB'];
  assert.strictEqual(partnerNameWarning_('請求先ダミーA', known), '');
  assert.strictEqual(partnerNameWarning_('', known), '');
  assert.strictEqual(partnerNameWarning_('  請求先ダミーB  ', known), '', '前後の空白は無視して一致');
});

test('partnerNameWarning_: マスタに無い名前は警告を返す（保存は妨げない＝文字列だけ）', function () {
  const known = ['請求先ダミーA'];
  const w = partnerNameWarning_('未登録の請求先', known);
  assert.ok(typeof w === 'string' && w.length > 0, '警告文が出る');
  assert.ok(w.indexOf('請求先マスタ') >= 0);
});

// ── 食い違い（⚠）の出し分けと直しリクエスト ─────────────────────────────────

test('mismatchFixView_: 食い違いが無ければ show=false', function () {
  assert.strictEqual(mismatchFixView_({ billingMismatch: { mismatch: false } }).show, false);
  assert.strictEqual(mismatchFixView_({}).show, false);
});

test('mismatchFixView_: 食い違いがあれば両側の値を返す', function () {
  const v = mismatchFixView_({ billingMismatch: {
    mismatch: true, icalBillingTo: '請求先ダミーA', billingMasterPartner: '請求先ダミーB'
  } });
  assert.strictEqual(v.show, true);
  assert.strictEqual(v.icalBillingTo, '請求先ダミーA');
  assert.strictEqual(v.billingMasterPartner, '請求先ダミーB');
});

test('buildAlignIcalToMaster_（おすすめ）: ICalLinks.BillingTo ← 物件請求マスタ.請求先', function () {
  const ical = { rowNumber: 3, rowToken: 'tok-ical-1' };
  const body = buildAlignIcalToMaster_('物件ダミー', ical, '請求先ダミーB');
  assert.deepStrictEqual(body, {
    action: 'masterUpdateProperty',
    rowNumber: 3,
    expectedPropertyName: '物件ダミー',
    rowToken: 'tok-ical-1',
    changes: { 'BillingTo': '請求先ダミーB' }
  });
});

test('buildAlignIcalToMaster_: rowNumber/rowToken が無ければ null', function () {
  assert.strictEqual(buildAlignIcalToMaster_('物件ダミー', { rowNumber: 3 }, 'x'), null);
  assert.strictEqual(buildAlignIcalToMaster_('物件ダミー', { rowToken: 't' }, 'x'), null);
  assert.strictEqual(buildAlignIcalToMaster_('', { rowNumber: 3, rowToken: 't' }, 'x'), null);
});

test('buildAlignMasterToIcal_: 物件請求マスタ.請求先 ← ICalLinks.BillingTo', function () {
  const b = dummyBilling();
  const body = buildAlignMasterToIcal_('物件ダミー', b, '請求先ダミーA');
  assert.deepStrictEqual(body, {
    action: 'masterSheetUpdate',
    sheetId: 'prop_billing_master',
    rowNumber: 5,
    expectedKey: { '物件名': '物件ダミー' },
    rowToken: 'tok-billing-1',
    changes: { '請求先': '請求先ダミーA' }
  });
});

test('buildAlignMasterToIcal_: 物件請求マスタに行が無ければ null', function () {
  assert.strictEqual(buildAlignMasterToIcal_('物件ダミー', { found: false }, 'x'), null);
});

// ── read→edit 往復（getProperty の rowToken をそのまま update に渡せる）──────────

test('read→edit 往復：billing.rowToken をそのまま masterSheetUpdate に渡せる', function () {
  const b = dummyBilling();                         // getProperty の billing（rowToken 付き）
  const form = { '請求書グループ': 'グループA', '請求先': '請求先ダミーC' };
  const changes = propBillingDiffChanges_(b.fields, form);
  const body = buildPropBillingUpdateRequest_('物件ダミー', b, changes);
  assert.strictEqual(body.rowToken, 'tok-billing-1');
  assert.deepStrictEqual(body.changes, { '請求先': '請求先ダミーC' });
});

console.log('  ' + passed + ' passed');
