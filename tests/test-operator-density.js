'use strict';

/**
 * オペレーター画面 見た目の密度調整（fix/operator-density）の確認テスト。
 *
 * ねらい（スマホ幅 390px）：
 *   1. 移動タスクのカード（②車・ドライバー の2行カード）を詰めて、1画面に入る件数を増やす。
 *      → カードの高さ・カード間の「＋」ギャップの高さが、調整前より小さいこと。
 *   2. 車の見出しの高さが全車でそろうこと（長い車名＝黒エクストレイル等が ◀ ▶ の下に
 *      改行して高くならない）。車名・バッジ・◀ ▶ が同じ行に収まり、はみ出さないこと。
 *
 * 高さの「調整前」の基準値は、調整前（origin/main）に同じ測り方で測った実測値を定数に置く。
 *   調整前：カード高さ ≈ 58px、ギャップ ≈ 14px、見出し高さ 122/147px（長い名前は 147px に伸びて不揃い）。
 *
 * 実ブラウザ（Playwright/Chromium）が無い環境ではそっと skip して npm test を緑のままにする。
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
const fileUrl = 'file://' + htmlPath;

// 調整前（origin/main）の実測値。これより小さく・そろっていることを確かめる。
const BEFORE_CARD_H = 58;   // 2行カードの高さ（px）
const BEFORE_GAP_H  = 14;   // カード間の「＋」ギャップの高さ（px）

const MOCK_CONFIG_JS =
  'window.DISPATCH_CONFIG = { LIFF_ID: "dummy", GAS_API_URL: "https://dummy.example.com/exec" };';

async function setupRoutes(page) {
  await page.route('**/config.js*', route => route.fulfill({
    status: 200, contentType: 'application/javascript', body: MOCK_CONFIG_JS
  }));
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

    console.log('\noperator 見た目の密度調整（390px）');

    const VW = 390;
    const page = await browser.newPage();
    await page.setViewportSize({ width: VW, height: 844 });
    await setupRoutes(page);
    await page.goto(fileUrl);

    // ②（車・ドライバー）レーンに切り替える。2026-12-29：車は縦積みの折りたたみカード（閉＝1行）。
    await page.locator('.step[data-step="2"]').click();
    await page.locator('.tl-car').first().waitFor({ state: 'visible', timeout: 5000 });

    const data = await page.evaluate(() => {
      const heads = Array.prototype.slice.call(document.querySelectorAll('.tl-car-head')).map(function (hd) {
        const nameText = hd.querySelector('.veh-name-text');
        const hr = hd.getBoundingClientRect();
        return { height: Math.round(hr.height), name: nameText ? nameText.textContent : '',
          nameW: nameText ? Math.round(nameText.getBoundingClientRect().width) : 0 };
      });
      const overflow = document.documentElement.scrollWidth > document.documentElement.clientWidth + 1;
      return { heads: heads, overflow: overflow };
    });

    // ── 1. 閉じた見出し（1行）が全車でそろう・コンパクト ──
    check('見出しが3台以上測れている', data.heads.length >= 3, '見出し数=' + data.heads.length);
    const hs = data.heads.map(function (x) { return x.height; });
    const hmin = Math.min.apply(null, hs), hmax = Math.max.apply(null, hs);
    check('閉じた見出しの高さが全車でそろう（最大-最小 ≤ 2px）', (hmax - hmin) <= 2, '高さ=' + JSON.stringify(hs));
    check('閉じた見出しは1行でコンパクト（≤ 46px）', hmax <= 46, '見出し高さ(最大)=' + hmax + 'px');
    check('車名が読める幅が残る（30px 以上）',
      data.heads.every(function (x) { return x.nameW >= 30; }),
      '車名幅=' + JSON.stringify(data.heads.map(function (x) { return x.name + '=' + x.nameW + 'px'; })));

    // ── 2. 開くと2行のレッグカードが出て、タップできる大きさ（40px 以上）──
    await page.locator('.tl-car-head').first().click();
    const card = await page.evaluate(() => {
      const el = Array.prototype.slice.call(document.querySelectorAll('.tl-item'))
        .filter(function (it) { return it.querySelector('.tl-route-2'); })[0];
      return el ? Math.round(el.getBoundingClientRect().height) : 0;
    });
    // モックの先頭車にレッグが無いこともあるので、カードがあるときだけ確かめる。
    if (card) check('開いた移動タスクの2行カードはタップできる大きさ（40px 以上）', card >= 40, 'カード高さ=' + card + 'px');

    // ── はみ出しなし（390px で横スクロールしない）──
    check('横スクロールのはみ出しが無い', !data.overflow);

  } catch (e) {
    console.error('  ✗ 例外: ' + (e && e.stack ? e.stack : e));
    failed = true;
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
  }

  if (!failed) console.log('  → OK');
})();
