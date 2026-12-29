'use strict';

/**
 * ③ 全体予定（読み取り専用）のドライバーの札（.ov-leg-mid）が、
 *  - 清掃員の名前（列の見出し .ov-name）
 *  - 物件の枠（.ov-stop）
 * のどれにも重ならないことを 390px 幅で確かめる（fix/board-ux-polish 追修正・2026-12-29）。
 *
 * 倉庫からの最初の移動は「見出しと1件目の間」に、2件の間は「枠と枠の間（札の高さ以上の間隔）」に、
 * それぞれ線の真ん中へ札を置く。板起こしは board.html の <style>＋shared-ui.css を実際に当てて確かめる。
 *
 * Playwright/Chromium が無い環境ではそっと skip（npm test は緑のまま）。データは架空（A〜C・物件P1〜）。
 */

const fs = require('fs');
let chromium;
try { chromium = require('playwright').chromium; }
catch (e) { console.log('  ↷ skip（playwright 未インストール）: ' + e.message); module.exports = {}; return; }

const wr = require('./_webroot');
const BOARD = fs.readFileSync(wr.webPath('board.html'), 'utf8');
const BOARD_STYLE = (BOARD.match(/<style>([\s\S]*?)<\/style>/) || [])[1] || '';
let SHARED = ''; try { SHARED = fs.readFileSync(wr.webPath('shared-ui.css'), 'utf8'); } catch (e) {}

// 複数の清掃員・複数の停車・倉庫からの最初の移動を入れて、札が出る場面を広く作る。
const REAL = {
  date: '2026-12-29', updatedAt: 'U', legsUpdatedAt: 'G', assignmentsUpdatedAt: 'A',
  vehicles: [], vehicleMaster: [], route: [], movements: [], cleanerCandidates: [], timeline: [],
  assignments: [
    { propertyName: '物件P1', uid: 'a1', staff: 'A', order: 1 },
    { propertyName: '物件P2', uid: 'a2', staff: 'A', order: 2 },
    { propertyName: '物件P3', uid: 'a3', staff: 'A', order: 3 },
    { propertyName: '物件P4', uid: 'a4', staff: 'B', order: 1 },
    { propertyName: '物件P5', uid: 'a5', staff: 'B', order: 2 },
    { propertyName: '物件P6', uid: 'a6', staff: 'C', order: 1 }
  ],
  legs: [
    { legId: 'L1', cleaner: 'A', fromPlace: '倉庫',  toPlace: '物件P1', driver: '運転X', seq: 1, status: '完了' },
    { legId: 'L2', cleaner: 'A', fromPlace: '物件P1', toPlace: '物件P2', driver: '運転X', seq: 3, status: '' },
    { legId: 'L3', cleaner: 'A', fromPlace: '物件P2', toPlace: '物件P3', driver: '運転Y', seq: 2, status: '' },
    { legId: 'L4', cleaner: 'B', fromPlace: '倉庫',  toPlace: '物件P4', driver: '運転X', seq: 2, status: '移動中' },
    { legId: 'L5', cleaner: 'B', fromPlace: '物件P4', toPlace: '物件P5', driver: '運転Y', seq: 3, status: '' },
    { legId: 'L6', cleaner: 'C', fromPlace: '倉庫',  toPlace: '物件P6', driver: '運転Y', seq: 1, status: '' }
  ],
  progress: {}
};

function overlaps(a, b, tol) {
  tol = tol || 0.5;
  return !(a.right <= b.left + tol || a.left >= b.right - tol ||
           a.bottom <= b.top + tol || a.top >= b.bottom - tol);
}

(async () => {
  let browser, failed = false;
  function check(label, cond, extra) {
    console.log('  ' + (cond ? '✓' : '✗') + ' ' + label + (extra ? '  ' + extra : ''));
    if (!cond) { failed = true; process.exitCode = 1; }
  }
  try {
    try { browser = await wr.launchChromium(chromium, { headless: true }); }
    catch (e) { console.log('  ↷ skip（Chromium を起動できない）: ' + e.message); return; }

    console.log('\n③ 全体予定：ドライバーの札が見出し・物件枠に重ならない');
    const page = await browser.newPage();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.setContent(
      '<!doctype html><meta charset="utf-8"><style>' + SHARED + '</style><style>' + BOARD_STYLE + '</style>' +
      '<body style="margin:0;padding:8px">' +
      '<div id="car-tabs"></div><div id="vehicle-ops-bar"></div><div id="draft-bar"></div>' +
      '<div id="driver-warn"></div><div id="timeline"></div><div id="server-build"></div>' +
      '<div id="prep-mode-3"><div class="overview" id="overview"></div></div></body>');
    await page.addScriptTag({ path: wr.webPath('operator-board.js') });
    await page.evaluate((real) => {
      const OB = window.OperatorBoard;
      OB.init({ mount: document.getElementById('timeline'), getIdToken: () => Promise.resolve('t'), apiBase: '' });
      OB.__test.setApi({ _call: () => Promise.resolve({ ok: true }) });
      OB.setBoard({ real: real, candidates: { driverCandidates: [], helperCandidates: [], operatorCandidates: [] }, viewDate: real.date });
      OB.renderOverview_(document.getElementById('overview'));
    }, REAL);
    await page.waitForTimeout(120);

    const geo = await page.evaluate(() => {
      function rects(sel) { return Array.prototype.map.call(document.querySelectorAll(sel), function (el) {
        const r = el.getBoundingClientRect();
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, text: (el.textContent || '').trim() };
      }); }
      return { labels: rects('.ov-leg-mid'), stops: rects('.ov-stop'), names: rects('.ov-name') };
    });

    check('ドライバーの札が複数描かれている（測定が成り立つ）', geo.labels.length >= 4, '札=' + geo.labels.length);
    check('物件の枠が描かれている', geo.stops.length >= 5, '枠=' + geo.stops.length);

    let hitStop = [], hitName = [];
    geo.labels.forEach(function (L) {
      geo.stops.forEach(function (S) { if (overlaps(L, S)) hitStop.push('「' + L.text + '」×枠「' + S.text + '」'); });
      geo.names.forEach(function (N) { if (overlaps(L, N)) hitName.push('「' + L.text + '」×見出し「' + N.text + '」'); });
    });
    check('札が物件の枠（.ov-stop）に重ならない', hitStop.length === 0, hitStop.join(' / '));
    check('札が清掃員の見出し（.ov-name）に重ならない', hitName.length === 0, hitName.join(' / '));

  } catch (e) {
    console.error('  ✗ 例外: ' + (e && e.stack ? e.stack : e));
    failed = true; process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
  }
  if (!failed) console.log('  → OK');
})();
