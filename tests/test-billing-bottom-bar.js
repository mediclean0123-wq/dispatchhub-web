'use strict';

/**
 * 請求画面の下のバーのボタン（「＋ 明細を追加」「CSV をダウンロード」）が、役割バー込みでも
 * 画面内に収まることを確認する。合否は「ボタン2つの下端が window.innerHeight 以内」で見る。
 *
 * 原因：role-nav.js が #app(height:100vh) の前に役割バー（sticky・約40px）を入れると、#app の
 *       下端が画面外に出る。layoutScreen_ が scroller.clientHeight 基準で高さを決めていたため、
 *       1 画面の下端（＝ボタンの行）が画面の下に出て切れていた。
 * 修正：bil-root の実際の上端から画面の下端までで高さを決める。
 *
 * 実際の role-nav.js の役割バー（同じ markup/style）＋ 前日の準備ステッパー(#step-nav)を入れた状態で
 * 1115×610 と 1440×900 を確認。スクショも保存する。会社名・物件名・金額はすべてダミー。
 */

let chromium;
try {
  chromium = require('playwright').chromium;
} catch (e) {
  console.log('  ↷ skip（playwright 未インストール）: ' + e.message);
  module.exports = {};
  return;
}
const path = require('path');
const fs = require('fs');

const SALES_JS = path.join(__dirname, '../pc-sales.js');
const ADMIN_HTML = path.join(__dirname, '../pc-admin.html');
const IMG_DIR = path.join(__dirname, '.report-img');

function adminStyles() {
  const html = fs.readFileSync(ADMIN_HTML, 'utf8');
  var out = '', re = /<style[^>]*>([\s\S]*?)<\/style>/gi, m;
  while ((m = re.exec(html))) out += m[1] + '\n';
  return out;
}
// role-nav.js の renderRoleNav_ と同じ markup/style で役割バーを #app の前に入れる。
const ROLE_BAR_JS = `(function(){
  var bar=document.createElement('nav'); bar.id='role-nav-bar';
  bar.style.cssText='display:flex;gap:8px;align-items:center;justify-content:center;padding:6px 10px;'+
    'background:#1f2937;position:sticky;top:0;z-index:9999;font:14px/1.4 -apple-system,BlinkMacSystemFont,"Hiragino Kaku Gothic ProN",sans-serif;';
  ['管理','オペレーター','ドライバー','清掃員'].forEach(function(t,i){
    var el=document.createElement(i?'a':'span'); el.textContent=t;
    el.style.cssText=i?'padding:4px 12px;border-radius:999px;color:#d1d5db;text-decoration:none;background:#374151;'
      :'padding:4px 12px;border-radius:999px;color:#fff;background:#2563eb;font-weight:700;';
    if(i)el.href='#'; bar.appendChild(el);
  });
  document.body.insertBefore(bar,document.body.firstChild);
})();`;

function section(h) {
  return { heading: h, billable: true, note: '', lines: [
    { name: 'ダミー物件 定期清掃', qty: 5, unit: '式', unitPrice: 10000, amount: 50000, taxRate: '10%', note: '', flag: '', source: 'freee',
      ident: { subject: 'ダミー件名', name: 'ダミー物件 定期清掃', unitPrice: 10000, qty: 5, occ: 0 } } ] };
}
function partners() {
  var out = [];
  for (var i = 0; i < 8; i++) {
    out.push({ billingName: 'ダミー請求先 ' + String(i + 1).padStart(2, '0'), subject: 'ダミー件名', group: '', invoiceCount: 1,
      invoiceGroups: [{ subject: 'ダミー件名', issueDate: '2026-12-31', dueDate: '2027-01-31', sections: [section('清掃代行業務')], total: 50000, detailCount: 1 }],
      sections: [section('清掃代行業務')], total: 50000, detailCount: 1, over500: false,
      state: (i % 3 === 0) ? '確定' : '未', checkable: true, changedAfterFinalize: false, hasUnmatched: false, warnings: [], note: '', dueDate: '2027-01-31', issueDate: '2026-12-31' });
  }
  return out;
}

