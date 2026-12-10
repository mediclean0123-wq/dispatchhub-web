'use strict';

/**
 * pc-admin.html の「PC アサインを画面から隠す」ことのテスト。
 *
 * 根拠：docs/完成形.md §6 #6、docs/画面仕様.md §12。
 * アサインの機能（自動提案・休み入力・担当変更）は管理ボードの「準備」へ移行済み。
 * pc-admin からは、メニュー（サイドバー・タブ行）と直リンク（今日の一覧の「アサインへ →」）を
 * 隠す。データ・API（pc-assign.js／panel-assign）は残し、HIDE_PC_ASSIGN を false に戻せば
 * 再表示できる形にしてある。
 *
 * ここでは pc-admin.html の中身を文字列として読み、隠しが効く形になっているかだけを検証する
 * （test-pc-admin-stepper.js と同じ「HTML を読む」方式。社内情報は使わない）。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'pc-admin.html'), 'utf8');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

console.log('\npc-admin：PC アサインを画面から隠す');

test('HIDE_PC_ASSIGN フラグがあり、既定で true（隠す）', function () {
  assert.ok(/var\s+HIDE_PC_ASSIGN\s*=\s*true\s*;/.test(html),
    'HIDE_PC_ASSIGN = true が見つからない');
});

test('メニュー（サイドバー・タブ行）のアサインボタンを hidden にする処理がある', function () {
  assert.ok(/querySelectorAll\(\s*['"]\.tab-btn\[data-tab="assign"\]['"]\s*\)/.test(html),
    'data-tab="assign" のボタンを集める処理が見つからない');
  assert.ok(/\.hidden\s*=\s*true/.test(html), 'hidden = true にする処理が見つからない');
});

test('switchTab はアサイン直リンクを今日の一覧に落とす', function () {
  assert.ok(/HIDE_PC_ASSIGN\s*&&\s*tab\s*===\s*['"]assign['"]\s*\)\s*tab\s*=\s*['"]summary['"]/.test(html),
    'switchTab のアサイン→summary の退避が見つからない');
});

test('「アサインへ →」の直リンクは、すべて HIDE_PC_ASSIGN で隠してある', function () {
  // btn-assign-link（＝switchTab('assign') を呼ぶボタン）が出てくる箇所は、
  // 必ず HIDE_PC_ASSIGN の三項演算子で囲まれていること（無条件に出す箇所がない）。
  const re = /btn-assign-link["'][^]*?switchTab\(\\?['"]assign\\?['"]\)/g;
  let m, count = 0;
  while ((m = re.exec(html)) !== null) {
    count++;
    // そのボタンの直前（同じ行の少し手前）に HIDE_PC_ASSIGN のガードがあること
    const before = html.slice(Math.max(0, m.index - 60), m.index);
    assert.ok(/HIDE_PC_ASSIGN\s*\?/.test(before),
      'HIDE_PC_ASSIGN で囲われていない「アサインへ →」ボタンがある');
  }
  assert.ok(count >= 1, 'btn-assign-link のボタンが1つも見つからない（テストの前提崩れ）');
});

console.log('\n' + passed + ' passed');
