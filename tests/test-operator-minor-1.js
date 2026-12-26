'use strict';

/**
 * operator.html 軽微修正まとめ（fix/operator-minor-1）のテスト。
 * 元指示：cleaninghub docs/軽微修正メモ.md／契約：dispatchhub docs/reports/2026-12-10-transport-by-vehicle.md ＋ src/Vehicle.js
 *
 * やること（このブランチ）：
 *  1. ボタン名「乗せる人」→「＋清掃員」、「＋候補」→「＋移動タスク」（表示文言をそろえる）
 *  2. 見出し・ボタン・案内文の装飾用の絵文字を減らす（意味を持つ ⚠ 警告は残す）
 *  3. スマホ幅で車の見出し下の3ボタンが折り返して全部見える（CSS flex-wrap）
 *  4. 車の並び順 ◀ ▶：隣と入れ替え → saveVehicleOrder（Vehicles.SortOrder だけ・全順序・canUseOperator_）
 *
 * 対象：DOM に触らない純関数（swapAdjacent_／vehicleOrderIds_）と、表示文言・CSS・API 契約（HTML 文字列）。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(require('./_webroot').webPath('operator.html'), 'utf8');
const htmlBoard = html + '\n/*--- operator-board.js（②は共通モジュールへ移設・段階3）---*/\n' + fs.readFileSync(require('./_webroot').webPath('operator-board.js'), 'utf8');
const m = html.match(/<script>\s*\n([\s\S]*?)<\/script>/);
assert.ok(m, 'インライン script が見つからない');
const mod = { exports: {} };
new Function('module', 'OperatorBoard', m[1])(mod, require('./_webroot').webRequire('operator-board.js'));
const A = mod.exports;

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

// ── やること4：並び順の純関数 ───────────────────────────────────────────
console.log('\nswapAdjacent_（位置 idx を隣と入れ替える・元配列は壊さない）');
test('dir=-1 は左へ入れ替え', function () {
  assert.deepStrictEqual(A.swapAdjacent_(['A', 'B', 'C'], 1, -1), ['B', 'A', 'C']);
});
test('dir=+1 は右へ入れ替え', function () {
  assert.deepStrictEqual(A.swapAdjacent_(['A', 'B', 'C'], 1, 1), ['A', 'C', 'B']);
});
test('左端で左・右端で右・dir=0 は null（動かせない）', function () {
  assert.strictEqual(A.swapAdjacent_(['A', 'B', 'C'], 0, -1), null);
  assert.strictEqual(A.swapAdjacent_(['A', 'B', 'C'], 2, 1), null);
  assert.strictEqual(A.swapAdjacent_(['A', 'B', 'C'], 1, 0), null);
});
test('範囲外の idx は null', function () {
  assert.strictEqual(A.swapAdjacent_(['A', 'B'], -1, 1), null);
  assert.strictEqual(A.swapAdjacent_(['A', 'B'], 5, -1), null);
});
test('元の配列は変えない（新しい配列を返す）', function () {
  const src = ['A', 'B', 'C'];
  const out = A.swapAdjacent_(src, 0, 1);
  assert.deepStrictEqual(src, ['A', 'B', 'C']);
  assert.deepStrictEqual(out, ['B', 'A', 'C']);
  assert.notStrictEqual(src, out);
});

console.log('\nvehicleOrderIds_（レーンの表示順の vehicleId 配列＝saveVehicleOrder の order）');
test('vehicleId を順に拾い、trim して空は除く', function () {
  const order = A.vehicleOrderIds_([
    { vehicleId: 'V02' }, { vehicleId: ' V01 ' }, { vehicleId: '' }, { vehicleId: 'CARSHARE' }, {}
  ]);
  assert.deepStrictEqual(order, ['V02', 'V01', 'CARSHARE']);
});
test('null / 非配列でも落ちず空配列', function () {
  assert.deepStrictEqual(A.vehicleOrderIds_(null), []);
  assert.deepStrictEqual(A.vehicleOrderIds_(undefined), []);
});

