// role-nav.js — 役割切り替えバー＋入口ガードの共通部品
//
// 使い方：各ページの <head> で config.js・LIFF SDK の後に
//   <script src="role-nav.js"></script>
// を1行足すだけ。現在ページは URL のファイル名から自動判定する。
//
// 役割（能力）は whoami の caps = { admin, operate, clean, drive }（真偽）で判定する。
// caps が無い古い応答のときは role だけで判定する（壊さないための保険）。
//
// 切り替えバーの出し分け（navRolesFor_）：
//   admin が真          → 管理・オペレーター・ドライバー・清掃員（フルバー）
//   operate が真        → オペレーター・ドライバー・清掃員
//   clean と drive 両方 → ドライバー・清掃員の2つだけ（兼務）
//   専任（片方だけ）    → バーは出さない
//
// 入口ガード（canEnterPage_）：各ページの糊付けが window.RoleNav.accessCheck(page) で使う。
// admin/operate は全画面に入れる。専任はその画面だけ。見学モードは作らない。
//
// 純関数（detectCurrentPage_ / navRolesFor_ / buildRoleNavLinks_ /
// shouldShowRoleNav_ / canEnterPage_）は Node でテストする。DOM・ネットワークの糊付けは薄く保つ。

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

  // whoami の caps を真偽の map に正規化する。
  // オブジェクトなら { admin, operate, clean, drive }、無ければ null（＝古い応答）。
  function capsOf_(whoamiResp) {
    var r = whoamiResp || {};
    var c = r.caps;
    if (c && typeof c === 'object') {
      return { admin: !!c.admin, operate: !!c.operate, clean: !!c.clean, drive: !!c.drive };
    }
    return null;
  }

  // 切り替えバーに出す役割キーの配列を返す（空配列ならバーを出さない）。
  // caps があるときは caps で、無い古い応答のときは role だけで判定する。
  function navRolesFor_(whoamiResp) {
    var caps = capsOf_(whoamiResp);
    if (caps) {
      if (caps.admin)   return ['admin', 'operator', 'driver', 'cleaner'];
      if (caps.operate) return ['operator', 'driver', 'cleaner'];
      if (caps.clean && caps.drive) return ['driver', 'cleaner'];
      return [];   // 専任（片方だけ）・権限なし → バー無し
    }
    // 古い応答（caps 無し）：従来どおり ADMIN ならフルバー、それ以外は出さない。
    var role = (whoamiResp && whoamiResp.role) || '';
    return role === 'ADMIN' ? ['admin', 'operator', 'driver', 'cleaner'] : [];
  }

  // 役割切り替えバーを出すか（出す役割が1つでもあれば true）。
  function shouldShowRoleNav_(whoamiResp) {
    return navRolesFor_(whoamiResp).length > 0;
  }

  // config・現在ページ・whoami から「ラベル・URL・選択状態」の配列を返す（DOM 非依存）。
  // navRolesFor_ が選んだ役割だけを、従来の並び（管理→オペレーター→ドライバー→清掃員）で組む。
  // OPERATOR_LIFF_ID / DRIVER_LIFF_ID が空のときは、そのボタンを出さない（LIFF 未作成のあいだの保険）。
  function buildRoleNavLinks_(config, current, whoamiResp) {
    config = config || {};
    function liffUrl(id) { return id ? ('https://liff.line.me/' + id) : ''; }
    var isAdminView = (current === 'board' || current === 'pc-admin');

    var defs = {
      admin:    { label: '管理',         liff: config.LIFF_ID,          active: isAdminView },
      operator: { label: 'オペレーター', liff: config.OPERATOR_LIFF_ID, active: current === 'operator' },
      driver:   { label: 'ドライバー',   liff: config.DRIVER_LIFF_ID,   active: current === 'driver' },
      cleaner:  { label: '清掃員',       liff: config.CLEANER_LIFF_ID,  active: current === 'cleaner' }
    };

    var links = [];
    navRolesFor_(whoamiResp).forEach(function (key) {
      var d = defs[key];
      if (!d) return;
      // オペレーター・ドライバーは LIFF 未作成なら出さない（従来どおりの保険）。
      if ((key === 'operator' || key === 'driver') && !d.liff) return;
      links.push({ key: key, label: d.label, url: liffUrl(d.liff), active: d.active });
    });
    return links;
  }

  // 入口ガード：この画面(page='driver'|'cleaner')に入れるか（true=入れる）。
  // admin/operate は全画面に入れる。ドライバー画面は drive、清掃員画面は clean が必要。
  // caps が無い古い応答・判定不能のときは true（従来どおり通す＝壊さない）。
  function canEnterPage_(whoamiResp, page) {
    var caps = capsOf_(whoamiResp);
    if (!caps) return true;                       // 古い応答：通す
    if (caps.admin || caps.operate) return true;  // 管理者・オペレーターは全画面可
    if (page === 'driver')  return !!caps.drive;
    if (page === 'cleaner') return !!caps.clean;
    return true;                                  // 未知のページは通す
  }

  // ── DOM への描画（薄く）────────────────────────────────────────────

  function renderRoleNav_(links) {
    if (typeof document === 'undefined') return;
    if (document.getElementById('role-nav-bar')) return; // 二重挿入を防ぐ
    if (!links || !links.length) return;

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

  // ページ側の liff.init＋login が済んで idToken が取れるまで待つ（最大 ~18秒）。
  // 取れたら cb(token)、諦めたら cb(null)。
  function waitForToken_(cb) {
    var tries = 0;
    (function poll_() {
      var token = null;
      try { token = (typeof liff !== 'undefined' && typeof liff.getIDToken === 'function') ? liff.getIDToken() : null; } catch (e) {}
      if (token) { cb(token); return; }
      if (tries++ < 60) { setTimeout(poll_, 300); return; }
      cb(null);
    })();
  }

  // whoami は1回だけ呼び、結果（または null）で解決する Promise を使い回す。
  // 切り替えバーと入口ガードの両方がこれを共有する（whoami の多重呼び出しを避ける）。
  var whoamiPromise_ = null;
  function whoamiOnce_(config) {
    if (whoamiPromise_) return whoamiPromise_;
    whoamiPromise_ = new Promise(function (resolve) {
      waitForToken_(function (token) {
        if (!token) { resolve(null); return; }
        callWhoami_(config, token).then(resolve).catch(function () { resolve(null); });
      });
    });
    return whoamiPromise_;
  }

  function boot_() {
    if (typeof window === 'undefined') return;
    var config = window.DISPATCH_CONFIG;
    if (!config || typeof liff === 'undefined') { setTimeout(boot_, 200); return; }
    whoamiOnce_(config).then(function (resp) {
      if (!shouldShowRoleNav_(resp)) return;
      var current = detectCurrentPage_(window.location && window.location.pathname);
      renderRoleNav_(buildRoleNavLinks_(config, current, resp));
    }).catch(function () { /* 失敗しても画面本体には影響させない */ });
  }

  // 入口ガード用に window へ公開（driver.js / driver-ops.js / cleaner.html の糊付けから使う）。
  // role-nav.js が未ロード等で使えないときは、各ページ側が通す（壊さない）前提。
  if (typeof window !== 'undefined') {
    window.RoleNav = {
      canEnterPage: canEnterPage_,
      detectCurrentPage: detectCurrentPage_,
      // page('driver'|'cleaner') に入れるかを解決する Promise を返す（true=入れる）。
      // whoami は whoamiOnce_ で1回だけ呼び、バーの判定と共有する。
      accessCheck: function (page) {
        var config = window.DISPATCH_CONFIG;
        if (!config || typeof liff === 'undefined') return Promise.resolve(true);
        return whoamiOnce_(config).then(function (resp) { return canEnterPage_(resp, page); });
      }
    };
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
      capsOf_: capsOf_,
      navRolesFor_: navRolesFor_,
      buildRoleNavLinks_: buildRoleNavLinks_,
      shouldShowRoleNav_: shouldShowRoleNav_,
      canEnterPage_: canEnterPage_
    };
  }
})();
