'use strict';

/**
 * ③ 全体予定（読み取り専用）を 390px 幅で描いて、清掃員名・物件名・ドライバー名が
 * つぶれていない（読める幅が残る）ことを確かめるテスト。
 * 計画：cleaninghub docs/plans/2026-12-28-driver-morning-flow.md §3-3。
 *
 * board.html の <style>（③の .ov-* ）と shared-ui.css を実際に当て、operator-board.js の
 * renderOverview_ で #overview に描く。実機（LINE 内）の見た目は黒木が確認する。
 *
 * Playwright/Chromium が無い環境ではそっと skip して npm test を緑のままにする。
 */

const fs = require('fs');
const path = require('path');

let chromium;
try { chromium = require('playwright').chromium; }
catch (e) { console.log('  ↷ skip（playwright 未インストール）: ' + e.message); module.exports = {}; return; }

const webroot = require('./_webroot');
const boardHtml = fs.readFileSync(webroot.webPath('board.html'), 'utf8');
const styleM = boardHtml.match(/<style>([\s\S]*?)<\/style>/);
const BOARD_STYLE = styleM ? styleM[1] : '';
let SHARED = '';
try { SHARED = fs.readFileSync(webroot.webPath('shared-ui.css'), 'utf8'); } catch (e) {}
const OB_PATH = webroot.webPath('operator-board.js');

// 長めの名前で詰まりやすさを試す。4人＝390px では3列＋横スクロール。
const REAL = {
  date: '2026-12-28', updatedAt: 'U', legsUpdatedAt: 'G', assignmentsUpdatedAt: 'A',
  vehicles: [], vehicleMaster: [], route: [], movements: [],
  cleanerCandidates: [], timeline: [],
  assignments: [
    { propertyName: '【渋谷】ミニマルタワー三号館 Max6', uid: 'a1', staff: '長谷川さくら', order: 1 },
    { propertyName: '六本木レジデンス１０１号室',          uid: 'a2', staff: '長谷川さくら', order: 2 },
    { propertyName: '新宿セントラルハイツ別館',            uid: 'a3', staff: '山田',         order: 1 },
    { propertyName: '池袋サンシャインコート',              uid: 'a4', staff: '山田',         order: 2 },
    { propertyName: '目黒リバーサイドA棟',                 uid: 'a5', staff: '鈴木一郎',     order: 1 },
    { propertyName: '品川ベイフロントマンション',          uid: 'a6', staff: '佐々木',       order: 1 }
  ],
  legs: [
    { legId: 'L1', cleaner: '長谷川さくら', fromPlace: '倉庫', toPlace: '【渋谷】ミニマルタワー三号館 Max6', driver: '運転手たかはし', seq: 1, status: '完了' },
    { legId: 'L2', cleaner: '山田',         fromPlace: '倉庫', toPlace: '新宿セントラルハイツ別館',          driver: '運転手たかはし', seq: 2, status: '移動中' },
    { legId: 'L3', cleaner: '長谷川さくら', fromPlace: '【渋谷】ミニマルタワー三号館 Max6', toPlace: '六本木レジデンス１０１号室', driver: '運転手たかはし', seq: 3, status: '' },
    { legId: 'L4', cleaner: '鈴木一郎',     fromPlace: '倉庫', toPlace: '目黒リバーサイドA棟',               driver: 'ドライバー佐藤', seq: 1, status: '' }
  ],
  progress: {
    '【渋谷】ミニマルタワー三号館 Max6': { status: 'DONE' },
    '新宿セントラルハイツ別館': { status: 'DOING' }
  }
};

