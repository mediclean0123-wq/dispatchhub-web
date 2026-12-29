'use strict';

/**
 * fix/board-clip-lines の再現テスト（390px）。
 *  (1) ②ドライバー・移動：車4台・移動8件で全カードを開いても、各カードの「＋移動タスク」が
 *      カードの下で切れず（overflow:hidden に飲まれず）、押せる（elementFromPoint が当たる）。
 *      → 以前は #prep-driver-section .timeline の max-height:70vh で .tl-car が縮み、下端が切れていた。
 *  (2) ③全体予定：移動の線（ov-line-drv/col）が物件の枠（ov-stop）の中に入らない（枠の間だけに見える）。
 *      SVG は枠より後ろ（z-index が枠より小さい）。ドライバー名の札（ov-leg-mid）も枠に重ならない。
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

// ── ②ドライバー・移動：車4台・各2件の移動（合計8件 ≥ 7）──────────────────────
function legItem(n, cl, from, to) { return { kind: 'leg', ref: 'L' + n, key: 'leg:L' + n, cleaner: cl, fromPlace: from, toPlace: to }; }
const CARS = ['車A', '車B', '車C', '車D'];
const DRV_REAL = {
  date: '2026-12-28', updatedAt: 'U', legsUpdatedAt: 'G', assignmentsUpdatedAt: 'A',
  vehicles: CARS.map(function (v, i) { return { vehicleId: v, slot: 'ALL', driver: 'ドライバー' + v, passengers: [] }; }),
  vehicleMaster: CARS.map(function (v, i) { return { vehicleId: v, name: v, active: true, sortOrder: i + 1, type: 'OWN' }; }),
  route: [], movements: [], assignments: [], cleanerCandidates: [],
  legs: [], progress: {},
  timeline: CARS.map(function (v, i) {
    var a = i * 2 + 1, b = i * 2 + 2;
    return { vehicleId: v, driver: 'ドライバー' + v, items: [
      legItem(a, '清掃員' + (i + 1), '倉庫', '物件' + v + '1'),
      legItem(b, '清掃員' + (i + 1), '物件' + v + '1', '物件' + v + '2')
    ] };
  })
};
const DRV_CAND = { driverCandidates: CARS.map(function (v) { return 'ドライバー' + v; }), helperCandidates: [], operatorCandidates: [] };

// ── ③全体予定：清掃員4人・移動8件（列をまたぐ線も出る）────────────────────────
const OV_REAL = {
  date: '2026-12-28', updatedAt: 'U', legsUpdatedAt: 'G', assignmentsUpdatedAt: 'A',
  vehicles: [], vehicleMaster: [], route: [], movements: [], cleanerCandidates: [], timeline: [],
  assignments: [
    { propertyName: '渋谷ミニマルタワー三号館', uid: 'a1', staff: '長谷川さくら', order: 1 },
    { propertyName: '六本木レジデンス101',     uid: 'a2', staff: '長谷川さくら', order: 2 },
    { propertyName: '新宿セントラルハイツ',     uid: 'a3', staff: '山田',         order: 1 },
    { propertyName: '池袋サンシャインコート',   uid: 'a4', staff: '山田',         order: 2 },
    { propertyName: '目黒リバーサイドA',        uid: 'a5', staff: '鈴木一郎',     order: 1 },
    { propertyName: '大崎ゲートシティ',         uid: 'a6', staff: '鈴木一郎',     order: 2 },
    { propertyName: '品川ベイフロント',         uid: 'a7', staff: '佐々木',       order: 1 },
    { propertyName: '田町ステーション',         uid: 'a8', staff: '佐々木',       order: 2 }
  ],
  legs: [
    { legId: 'L1', cleaner: '長谷川さくら', fromPlace: '倉庫', toPlace: '渋谷ミニマルタワー三号館', driver: '運転手たかはし', seq: 1, status: '完了' },
    { legId: 'L2', cleaner: '山田',         fromPlace: '倉庫', toPlace: '新宿セントラルハイツ',     driver: '運転手たかはし', seq: 2, status: '移動中' },
    { legId: 'L3', cleaner: '鈴木一郎',     fromPlace: '倉庫', toPlace: '目黒リバーサイドA',        driver: 'ドライバー佐藤', seq: 1, status: '' },
    { legId: 'L4', cleaner: '佐々木',       fromPlace: '倉庫', toPlace: '品川ベイフロント',         driver: 'ドライバー佐藤', seq: 2, status: '' },
    { legId: 'L5', cleaner: '長谷川さくら', fromPlace: '渋谷ミニマルタワー三号館', toPlace: '六本木レジデンス101', driver: '運転手たかはし', seq: 3, status: '' },
    { legId: 'L6', cleaner: '山田',         fromPlace: '新宿セントラルハイツ',     toPlace: '池袋サンシャインコート', driver: '運転手たかはし', seq: 4, status: '' },
    { legId: 'L7', cleaner: '鈴木一郎',     fromPlace: '目黒リバーサイドA',        toPlace: '大崎ゲートシティ',     driver: 'ドライバー佐藤', seq: 3, status: '' },
    { legId: 'L8', cleaner: '佐々木',       fromPlace: '品川ベイフロント',         toPlace: '田町ステーション',     driver: 'ドライバー佐藤', seq: 4, status: '' }
  ],
  progress: {}
};
const OV_CAND = { driverCandidates: ['運転手たかはし', 'ドライバー佐藤'], helperCandidates: [], operatorCandidates: [] };

function overlap(a, b, eps) {
  eps = eps || 1;
  var xo = a.left < b.right - eps && a.right > b.left + eps;
  var yo = a.top  < b.bottom - eps && a.bottom > b.top + eps;
  return xo && yo;
}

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

    // ───────────────────────────────────────────────────────────────
    // (1) ②ドライバー・移動：カードが切れず「＋移動タスク」が押せる
    // ───────────────────────────────────────────────────────────────
    console.log('\n② ドライバー・移動 390px：カードが切れず＋移動タスクが押せる');
    {
      const page = await browser.newPage();
      await page.setViewportSize({ width: 390, height: 640 });  // 低めの高さで 70vh を小さくする
      await page.setContent(
        '<!doctype html><html><head><meta charset="utf-8">' +
        '<style>' + SHARED + '</style><style>' + BOARD_STYLE + '</style></head>' +
        '<body style="margin:0;padding:8px">' +
        '<div id="prep-driver-section" class="prep-driver-section">' +
          '<div id="car-tabs"></div><div id="vehicle-ops-bar"></div><div id="draft-bar"></div>' +
          '<div id="driver-warn"></div><div class="timeline" id="timeline"></div><div id="server-build"></div>' +
        '</div>' +
        '<div id="sheet-backdrop"><div id="sheet"></div></div><div id="toast"></div>' +
        '</body></html>');
      await page.addScriptTag({ path: OB_PATH });

      await page.evaluate(function (data) {
        window.OperatorBoard.init({
          mount: document.getElementById('timeline'),
          getIdToken: function () { return 'T'; }, apiBase: 'https://example.test/exec',
          onAfterSave: function () { return Promise.resolve(); }
        });
        window.OperatorBoard.setBoard({ real: data.real, candidates: data.cand, viewDate: data.real.date });
        data.cars.forEach(function (v) { window.OperatorBoard.toggleCarOpen_(v); });  // 全カードを開く
      }, { real: DRV_REAL, cand: DRV_CAND, cars: CARS });

      const r = await page.evaluate(function () {
        var tl = document.getElementById('timeline');
        var cs = window.getComputedStyle(tl);
        var cars = Array.prototype.map.call(document.querySelectorAll('#timeline .tl-car'), function (car) {
          var cr = car.getBoundingClientRect();
          var add = car.querySelector('.col-add-btn');
          var cst = window.getComputedStyle(car);
          if (!add) return { hasAdd: false };
          var ar = add.getBoundingClientRect();
          return { hasAdd: true, overflowsBottom: ar.bottom > cr.bottom + 1.5, flexShrink: cst.flexShrink };
        });
        return { timelineMaxHeight: cs.maxHeight, cars: cars, count: cars.length };
      });

      check('車4台のカードが開いている', r.count === 4, '台数=' + r.count);
      check('.timeline に高さ上限が無い（max-height:none）', r.timelineMaxHeight === 'none', 'max-height=' + r.timelineMaxHeight);
      check('各カードに「＋移動タスク」がある', r.cars.every(function (c) { return c.hasAdd; }));
      check('.tl-car が縮まない（flex-shrink:0）', r.cars.every(function (c) { return c.flexShrink === '0'; }));
      check('どのカードでも＋移動タスクが下で切れない', r.cars.every(function (c) { return !c.overflowsBottom; }));

      // 最後の車の＋移動タスクを実際に押せる（スクロールして elementFromPoint が当たる）
      const clickable = await page.evaluate(function () {
        var cars = document.querySelectorAll('#timeline .tl-car');
        var last = cars[cars.length - 1];
        var add = last.querySelector('.col-add-btn');
        add.scrollIntoView({ block: 'center' });
        var r = add.getBoundingClientRect();
        var hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return !!(hit && (hit === add || add.contains(hit)));
      });
      check('最後の車の＋移動タスクが実際に押せる（要素が当たる）', clickable);

      await page.close();
    }

    // ───────────────────────────────────────────────────────────────
    // (2) ③全体予定：線が枠を貫通しない・SVG は枠の後ろ・札は枠に重ならない
    // ───────────────────────────────────────────────────────────────
    console.log('\n③ 全体予定 390px：線が枠の中に見えない');
    {
      const page = await browser.newPage();
      await page.setViewportSize({ width: 390, height: 844 });
      await page.setContent(
        '<!doctype html><html><head><meta charset="utf-8">' +
        '<style>' + SHARED + '</style><style>' + BOARD_STYLE + '</style></head>' +
        '<body style="margin:0;padding:8px">' +
        '<div id="car-tabs"></div><div id="vehicle-ops-bar"></div><div id="draft-bar"></div>' +
        '<div id="driver-warn"></div><div id="timeline"></div><div id="server-build"></div>' +
        '<div id="sheet-backdrop"><div id="sheet"></div></div><div id="toast"></div>' +
        '<div id="overview" class="overview"></div>' +
        '</body></html>');
      await page.addScriptTag({ path: OB_PATH });

      await page.evaluate(function (data) {
        window.OperatorBoard.init({
          mount: document.getElementById('timeline'),
          getIdToken: function () { return 'T'; }, apiBase: 'https://example.test/exec',
          onAfterSave: function () { return Promise.resolve(); }
        });
        window.OperatorBoard.setBoard({ real: data.real, candidates: data.cand, viewDate: data.real.date });
        window.OperatorBoard.renderOverview_(document.getElementById('overview'));
      }, { real: OV_REAL, cand: OV_CAND });

      const r = await page.evaluate(function () {
        function rects(sel) {
          return Array.prototype.map.call(document.querySelectorAll(sel), function (el) {
            var b = el.getBoundingClientRect();
            return { left: b.left, right: b.right, top: b.top, bottom: b.bottom };
          });
        }
        var svg = document.querySelector('.ov-svg');
        var cell = document.querySelector('.ov-cell');
        return {
          lineCount: document.querySelectorAll('.ov-line-drv, .ov-line-col').length,
          crossCount: document.querySelectorAll('.ov-line-cross').length,
          colLines: rects('.ov-line-drv, .ov-line-col'),
          stops: rects('.ov-stop'),
          labels: rects('.ov-leg-mid'),
          svgZ:  svg  ? window.getComputedStyle(svg).zIndex  : null,
          cellZ: cell ? window.getComputedStyle(cell).zIndex : null,
          cellPos: cell ? window.getComputedStyle(cell).position : null
        };
      });

      check('移動線（列の線）が複数描ける', r.lineCount >= 7, '本数=' + r.lineCount);
      check('列をまたぐ線（補助線）も出る', r.crossCount >= 1, '本数=' + r.crossCount);
      check('SVG が枠より後ろ（z-index が枠より小さい）', Number(r.svgZ) < Number(r.cellZ),
        'svg=' + r.svgZ + ' / cell=' + r.cellZ + '(' + r.cellPos + ')');

      var insideCount = 0;
      r.colLines.forEach(function (ln) {
        r.stops.forEach(function (st) { if (overlap(ln, st, 1)) insideCount++; });
      });
      check('移動線が物件の枠の中に入っていない（枠と枠の間だけ）', insideCount === 0, '枠と重なる線=' + insideCount);

      var labelInside = 0;
      r.labels.forEach(function (lb) {
        r.stops.forEach(function (st) { if (overlap(lb, st, 2)) labelInside++; });
      });
      check('ドライバー名の札が枠に重ならない', labelInside === 0, '枠と重なる札=' + labelInside);

      // 報告用スクリーンショット
      let shotDir = path.join(__dirname, '.report-img');
      try { fs.mkdirSync(shotDir, { recursive: true }); } catch (e) {}
      try { await page.screenshot({ path: path.join(shotDir, 'overview-clip-390.png'), fullPage: true }); } catch (e) {}

      await page.close();
    }

  } catch (e) {
    console.error('  ✗ 例外: ' + (e && e.stack ? e.stack : e));
    failed = true; process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
  }
  if (!failed) console.log('  → OK');
})();
