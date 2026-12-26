'use strict';

/**
 * driver-ops.js の API 層・実 API 契約テスト（fetch をスタブ）。
 * 契約：DispatchHub docs/reports/2026-12-08-driver-api-contract.md
 *   getMyDriverOps(date) → { cars:[{stops,movements}], linenTasks }
 *   driverAdvanceTask(taskKey, toStatus, expectedUpdatedAt) → 薄い応答 / conflict / invalid_transition …
 * 「モックと実 API の両方」を Node で検証（web に実バックエンドは無いので fetch をスタブ）。
 */

const assert = require('assert');
const {
  makeApi_, makeMock_, buildGetMineRequest_, buildAdvanceRequest_,
  isConflict_, conflictMessage_, errorMessage_, normalizeBoard_, buildMockResponse_,
  ADVANCE_BUTTONS, advanceOptsFromButton_, stateKeyFromWire_, loadErrorMessage_
} = require('./_webroot').webRequire('driver-ops.js');

let passed = 0;
const pending = [];
function test(name, fn) { pending.push({ name, fn }); }

function fetchStub(responses, opts) {
  opts = opts || {};
  let i = 0;
  const fn = function (url, options) {
    fn.calls.push({ url: url, options: options, body: JSON.parse(options.body) });
    if (opts.httpError) return Promise.resolve({ ok: false, status: 500, json: function () { return Promise.resolve({}); } });
    const r = responses[Math.min(i, responses.length - 1)]; i++;
    return Promise.resolve({ ok: true, status: 200, json: function () { return Promise.resolve(r); } });
  };
  fn.calls = [];
  return fn;
}
function realApi(fetchFn) {
  return makeApi_({ useMock: false, fetchFn: fetchFn, apiUrl: 'https://example.test/exec', getIdToken: function () { return 'TOK123'; } });
}

console.log('\nリクエスト組み立て（契約の純関数）');
test('buildGetMineRequest_：action/date/idToken', function () {
  assert.deepStrictEqual(buildGetMineRequest_('2026-12-08', 'TOK'),
    { action: 'getMyDriverOps', date: '2026-12-08', idToken: 'TOK' });
});
test('buildAdvanceRequest_：taskKey・toStatus(日本語)・expectedUpdatedAt・idToken・date', function () {
  var b = buildAdvanceRequest_({ date: '2026-12-08', taskKey: 'move:MV-1', toStateKey: 'moving', expectedUpdatedAt: 'm1' }, 'TOK');
  assert.strictEqual(b.action, 'driverAdvanceTask');
  assert.strictEqual(b.date, '2026-12-08');
  assert.strictEqual(b.taskKey, 'move:MV-1');
  assert.strictEqual(b.toStatus, '移動中');
  assert.strictEqual(b.expectedUpdatedAt, 'm1');
  assert.strictEqual(b.idToken, 'TOK');
});
test('完了への遷移は toStatus=完了', function () {
  assert.strictEqual(buildAdvanceRequest_({ taskKey: 'x', toStateKey: 'done' }, 'T').toStatus, '完了');
});

console.log('\n楽観ロック・エラー');
test('isConflict_ / conflictMessage_ / errorMessage_', function () {
  assert.strictEqual(isConflict_({ ok: false, error: 'conflict', currentUpdatedAt: 'v5' }), true);
  assert.strictEqual(isConflict_({ ok: true }), false);
  assert.ok(conflictMessage_().length > 0);
  assert.ok(/操作できません/.test(errorMessage_({ ok: false, error: 'invalid_transition' })));
  assert.ok(/担当/.test(errorMessage_({ ok: false, error: 'forbidden' })));
  assert.strictEqual(errorMessage_({ ok: true }), '');
});

