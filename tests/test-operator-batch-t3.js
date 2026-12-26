'use strict';

/**
 * 段階T3（まとめて反映 saveOperatorBatch）。
 *  (A) 純関数：下書き→payload 翻訳（アンカー・持ち主・レッグ seq・削除・新規・温存・crew/route 通し）と
 *      反映件数（追加・移動・削除）。
 *  (B) ドライバー契約：payload のレッグは seq 順＝下書き順、route は stopSeq を保つ（getMyDriverOps が読む形）。
 *  (C) モック往復：成功（timeline＋トークン）／競合（which・server／全照合先・部分書き込みなし）。
 *  (D) 本番経路（フェイク fetch）：action=saveOperatorBatch・date・payload・tokens・idToken。
 *  (E) 二重送信ガード・ボタン無効の契約（実ファイル）。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(require('./_webroot').webPath('operator.html'), 'utf8');
const htmlBoard = html + '\n/*--- operator-board.js（②は共通モジュールへ移設・段階3）---*/\n' + fs.readFileSync(require('./_webroot').webPath('operator-board.js'), 'utf8');
const m = html.match(/<script>\s*\n([\s\S]*?)<\/script>/);
assert.ok(m, 'インライン script が見つからない');
const mod = { exports: {} };
new Function('module', 'OperatorBoard', m[1])(mod, require('./_webroot').webRequire('operator-board.js'));
const A = mod.exports;

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

// 車A（ドライバーA）に MV1＋L1、車C（ドライバーC）は空。L1 のアンカーは実在する停車に向ける。
function real() {
  return {
    vehicles: [{ vehicleId: '車A', driver: 'ドライバーA' }, { vehicleId: '車C', driver: 'ドライバーC' }],
    crew: [{ uid: 'U1', propertyName: 'A01', cleaner: '清掃員X', role: 'LEAD', cleanerOrder: 1 }],
    route: [{ vehicleId: '車A', slot: 'AM', stopSeq: 1, propertyName: 'A01' },
            { vehicleId: '車A', slot: 'AM', stopSeq: 2, propertyName: 'A02' }],
    movements: [
      { moveId: 'MV1', vehicleOrDriver: 'ドライバーA', kind: 'リネン積込', propertyCode: 'A01', status: '完了', anchorType: 'stop', anchorRef: '車A|AM|1', anchorSub: 1, source: 'auto' },
      { moveId: 'MX', vehicleOrDriver: 'だれか', kind: '移動', propertyCode: '', status: '', anchorType: 'head', anchorRef: '', anchorSub: 1, source: 'auto' }
    ],
    legs: [{ legId: 'L1', cleaner: '清掃員Y', fromPlace: 'A02', toPlace: 'C01', driver: 'ドライバーA', seq: 1, source: 'auto', anchorType: 'stop', anchorRef: '車A|AM|2', anchorSub: 1 }],
    updatedAt: 'T1', legsUpdatedAt: 'G1', assignmentsUpdatedAt: 'A1'
  };
}
function baseAndDraft() {
  var r = real();
  var base = A.buildDraftFromTimeline_(A.buildVehicleTimeline_(r));
  var draft = A.cloneDraft_(base);
  return { r: r, base: base, draft: draft };
}