(async () => {
  const salesJs = fs.readFileSync(SALES_JS, 'utf8');
  const css = adminStyles();
  if (!fs.existsSync(IMG_DIR)) fs.mkdirSync(IMG_DIR, { recursive: true });
  let browser, failed = false;
  function check(label, cond, extra) {
    console.log('  [' + label + ']', cond ? 'OK' : 'FAIL', extra || '');
    if (!cond) { console.error('  FAIL: ' + label); failed = true; }
  }

  try {
    try {
      browser = await chromium.launch({ headless: true });
    } catch (e) {
      console.log('  ↷ skip（Chromium を起動できない）: ' + e.message);
      return;
    }
    const page = await browser.newPage();
    for (const vp of [{ w: 1115, h: 610 }, { w: 1440, h: 900 }]) {
      await page.setViewportSize({ width: vp.w, height: vp.h });
      await page.setContent(`<!DOCTYPE html><html><head><meta charset="utf-8">
        <style>:root{--accent:#00a84f;--accent-dark:#007a3a;--fg:#222;--muted:#777;--border:#d9dee3;--card:#fff;
          --header-bg:#1a3a60;--th-bg:#eef2f5;--band-bg:#e6f3ec;--band-fg:#0a5;
          --s-done-bg:#e6f4ea;--s-done-fg:#137333;--s-prob-bg:#fde8e8;--s-prob-fg:#b00020;--s-todo-bg:#eef1f4;--s-todo-fg:#555;}
          ${css}</style></head>
        <body><div id="app"><div class="app-header"><h1>CleaningHub 管理</h1></div>
          <div class="app-body"><div class="sidebar"></div>
            <div class="main-content"><div id="step-nav" class="step-nav">前日の準備</div><div class="panel" id="panel-sales"></div></div>
          </div></div></body></html>`);
      await page.evaluate(ROLE_BAR_JS);
      await page.addScriptTag({ content: salesJs });
      await page.evaluate(function(ps) {
        var callApi = function(body) {
          switch (body.action) {
            case 'getBillingInvoicePreview': return Promise.resolve({ ok: true, yearMonth: '2026-12', partners: ps });
            case 'getBillingCheckStatus': return Promise.resolve({ ok: true, yearMonth: '2026-12', partners: [] });
            case 'getBillingStopList': return Promise.resolve({ ok: true, stops: [] });
            default: return Promise.resolve({ ok: true });
          }
        };
        window.PcSales.mount(document.getElementById('panel-sales'), callApi);
      }, partners());
      await page.waitForSelector('.bil-bottombar [data-act="download-csv"]', { timeout: 8000 });
      await page.waitForTimeout(300);

      const mt = await page.evaluate(() => {
        function botOf(sel) { var el = document.querySelector(sel); return el ? Math.round(el.getBoundingClientRect().bottom) : -1; }
        function txtOf(sel) { var el = document.querySelector(sel); return el ? (el.textContent || '').trim() : ''; }
        var roleBar = document.getElementById('role-nav-bar');
        var page1 = document.querySelector('.bil-page');
        var pr = page1 ? page1.getBoundingClientRect() : null;
        return {
          innerH: window.innerHeight,
          roleBarH: roleBar ? Math.round(roleBar.getBoundingClientRect().height) : 0,
          addBottom: botOf('[data-act="toggle-add"]'),
          csvBottom: botOf('[data-act="download-csv"]'),
          addText: txtOf('[data-act="toggle-add"]'),
          csvText: txtOf('[data-act="download-csv"]'),
          paperW: pr ? Math.round(pr.width) : 0,
          paperH: pr ? Math.round(pr.height) : 0
        };
      });
      console.log('=== ' + vp.w + 'x' + vp.h + ' ===  役割バー=' + mt.roleBarH + 'px  「明細を追加」下端=' + mt.addBottom + '  「CSV」下端=' + mt.csvBottom + '  innerHeight=' + mt.innerH + '  紙=' + mt.paperW + '×' + mt.paperH);
      // 合否：ボタン2つの下端が innerHeight 以内
      check('(' + vp.w + ') 「明細を追加」の下端が画面内', mt.addBottom > 0 && mt.addBottom <= mt.innerH, '(' + mt.addBottom + ' <= ' + mt.innerH + ')');
      check('(' + vp.w + ') 「CSV をダウンロード」の下端が画面内', mt.csvBottom > 0 && mt.csvBottom <= mt.innerH, '(' + mt.csvBottom + ' <= ' + mt.innerH + ')');
      check('(' + vp.w + ') ボタンの文言が正しい', /明細を追加/.test(mt.addText) && /CSV/.test(mt.csvText), '"' + mt.addText + '" / "' + mt.csvText + '"');
      check('(' + vp.w + ') 役割バーが入っている', mt.roleBarH > 0, '(' + mt.roleBarH + 'px)');

      const img = path.join(IMG_DIR, 'billing-bottom-bar-' + vp.w + 'x' + vp.h + '.png');
      await page.screenshot({ path: img, fullPage: false });
      console.log('  screenshot: ' + img);
    }
    await browser.close();
    if (failed) { console.error('\n✗ 下のバーのボタンが画面外（切れている）'); process.exitCode = 1; }
    else console.log('\nOK: test-billing-bottom-bar すべて通過（役割バー込みで2ボタンが画面内）');
  } catch (e) {
    if (browser) await browser.close();
    console.error('✗ playwright 実行エラー: ' + (e && e.stack || e));
    process.exitCode = 1;
  }
})();
