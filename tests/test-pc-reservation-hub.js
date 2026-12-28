'use strict';

/**
 * 予約・対応タブ（pc-manual.js の拡張）のテスト。
 *  - 純関数：cleansForDate_ / canChangeIcalDate_ / roomsForBuilding_ / addDaysStr_。
 *  - 画面（playwright）：サブタブ（予約／清掃の変更・対応／部屋番号）、
 *    清掃の変更・対応＝キャンセル(cleanCancel)・取り消し(cleanCancelUndo)・追加対応(addCleanTask)・
 *    清掃日変更(saveScheduleChange)、部屋番号＝roomAssign。保存は管理ボードと同じ既存 API のみ。
 * 清掃員・ドライバーの割り当ては入れない（UIにも出さない）。実名・物件名はダミー。
 */

const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const MANUAL_JS = path.join(__dirname, '..', 'pc-manual.js');

// 純関数（Node で require。pc-manual.js は global.PcManual に載せる）
global.window = global;
require(MANUAL_JS);
const M = global.PcManual;
delete global.window;

let passed = 0;
function test(name, fn) { try { fn(); passed++; console.log('  ✓ ' + name); } catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message)); process.exitCode = 1; } }
const assert = require('assert');

console.log('予約・対応タブ（pc-manual.js 拡張）');

test('normalizeTaskType_: 管理ボードと同じ4種を受け、不正・空は WORK', function () {
  assert.strictEqual(M.normalizeTaskType_('WORK'), 'WORK');
  assert.strictEqual(M.normalizeTaskType_('TIME'), 'TIME');
  assert.strictEqual(M.normalizeTaskType_('CARRY'), 'CARRY');
  assert.strictEqual(M.normalizeTaskType_('OTHER'), 'OTHER');
  assert.strictEqual(M.normalizeTaskType_('carry'), 'CARRY');   // 小文字も寄せる
  assert.strictEqual(M.normalizeTaskType_('XXX'), 'WORK');      // 不正は WORK
  assert.strictEqual(M.normalizeTaskType_(''), 'WORK');
  assert.strictEqual(M.normalizeTaskType_(null), 'WORK');
});

test('cleansEmptyMessage_: 読み込んだ範囲の外は範囲外案内／範囲内は通常の空', function () {
  // loadedTo=2026-12-31。範囲内の空
  assert.strictEqual(M.cleansEmptyMessage_('2026-12-20', '2026-12-31', 60), 'この日の清掃はありません');
  assert.strictEqual(M.cleansEmptyMessage_('2026-12-31', '2026-12-31', 60), 'この日の清掃はありません');
  // 範囲より先 → 範囲外案内（「清掃はありません」とは言わない）
  var out = M.cleansEmptyMessage_('2027-03-01', '2026-12-31', 60);
  assert.ok(out.indexOf('範囲の外') >= 0, out);
  assert.ok(out.indexOf('60') >= 0, out);
});

test('cleansForDate_: その日の items を返す／無い日は []', function () {
  assert.deepStrictEqual(M.cleansForDate_({ '2026-12-29': { items: [{ uid: 'u1' }] } }, '2026-12-29'), [{ uid: 'u1' }]);
  assert.deepStrictEqual(M.cleansForDate_({}, '2026-12-29'), []);
});
test('canChangeIcalDate_: iCalで明日以降だけ true（手入力・過去は false）', function () {
  assert.strictEqual(M.canChangeIcalDate_({ source: 'ICAL', autoDate: '2026-12-31' }, '2026-12-28'), true);
  assert.strictEqual(M.canChangeIcalDate_({ source: 'MANUAL', autoDate: '2026-12-31' }, '2026-12-28'), false);
  assert.strictEqual(M.canChangeIcalDate_({ source: 'ICAL', autoDate: '2026-12-20' }, '2026-12-28'), false);
});
test('roomsForBuilding_: 建物の部屋一覧／無ければ []', function () {
  assert.deepStrictEqual(M.roomsForBuilding_({ B1: ['101', '201'] }, 'B1'), ['101', '201']);
  assert.deepStrictEqual(M.roomsForBuilding_({}, 'B9'), []);
});
test('addDaysStr_: 日付の加減算', function () {
  assert.strictEqual(M.addDaysStr_('2026-12-31', 1), '2027-01-01');
  assert.strictEqual(M.addDaysStr_('2026-12-01', -1), '2026-11-30');
});

// 画面
function todayJst() { var d = new Date(); return new Date(d.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10); }
function addDays(ymd, n) { var p = ymd.split('-'); var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }

