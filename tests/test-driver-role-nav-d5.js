'use strict';

/**
 * D-5：(1b) 画面切り替えボタンの確認。
 * role-nav.js は driver.html の <head> で読込済み（config.js・LIFF SDK の後）。
 * ここでは role-nav.js の純関数で、ドライバー画面の出し分けと「URL にトークンを出さない」ことを確かめる。
 * role-nav.js は共有ファイルなので変更しない（テストで参照するだけ）。
 */

const assert = require('assert');
const { detectCurrentPage_, buildRoleNavLinks_ } = require('./_webroot').webRequire('role-nav.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

const CFG = { LIFF_ID: 'L-ADMIN', OPERATOR_LIFF_ID: 'L-OPER', CLEANER_LIFF_ID: 'L-CLEAN', DRIVER_LIFF_ID: 'L-DRIVE' };
// 切り替えバーは admin/operate/兼務 のときに出る。ここでは管理者が見ている前提で確かめる。
const WHO = { ok: true, caps: { admin: true } };

console.log('\nD-5 ドライバー画面の役割切り替え');

test('driver.html は driver ページと判定される', function () {
  assert.strictEqual(detectCurrentPage_('/driver.html'), 'driver');
});

test('ドライバー画面ではドライバーだけが選択状態、リンクは LIFF URL', function () {
  var links = buildRoleNavLinks_(CFG, 'driver', WHO);
  var driver = links.filter(function (l) { return l.key === 'driver'; })[0];
  assert.ok(driver, 'ドライバーのリンクがある');
  assert.strictEqual(driver.active, true);
  assert.strictEqual(driver.url, 'https://liff.line.me/L-DRIVE');
});

test('DRIVER_LIFF_ID が空ならドライバーボタンを出さない（LIFF 未作成の保険）', function () {
  var cfg2 = { LIFF_ID: 'L-ADMIN', CLEANER_LIFF_ID: 'L-CLEAN', DRIVER_LIFF_ID: '' };
  var keys = buildRoleNavLinks_(cfg2, 'driver', WHO).map(function (l) { return l.key; });
  assert.ok(keys.indexOf('driver') < 0);
});

test('どのリンク URL にも idToken／access_token などのトークンを出さない', function () {
  var links = buildRoleNavLinks_(CFG, 'driver', WHO);
  links.forEach(function (l) {
    var u = String(l.url || '');
    ['idToken', 'id_token', 'access_token', 'token=', 'eyJ'].forEach(function (bad) {
      assert.ok(u.indexOf(bad) < 0, 'URL にトークンらしき文字列がない：' + bad + ' in ' + u);
    });
  });
});

console.log('\n' + passed + ' passed');