(async () => {
  let browser;
  let failed = false;
  function check(label, cond, extra) {
    console.log('  ' + (cond ? '✓' : '✗') + ' ' + label + (extra ? '  ' + extra : ''));
    if (!cond) { failed = true; process.exitCode = 1; }
  }

  try {
    try { browser = await webroot.launchChromium(chromium, { headless: true }); }
    catch (e) { console.log('  ↷ skip（Chromium を起動できない）: ' + e.message); return; }

    console.log('\n③ 全体予定 390px：名前がつぶれない');
    const page = await browser.newPage();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.setContent(
      '<!doctype html><html><head><meta charset="utf-8">' +
      '<style>' + SHARED + '</style><style>' + BOARD_STYLE + '</style></head>' +
      '<body style="margin:0;padding:8px">' +
      // operator-board.js の setBoard が render() で触る入れ物を用意する
      '<div id="car-tabs"></div><div id="vehicle-ops-bar"></div><div id="draft-bar"></div>' +
      '<div id="driver-warn"></div><div id="timeline"></div><div id="server-build"></div>' +
      '<div id="sheet-backdrop"><div id="sheet"></div></div><div id="toast"></div>' +
      '<div id="overview" class="overview"></div>' +
      '</body></html>');
    await page.addScriptTag({ path: OB_PATH });

    await page.evaluate((real) => {
      window.OperatorBoard.init({
        mount: document.getElementById('timeline'),
        getIdToken: function () { return 'T'; }, apiBase: 'https://example.test/exec',
        onAfterSave: function () { return Promise.resolve(); }
      });
      window.OperatorBoard.setBoard({ real: real,
        candidates: { driverCandidates: ['運転手たかはし', 'ドライバー佐藤'], helperCandidates: [], operatorCandidates: [] },
        viewDate: real.date });
      window.OperatorBoard.renderOverview_(document.getElementById('overview'));
    }, REAL);

    const data = await page.evaluate(() => {
      function w(el) { return el ? Math.round(el.getBoundingClientRect().width) : 0; }
      const names = Array.prototype.map.call(document.querySelectorAll('.ov-name'), function (n) {
        return { text: n.textContent, w: w(n) };
      });
      const stopNames = Array.prototype.map.call(document.querySelectorAll('.ov-stop-name'), function (n) {
        return { text: n.textContent, w: w(n) };
      });
      const legs = Array.prototype.map.call(document.querySelectorAll('.ov-leg'), function (n) {
        return { text: n.textContent.replace(/\s+/g, ''), w: w(n) };
      });
      const cells = document.querySelectorAll('.ov-cell').length;
      const colLine = !!document.querySelector('.ov-svg');
      return { names: names, stopNames: stopNames, legs: legs, cells: cells, colLine: colLine };
    });

    check('清掃員の列が4つ描ける', data.names.length === 4, '列=' + JSON.stringify(data.names.map(function (n) { return n.text; })));
    check('清掃員名が読める幅（30px 以上）', data.names.every(function (n) { return n.w >= 30; }),
      '幅=' + JSON.stringify(data.names.map(function (n) { return n.text + '=' + n.w; })));
    check('物件名が読める幅（30px 以上・… で全部はつぶれない）', data.stopNames.length > 0 && data.stopNames.every(function (n) { return n.w >= 30; }),
      '幅=' + JSON.stringify(data.stopNames.map(function (n) { return n.text + '=' + n.w; })));
    check('移動チップ（ドライバー名・番号）が出る', data.legs.length >= 1,
      'チップ=' + JSON.stringify(data.legs.map(function (l) { return l.text; })));
    check('ドライバーの色線（SVG）が重なっている', data.colLine);
    check('stop セルが描けている', data.cells >= 6, 'セル=' + data.cells);

    // 報告用スクリーンショット（gas docs/reports）。無ければ web の .report-img にフォールバック。
    let shotDir = path.join(process.env.HOME || '', 'gas-dispatchhub', 'docs', 'reports', '2026-12-28-board-assign-tab-img');
    try { fs.mkdirSync(shotDir, { recursive: true }); }
    catch (e) { shotDir = path.join(__dirname, '.report-img'); try { fs.mkdirSync(shotDir, { recursive: true }); } catch (e2) {} }
    const shot = path.join(shotDir, 'overview-390.png');
    try { await page.screenshot({ path: shot, fullPage: true }); console.log('  screenshot: ' + shot); } catch (e) {}

  } catch (e) {
    console.error('  ✗ 例外: ' + (e && e.stack ? e.stack : e));
    failed = true; process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
  }
  if (!failed) console.log('  → OK');
})();
