'use strict';

/**
 * オペレーター画面 追加修正3点（fix/operator-col-width に続けて）の確認テスト（390px）。
 *   1) 移動タスク（清掃員の送り）のカードが2行表示（上＝出発地／下＝到着先）になっている
 *   2) 「＋ 車を追加」「車を外す」ボタンが無い
 *   3) 台帳（Active）の車が最初から全部、列として出る（移動が無い車も空の列で出る）
 *   4) 車の見出しの ◀ ▶ で左右に並べ替えられる
 *
 * 実ブラウザ（Playwright/Chromium）で operator.html をモックのまま開いて確かめる。
 * Playwright/Chromium が無い環境ではそっと skip（npm test は緑のまま）。
 */

const path = require('path');

let chromium;
try {
  chromium = require('playwright').chromium;
} catch (e) {
  console.log('  ↷ skip（playwright 未インストール）: ' + e.message);
  module.exports = {};
  return;
}

const fileUrl = 'file://' + require('./_webroot').webPath('operator.html');
const MOCK_CONFIG_JS =
  'window.DISPATCH_CONFIG = { LIFF_ID: "dummy", GAS_API_URL: "https://dummy.example.com/exec" };';

async function openStep2(page) {
  await page.route('**/config.js*', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: MOCK_CONFIG_JS }));
  await page.route('**/liff/edge/2/sdk.js', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: '' }));
  await page.goto(fileUrl);
  await page.locator('.step[data-step="2"]').click();
  await page.locator('.tl-col').first().waitFor({ state: 'visible', timeout: 5000 });
}

(async () => {
  let browser, failed = false;
  function check(label, cond, extra) {
    console.log('  ' + (cond ? '✓' : '✗') + ' ' + label + (extra ? '  ' + extra : ''));
    if (!cond) { failed = true; process.exitCode = 1; }
  }

  try {
    try {
      browser = await require('./_webroot').launchChromium(chromium, { headless: true });
    } catch (e) {
      console.log('  ↷ skip（Chromium を起動できない）: ' + e.message);
      return;
    }

    console.log('\noperator 追加修正3点（390px）');
    const page = await browser.newPage();
    await page.setViewportSize({ width: 390, height: 844 });
    await openStep2(page);

    // ── (1) 移動タスク（清掃員の送り）のカードが2行表示：上＝出発地、下＝到着先 ──
    const route = await page.evaluate(() => {
      const el = document.querySelector('.tl-item .tl-route-2');
      if (!el) return { has: false };
      const from = el.querySelector('.tl-route-from');
      const to   = el.querySelector('.tl-route-to');
      if (!from || !to) return { has: true, pair: false };
      const rf = from.getBoundingClientRect(), rt = to.getBoundingClientRect();
      return {
        has: true, pair: true,
        fromText: from.textContent.trim(),
        toText: to.textContent.trim(),
        fromAboveTo: rf.bottom <= rt.top + 1,               // 出発地が上・到着先が下
        arrowInTo: !!to.querySelector('.tl-arrow')          // 下の行の先頭に →
      };
    });
    check('移動タスクのカードが2行（tl-route-from / tl-route-to）', route.has && route.pair,
      route.pair ? '上=「' + route.fromText + '」 下=「' + route.toText + '」' : '2行の要素が無い');
    check('上＝出発地・下＝到着先（出発地が上に並ぶ）', !!route.fromAboveTo);
    check('到着先の行の先頭に → がある', !!route.arrowInTo);

    // ── (2) 「＋タイムズ」は出す／「車を外す」ボタンは列に無い（取り消しは追加予定チップの × で） ──
    const btns = await page.evaluate(() => {
      const texts = Array.prototype.map.call(document.querySelectorAll('button'), b => (b.textContent || '').replace(/\s/g, ''));
      return {
        addTimes: texts.some(t => t.indexOf('タイムズ') >= 0),
        addVehCls: !!document.querySelector('.tl-add-vehicle-btn'),
        removeVeh: texts.some(t => t.indexOf('車を外す') >= 0),
        removeVehCls: !!document.querySelector('.col-remove-veh-btn'),
        opsBarVisible: (() => { const b = document.getElementById('vehicle-ops-bar'); return !!b && !b.hidden && b.innerHTML.trim() !== ''; })(),
        hasInit: texts.some(t => t.indexOf('前日から初期値') >= 0)
      };
    });
    check('「＋タイムズ」ボタンが出る（追加の入口）', btns.addTimes && btns.addVehCls);
    check('列に「車を外す」ボタンは無い（取り消しは追加予定チップの × で）', !btns.removeVeh && !btns.removeVehCls);
    check('最初は「追加予定／外す予定」の帯が出ていない', !btns.opsBarVisible);
    check('「前日から初期値」ボタンは残っている', btns.hasInit);

    // ── (3) 台帳（Active）の車が最初から全部、列で出る（モックは所有車4台：車A〜車D）──
    const cols = await page.evaluate(() => {
      const list = Array.prototype.map.call(document.querySelectorAll('.tl-col'), c => ({
        vid: c.dataset.vehicle,
        items: c.querySelectorAll('.tl-item').length
      }));
      return list;
    });
    const vids = cols.map(c => c.vid);
    check('所有車4台ぶんの列が出る（車A〜車D）', cols.length === 4,
      '列=' + cols.length + ' [' + vids.join(', ') + ']');
    check('移動が無い車（車D）も空の列で出る',
      vids.indexOf('車D') >= 0 && (cols.find(c => c.vid === '車D') || {}).items === 0,
      '車D のタスク数=' + ((cols.find(c => c.vid === '車D') || {}).items));
    check('タイムズ枠（CARSHARE placeholder）は常設していない', vids.indexOf('CARSHARE') < 0);

    // ── (4) ◀ ▶ で左右に並べ替えられる（先頭の列の ▶ で先頭2台が入れ替わる）──
    const before = vids.slice();
    await page.locator('.tl-col').first().locator('.veh-move-right').click();
    // 並べ替えは保存（mock）後に再描画される。先頭の data-vehicle が変わるのを待つ。
    await page.waitForFunction((firstVid) => {
      const c = document.querySelector('.tl-col');
      return c && c.dataset.vehicle !== firstVid;
    }, before[0], { timeout: 5000 }).catch(() => {});
    const after = await page.evaluate(() =>
      Array.prototype.map.call(document.querySelectorAll('.tl-col'), c => c.dataset.vehicle));
    check('▶ で先頭2台が入れ替わる',
      after[0] === before[1] && after[1] === before[0],
      '前=[' + before.join(',') + '] → 後=[' + after.join(',') + ']');

  } catch (e) {
    console.error('  ✗ 例外: ' + (e && e.stack ? e.stack : e));
    failed = true; process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
  }
  if (!failed) console.log('  → OK');
})();
