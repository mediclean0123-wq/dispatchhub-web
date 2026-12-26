'use strict';

/**
 * 入口ガードの配線テスト（2026-12-11 役割でアクセス分離）。
 *
 * 純粋な判定ロジック（canEnterPage_）は test-role-nav.js で確かめる。
 * ここでは driver.js / driver-ops.js / cleaner.html が
 *  - window.RoleNav.accessCheck でガードを呼び、
 *  - 弾かれたとき中身を読み込まない（block 表示にする）、
 *  - 「見学モード」を作っていない、
 * ことを原文から確認する（配線が消えても気づけるように）。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

function read(f) { return fs.readFileSync(require('./_webroot').webPath(f), 'utf8'); }

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

const driver   = read('driver.js');
const ops      = read('driver-ops.js');
const cleaner  = read('cleaner.html');
const roleNav  = read('role-nav.js');

console.log('\n入口ガードの配線');

test('role-nav.js が window.RoleNav.accessCheck を公開する', function () {
  assert.ok(/window\.RoleNav\s*=/.test(roleNav), 'window.RoleNav を定義している');
  assert.ok(/accessCheck/.test(roleNav), 'accessCheck がある');
});

test('driver.js は accessCheck(\'driver\') でガードし、弾かれたら中身を読み込まない', function () {
  assert.ok(/accessCheck\(\s*'driver'\s*\)/.test(driver), "accessCheck('driver') を呼ぶ");
  assert.ok(/renderBlocked_/.test(driver), 'block 表示の関数がある');
  assert.ok(/この画面は使えません/.test(driver), '使えない旨を出す');
  // 弾かれたとき load_ を呼ばない（allowed===false で return）ことを配線で確認。
  assert.ok(/allowed === false/.test(driver), 'allowed===false で分岐する');
});

test('driver-ops.js も同じ accessCheck(\'driver\') でガードする', function () {
  assert.ok(/accessCheck\(\s*'driver'\s*\)/.test(ops), "accessCheck('driver') を呼ぶ");
  assert.ok(/allowed === false/.test(ops), 'allowed===false で描画しない');
});

test('cleaner.html は accessCheck(\'cleaner\') でガードし、block 表示を持つ', function () {
  assert.ok(/accessCheck\(\s*'cleaner'\s*\)/.test(cleaner), "accessCheck('cleaner') を呼ぶ");
  assert.ok(/function showBlocked/.test(cleaner), 'showBlocked がある');
  assert.ok(/この画面は使えません/.test(cleaner), '使えない旨を出す');
});

test('「見学モード」を作っていない（弾かれた人に別画面を見せる経路がない）', function () {
  // 現場の画面（driver / driver-ops / cleaner）には見学用の分岐を入れない。
  // role-nav.js は「見学モードは作らない」と決定を注記するだけなので対象外。
  [driver, ops, cleaner].forEach(function (src) {
    assert.ok(src.indexOf('見学') < 0, '現場画面に「見学」の分岐を入れていない');
  });
});

test('絵文字を新しく足していない（block 表示の周辺）', function () {
  // 「この画面は使えません」の文言に絵文字を混ぜていないことを確認。
  [driver, cleaner].forEach(function (src) {
    var m = src.match(/.{0,8}この画面は使えません.{0,8}/);
    assert.ok(m, '文言がある');
    assert.ok(!/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(m[0]), '周辺に絵文字がない');
  });
});

console.log('\n' + passed + ' passed');