console.log('\nnormalizeBoard_（契約の cars/stops/movements → ビューモデル）');
test('actionable な movement を「いまの指示」に、停車はタイムラインに', function () {
  var v = normalizeBoard_(buildMockResponse_('linen'));
  assert.strictEqual(v.instruction.label, 'リネン搬入');
  assert.strictEqual(v.instruction.isLinen, true);
  assert.strictEqual(v.instruction.taskKey, 'move:MV-1');
  assert.strictEqual(v.instruction.state, 'assigned');
  assert.strictEqual(v.instruction.sameDayIn, true);          // 同じ物件の停車(A02)から補完
  assert.ok(v.instruction.mapUrl.indexOf('35.681') >= 0);     // 地図 URL
  assert.strictEqual(v.instruction.linen.status, '指示済み');
  assert.strictEqual(v.timeline.length, 5);                   // 停車4 ＋ 物件なし動き1
  assert.strictEqual(v.timeline[0].state, 'done');            // A01=完了
  assert.strictEqual(v.timeline[0].label, '物件〔A01〕');
  assert.strictEqual(v.timeline[1].state, 'plan');            // A02=未指示（予定）
  // 物件なし動き（リネン搬入）も「今日の予定」に出る（停車のあとに並ぶ）
  var mv = v.timeline[4];
  assert.strictEqual(mv.type, 'move');
  assert.strictEqual(mv.kind, 'リネン搬入');
  assert.strictEqual(mv.label, 'リネン搬入：物件〔A02〕');
  assert.strictEqual(mv.state, 'assigned');
});
test('物件なしの動き（駐車対応）は物件コード無しでタイムラインに出る', function () {
  var v = normalizeBoard_(buildMockResponse_('parking'));
  var mv = v.timeline[v.timeline.length - 1];
  assert.strictEqual(mv.type, 'move');
  assert.strictEqual(mv.kind, '駐車対応');
  assert.strictEqual(mv.label, '駐車対応');                   // 物件コードが無いので種類名だけ
});
console.log('\nloadErrorMessage_（取得失敗の理由を画面に出す・秘密は出さない）');
test('エラー種別ごとの文言／既定は種別を括弧で添える', function () {
  assert.ok(/unauthorized/.test(loadErrorMessage_({ ok: false, error: 'unauthorized' })));
  assert.ok(/スタッフ未登録/.test(loadErrorMessage_({ ok: false, error: 'unauthorized' })));
  assert.ok(/bad_request/.test(loadErrorMessage_({ ok: false, error: 'bad_request' })));
  assert.ok(/not_found/.test(loadErrorMessage_({ ok: false, error: 'not_found' })));
  assert.ok(/zzz/.test(loadErrorMessage_({ ok: false, error: 'zzz' })));
  // idToken などの秘密は出さない
  assert.ok(loadErrorMessage_({ ok: false, error: 'unauthorized', idToken: 'SECRET' }).indexOf('SECRET') < 0);
});
test('actionable が無ければ instruction=null（待機）', function () {
  var v = normalizeBoard_(buildMockResponse_('none'));
  assert.strictEqual(v.instruction, null);
  assert.ok(v.timeline.every(function (t) { return t.state === 'done'; }));
});
test('movement が無く停車が actionable ならその停車が「いまの指示」', function () {
  var board = buildMockResponse_('none');
  board.cars[0].movements = [];
  board.cars[0].stops[1].status = '移動中';
  var v = normalizeBoard_(board);
  assert.strictEqual(v.instruction.label, '物件〔A02〕');
  assert.strictEqual(v.instruction.state, 'moving');
});
test('空・cars無しでも落ちない', function () {
  var v = normalizeBoard_({ ok: true, date: '2026-12-08' });
  assert.strictEqual(v.instruction, null);
  assert.deepStrictEqual(v.timeline, []);
});
test('リネン回収（物件つき）：種類名が出て前進できる・リネン注記は出ない', function () {
  var v = normalizeBoard_(buildMockResponse_('collect'));
  assert.strictEqual(v.instruction.label, 'リネン回収');   // 種類名がそのまま表示
  assert.strictEqual(v.instruction.kind, 'リネン回収');
  assert.strictEqual(v.instruction.isLinen, false);        // 搬入ではないので注記なし
  assert.strictEqual(v.instruction.state, 'assigned');     // assigned→出発で前進できる
  assert.ok(v.instruction.property);                       // 任意の物件つき
  assert.ok(v.instruction.mapUrl.indexOf('35.681') >= 0);
});
test('駐車対応（物件なし）：種類名が出て前進できる・物件/地図は出ない', function () {
  var v = normalizeBoard_(buildMockResponse_('parking'));
  assert.strictEqual(v.instruction.label, '駐車対応');
  assert.strictEqual(v.instruction.kind, '駐車対応');
  assert.strictEqual(v.instruction.isLinen, false);
  assert.strictEqual(v.instruction.state, 'assigned');
  assert.strictEqual(v.instruction.property, null);        // 物件なし
  assert.strictEqual(v.instruction.mapUrl, '');            // 地図ボタンも出ない
  assert.ok(v.instruction.detail.indexOf('パーキング') >= 0);  // メモが指示文に出る
});

