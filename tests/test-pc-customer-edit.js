'use strict';

/**
 * pc-customer-property.js（顧客画面の編集 CP-4b）の純関数テスト。
 * 請求先マスタ（partner_master）を既存 masterSheetUpdate で編集するための
 * フォーム項目・差分（changes）・リクエスト組み立てを確かめる。
 *
 * 公開リポジトリのため、実在の請求先名・金額・住所・メールは使わない（すべてダミー）。
 */

const assert = require('assert');
const {
  PARTNER_EDIT_SPECS_,
  partnerEditNormalize_,
  partnerSelectOptions_,
  partnerDiffChanges_,
  buildPartnerUpdateRequest_
} = require('./_webroot').webRequire('pc-customer-property.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

console.log('\npc-customer-property（CP-4b 顧客画面の編集）');

// 1 行ぶんのダミー（master.fields。number 列は数値 or 空文字で来る）
function dummyFields() {
  return {
    '請求書グループ':     'グループA',
    '件名パターン':       '{month}月ぶん',
    '支払期日':           '翌月末日',
    '備品代行費の方式':   '固定額',
    '備品代行費の名称':   '代行費',
    '備品代行費の金額':   5000,
    '備品実費のまとめ方': 'まとめる',
    'ゴミ回収の方式':     '袋単位',
    'ゴミ回収の対応費':   1000,
    'ゴミ回収の袋単価':   100,
    '請求書の備考':       '備考ダミー',
    '送付方法':           'メール',
    '送付先':             'dummy@example.com',
    '宛先メモ':           'ダミー担当',
    '税の方式':           '',
    'エリア':             '東京',
    '別名':               'べつめいA'
  };
}

// フォームの初期値（表示値＝元の値を文字列化したもの）を作る。
function formFromFields(fields) {
  const f = {};
  PARTNER_EDIT_SPECS_.forEach(function (spec) {
    const v = fields[spec.col];
    f[spec.col] = (v == null) ? '' : String(v);
  });
  return f;
}

// ── 仕様（specs）────────────────────────────────────────────────────────────

test('PARTNER_EDIT_SPECS_: キー列（請求先）は編集対象に含めない（ロック）', function () {
  const cols = PARTNER_EDIT_SPECS_.map(s => s.col);
  assert.ok(cols.indexOf('請求先') < 0, '請求先 はフォームに出さない');
  // 計画 §3-1 の 17 項目
  assert.ok(cols.indexOf('税の方式') >= 0 && cols.indexOf('エリア') >= 0 && cols.indexOf('別名') >= 0);
  assert.ok(cols.indexOf('送付方法') >= 0 && cols.indexOf('支払期日') >= 0);
});

// ── 正規化 ───────────────────────────────────────────────────────────────────

test('partnerEditNormalize_: number は ¥・カンマを外し、空は空', function () {
  const num = { type: 'number' };
  assert.strictEqual(partnerEditNormalize_(num, '¥5,000'), '5000');
  assert.strictEqual(partnerEditNormalize_(num, 5000), '5000');
  assert.strictEqual(partnerEditNormalize_(num, ''), '');
  assert.strictEqual(partnerEditNormalize_(num, null), '');
});

test('partnerEditNormalize_: text は trim', function () {
  const txt = { type: 'text' };
  assert.strictEqual(partnerEditNormalize_(txt, '  あり  '), 'あり');
  assert.strictEqual(partnerEditNormalize_(txt, null), '');
});

// ── 選択肢 ───────────────────────────────────────────────────────────────────

test('partnerSelectOptions_: 現在値が選択肢にあれば selected が付く', function () {
  const spec = { type: 'select', options: [{ value: '東京', label: '東京' }, { value: '大阪', label: '大阪' }] };
  const opts = partnerSelectOptions_(spec, '大阪');
  assert.strictEqual(opts.length, 2);
  assert.strictEqual(opts.find(o => o.value === '大阪').selected, true);
  assert.strictEqual(opts.find(o => o.value === '東京').selected, false);
});

test('partnerSelectOptions_: 選択肢に無い現在値は先頭に足して値を保つ', function () {
  const spec = { type: 'select', options: [{ value: '東京', label: '東京' }, { value: '大阪', label: '大阪' }] };
  const opts = partnerSelectOptions_(spec, '名古屋');
  assert.strictEqual(opts.length, 3);
  assert.strictEqual(opts[0].value, '名古屋');
  assert.strictEqual(opts[0].selected, true);
});

test('partnerSelectOptions_: 税の方式の空（内税）が既定で選べる', function () {
  const spec = PARTNER_EDIT_SPECS_.find(s => s.col === '税の方式');
  const opts = partnerSelectOptions_(spec, '');
  assert.strictEqual(opts.find(o => o.value === '').selected, true, '空＝内税が選択');
  assert.ok(opts.some(o => o.value === '外税'), '外税の選択肢がある');
});

// ── 差分（changes）──────────────────────────────────────────────────────────

test('partnerDiffChanges_: 何も変えなければ空（全成功/全中止の前に無駄打ちしない）', function () {
  const fields = dummyFields();
  const changes = partnerDiffChanges_(fields, formFromFields(fields));
  assert.deepStrictEqual(changes, {});
});

test('partnerDiffChanges_: 変えた列だけを返す', function () {
  const fields = dummyFields();
  const form = formFromFields(fields);
  form['請求書グループ'] = 'グループB';
  form['別名'] = 'べつめいB';
  const changes = partnerDiffChanges_(fields, form);
  assert.deepStrictEqual(changes, { '請求書グループ': 'グループB', '別名': 'べつめいB' });
});

test('partnerDiffChanges_: number は数値として比べる（¥5,000 と 5000 は同じ＝変更なし）', function () {
  const fields = dummyFields();
  const form = formFromFields(fields);
  form['備品代行費の金額'] = '¥5,000';   // 表示を変えても数値は同じ
  const changes = partnerDiffChanges_(fields, form);
  assert.ok(!('備品代行費の金額' in changes), '同じ金額は changes に入れない');
});

test('partnerDiffChanges_: number を実際に変えれば数値文字列で入る', function () {
  const fields = dummyFields();
  const form = formFromFields(fields);
  form['ゴミ回収の袋単価'] = '150';
  const changes = partnerDiffChanges_(fields, form);
  assert.deepStrictEqual(changes, { 'ゴミ回収の袋単価': '150' });
});

test('partnerDiffChanges_: 税の方式を空→外税に変えられる', function () {
  const fields = dummyFields();          // 税の方式='' （内税）
  const form = formFromFields(fields);
  form['税の方式'] = '外税';
  const changes = partnerDiffChanges_(fields, form);
  assert.deepStrictEqual(changes, { '税の方式': '外税' });
});

test('partnerDiffChanges_: キー列（請求先）はフォームに来ても changes に出ない', function () {
  const fields = dummyFields();
  const form = formFromFields(fields);
  form['請求先'] = '別の請求先';          // 万一混ざっても
  const changes = partnerDiffChanges_(fields, form);
  assert.ok(!('請求先' in changes), '請求先 は specs に無いので無視される');
});

// ── リクエスト組み立て ───────────────────────────────────────────────────────

test('buildPartnerUpdateRequest_: 正しい本文（sheetId・expectedKey・rowToken・changes）', function () {
  const master = { found: true, rowNumber: 7, rowToken: 'abc12345', fields: dummyFields() };
  const body = buildPartnerUpdateRequest_('請求先ダミー', master, { '別名': 'べつめいB' });
  assert.deepStrictEqual(body, {
    action: 'masterSheetUpdate',
    sheetId: 'partner_master',
    rowNumber: 7,
    expectedKey: { '請求先': '請求先ダミー' },
    rowToken: 'abc12345',
    changes: { '別名': 'べつめいB' }
  });
  assert.ok(!('請求先' in body.changes), 'キー列は changes に入れない（ロック）');
});

test('buildPartnerUpdateRequest_: 変更が無ければ null', function () {
  const master = { found: true, rowNumber: 7, rowToken: 'abc12345', fields: dummyFields() };
  assert.strictEqual(buildPartnerUpdateRequest_('請求先ダミー', master, {}), null);
  assert.strictEqual(buildPartnerUpdateRequest_('請求先ダミー', master, null), null);
});

test('buildPartnerUpdateRequest_: master が無い／見つからないときは null', function () {
  assert.strictEqual(buildPartnerUpdateRequest_('請求先ダミー', null, { '別名': 'x' }), null);
  assert.strictEqual(buildPartnerUpdateRequest_('請求先ダミー', { found: false }, { '別名': 'x' }), null);
});

test('read→edit 往復：getCustomer の master.rowToken をそのまま update に渡せる', function () {
  // getCustomer が返す master の形（CP-4a）
  const master = { found: true, rowNumber: 12, rowToken: 'deadbeef', fields: dummyFields() };
  const form = formFromFields(master.fields);
  form['送付方法'] = '郵送';
  const changes = partnerDiffChanges_(master.fields, form);
  const body = buildPartnerUpdateRequest_('請求先ダミー', master, changes);
  assert.strictEqual(body.rowToken, 'deadbeef');
  assert.deepStrictEqual(body.changes, { '送付方法': '郵送' });
});

console.log('  ' + passed + ' passed');
