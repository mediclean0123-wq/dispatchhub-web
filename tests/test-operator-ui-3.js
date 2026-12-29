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
  await page.locator('.tl-car').first().waitFor({ state: 'visible', timeout: 5000 });
}

// 車は既定で閉じている（1行）。中身（タスク・＋ボタン）を見るため全車を開く。
async function openAllCars(page) {
  const n = await page.locator('.tl-car-head').count();
  for (let i = 0; i < n; i++) {
    const head = page.locator('.tl-car-head').nth(i);
    const vid = await page.locator('.tl-car').nth(i).getAttribute('data-vehicle');
    const isOpen = await page.locator('.tl-car').nth(i).evaluate(el => el.classList.contains('is-open'));
    if (!isOpen) { await head.click(); }
    // 開いたら本体が出るのを待つ（無ければ素通り）
    await page.locator('.tl-car[data-vehicle="' + vid + '"] .tl-car-body').waitFor({ state: 'visible', timeout: 2000 }).catch(() => {});
  }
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
    await openAllCars(page);   // 2026-12-29：車は折りたたみ。中身を見るため開く。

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
    check('「前日から初期値」ボタンは画面から外した（2026-12-29）', !btns.hasInit);

    // ── (3) 台帳（Active）の車が最初から全部、カードで出る（モックは所有車4台：車A〜車D）──
    const cars = await page.evaluate(() =>
      Array.prototype.map.call(document.querySelectorAll('.tl-car'), c => c.dataset.vehicle));
    check('所有車4台ぶんのカードが出る（車A〜車D）', cars.length === 4,
      '台数=' + cars.length + ' [' + cars.join(', ') + ']');
    check('移動が無い車（車D）もカードで出る', cars.indexOf('車D') >= 0, '[' + cars.join(', ') + ']');
    check('タイムズ枠（CARSHARE placeholder）は常設していない', cars.indexOf('CARSHARE') < 0);

    // ── (4) ▲ ▼ で上下に並べ替えられる（markup の契約。並べ替えロジックは swapAdjacent_ の単体テストで担保）──
    const order = await page.evaluate(() => {
      const cars = Array.prototype.slice.call(document.querySelectorAll('.tl-car'));
      const ups = cars.map(c => c.querySelector('.veh-move-up'));
      const downs = cars.map(c => c.querySelector('.veh-move-down'));
      return {
        allHaveUpDown: ups.every(Boolean) && downs.every(Boolean),
        firstUpDisabled: !!(ups[0] && ups[0].disabled),
        lastDownDisabled: !!(downs[downs.length - 1] && downs[downs.length - 1].disabled),
        firstDownEnabled: !!(downs[0] && !downs[0].disabled)
      };
    });
    check('各カードに並び順 ▲ ▼ のボタンがある', order.allHaveUpDown);
    check('先頭カードは ▲（上へ）が無効・末尾カードは ▼（下へ）が無効',
      order.firstUpDisabled && order.lastDownDisabled);
    check('先頭カードの ▼（下へ）は押せる（隣と入れ替えられる）', order.firstDownEnabled);

  } catch (e) {
    console.error('  ✗ 例外: ' + (e && e.stack ? e.stack : e));
    failed = true; process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
  }
  if (!failed) console.log('  → OK');
})();