console.log('\nT3-A：下書き→payload 翻訳');
test('crew/route はそのまま通す・assignments は送らない', function () {
  var x = baseAndDraft();
  var p = A.buildBatchPayload_(x.draft, x.base, x.r);
  assert.ok(p.taskLink, 'taskLink がある');
  assert.strictEqual(p.taskLink.crew.length, 1);
  assert.strictEqual(p.taskLink.route.length, 2);
  assert.ok(!('assignments' in p), 'assignments は含めない（担当は変えないため）');
});
test('別ドライバーへ移すと driver/vehicleOrDriver が変わり、下書き外の動きは温存', function () {
  var x = baseAndDraft();
  A.draftPlace_(x.draft, '車C', 'leg:L1', null, null);   // L1 を 車C（ドライバーC）へ
  var p = A.buildBatchPayload_(x.draft, x.base, x.r);
  var l1 = p.legs.filter(function (l) { return l.legId === 'L1'; })[0];
  assert.strictEqual(l1.driver, 'ドライバーC');            // 持ち主が変わる
  assert.strictEqual(l1.source, 'manual');
  assert.ok(p.taskLink.movements.some(function (mm) { return mm.moveId === 'MX'; }), '下書きに出ない動き（MX）は温存');
});
test('新規候補は legId 空の新レッグになり、レッグ seq は列順（ドライバー画面の順）', function () {
  var x = baseAndDraft();
  A.draftPlace_(x.draft, '車C', 'leg:L1', null, null);
  A.draftPlace_(x.draft, '車C', 'cand:清掃員Z|倉庫|B01', 0,
    { key: 'cand:清掃員Z|倉庫|B01', kind: 'leg', ref: '', cleaner: '清掃員Z', fromPlace: '倉庫', toPlace: 'B01', waiting: false, isNew: true, owner: '車C' });
  var p = A.buildBatchPayload_(x.draft, x.base, x.r);
  // 車C の順：cand(倉庫→B01) → L1。レッグ seq は 1,2。
  var carC = p.legs.filter(function (l) { return l.driver === 'ドライバーC'; }).sort(function (a, b) { return a.seq - b.seq; });
  assert.deepStrictEqual(carC.map(function (l) { return l.fromPlace + '>' + l.toPlace; }), ['倉庫>B01', 'A02>C01']);
  assert.deepStrictEqual(carC.map(function (l) { return l.seq; }), [1, 2]);
  var neu = carC[0];
  assert.strictEqual(neu.legId, '');          // 新規＝legId 空（GAS が採番）
  assert.strictEqual(neu.source, 'manual');
});
test('下書きで消したレッグは payload から除かれる（削除）', function () {
  var x = baseAndDraft();
  A.draftRemoveKey_(x.draft, 'leg:L1');        // L1 を外す
  var p = A.buildBatchPayload_(x.draft, x.base, x.r);
  assert.ok(!p.legs.some(function (l) { return l.legId === 'L1'; }), 'L1 は保存されない');
});

console.log('\nT3-A2：反映件数（追加・移動・削除）');
test('draftChangeSummary_：追加・移動・削除を数える', function () {
  var x = baseAndDraft();
  assert.deepStrictEqual(A.draftChangeSummary_(x.draft, x.base), { added: 0, moved: 0, removed: 0, total: 0 });
  A.draftPlace_(x.draft, '車C', 'leg:L1', null, null);                         // 移動
  A.draftPlace_(x.draft, '車C', 'cand:新', 0, { key: 'cand:新', kind: 'leg', owner: '車C', isNew: true });   // 追加
  var s = A.draftChangeSummary_(x.draft, x.base);
  assert.strictEqual(s.added, 1); assert.strictEqual(s.moved, 1); assert.strictEqual(s.removed, 0); assert.strictEqual(s.total, 2);
  var x2 = baseAndDraft(); A.draftRemoveKey_(x2.draft, 'leg:L1');
  assert.strictEqual(A.draftChangeSummary_(x2.draft, x2.base).removed, 1);
});

console.log('\nT3-B：ドライバー契約（seq 順＝下書き順・stopSeq 保持）');
test('payload のレッグを seq 順に読むと下書きの列順になる（getMyDriverOps が読む形）', function () {
  var x = baseAndDraft();
  // 車A に 2本のレッグ（A02→C01 既存、倉庫→A02 新規を先頭）を並べる
  A.draftPlace_(x.draft, '車A', 'cand:清掃員Y|倉庫|A02', 0,
    { key: 'cand:清掃員Y|倉庫|A02', kind: 'leg', ref: '', cleaner: '清掃員Y', fromPlace: '倉庫', toPlace: 'A02', isNew: true, owner: '車A' });
  var p = A.buildBatchPayload_(x.draft, x.base, x.r);
  var mine = p.legs.filter(function (l) { return l.driver === 'ドライバーA'; }).slice().sort(function (a, b) { return a.seq - b.seq; });
  assert.deepStrictEqual(mine.map(function (l) { return l.fromPlace + '>' + l.toPlace; }), ['倉庫>A02', 'A02>C01']);
  // route は stopSeq をそのまま（ドライバーは stopSeq 順に停車を見る）
  assert.deepStrictEqual(p.taskLink.route.map(function (s) { return s.stopSeq; }), [1, 2]);
});