// ── やること4：API 契約（フェイク fetch で本番経路を確かめる） ─────────────
console.log('\nOperatorApi.saveVehicleOrder（フェイク fetch・契約 2026-12-10-transport-by-vehicle）');
function runFetchTests() {
  const origFetch = global.fetch;
  let captured = null;
  global.fetch = function (url, opts) {
    captured = { url: url, opts: opts };
    return Promise.resolve({
      ok: true,
      json: function () {
        return Promise.resolve({ ok: true, applied: 2, vehicles: [{ vehicleId: 'V02' }, { vehicleId: 'V01' }] });
      }
    });
  };
  A.__test.setUseMock(false);
  A.__test.setApiUrl('https://example.test/exec');
  A.__test.setIdToken('TOKEN-ABC');

  return A.__test.OperatorApi.saveVehicleOrder(['V02', 'V01']).then(function (res) {
    test('POST 先は <GAS_API_URL>?api=1', function () {
      assert.strictEqual(captured.url, 'https://example.test/exec?api=1');
      assert.strictEqual(captured.opts.method, 'POST');
    });
    test('body に action=saveVehicleOrder・order（全順序）・idToken が乗る', function () {
      const body = JSON.parse(captured.opts.body);
      assert.strictEqual(body.action, 'saveVehicleOrder');
      assert.deepStrictEqual(body.order, ['V02', 'V01']);
      assert.strictEqual(body.idToken, 'TOKEN-ABC');
    });
    test('応答 {ok, applied, vehicles} を素通しで受ける', function () {
      assert.strictEqual(res.ok, true);
      assert.strictEqual(res.applied, 2);
      assert.deepStrictEqual(res.vehicles.map(function (v) { return v.vehicleId; }), ['V02', 'V01']);
    });
  }).then(function () { global.fetch = origFetch; });
}

// ── やること1：ボタン名の統一（表示文言）────────────────────────────────
console.log('\nやること1：ボタン名の統一');
test('見出しの3ボタンは「＋清掃員」「＋移動タスク」（新しい名前）', function () {
  assert.ok(/carryBtn\.textContent\s*=\s*'＋清掃員'/.test(htmlBoard), '乗せる人 → ＋清掃員');
  assert.ok(/addBtn\.textContent\s*=\s*'＋移動タスク'/.test(htmlBoard), '＋候補 → ＋移動タスク');
});
test('古いボタン名「🧍乗せる人」「＋候補」は表示文言に残っていない', function () {
  assert.ok(!/🧍乗せる人/.test(html), '🧍乗せる人 を消す');
  assert.ok(!/textContent\s*=\s*'＋候補'/.test(html), 'ボタンの ＋候補 を消す');
});
test('案内文（step2-hint）が新しい名前でそろっている', function () {
  const hint = (html.match(/id="step2-hint"[^>]*>([\s\S]*?)<\/div>/) || [])[1] || '';
  assert.ok(/＋清掃員/.test(hint) && /＋移動タスク/.test(hint), '案内文も新名称');
  assert.ok(!/乗せる人/.test(hint) && !/＋候補/.test(hint), '案内文に古い名前を残さない');
});

// ── やること2：装飾用の絵文字を減らす（⚠ 警告は残す）──────────────────────
console.log('\nやること2：装飾用の絵文字を減らす');
test('案内文・ボタン・見出しから装飾絵文字が消えている', function () {
  const hint = (html.match(/id="step2-hint"[^>]*>([\s\S]*?)<\/div>/) || [])[1] || '';
  assert.ok(!/[🚗🧍🧑🧭👷🗓🧺🏭📝🕒🔁📞🌙↩]/.test(hint), '案内文に装飾絵文字なし');
  // ボタン・見出しの装飾絵文字（代表例）が無い
  assert.ok(!/🚗 ' \+ esc\(vlabel\.primary\)/.test(html), '車の見出しの 🚗 を消す');
  assert.ok(!/🧑‍✈️/.test(html), '運転者ピッカーの ✈ 絵文字を消す');
  assert.ok(!/🗓 前日から初期値/.test(html), '前日から初期値ボタンの 🗓 を消す');
});
test('意味のある ⚠ 警告は残す', function () {
  assert.ok(/⚠/.test(html), '警告の ⚠ は残す');
});

// ── やること3：スマホ幅で3ボタンが折り返す（CSS）──────────────────────────
console.log('\nやること3：スマホ幅で3ボタンが折り返す');
test('.veh-acts に flex-wrap がある', function () {
  assert.ok(/\.veh-acts\s*\{[^}]*flex-wrap:\s*wrap/.test(html), 'veh-acts は折り返す');
});
test('狭い幅のメディアクエリで3ボタンを見出しの下へ回す', function () {
  assert.ok(/@media\s*\(max-width:\s*430px\)[\s\S]*\.veh-acts\s*\{[^}]*flex-basis:\s*100%/.test(html),
    'スマホ幅で veh-acts を 100% に');
});

// ── やること4：並び順ボタンの markup ─────────────────────────────────────
console.log('\nやること4：並び順ボタン ◀ ▶ の markup');
test('見出しに ◀ ▶ のボタンがあり、両端は disabled になる', function () {
  assert.ok(/veh-move-left[\s\S]*?◀/.test(htmlBoard), '◀（左へ）ボタン');
  assert.ok(/veh-move-right[\s\S]*?▶/.test(htmlBoard), '▶（右へ）ボタン');
  assert.ok(/idx <= 0 \? ' disabled'/.test(htmlBoard), '左端は左を無効');
  assert.ok(/idx >= total - 1 \? ' disabled'/.test(htmlBoard), '右端は右を無効');
});

runFetchTests().then(function () {
  console.log('\n' + passed + ' passed');
});
