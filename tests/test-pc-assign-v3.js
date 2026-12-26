'use strict';

/**
 * pc-assign.js の v3-3（次点・自信・出勤者）純関数テスト。
 * - buildSuggestionMap_：runnerUps を持つ。confidence / lowConfidence は値だけ保持（画面には出さない）。古い API 形でも壊れない。
 * - filterSuggestionsByAbsent_：休みの人の提案を捨て、次点からも休みを外す（古い形で runnerUps 無しも安全）。
 * - defaultAttendance_：休み以外の全員を出勤者にする。
 */

const assert = require('assert');
const {
  buildSuggestionMap_,
  filterSuggestionsByAbsent_,
  defaultAttendance_
} = require('./_webroot').webRequire('pc-assign.js');

let passed = 0;
function test(name, fn) { fn(); passed++; console.log('  ✓ ' + name); }

console.log('buildSuggestionMap_');
{
  test('新しい形：runnerUps / confidence / lowConfidence を取り込む', () => {
    const m = buildSuggestionMap_([
      { propertyName: 'P1', suggestedStaff: 'A', reason: 'いつもの担当', runnerUps: ['B', 'C'], confidence: 0.4, lowConfidence: false }
    ]);
    assert.strictEqual(m.P1.staff, 'A');
    assert.strictEqual(m.P1.reason, 'いつもの担当');
    assert.deepStrictEqual(m.P1.runnerUps, ['B', 'C']);
    assert.strictEqual(m.P1.confidence, 0.4);
    assert.strictEqual(m.P1.lowConfidence, false);
  });

  test('古い形（runnerUps 等なし）でも壊れない＝空配列・null・false', () => {
    const m = buildSuggestionMap_([{ propertyName: 'P1', suggestedStaff: 'A', reason: 'エリア' }]);
    assert.strictEqual(m.P1.staff, 'A');
    assert.deepStrictEqual(m.P1.runnerUps, []);
    assert.strictEqual(m.P1.confidence, null);
    assert.strictEqual(m.P1.lowConfidence, false);
  });

  test('runnerUps の空要素は落とす', () => {
    const m = buildSuggestionMap_([{ propertyName: 'P1', suggestedStaff: 'A', runnerUps: ['B', '', null, 'C'] }]);
    assert.deepStrictEqual(m.P1.runnerUps, ['B', 'C']);
  });
}

console.log('filterSuggestionsByAbsent_');
{
  test('本命が休みなら提案ごと捨てる', () => {
    const m = buildSuggestionMap_([{ propertyName: 'P1', suggestedStaff: 'A', runnerUps: ['B', 'C'] }]);
    const out = filterSuggestionsByAbsent_(m, { A: true });
    assert.ok(!out.P1, '休みの本命の提案が残っている');
  });

  test('本命が出勤・次点に休みがいれば次点から外す（本命は残す）', () => {
    const m = buildSuggestionMap_([{ propertyName: 'P1', suggestedStaff: 'A', runnerUps: ['B', 'C'] }]);
    const out = filterSuggestionsByAbsent_(m, { B: true });
    assert.strictEqual(out.P1.staff, 'A');
    assert.deepStrictEqual(out.P1.runnerUps, ['C']);
  });

  test('古い形（runnerUps 無し）でも例外なく通る', () => {
    const m = { P1: { staff: 'A', reason: '' } };  // runnerUps フィールドが無い
    const out = filterSuggestionsByAbsent_(m, { X: true });
    assert.strictEqual(out.P1.staff, 'A');
  });
}

console.log('defaultAttendance_');
{
  test('休み以外の全員を出勤者にする', () => {
    const set = defaultAttendance_(['A', 'B', 'C'], { B: true });
    assert.deepStrictEqual(set, { A: true, C: true });
  });
  test('休み情報が空なら全員', () => {
    assert.deepStrictEqual(defaultAttendance_(['A', 'B'], {}), { A: true, B: true });
  });
}

console.log('\n全 ' + passed + ' 件 通過');
