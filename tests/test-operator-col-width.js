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

    // モック描画後に列が出る。出なければ失敗。
    await page.locator('.tl-col').first().waitFor({ state: 'visible', timeout: 5000 });

    const data = await page.evaluate((vw) => {
      const cols = Array.prototype.slice.call(document.querySelectorAll('.tl-col'));
      const TOL = 1; // 端数のゆらぎ
      let full = 0, partial = 0;
      cols.forEach(c => {
        const r = c.getBoundingClientRect();
        const visibleOnScreen = r.left < vw - TOL && r.right > TOL;
        if (!visibleOnScreen) return;
        partial++;
        if (r.left >= -TOL && r.right <= vw + TOL) full++;
      });
      const firstW = cols.length ? cols[0].getBoundingClientRect().width : 0;
      return { total: cols.length, full: full, partial: partial, firstW: firstW };
    }, VW);

    check('ドライバー列が3つ以上描画されている（測定が成り立つ）', data.total >= 3,
      '列数=' + data.total);

    // 1列の幅は画面幅の約45%（＝2列でちょうど画面いっぱい）。40vw（2.5列）に戻っていないこと。
    const ratio = data.firstW / VW;
    check('1列の幅が画面幅の約45%（0.43〜0.47）＝約2人分', ratio >= 0.43 && ratio <= 0.47,
      '幅=' + Math.round(data.firstW) + 'px (' + Math.round(ratio * 100) + '%)');

    // 画面に「ちょうど2列」が全部収まる（3列目は全部は収まらない＝約2人分）。
    check('画面に全部収まるドライバー列は2つ', data.full === 2,
      '全部収まる=' + data.full + ' / 一部でも見える=' + data.partial);

    // 一部でも見える列は2〜3（3列目が少しのぞく程度は可。4列目までは見えない）。
    check('一部でも見える列は2〜3（2.5人分のように広く見えない）',
      data.partial >= 2 && data.partial <= 3, '一部でも見える=' + data.partial);

  } catch (e) {
    console.error('  ✗ 例外: ' + (e && e.stack ? e.stack : e));
    failed = true;
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
  }

  if (!failed) console.log('  → OK');
})();
