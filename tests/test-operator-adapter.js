'use strict';

/**
 * operator.html の純関数テスト（実 API 接続のアダプタ層）。
 * operator.html はインライン <script> で IIFE を実行するが、boot() は
 * typeof document !== 'undefined' のときだけ走るので、Node では boot せず
 * module.exports だけが取れる。ここではその純関数を実 API 形のデータで確かめる。
 *
 * 対象（DispatchHub src/OperatorBoard.js / TaskLink.js と形を合わせる）：
 *  - buildRequestBody_      : idToken を毎回付ける／URL は含めない
 *  - buildDerivedCandidates_: ボードからドライバー/清掃員候補を導出（当面の暫定）
 *  - candidatesFromApi_     : getOperatorCandidates の応答を候補3種に正規化
 *  - deriveAttention_       : 当番未設定・未割当・リネン指示済みを要対応に
 *  - boardFromReal_         : getOperatorBoard+当番+候補 → 描画モデル（車×slot で停車をまとめる）
 *  - applyStopEdit_         : 停車の状態/メモを route に当て込む（総入れ替え保存用）
 *  - upsertMovement_        : 物件なし動きの追加/編集
 *  - findGeoProp_           : getPropertyGeo の props を物件名で引く
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

// インライン <script>（src 無し）を取り出して module.exports を得る
const html = fs.readFileSync(path.join(__dirname, '..', 'operator.html'), 'utf8');
const m = html.match(/<script>\s*\n([\s\S]*?)<\/script>/);
assert.ok(m, 'インライン script が見つからない');
const mod = { exports: {} };
// Node グローバル（Promise/Date/JSON）はそのまま使える。document/window/liff/fetch は未定義でよい（guard 済み）。
new Function('module', m[1])(mod);
const A = mod.exports;

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

// 実 API 形の getOperatorBoard サンプル（src/OperatorBoard.js の返り値の形）
function sampleReal() {
  return {
    ok: true,
    date: '2026-12-08',
    updatedAt: 'TOK-1',
    vehicles: [
      { vehicleId: '車A', slot: 'AM', driver: 'ドライバーA', passengers: ['清掃員W'] },
      { vehicleId: '車B', slot: 'AM', driver: 'ドライバーB', passengers: [] },
      { vehicleId: '車A', slot: 'PM', driver: 'ドライバーA', passengers: [] }
    ],
    crew: [{ uid: 'U1', propertyName: 'A01', cleaner: '清掃員X', role: 'LEAD', cleanerOrder: 1 }],
    route: [
      { vehicleId: '車A', slot: 'AM', stopSeq: 2, cleaner: '清掃員Y', uid: 'U2', propertyName: 'A02', isLinenCutoff: false, manualOverride: false, status: '', memo: '' },
      { vehicleId: '車A', slot: 'AM', stopSeq: 1, cleaner: '清掃員X', uid: 'U1', propertyName: 'A01', isLinenCutoff: true,  manualOverride: true,  status: '移動中', memo: 'ここに15個' },
      { vehicleId: '車B', slot: 'AM', stopSeq: 1, cleaner: '',        uid: 'U4', propertyName: 'B02', isLinenCutoff: false, manualOverride: false, status: '', memo: '' }
    ],
    movements: [
      { vehicleOrDriver: 'ドライバーA', kind: 'リネン積込', propertyCode: 'A01', status: '完了', memo: '', orderedBy: 'P', orderedAt: 't1', doneAt: 't2' }
    ],
    linenTasks: [
      { propertyCode: 'A01', status: '指示済み', assignedDriver: 'ドライバーA' },
      { propertyCode: 'Z99', status: '搬入済み', assignedDriver: 'ドライバーB' }
    ],
    loadByVehicle: { '車A': [{ propertyCode: 'A01' }] }
  };
}

console.log('\nbuildRequestBody_');
test('idToken を毎回付ける／action は保つ／URL は含めない', function () {
  var body = A.buildRequestBody_({ action: 'getOperatorBoard', date: '2026-12-08' }, 'TOKEN-X');
  assert.strictEqual(body.idToken, 'TOKEN-X');
  assert.strictEqual(body.action, 'getOperatorBoard');
  assert.strictEqual(body.date, '2026-12-08');
  var keys = Object.keys(body).join(',');
  assert.ok(keys.indexOf('href') < 0 && keys.indexOf('location') < 0, 'URL 由来のキーは無いこと');
});
test('idToken は後勝ちで必ず上書きされる', function () {
  var body = A.buildRequestBody_({ action: 'x', idToken: 'OLD' }, 'NEW');
  assert.strictEqual(body.idToken, 'NEW');
});

console.log('\nbuildDerivedCandidates_');
test('ドライバー=車の運転者、清掃員=crew/route から重複なしで導出', function () {
  var c = A.buildDerivedCandidates_(sampleReal());
  assert.deepStrictEqual(c.driverCandidates, ['ドライバーA', 'ドライバーB']);
  assert.deepStrictEqual(c.helperCandidates, ['清掃員X', '清掃員Y']);
  assert.ok(c.operatorCandidates.indexOf('ドライバーA') >= 0 && c.operatorCandidates.indexOf('清掃員X') >= 0);
});
test('空・null でも落ちない', function () {
  var c = A.buildDerivedCandidates_(null);
  assert.deepStrictEqual(c.driverCandidates, []);
});

console.log('\ncandidatesFromApi_');
test('契約の candidates[] → 候補3種（canDrive/canCleanHelp/canOperate）', function () {
  var c = A.candidatesFromApi_({ ok: true, candidates: [
    { name: 'D1', canDrive: true,  canCleanHelp: false, canOperate: false },
    { name: 'H1', canDrive: false, canCleanHelp: true,  canOperate: false },
    { name: 'O1', canDrive: false, canCleanHelp: false, canOperate: true  },
    { name: 'M1', canDrive: true,  canCleanHelp: true,  canOperate: true  }
  ]});
  assert.deepStrictEqual(c.driverCandidates, ['D1', 'M1']);
  assert.deepStrictEqual(c.helperCandidates, ['H1', 'M1']);
  assert.deepStrictEqual(c.operatorCandidates, ['O1', 'M1']);
});
test('staff の能力フラグ → 候補3種', function () {
  var c = A.candidatesFromApi_({ ok: true, staff: [
    { name: 'D', canDrive: true },
    { name: 'H', canCleanHelp: true },
    { name: 'O', canOperate: true }
  ]});
  assert.deepStrictEqual(c.driverCandidates, ['D']);
  assert.deepStrictEqual(c.helperCandidates, ['H']);
  assert.deepStrictEqual(c.operatorCandidates, ['O']);
});
test('drivers/helpers/operators の配列形も受ける', function () {
  var c = A.candidatesFromApi_({ ok: true, drivers: ['a'], helpers: ['b'], operators: ['c'] });
  assert.deepStrictEqual(c, { driverCandidates: ['a'], helperCandidates: ['b'], operatorCandidates: ['c'] });
});
test('ok:false や未知の形は null（導出にフォールバック）', function () {
  assert.strictEqual(A.candidatesFromApi_({ ok: false }), null);
  assert.strictEqual(A.candidatesFromApi_({ ok: true }), null);
  assert.strictEqual(A.candidatesFromApi_(null), null);
});

console.log('\nderiveAttention_');
test('当番未設定・未割当・リネン指示済みが出る／搬入済みは出ない', function () {
  var items = A.deriveAttention_(sampleReal(), { staffName: '' });
  var ids = items.map(function (x) { return x.id; });
  assert.ok(ids.indexOf('onduty') >= 0, '当番未設定');
  assert.ok(ids.some(function (id) { return id.indexOf('unassigned:') === 0; }), '未割当');
  assert.ok(ids.indexOf('linen:A01') >= 0, 'リネン指示済み');
  assert.ok(ids.indexOf('linen:Z99') < 0, '搬入済みは要対応に出さない');
});
test('当番が設定済みなら onduty は出ない', function () {
  var items = A.deriveAttention_(sampleReal(), { staffName: 'オペレーターP' });
  assert.ok(items.map(function (x) { return x.id; }).indexOf('onduty') < 0);
});

console.log('\nboardFromReal_');
test('車×slot ごとに停車を StopSeq 順でまとめる', function () {
  var b = A.boardFromReal_(sampleReal(), { staffName: 'オペレーターP' });
  assert.strictEqual(b.vehicles.length, 3);           // 車A/AM・車B/AM・車A/PM
  var vA = b.vehicles[0];
  assert.strictEqual(vA.name, '車A');
  assert.strictEqual(vA.slot, 'AM');
  assert.deepStrictEqual(vA.stops.map(function (s) { return s.propName; }), ['A01', 'A02']); // seq 順
  assert.strictEqual(vA.stops[0].status, '移動中');
  assert.strictEqual(vA.stops[0].memo, 'ここに15個');
  assert.strictEqual(vA.stops[0].linen, true);
  assert.strictEqual(vA.stops[0].manual, true);
});
test('未割当の停車は unassigned=true', function () {
  var b = A.boardFromReal_(sampleReal(), { staffName: 'P' });
  var vB = b.vehicles.filter(function (v) { return v.name === '車B'; })[0];
  assert.strictEqual(vB.stops[0].unassigned, true);
});
test('loadByVehicle が車の積載（搬入前）に入る', function () {
  var b = A.boardFromReal_(sampleReal(), { staffName: 'P' });
  var vA = b.vehicles[0];
  assert.deepStrictEqual(vA.load, ['A01']);
});
test('movements に index が付く／operatorCandidates に当番名が入る', function () {
  var b = A.boardFromReal_(sampleReal(), { staffName: 'ゲスト当番' });
  assert.strictEqual(b.movements[0].index, 0);
  assert.strictEqual(b.movements[0].kind, 'リネン積込');
  assert.strictEqual(b.operatorCandidates[0], 'ゲスト当番');
  assert.strictEqual(b.updatedAt, 'TOK-1');
});

console.log('\napplyStopEdit_');
test('一致する停車だけ状態/メモを変え manualOverride を立てる', function () {
  var route = sampleReal().route;
  var out = A.applyStopEdit_(route, { vehicleId: '車A', slot: 'AM', stopSeq: 2 }, '完了', 'done');
  var hit = out.filter(function (s) { return s.vehicleId === '車A' && s.stopSeq === 2; })[0];
  assert.strictEqual(hit.status, '完了');
  assert.strictEqual(hit.memo, 'done');
  assert.strictEqual(hit.manualOverride, true);
  // ほかの行は変わらない
  var other = out.filter(function (s) { return s.vehicleId === '車B'; })[0];
  assert.strictEqual(other.status, '');
});

test('メモに貼り付けた URL は trim されずそのまま保存される（item2）', function () {
  var url = 'https://example.com/a?b=1&c=2#x';
  var out = A.applyStopEdit_(sampleReal().route, { vehicleId: '車B', slot: 'AM', stopSeq: 1 }, '', '  ' + url + '  ');
  var hit = out.filter(function (s) { return s.vehicleId === '車B'; })[0];
  assert.strictEqual(hit.memo, '  ' + url + '  ');   // 前後の空白も含めてそのまま
});

console.log('\nreorderStops_（停車の並び替え：StopSeq を隣と入れ替え）');
test('down で車A/AM の A01↔A02 が入れ替わる（stopSeq を交換・順序が逆に）', function () {
  var route = sampleReal().route;   // 車A/AM: A01(seq1) → A02(seq2)
  var out = A.reorderStops_(route, { vehicleId: '車A', slot: 'AM', stopSeq: 1 }, 'down');
  var b = A.boardFromReal_({ vehicles: sampleReal().vehicles, route: out }, { staffName: 'P' });
  var vA = b.vehicles.filter(function (v) { return v.name === '車A' && v.slot === 'AM'; })[0];
  assert.deepStrictEqual(vA.stops.map(function (s) { return s.propName; }), ['A02', 'A01']);
});
test('up は down の逆（A02 を上へ）で同じ結果', function () {
  var route = sampleReal().route;
  var out = A.reorderStops_(route, { vehicleId: '車A', slot: 'AM', stopSeq: 2 }, 'up');
  var b = A.boardFromReal_({ vehicles: sampleReal().vehicles, route: out }, { staffName: 'P' });
  var vA = b.vehicles.filter(function (v) { return v.name === '車A' && v.slot === 'AM'; })[0];
  assert.deepStrictEqual(vA.stops.map(function (s) { return s.propName; }), ['A02', 'A01']);
});
test('動かした2件は manualOverride=true が立つ', function () {
  var out = A.reorderStops_(sampleReal().route, { vehicleId: '車A', slot: 'AM', stopSeq: 1 }, 'down');
  out.filter(function (s) { return s.vehicleId === '車A' && s.slot === 'AM'; })
     .forEach(function (s) { assert.strictEqual(s.manualOverride, true); });
});
test('端（先頭で up・末尾で down）は元の route をそのまま返す（参照が同じ＝変化なし）', function () {
  var route = sampleReal().route;
  assert.strictEqual(A.reorderStops_(route, { vehicleId: '車A', slot: 'AM', stopSeq: 1 }, 'up'), route);
  assert.strictEqual(A.reorderStops_(route, { vehicleId: '車A', slot: 'AM', stopSeq: 2 }, 'down'), route);
});
test('別の車/slot の停車は巻き込まない', function () {
  var out = A.reorderStops_(sampleReal().route, { vehicleId: '車A', slot: 'AM', stopSeq: 1 }, 'down');
  var vb = out.filter(function (s) { return s.vehicleId === '車B'; })[0];
  assert.strictEqual(vb.stopSeq, 1);
  assert.strictEqual(vb.manualOverride, false);
});

console.log('\nlinkifyMemo_（メモの URL をリンクに・それ以外はエスケープ）');
test('URL は <a> に、前後のテキストはエスケープ', function () {
  var h = A.linkifyMemo_('見て <b> https://example.com/x?a=1 まで');
  assert.ok(h.indexOf('&lt;b&gt;') >= 0, 'テキストはエスケープされる');
  assert.ok(h.indexOf('<a href="https://example.com/x?a=1"') >= 0, 'URL はリンクになる');
  assert.ok(h.indexOf('rel="noopener noreferrer"') >= 0);
});
test('URL が無ければただのエスケープ文字列', function () {
  assert.strictEqual(A.linkifyMemo_('a<b>c'), 'a&lt;b&gt;c');
  assert.strictEqual(A.linkifyMemo_(null), '');
});
test('URL の中に \" があってもエスケープされ属性を壊さない', function () {
  var h = A.linkifyMemo_('http://x/a"onerror=1');
  assert.ok(h.indexOf('"onerror') < 0, '生の \" は出さない');
});

console.log('\nupsertMovement_');
test('index 無しは末尾に追加', function () {
  var mv = sampleReal().movements;
  var out = A.upsertMovement_(mv, { vehicleOrDriver: 'ドライバーB', kind: 'ガソリン', status: '指示済み', memo: '' });
  assert.strictEqual(out.length, mv.length + 1);
  assert.strictEqual(out[out.length - 1].kind, 'ガソリン');
  assert.strictEqual(out[out.length - 1].propertyCode, '');
});
test('index 指定は上書き（orderedBy/doneAt は保つ）', function () {
  var mv = sampleReal().movements;
  var out = A.upsertMovement_(mv, { index: 0, vehicleOrDriver: 'ドライバーA', kind: 'リネン積込', propCode: 'A01', status: '到着', memo: 'x' });
  assert.strictEqual(out.length, mv.length);
  assert.strictEqual(out[0].status, '到着');
  assert.strictEqual(out[0].orderedBy, 'P');   // 既存の記録を保つ
  assert.strictEqual(out[0].doneAt, 't2');
});
test('リネン回収＝物件は任意（指定すれば残る）', function () {
  var out = A.upsertMovement_([], { vehicleOrDriver: 'ドライバーA', kind: 'リネン回収', propCode: 'A02', status: '指示済み', memo: '' });
  assert.strictEqual(out[0].kind, 'リネン回収');
  assert.strictEqual(out[0].propertyCode, 'A02');   // 任意の物件は保持
});
test('駐車対応＝物件なし（propCode を入れても必ず空になる）', function () {
  var out = A.upsertMovement_([], { vehicleOrDriver: 'ドライバーA', kind: '駐車対応', propCode: 'A02', status: '指示済み', memo: 'パーキングで待機' });
  assert.strictEqual(out[0].kind, '駐車対応');
  assert.strictEqual(out[0].propertyCode, '');      // 物件は強制的に空
  assert.strictEqual(out[0].memo, 'パーキングで待機');  // メモは残る
});

console.log('\nfindGeoProp_');
test('完全一致 → 部分一致 → null', function () {
  var geo = [{ name: 'A01', address: 'x' }, { name: 'B01棟', address: 'y' }];
  assert.strictEqual(A.findGeoProp_(geo, 'A01', 'A01').address, 'x');
  assert.strictEqual(A.findGeoProp_(geo, 'B01', '').name, 'B01棟');  // 部分一致
  assert.strictEqual(A.findGeoProp_(geo, 'ZZZ', ''), null);
  assert.strictEqual(A.findGeoProp_([], 'A01', 'A01'), null);
});

console.log('\nMOVEMENT_KINDS は GAS の15種と一致');
test('15種・順序（リネン回収/駐車対応を業務終了の前に追加）', function () {
  assert.deepStrictEqual(A.MOVEMENT_KINDS, ['移動', '倉庫に戻る', '近くで待機', 'リネン積込', 'リネン搬入',
    '物を渡す', '買い物', 'ゴミ回収', 'コインランドリー', 'ガソリン', 'チェック', '鍵コード受け渡し',
    'リネン回収', '駐車対応', '業務終了']);
  // 新2種は '業務終了' の直前・この順
  var i = A.MOVEMENT_KINDS;
  assert.strictEqual(i[i.length - 1], '業務終了');
  assert.strictEqual(i[i.length - 2], '駐車対応');
  assert.strictEqual(i[i.length - 3], 'リネン回収');
  // 既存13種の相対順は不変
  assert.ok(i.indexOf('リネン搬入') < i.indexOf('リネン回収'));
});

// ── フェイク fetch で OperatorApi.getCandidates の本番経路を確かめる ──
// idToken を毎回付ける／action=getOperatorCandidates／URL は <GAS_API_URL>?api=1／応答を解析
console.log('\nOperatorApi.getCandidates（フェイク fetch）');

function runFetchTests() {
  var origFetch = global.fetch;
  var captured = null;
  global.fetch = function (url, opts) {
    captured = { url: url, opts: opts };
    return Promise.resolve({
      ok: true,
      json: function () {
        return Promise.resolve({ ok: true, candidates: [
          { name: 'ドライバーA', canDrive: true,  canCleanHelp: true,  canOperate: true  },
          { name: '清掃員X',     canDrive: false, canCleanHelp: true,  canOperate: false }
        ]});
      }
    });
  };

  A.__test.setUseMock(false);
  A.__test.setCandidatesApi(true);
  A.__test.setApiUrl('https://example.test/exec');
  A.__test.setIdToken('TOKEN-ABC');

  return A.__test.OperatorApi.getCandidates().then(function (res) {
    test('POST 先は <GAS_API_URL>?api=1', function () {
      assert.strictEqual(captured.url, 'https://example.test/exec?api=1');
      assert.strictEqual(captured.opts.method, 'POST');
    });
    test('body に idToken と action=getOperatorCandidates が乗る（date は送らない）', function () {
      var body = JSON.parse(captured.opts.body);
      assert.strictEqual(body.idToken, 'TOKEN-ABC');
      assert.strictEqual(body.action, 'getOperatorCandidates');
      assert.ok(!('date' in body), '契約どおり date は送らない');
    });
    test('応答を candidatesFromApi_ で候補3種に正規化できる', function () {
      var c = A.candidatesFromApi_(res);
      assert.deepStrictEqual(c.driverCandidates, ['ドライバーA']);
      assert.deepStrictEqual(c.helperCandidates, ['ドライバーA', '清掃員X']);
      assert.deepStrictEqual(c.operatorCandidates, ['ドライバーA']);
    });
  }).then(function () {
    // fetch が失敗（例外）しても getCandidates は {ok:false} に落として予備（導出）へ回す
    global.fetch = function () { return Promise.reject(new Error('network')); };
    return A.__test.OperatorApi.getCandidates().then(function (res2) {
      test('fetch 失敗時は {ok:false}（→ ボード導出にフォールバック）', function () {
        assert.strictEqual(res2.ok, false);
      });
    });
  }).then(function () {
    global.fetch = origFetch;
  });
}

runFetchTests().then(function () {
  console.log('\n' + passed + ' 件 OK');
}).catch(function (e) {
  console.error('  ✗ フェイク fetch テストで例外'); console.error('    ' + (e && e.stack ? e.stack : e));
  process.exitCode = 1;
});
