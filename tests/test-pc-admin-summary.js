'use strict';

/**
 * pc-admin-summary.js の純関数テスト。
 * - statusRowClass_（段階1）：未着手を含む全状態に行クラスを返し、完了と未着手を区別する
 * - sectionStats_（段階2）：タイル見出しの「残り○件（完了○/○）」を計算する
 * - progressUpdatedAt_（段階3）：進捗更新の競合検出トークンを返す
 */

const assert = require('assert');
const { statusRowClass_, sectionStats_, progressUpdatedAt_ } = require('../pc-admin-summary.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

console.log('\nstatusRowClass_');

test('各状態に対応するクラスを返す', function () {
  assert.strictEqual(statusRowClass_('DONE'),    'row-done');
  assert.strictEqual(statusRowClass_('DOING'),   'row-doing');
  assert.strictEqual(statusRowClass_('PROBLEM'), 'row-problem');
  assert.strictEqual(statusRowClass_('TODO'),    'row-todo');
});

test('未着手（TODO・空・未知）は row-todo（＝全行に必ずクラスが付く）', function () {
  assert.strictEqual(statusRowClass_('TODO'), 'row-todo');
  assert.strictEqual(statusRowClass_(''),     'row-todo');
  assert.strictEqual(statusRowClass_(undefined), 'row-todo');
  assert.strictEqual(statusRowClass_('UNKNOWN'), 'row-todo');
});

test('完了と未着手は別クラス（見た目が同じにならない）', function () {
  assert.notStrictEqual(statusRowClass_('DONE'), statusRowClass_('TODO'));
});

test('4状態すべてが互いに異なるクラス', function () {
  var cls = ['DONE', 'DOING', 'PROBLEM', 'TODO'].map(statusRowClass_);
  assert.strictEqual(new Set(cls).size, 4);
});

console.log('\nsectionStats_');

test('完了数・残り数・合計を数える', function () {
  var rows = [
    { status: 'DONE' }, { status: 'DOING' }, { status: 'TODO' }, { status: 'DONE' }
  ];
  assert.deepStrictEqual(sectionStats_(rows), { total: 4, done: 2, remain: 2 });
});

test('空配列は 0/0/0', function () {
  assert.deepStrictEqual(sectionStats_([]), { total: 0, done: 0, remain: 0 });
});

test('全件完了なら残り 0', function () {
  var rows = [{ status: 'DONE' }, { status: 'DONE' }];
  assert.deepStrictEqual(sectionStats_(rows), { total: 2, done: 2, remain: 0 });
});

test('PROBLEM/未着手は完了に数えない', function () {
  var rows = [{ status: 'PROBLEM' }, { status: 'TODO' }, { status: 'DONE' }];
  assert.deepStrictEqual(sectionStats_(rows), { total: 3, done: 1, remain: 2 });
});

console.log('\nprogressUpdatedAt_');

test('保存済み行は updatedAt を返す', function () {
  var pd = { 'PropA': { status: 'DOING', updatedAt: '2026-12-03T01:00:00Z' } };
  assert.strictEqual(progressUpdatedAt_(pd, 'PropA'), '2026-12-03T01:00:00Z');
});

test('行が無い・updatedAt が空・progressData が null なら空文字（新規作成扱い）', function () {
  assert.strictEqual(progressUpdatedAt_({}, 'PropA'), '');
  assert.strictEqual(progressUpdatedAt_({ 'PropA': { status: 'TODO', updatedAt: '' } }, 'PropA'), '');
  assert.strictEqual(progressUpdatedAt_(null, 'PropA'), '');
  assert.strictEqual(progressUpdatedAt_(undefined, 'PropA'), '');
});

console.log('\n' + passed + ' passed');