(async () => {
  const scriptContent = fs.readFileSync(MANUAL_JS, 'utf8');
  const today = todayJst(), tomorrow = addDays(today, 1);
  let browser, failed = false;
  function check(label, actual, expected) {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    console.log('  [' + label + ']', JSON.stringify(actual), ok ? 'OK' : 'FAIL (expected ' + JSON.stringify(expected) + ')');
    if (!ok) { console.error('  FAIL: ' + label); failed = true; }
  }
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    page.on('dialog', function (d) { d.accept(); });   // roomAssign の confirm
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.setContent('<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><div id="c"></div></body></html>');
    await page.addScriptTag({ content: scriptContent });
    await page.evaluate(function (payload) {
      window._calls = [];
      var today = payload.today, tomorrow = payload.tomorrow;
      var callApi = function (body) {
        window._calls.push(body);
        switch (body.action) {
          case 'getManualReservations': return Promise.resolve({ ok: true, reservations: [{ uid: 'M1', propName: 'ダミー物件X', dtend: today, dtstart: '', sameDay: 'No', guestName: '', note: '' }], pendingRequests: [], cleanScheduleItems: [] });
          case 'getRunNowStatus': return Promise.resolve({ ok: true, lastFinishedAt: '' });
          case 'getManualPropertyCandidates': return Promise.resolve({ ok: true, candidates: ['ダミー物件X'], allProperties: ['ダミー物件X'] });
          case 'getScheduleRange': return Promise.resolve({ ok: true, items: [], lineRequests: [], byDate: (function () {
            var o = {}; o[today] = { items: [
              { uid: 'C1', propertyName: 'ダミー物件A', date: today, source: 'ICAL', staff: '', taskCount: 0, cancelled: false },
              { uid: 'C2', propertyName: 'ダミー物件B', date: today, source: 'MANUAL', staff: 'ダミー甲', taskCount: 1, cancelled: true }
            ] };
            o[tomorrow] = { items: [
              { uid: 'C3', propertyName: 'ダミー物件C', date: tomorrow, source: 'ICAL', autoDate: tomorrow, staff: '', taskCount: 0, cancelled: false }
            ] };
            return o;
          })() });
          case 'getCancelStatus': return Promise.resolve({ ok: true, pendingCancelByUid: {}, pendingUndoByUid: {} });
          case 'getRoomList': return Promise.resolve({ ok: true, rooms: { B1: ['101', '201'] } });
          case 'getRoomAssignStatus': return Promise.resolve({ ok: true, rows: [{ uid: 'R1', date: today, buildingCode: 'B1', staff: 'ダミー甲', assignedRoom: '', locked: false, pending: false }], assignedRoomsByDate: {} });
          case 'cleanCancel': return Promise.resolve({ ok: true });
          case 'cleanCancelUndo': return Promise.resolve({ ok: true });
          case 'addCleanTask': return Promise.resolve({ ok: true, boundDate: today });
          case 'saveScheduleChange': return Promise.resolve({ ok: true });
          case 'roomAssign': return Promise.resolve({ ok: true });
          default: return Promise.resolve({ ok: true });
        }
      };
      window.PcManual.mount(document.getElementById('c'), callApi);
    }, { today: today, tomorrow: tomorrow });

    await page.waitForSelector('.pmn-subtabs', { timeout: 5000 });
    // サブタブ3つ
    const subs = await page.evaluate(function () { return Array.prototype.map.call(document.querySelectorAll('.pmn-subtab[data-view]'), function (b) { return b.getAttribute('data-view'); }); });
    check('サブタブが 予約/清掃/部屋番号 の3つ', subs, ['reserve', 'cleans', 'rooms']);
    // 既存の予約ビューが残っている（今ある機能）
    check('予約ビューに手入力予約テーブルがある', await page.evaluate(function () { return !!document.getElementById('pmn-tbl'); }), true);
    // 清掃員・ドライバーの割り当て操作（保存ボタン・担当selectなど）は入れていない
    //（注記で「割り当ては管理ボードで」と案内はするが、割り当てる UI 自体は持たない）。
    const noAssignCtrl = await page.evaluate(function () {
      return !document.querySelector('[data-act="saveAssignments"], [data-assign-staff], select[id*="assign-staff"]');
    });
    check('清掃員・ドライバーを割り当てる操作UIは無い', noAssignCtrl, true);

    // 清掃の変更・対応ビュー
    await page.click('#pmn-sub-cleans');
    await page.waitForSelector('#pmn-cl-tbl:not([hidden])', { timeout: 5000 });
    const clRows = await page.evaluate(function () { return document.querySelectorAll('#pmn-cl-tbody tr.pmn-row-normal').length; });
    check('清掃の一覧に今日の2件が出る', clRows, 2);

    // キャンセル（C1）→ 理由インライン → cleanCancel
    await page.click('[data-cl-cancel="C1"]');
    await page.waitForSelector('#pmn-cl-reason-C1', { timeout: 5000 });
    await page.fill('#pmn-cl-reason-C1', '会社都合');
    await page.evaluate(function () { window._calls = []; });
    await page.click('[data-cl-cancel-ok="C1"]');
    await page.waitForFunction(function () { return window._calls.some(function (c) { return c.action === 'cleanCancel'; }); }, { timeout: 5000 });
    const ccCall = await page.evaluate(function () { return window._calls.filter(function (c) { return c.action === 'cleanCancel'; })[0]; });
    check('キャンセルは cleanCancel(uid,reason)', { uid: ccCall.uid, reason: ccCall.reason }, { uid: 'C1', reason: '会社都合' });

    // 取り消し（C2 はキャンセル済み）→ cleanCancelUndo
    await page.evaluate(function () { window._calls = []; });
    await page.click('[data-cl-undo="C2"]');
    await page.waitForFunction(function () { return window._calls.some(function (c) { return c.action === 'cleanCancelUndo'; }); }, { timeout: 5000 });
    check('取り消しは cleanCancelUndo(uid)', await page.evaluate(function () { return window._calls.filter(function (c) { return c.action === 'cleanCancelUndo'; })[0].uid; }), 'C2');

    // 追加対応（C1 は処理中なので C2… だが C2 は処理中取消。C1 の追加対応ボタンは処理中で消える）→ reload 後 C1 で試す
    await page.click('#pmn-cl-reload');
    await page.waitForSelector('#pmn-cl-tbl:not([hidden])', { timeout: 5000 });
    await page.click('[data-cl-task="C1"]');
    await page.waitForSelector('#pmn-cl-task-C1', { timeout: 5000 });
    await page.fill('#pmn-cl-task-C1', 'ダミー対応の内容');
    await page.evaluate(function () { window._calls = []; });
    await page.click('[data-cl-task-ok="C1"]');
    await page.waitForFunction(function () { return window._calls.some(function (c) { return c.action === 'addCleanTask'; }); }, { timeout: 5000 });
    const atCall = await page.evaluate(function () { return window._calls.filter(function (c) { return c.action === 'addCleanTask'; })[0]; });
    check('追加対応は addCleanTask(DATE)', { prop: atCall.propertyName, content: atCall.content, mode: atCall.targetMode, date: atCall.targetDate }, { prop: 'ダミー物件A', content: 'ダミー対応の内容', mode: 'DATE', date: today });

    // 清掃日変更（翌日の iCal C3）→ saveScheduleChange
    await page.fill('#pmn-cl-date', tomorrow);
    await page.evaluate(function (d) { document.getElementById('pmn-cl-date').dispatchEvent(new Event('change')); }, tomorrow);
    await page.waitForSelector('[data-cl-date="C3"]', { timeout: 5000 });
    await page.click('[data-cl-date="C3"]');
    await page.waitForSelector('#pmn-cl-newdate-C3', { timeout: 5000 });
    await page.fill('#pmn-cl-newdate-C3', addDays(tomorrow, 2));
    await page.evaluate(function () { window._calls = []; });
    await page.click('[data-cl-date-ok="C3"]');
    await page.waitForFunction(function () { return window._calls.some(function (c) { return c.action === 'saveScheduleChange'; }); }, { timeout: 5000 });
    const scCall = await page.evaluate(function () { return window._calls.filter(function (c) { return c.action === 'saveScheduleChange'; })[0]; });
    check('清掃日変更は saveScheduleChange(CHANGE)', { kind: scCall.kind, uid: scCall.uid, newDate: scCall.newDate }, { kind: 'CHANGE', uid: 'C3', newDate: addDays(tomorrow, 2) });

    // 部屋番号ビュー → roomAssign
    await page.click('#pmn-sub-rooms');
    await page.waitForSelector('#pmn-rm-tbl:not([hidden])', { timeout: 5000 });
    const rmOpts = await page.evaluate(function () { return Array.prototype.map.call(document.querySelectorAll('[data-rm-uid="R1"] option'), function (o) { return o.value; }).filter(Boolean); });
    check('部屋番号の候補が建物の一覧', rmOpts, ['101', '201']);
    await page.evaluate(function () { window._calls = []; });
    await page.selectOption('[data-rm-uid="R1"]', '201');
    await page.waitForFunction(function () { return window._calls.some(function (c) { return c.action === 'roomAssign'; }); }, { timeout: 5000 });
    const raCall = await page.evaluate(function () { return window._calls.filter(function (c) { return c.action === 'roomAssign'; })[0]; });
    check('部屋番号は roomAssign(uid,roomNumber)', { uid: raCall.uid, room: raCall.roomNumber }, { uid: 'R1', room: '201' });

    await page.close();
    await browser.close();
    if (failed) { console.error('\n✗ 画面テストに失敗があります'); process.exitCode = 1; }
    else console.log('\n(' + passed + ' pure tests passed) / OK: test-pc-reservation-hub 画面も通りました');
  } catch (e) {
    if (browser) await browser.close();
    console.error('✗ playwright 実行エラー: ' + (e && e.stack || e));
    process.exitCode = 1;
  }
})();
