'use strict';

/**
 * pc-admin-summary.js の純関数テスト（段階1：行の状態色）。
 * - statusRowClass_：未着手を含む全状態に行クラスを返し、完了と未着手を区別する
 */

const assert = require('assert');
const { statusRowClass_ } = require('../pc-admin-summary.js');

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

console.log('\n' + passed + ' passed');
