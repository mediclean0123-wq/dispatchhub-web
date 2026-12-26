'use strict';

/**
 * role-nav.js の純関数テスト。
 * - 役割（能力）は whoami の caps = { admin, operate, clean, drive } で判定する。
 * - caps が無い古い応答のときは role だけで判定する（壊さないための保険）。
 *
 * 対象：
 *  - navRolesFor_      ：バーに出す役割キー（出し分けの本体）
 *  - shouldShowRoleNav_：バーを出すか
 *  - buildRoleNavLinks_：ラベル・URL・選択状態の配列
 *  - canEnterPage_     ：入口ガード（その画面に入れるか）
 *  - detectCurrentPage_：URL から現在ページ
 */

const assert = require('assert');
const {
  detectCurrentPage_,
  navRolesFor_,
  buildRoleNavLinks_,
  shouldShowRoleNav_,
  canEnterPage_
} = require('./_webroot').webRequire('role-nav.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

const CFG = {
  LIFF_ID:          'L-ADMIN',
  OPERATOR_LIFF_ID: 'L-OPER',
  CLEANER_LIFF_ID:  'L-CLEAN',
  DRIVER_LIFF_ID:   'L-DRIVE'
};

// caps を持つ whoami 応答を作るヘルパー。
function who(caps) { return { ok: true, caps: caps }; }

console.log('\nnavRolesFor_（バーの出し分け）');

test('admin 真 → 管理・オペレーター・ドライバー・清掃員', function () {
  assert.deepStrictEqual(navRolesFor_(who({ admin: true })),
    ['admin', 'operator', 'driver', 'cleaner']);
});
test('operate 真（admin でない）→ オペレーター・ドライバー・清掃員（管理なし）', function () {
  assert.deepStrictEqual(navRolesFor_(who({ operate: true })),
    ['operator', 'driver', 'cleaner']);
});
test('clean と drive の両方（兼務）→ ドライバー・清掃員の2つだけ', function () {
  assert.deepStrictEqual(navRolesFor_(who({ clean: true, drive: true })),
    ['driver', 'cleaner']);
});
test('清掃員専任（clean だけ）→ バーなし', function () {
  assert.deepStrictEqual(navRolesFor_(who({ clean: true })), []);
});
test('ドライバー専任（drive だけ）→ バーなし', function () {
  assert.deepStrictEqual(navRolesFor_(who({ drive: true })), []);
});
test('能力なし → バーなし', function () {
  assert.deepStrictEqual(navRolesFor_(who({})), []);
});
test('古い応答（caps 無し）：role=ADMIN → フルバー', function () {
  assert.deepStrictEqual(navRolesFor_({ ok: true, role: 'ADMIN' }),
    ['admin', 'operator', 'driver', 'cleaner']);
});
test('古い応答（caps 無し）：role=CLEANER → バーなし', function () {
  assert.deepStrictEqual(navRolesFor_({ ok: true, role: 'CLEANER' }), []);
});

console.log('\nshouldShowRoleNav_');

test('admin / operate / 兼務 → 出す', function () {
  assert.strictEqual(shouldShowRoleNav_(who({ admin: true })), true);
  assert.strictEqual(shouldShowRoleNav_(who({ operate: true })), true);
  assert.strictEqual(shouldShowRoleNav_(who({ clean: true, drive: true })), true);
});
test('専任・能力なし・null → 出さない', function () {
  assert.strictEqual(shouldShowRoleNav_(who({ clean: true })), false);
  assert.strictEqual(shouldShowRoleNav_(who({ drive: true })), false);
  assert.strictEqual(shouldShowRoleNav_(who({})), false);
  assert.strictEqual(shouldShowRoleNav_(null), false);
});
test('古い応答：ADMIN は出す・それ以外は出さない', function () {
  assert.strictEqual(shouldShowRoleNav_({ ok: true, role: 'ADMIN' }), true);
  assert.strictEqual(shouldShowRoleNav_({ ok: true, role: 'DRIVER' }), false);
});

console.log('\ndetectCurrentPage_');

test('各ページを URL から判定', function () {
  assert.strictEqual(detectCurrentPage_('/driver.html'), 'driver');
  assert.strictEqual(detectCurrentPage_('/operator.html'), 'operator');
  assert.strictEqual(detectCurrentPage_('/cleaner.html'), 'cleaner');
  assert.strictEqual(detectCurrentPage_('/pc-admin.html'), 'pc-admin');
  assert.strictEqual(detectCurrentPage_('/board.html'), 'board');
  assert.strictEqual(detectCurrentPage_('/'), '');
});

console.log('\nbuildRoleNavLinks_');

test('admin 用に4リンク（管理・オペレーター・ドライバー・清掃員）を URL 付きで組む', function () {
  var links = buildRoleNavLinks_(CFG, 'cleaner', who({ admin: true }));
  assert.deepStrictEqual(links.map(function (l) { return l.key; }),
    ['admin', 'operator', 'driver', 'cleaner']);
  assert.strictEqual(links[0].url, 'https://liff.line.me/L-ADMIN');
  assert.strictEqual(links[1].url, 'https://liff.line.me/L-OPER');
  assert.strictEqual(links[2].url, 'https://liff.line.me/L-DRIVE');
  assert.strictEqual(links[3].url, 'https://liff.line.me/L-CLEAN');
});

test('清掃員ページでは清掃員だけが選択状態', function () {
  var links = buildRoleNavLinks_(CFG, 'cleaner', who({ admin: true }));
  assert.deepStrictEqual(links.map(function (l) { return l.active; }), [false, false, false, true]);
});

test('ドライバーページではドライバーだけが選択状態', function () {
  var links = buildRoleNavLinks_(CFG, 'driver', who({ admin: true }));
  assert.deepStrictEqual(links.map(function (l) { return l.active; }), [false, false, true, false]);
});

test('オペレーター画面ではオペレーターだけが選択状態', function () {
  var links = buildRoleNavLinks_(CFG, 'operator', who({ operate: true }));
  assert.deepStrictEqual(links.map(function (l) { return l.key; }), ['operator', 'driver', 'cleaner']);
  assert.deepStrictEqual(links.map(function (l) { return l.active; }), [true, false, false]);
});

test('board / pc-admin はどちらも「管理」が選択状態', function () {
  assert.strictEqual(buildRoleNavLinks_(CFG, 'board', who({ admin: true }))[0].active, true);
  assert.strictEqual(buildRoleNavLinks_(CFG, 'pc-admin', who({ admin: true }))[0].active, true);
});

test('兼務のバーはドライバー・清掃員の2つだけ', function () {
  var links = buildRoleNavLinks_(CFG, 'cleaner', who({ clean: true, drive: true }));
  assert.deepStrictEqual(links.map(function (l) { return l.key; }), ['driver', 'cleaner']);
  assert.strictEqual(links[0].url, 'https://liff.line.me/L-DRIVE');
  assert.strictEqual(links[1].url, 'https://liff.line.me/L-CLEAN');
});

test('専任にはリンクを組まない（空配列）', function () {
  assert.deepStrictEqual(buildRoleNavLinks_(CFG, 'cleaner', who({ clean: true })), []);
  assert.deepStrictEqual(buildRoleNavLinks_(CFG, 'driver', who({ drive: true })), []);
});

test('DRIVER_LIFF_ID が空なら「ドライバー」ボタンは出さない（保険）', function () {
  var cfg2 = { LIFF_ID: 'L-ADMIN', OPERATOR_LIFF_ID: 'L-OPER', CLEANER_LIFF_ID: 'L-CLEAN', DRIVER_LIFF_ID: '' };
  var keys = buildRoleNavLinks_(cfg2, 'cleaner', who({ admin: true })).map(function (l) { return l.key; });
  assert.ok(keys.indexOf('driver') < 0);
  assert.deepStrictEqual(keys, ['admin', 'operator', 'cleaner']);
});

test('OPERATOR_LIFF_ID が空なら「オペレーター」ボタンは出さない（保険）', function () {
  var cfg2 = { LIFF_ID: 'L-ADMIN', CLEANER_LIFF_ID: 'L-CLEAN', DRIVER_LIFF_ID: 'L-DRIVE' };
  var keys = buildRoleNavLinks_(cfg2, 'cleaner', who({ admin: true })).map(function (l) { return l.key; });
  assert.deepStrictEqual(keys, ['admin', 'driver', 'cleaner']);
});

test('古い応答（caps 無し）：ADMIN はフルバーを組む', function () {
  var keys = buildRoleNavLinks_(CFG, 'cleaner', { ok: true, role: 'ADMIN' }).map(function (l) { return l.key; });
  assert.deepStrictEqual(keys, ['admin', 'operator', 'driver', 'cleaner']);
});

test('どのリンク URL にもトークンらしき文字列を出さない', function () {
  var links = buildRoleNavLinks_(CFG, 'driver', who({ admin: true }));
  links.forEach(function (l) {
    var u = String(l.url || '');
    ['idToken', 'id_token', 'access_token', 'token=', 'eyJ'].forEach(function (bad) {
      assert.ok(u.indexOf(bad) < 0, 'URL にトークンらしき文字列がない：' + bad + ' in ' + u);
    });
  });
});

console.log('\ncanEnterPage_（入口ガード）');

test('admin は driver / cleaner の両方に入れる', function () {
  assert.strictEqual(canEnterPage_(who({ admin: true }), 'driver'), true);
  assert.strictEqual(canEnterPage_(who({ admin: true }), 'cleaner'), true);
});
test('operate は driver / cleaner の両方に入れる', function () {
  assert.strictEqual(canEnterPage_(who({ operate: true }), 'driver'), true);
  assert.strictEqual(canEnterPage_(who({ operate: true }), 'cleaner'), true);
});
test('drive だけの人：driver に入れて cleaner は入れない', function () {
  assert.strictEqual(canEnterPage_(who({ drive: true }), 'driver'), true);
  assert.strictEqual(canEnterPage_(who({ drive: true }), 'cleaner'), false);
});
test('clean だけの人：cleaner に入れて driver は入れない', function () {
  assert.strictEqual(canEnterPage_(who({ clean: true }), 'cleaner'), true);
  assert.strictEqual(canEnterPage_(who({ clean: true }), 'driver'), false);
});
test('兼務（clean と drive）：両方に入れる', function () {
  assert.strictEqual(canEnterPage_(who({ clean: true, drive: true }), 'driver'), true);
  assert.strictEqual(canEnterPage_(who({ clean: true, drive: true }), 'cleaner'), true);
});
test('能力なし：どちらも入れない', function () {
  assert.strictEqual(canEnterPage_(who({}), 'driver'), false);
  assert.strictEqual(canEnterPage_(who({}), 'cleaner'), false);
});
test('古い応答（caps 無し）・null：従来どおり通す（壊さない）', function () {
  assert.strictEqual(canEnterPage_({ ok: true, role: 'CLEANER' }, 'driver'), true);
  assert.strictEqual(canEnterPage_({ ok: true, role: 'DRIVER' }, 'cleaner'), true);
  assert.strictEqual(canEnterPage_(null, 'driver'), true);
  assert.strictEqual(canEnterPage_(undefined, 'cleaner'), true);
});

console.log('\n' + passed + ' passed');