console.log('\nT3-C：モック往復（成功・競合・全照合先）');
function tokensFromBoard(b) { return { taskLinkUpdatedAt: b.updatedAt, legsUpdatedAt: b.legsUpdatedAt, assignmentsUpdatedAt: b.assignmentsUpdatedAt }; }
function mockTests() {
  A.__test.setUseMock(true);
  var Api = A.__test.OperatorApi;
  return Api.getBoard('2026-12-10').then(function (b) {
    var payload = { taskLink: { crew: b.crew || [], route: b.route || [], movements: b.movements || [] }, legs: b.legs || [] };
    // 成功：正しいトークン
    return Api.saveOperatorBatch('2026-12-10', payload, tokensFromBoard(b), 'tester').then(function (res) {
      test('成功：ok・新トークン・timeline を返す', function () {
        assert.strictEqual(res.ok, true);
        assert.ok(res.updatedAt && res.legsUpdatedAt, '新トークン');
        assert.ok(Array.isArray(res.timeline), 'timeline を返す（反映後に描き直す）');
      });
    }).then(function () {
      return Api.getBoard('2026-12-10');
    }).then(function (b2) {
      // 競合：legs トークンを古い値にする → 何も書かない
      var bad = tokensFromBoard(b2); bad.legsUpdatedAt = 'STALE';
      var before = (b2.legs || []).length;
      return Api.saveOperatorBatch('2026-12-10', { legs: [] }, bad, 'tester').then(function (res2) {
        test('競合：ok:false・error:conflict・which に legs・server に現在値', function () {
          assert.strictEqual(res2.ok, false);
          assert.strictEqual(res2.error, 'conflict');
          assert.ok(res2.which.indexOf('legs') >= 0);
          assert.ok(res2.server && 'legsUpdatedAt' in res2.server);
        });
        return Api.getBoard('2026-12-10').then(function (b3) {
          test('競合時は何も書かない（レッグ件数が変わらない＝全照合先・部分書き込みなし）', function () {
            assert.strictEqual((b3.legs || []).length, before);
          });
        });
      });
    });
  });
}

// 本番経路（フェイク fetch）。_call は fetch を同期的に呼ぶので、await せずに cap を同期で読む
// （run-all.js は全ファイルを1プロセスで回すため、global.fetch を await 越しに差し替えると他の
//  フェイク fetch テストと競合する。同期ブロックにして取り合いを避ける）。
console.log('\nT3-D/E：本番経路（フェイク fetch）＋二重送信の契約');
(function () {
  var orig = global.fetch, cap = null;
  global.fetch = function (url, opts) { cap = { url: url, opts: opts }; return Promise.resolve({ ok: true, json: function () { return Promise.resolve({ ok: true, updatedAt: 'N', legsUpdatedAt: 'N', timeline: [] }); } }); };
  A.__test.setUseMock(false); A.__test.setApiUrl('https://example.test/exec'); A.__test.setIdToken('TOK-T3');
  var payload = { taskLink: { crew: [], route: [], movements: [] }, legs: [] };
  var tokens = { taskLinkUpdatedAt: 'T1', legsUpdatedAt: 'G1' };
  A.__test.OperatorApi.saveOperatorBatch('2026-12-10', payload, tokens, 'me');   // fetch は同期で呼ばれ cap が入る
  test('saveOperatorBatch：action/date/payload/tokens/idToken が乗る', function () {
    var body = JSON.parse(cap.opts.body);
    assert.strictEqual(cap.url, 'https://example.test/exec?api=1');
    assert.strictEqual(body.action, 'saveOperatorBatch');
    assert.strictEqual(body.date, '2026-12-10');
    assert.strictEqual(body.idToken, 'TOK-T3');
    assert.deepStrictEqual(body.tokens, tokens);
    assert.ok(body.payload && body.payload.taskLink, 'payload.taskLink が乗る');
  });
  global.fetch = orig; A.__test.setUseMock(true);
})();

test('実ファイル契約：保存中はボタン無効・二重送信ガード・成功/競合/失敗の分岐', function () {
  assert.ok(/doReflect_/.test(htmlBoard), 'doReflect_ を結線');
  assert.ok(/if \(S\.saving/.test(htmlBoard), '保存中は二重送信しない');
  assert.ok(/S\.saving \? ' disabled'/.test(htmlBoard) || /id="draft-reflect"'? \+ \(S\.saving/.test(htmlBoard), '保存中はボタン無効');
  assert.ok(htmlBoard.indexOf('saveOperatorBatch(S.viewDate, payload, tokens') >= 0, '反映で saveOperatorBatch を1回（選んだ日付 viewDate で）');
  assert.ok(/error === 'conflict'/.test(htmlBoard) && /最新を読み込みます/.test(htmlBoard), '競合は最新を読み直す');
  assert.ok(/通信に失敗しました。下書きは残ります/.test(htmlBoard), '失敗時は下書きを残して再試行');
  assert.ok(htmlBoard.indexOf('draftChangeSummary_(S.draft, S.baseline)') >= 0 && /反映します：追加/.test(htmlBoard), '送る前に件数を確認');
});

mockTests().then(function () {
  console.log('\n' + passed + ' 件 OK');
}).catch(function (e) {
  console.error('  ✗ 例外'); console.error('    ' + (e && e.stack ? e.stack : e)); process.exitCode = 1;
});