console.log('\n実 API 経路（fetch スタブ）');
test('getMine：?api=1 に POST、ボディに action/date/idToken', async function () {
  var f = fetchStub([buildMockResponse_('linen')]);
  var board = await realApi(f).getMine('2026-12-08');
  assert.ok(f.calls[0].url.indexOf('?api=1') > 0);
  assert.strictEqual(f.calls[0].options.method, 'POST');
  assert.deepStrictEqual(f.calls[0].body, { action: 'getMyDriverOps', date: '2026-12-08', idToken: 'TOK123' });
  assert.strictEqual(normalizeBoard_(board).instruction.label, 'リネン搬入');
});
test('advance：driverAdvanceTask・taskKey・toStatus・expectedUpdatedAt・idToken', async function () {
  var f = fetchStub([{ ok: true, taskKey: 'move:MV-1', status: '移動中', updatedAt: 'v101', linenCompleted: false }]);
  var res = await realApi(f).advance({ date: '2026-12-08', taskKey: 'move:MV-1', toStateKey: 'moving', expectedUpdatedAt: 'm1' });
  assert.deepStrictEqual(f.calls[0].body, {
    action: 'driverAdvanceTask', date: '2026-12-08', taskKey: 'move:MV-1',
    toStatus: '移動中', expectedUpdatedAt: 'm1', idToken: 'TOK123'
  });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.status, '移動中');
});
test('advance：conflict を返したら isConflict_ が真・currentUpdatedAt が取れる', async function () {
  var f = fetchStub([{ ok: false, error: 'conflict', currentUpdatedAt: 'v9' }]);
  var res = await realApi(f).advance({ date: '2026-12-08', taskKey: 'move:MV-1', toStateKey: 'arrived', expectedUpdatedAt: 'm1' });
  assert.strictEqual(isConflict_(res), true);
  assert.strictEqual(res.currentUpdatedAt, 'v9');
});
test('HTTP エラーは例外', async function () {
  var f = fetchStub([{}], { httpError: true });
  let threw = false;
  try { await realApi(f).getMine('2026-12-08'); } catch (e) { threw = true; assert.ok(/HTTP 500/.test(e.message)); }
  assert.strictEqual(threw, true);
});

console.log('\nモック経路（makeMock_）');
test('getMine：契約の形（cars/linenTasks）を返す', async function () {
  var api = makeApi_({ useMock: true, mock: makeMock_('linen') });
  var board = await api.getMine('2026-12-08');
  assert.strictEqual(board.ok, true);
  assert.ok(Array.isArray(board.cars) && board.cars.length === 1);
  assert.strictEqual(board.cars[0].movements[0].kind, 'リネン搬入');
});
test('段階2：出発→移動中（arrivedAt 無し）、到着→完了（自動・arrivedAt 付き・リネン連動）', async function () {
  var mock = makeMock_('linen');
  var api = makeApi_({ useMock: true, mock: mock });
  // 出発：指示済み→移動中。arrivedAt は付かない。
  var r1 = await api.advance({ date: 'D', taskKey: 'move:MV-1', toStateKey: 'moving', expectedUpdatedAt: 'm1' });
  assert.strictEqual(r1.ok, true);
  assert.strictEqual(r1.status, '移動中');
  assert.strictEqual(r1.linenCompleted, false);
  assert.ok(!('arrivedAt' in r1), '出発では arrivedAt を付けない');
  // 到着：サーバーが完了まで自動で進める。arrivedAt を付け、リネン搬入は搬入済みに連動。
  var r2 = await api.advance({ date: 'D', taskKey: 'move:MV-1', toStateKey: 'arrived', expectedUpdatedAt: r1.updatedAt });
  assert.strictEqual(r2.ok, true);
  assert.strictEqual(r2.status, '完了');               // 到着で止めず完了
  assert.strictEqual(r2.arrivedAt, r2.updatedAt);      // 到着＝完了の時刻（= updatedAt）
  assert.strictEqual(r2.linenCompleted, true);
  var board = await api.getMine('D');
  assert.strictEqual(board.linenTasks[0].status, '搬入済み');
});
test('advance：未知 taskKey は not_found', async function () {
  var api = makeApi_({ useMock: true, mock: makeMock_('linen') });
  var r = await api.advance({ date: 'D', taskKey: 'move:NOPE', toStateKey: 'moving', expectedUpdatedAt: 'x' });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.error, 'not_found');
});
test('衝突デモ：最初の advance は conflict、次は成功', async function () {
  var api = makeApi_({ useMock: true, mock: makeMock_('conflict') });
  var r1 = await api.advance({ date: 'D', taskKey: 'move:MV-1', toStateKey: 'moving', expectedUpdatedAt: 'm1' });
  assert.strictEqual(isConflict_(r1), true);
  var r2 = await api.advance({ date: 'D', taskKey: 'move:MV-1', toStateKey: 'moving', expectedUpdatedAt: r1.currentUpdatedAt });
  assert.strictEqual(r2.ok, true);
});

