// role-nav.js — 役割切り替えバー（ADMIN にだけ画面上部に出す共通バー）
//
// 使い方：各ページの <head> で config.js・LIFF SDK の後に
//   <script src="role-nav.js"></script>
// を1行足すだけ。現在ページは URL のファイル名から自動判定する。
//
// 動き：
//   1) config.js と LIFF SDK が読み込まれ、ページが liff.init 済み（idToken が取れる）まで待つ
//   2) whoami を呼び、role !== 'ADMIN' なら何も描かない（清掃員の見た目は変わらない）
//   3) ADMIN なら上部に「管理 / ドライバー / 清掃員」のバーを挿す
//
// 純関数（detectCurrentPage_ / buildRoleNavLinks_ / shouldShowRoleNav_）は
// Node でテストする。DOM・ネットワークの糊付けは薄く保つ。

(function () {
  'use strict';

  // ── 純関数 ───────────────────────────────────────────────────────────

  // URL のパスから現在ページの種別を返す。
  // 管理ボード(board) と PC 管理(pc-admin) はどちらも「管理」ボタンを選択状態にする。
  function detectCurrentPage_(pathname) {
    var p = String(pathname || '').toLowerCase();
    if (p.indexOf('driver.html') >= 0)    return 'driver';
    if (p.indexOf('operator.html') >= 0)  return 'operator';
    if (p.indexOf('cleaner.html') >= 0)   return 'cleaner';
    if (p.indexOf('pc-admin.html') >= 0)  return 'pc-admin';
    if (p.indexOf('board.html') >= 0)     return 'board';
    return '';
  }

  // config と現在ページから「ラベル・URL・選択状態」の配列を返す（DOM 非依存）。
  // DRIVER_LIFF_ID / OPERATOR_LIFF_ID が空のときは、そのボタンを出さない（LIFF 未作成のあいだの保険）。
  function buildRoleNavLinks_(config, current) {
    config = config || {};
    function liffUrl(id) { return id ? ('https://liff.line.me/' + id) : ''; }
    var isAdminView = (current === 'board' || current === 'pc-admin');

    var links = [];
    links.push({ key: 'admin', label: '管理',
                 url: liffUrl(config.LIFF_ID), active: isAdminView });
    if (config.OPERATOR_LIFF_ID) {
      links.push({ key: 'operator', label: 'オペレーター',
                   url: liffUrl(config.OPERATOR_LIFF_ID), active: current === 'operator' });
    }
    if (config.DRIVER_LIFF_ID) {
      links.push({ key: 'driver', label: 'ドライバー',
                   url: liffUrl(config.DRIVER_LIFF_ID), active: current === 'driver' });
    }
    links.push({ key: 'cleaner', label: '清掃員',
                 url: liffUrl(config.CLEANER_LIFF_ID), active: current === 'cleaner' });
    return links;
  }

  // 役割切り替えバーを出すか（ADMIN のときだけ true）。
  function shouldShowRoleNav_(whoamiResp) {
    return !!(whoamiResp && whoamiResp.ok && whoamiResp.role === 'ADMIN');
  }

  // ── DOM への描画（薄く）────────────────────────────────────────────

  function renderRoleNav_(links) {
    if (typeof document === 'undefined') return;
    if (document.getElementById('role-nav-bar')) return; // 二重挿入を防ぐ

    var bar = document.createElement('nav');
    bar.id = 'role-nav-bar';
    bar.setAttribute('aria-label', '役割の切り替え');
    bar.style.cssText =
      'display:flex;gap:8px;align-items:center;justify-content:center;' +
      'padding:6px 10px;background:#1f2937;position:sticky;top:0;z-index:9999;' +
      'font:14px/1.4 -apple-system,BlinkMacSystemFont,"Hiragino Kaku Gothic ProN",sans-serif;';

    links.forEach(function (lk) {
      var el;
      if (lk.active || !lk.url) {
        el = document.createElement('span');
        el.textContent = lk.label;
        el.style.cssText = 'padding:4px 12px;border-radius:999px;color:#fff;' +
          (lk.active ? 'background:#2563eb;font-weight:700;' : 'opacity:.45;');
      } else {
        el = document.createElement('a');
        el.textContent = lk.label;
        el.href = lk.url;
        el.style.cssText = 'padding:4px 12px;border-radius:999px;color:#d1d5db;' +
          'text-decoration:none;background:#374151;';
      }
      bar.appendChild(el);
    });

    document.body.insertBefore(bar, document.body.firstChild);
  }

  // ── 自己ブート（糊付け）──────────────────────────────────────────

  function callWhoami_(config, idToken) {
    return fetch(config.GAS_API_URL + '?api=1', {
      method:  'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body:    JSON.stringify({ action: 'whoami', idToken: idToken })
    }).then(function (r) { return r.json(); });
  }

  function boot_() {
    if (typeof window === 'undefined') return;
    var config = window.DISPATCH_CONFIG;
    if (!config || typeof liff === 'undefined') { setTimeout(boot_, 200); return; }

    // ページ側の liff.init＋login が済んで idToken が取れるまで待つ（最大 ~18秒）。
    var tries = 0;
    (function waitToken_() {
      var token = null;
      try { token = (typeof liff.getIDToken === 'function') ? liff.getIDToken() : null; } catch (e) {}
      if (!token) {
        if (tries++ < 60) setTimeout(waitToken_, 300);
        return;
      }
      callWhoami_(config, token).then(function (resp) {
        if (!shouldShowRoleNav_(resp)) return;
        var current = detectCurrentPage_(window.location && window.location.pathname);
        renderRoleNav_(buildRoleNavLinks_(config, current));
      }).catch(function () { /* 失敗しても画面本体には影響させない */ });
    })();
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', boot_);
    } else {
      boot_();
    }
  }

  // Node テスト用（ブラウザでは module が無いので無視される）。
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      detectCurrentPage_: detectCurrentPage_,
      buildRoleNavLinks_: buildRoleNavLinks_,
      shouldShowRoleNav_: shouldShowRoleNav_
    };
  }
})();
