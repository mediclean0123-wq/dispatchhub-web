'use strict';

/**
 * オペレーター画面 ドライバー列の幅（fix/operator-col-width）の確認テスト。
 *
 * ねらい：スマホの縦画面（幅 390px）で、ドライバー列が「約2つ」入ること
 *   （以前は 40vw ＝ 約2.5人分で小さく見づらかったのを、45vw ＝ 約2人分に広げた）。
 *   このタイムラインには左の時刻・ラベルの固定列は無く、幅はすべてドライバー列に使う。
 *
 * 実ブラウザ（Playwright/Chromium）で operator.html をモックのまま開き、
 * 390px のとき .tl-col が「ちょうど2つ画面に収まる・3つ目は収まらない」ことを測る。
 *
 * Playwright や Chromium が無い環境（公開リポジトリの単体 clone・CI など）では
 * そっと skip して npm test を緑のままにする（純関数テストと同じ扱い）。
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

const htmlPath = require('./_webroot').webPath('operator.html');
const fileUrl  = 'file://' + htmlPath;

// OPERATOR_LIFF_ID を外した config を返す → boot() が startWithMock() に入り、
// モックのドライバー列（車A〜車D）が描画される（本番 API も LINE も叩かない）。
const MOCK_CONFIG_JS =
  'window.DISPATCH_CONFIG = { LIFF_ID: "dummy", GAS_API_URL: "https://dummy.example.com/exec" };';

async function setupRoutes(page) {
  await page.route('**/config.js*', route => route.fulfill({
    status: 200, contentType: 'application/javascript', body: MOCK_CONFIG_JS
  }));
  // LIFF SDK は読み込ませない（typeof liff === 'undefined' のままにする）。
  await page.route('**/liff/edge/2/sdk.js', route => route.fulfill({
    status: 200, contentType: 'application/javascript', body: ''
  }));
}

(async () => {
  let browser;
  let failed = false;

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

    console.log('\noperator ドライバー列の幅（390px で約2列）');

    const VW = 390;
    const page = await browser.newPage();
    await page.setViewportSize({ width: VW, height: 844 });
    await setupRoutes(page);
    await page.goto(fileUrl);

    // 既定は①清掃員レーン。ドライバー列は②（車・ドライバー）レーンにあるので切り替える。
    await page.locator('.step[data-step="2"]').click();

    // 2026-12-29：車は横並び（45vw・約2列）をやめ、縦積み（1台1行の折りたたみカード .tl-car）に変更。
    // 390px では各カードが横幅いっぱいで、縦に積まれていることを確かめる。
    await page.locator('.tl-car').first().waitFor({ state: 'visible', timeout: 5000 });

    const data = await page.evaluate(() => {
      const cars = Array.prototype.slice.call(document.querySelectorAll('.tl-car'));
      const rects = cars.map(c => c.getBoundingClientRect());
      const firstW = rects.length ? rects[0].width : 0;
      // 縦積み：2台目は1台目より下にある（top が大きい）。
      const stacked = rects.length >= 2 ? (rects[1].top > rects[0].top) : true;
      return { total: cars.length, firstW: firstW, stacked: stacked };
    });

    check('車のカードが2台以上描画されている（測定が成り立つ）', data.total >= 2, '台数=' + data.total);

    // 1台のカードは横幅いっぱい（画面幅の85%以上）。45vw の横並びに戻っていないこと。
    const ratio = data.firstW / VW;
    check('1台のカードは横幅いっぱい（画面幅の85%以上）', ratio >= 0.85,
      '幅=' + Math.round(data.firstW) + 'px (' + Math.round(ratio * 100) + '%)');

    check('車は縦に積まれている（2台目は1台目の下）', data.stacked, '縦積み=' + data.stacked);

  } catch (e) {
    console.error('  ✗ 例外: ' + (e && e.stack ? e.stack : e));
    failed = true;
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
  }

  if (!failed) console.log('  → OK');
})();