// ── ボタンの data-to → 実際に送る依頼本文（DOM糊付けの結線。以前のテストが見落としていた経路）──
//   回帰：advance_ が data-to（状態キー）を stateKeyFromWire_ に二重変換し toStatus='' になるバグ。
console.log('\nボタン結線（data-to → toStatus が空にならない）');
const EXPECTED_WIRE = { moving: '移動中', arrived: '到着' };
const INSTR = { taskKey: 'move:MV-1', updatedAt: 'm1' };

test('段階2：2ボタン（出発・到着）。data-to が依頼本文で日本語の線上値になり空でない', function () {
  assert.ok(ADVANCE_BUTTONS.length === 2, '2ボタン');
  assert.deepStrictEqual(ADVANCE_BUTTONS.map(function (b) { return b.label; }), ['出発', '到着']);
  assert.deepStrictEqual(ADVANCE_BUTTONS.map(function (b) { return b.toStateKey; }), ['moving', 'arrived']);
  assert.ok(!ADVANCE_BUTTONS.some(function (b) { return b.toStateKey === 'done'; }), '完了ボタンは無い');
  ADVANCE_BUTTONS.forEach(function (b) {
    // data-to（=b.toStateKey）を UI と同じ経路で依頼本文まで通す
    var opts = advanceOptsFromButton_(b.toStateKey, INSTR, '2026-12-08');
    var body = buildAdvanceRequest_(opts, 'TOK');
    assert.strictEqual(body.taskKey, 'move:MV-1');
    assert.strictEqual(body.expectedUpdatedAt, 'm1');
    assert.notStrictEqual(body.toStatus, '', b.id + ' の toStatus が空');
    assert.strictEqual(body.toStatus, EXPECTED_WIRE[b.toStateKey], b.id + ' の toStatus');
  });
});

test('実 API 経路：data-to=moving を押すと body.toStatus=移動中（空でない）', async function () {
  var f = fetchStub([{ ok: true, taskKey: 'move:MV-1', status: '移動中', updatedAt: 'v101' }]);
  var moveBtn = ADVANCE_BUTTONS[0];
  assert.strictEqual(moveBtn.toStateKey, 'moving');
  var opts = advanceOptsFromButton_(moveBtn.toStateKey, INSTR, '2026-12-08');
  await realApi(f).advance(opts);
  assert.strictEqual(f.calls[0].body.toStatus, '移動中');
  assert.notStrictEqual(f.calls[0].body.toStatus, '');
});

test('回帰：昔の二重変換（data-to を stateKeyFromWire_ に通す）だと toStatus が空になる', function () {
  // 修正前の advance_ 相当：data-to を線上値として誤変換 → 'plan' → '' になることを固定して記録。
  ADVANCE_BUTTONS.forEach(function (b) {
    var buggyKey = stateKeyFromWire_(b.toStateKey);   // 'moving' 等はキーなので WIRE_TO_KEY に無く 'plan'
    assert.strictEqual(buggyKey, 'plan');
    var body = buildAdvanceRequest_({ taskKey: 'x', toStateKey: buggyKey }, 'T');
    assert.strictEqual(body.toStatus, '');             // これが GAS の bad_request を招いていた
  });
});

(async function () {
  for (const t of pending) {
    try { await t.fn(); passed++; console.log('  ✓ ' + t.name); }
    catch (e) { console.error('  ✗ ' + t.name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
  }
  console.log('\n' + passed + ' passed');
})();
