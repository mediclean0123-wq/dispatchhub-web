// driver.js — ドライバー画面（スマホ・閲覧のみ）
//
// 自分が運転する車の「送り順（route）」と「積むリネンの件数（区切りまで）」を日付ごとに出す。
// データは getMyVehicle（運転者のスロットには route が入る。同乗者のスロットは route=[]）。
// 表示整形は純関数に切り出して Node でテストする。DOM・ネットワークは薄く保つ。

(function () {
  'use strict';

  // 用語の正本（「移動タスク」など）は共通基盤 shared-utils.js から取る。
  // ブラウザ＝window.SharedUtils（shared-utils.js を defer より前に読み込み済み）、
  // Node（テスト）＝require。driver-ops.js が linkify.js を取り込むのと同じ作法。
  var SharedUtils = (typeof require === 'function') ? require('./shared-utils.js')
                  : (typeof window !== 'undefined' ? window.SharedUtils : null);

  // ── 純関数（表示整形）────────────────────────────────────────────

  function slotLabelOf_(slot) {
    if (slot === 'AM') return '午前';
    if (slot === 'PM') return '午後';
    if (slot === 'ALL') return '終日';   // 追加2：ALL は「終日」と読める形にする
    return String(slot || '');
  }

  // 追加2：スロットの見出し＝「車名（時間帯）」。車名と時間帯が一目で分かる形にする
  // （例：ALL→終日なら「白タント（終日）」）。車名が無ければ時間帯だけ、時間帯が無ければ車名だけ。
  function slotHeadText_(sv) {
    var name = String((sv && sv.vehicleName) || '').trim();
    var label = String((sv && sv.slotLabel) || '').trim();
    if (name && label) return name + '（' + label + '）';
    return name || label || '';
  }

  // 追加3：ガイド §2-2 の用語統一。ドライバー画面の「送り順（停車）」は
  // オペレーターと同じ「移動タスク」にそろえる（動き／移動／送り順 → 移動タスク）。
  // 語は共通基盤の正本 taskTypeLabel('move') から取る（未読込時のみ従来の文字列へフォールバック）。
  var ROUTE_TITLE = (SharedUtils && SharedUtils.taskTypeLabel) ? SharedUtils.taskTypeLabel('move') : '移動タスク';
  var ROUTE_EMPTY = 'まだ' + ROUTE_TITLE + 'はありません';

  // 追加1：画面下の診断表示（ops … / cfg … / DRIVER_OPS_UI=…）は管理者向け。
  // 通常は隠し、URL に ?debug=1（または #debug=1）が付いているときだけ出す。
  // driver.html の版バッジの出し分けと同じ規則（あちらは独立に動くため同じ判定を最小複製する）。
  function isDiagDebug_(search, hash) {
    return /(?:^|[?&#])debug=1(?:&|$)/.test(String(search || '') + String(hash || ''));
  }

  // 「積むリネンの件数」＝出発時に積む停車の数。最初のリネン区切り（IsLinenCutoff）
  // までの停車件数（区切り含む）。区切りが無ければ全停車。route は StopSeq 昇順。
  function firstLinenCutoffCount_(stops) {
    stops = stops || [];
    for (var i = 0; i < stops.length; i++) {
      if (stops[i].isLinenCutoff) return i + 1;
    }
    return stops.length;
  }

  // getMyVehicle の slot1件 → 画面用のビューモデル。
  function buildSlotView_(slot) {
    slot = slot || {};
    var route = slot.route || [];
    return {
      slotLabel:   slotLabelOf_(slot.slot),
      vehicleName: slot.vehicleName || '',
      isDriver:    slot.isDriver === true,
      driverName:  slot.driver || '',
      passengers:  slot.passengers || [],
      areaCode:    slot.areaCode || '',
      notes:       slot.notes || '',   // 車ごとの指示メモ（車の一番上に出す・改行を保つ）
      stops: route.map(function (s) {
        return { seq: s.stopSeq, propertyName: s.propertyName,
                 cleaner: s.cleaner || '', isLinenCutoff: s.isLinenCutoff === true };
      }),
      linenCount:  firstLinenCutoffCount_(route)
    };
  }

  // getMyVehicle のレスポンス → 1日分のビューモデル。
  function buildDayView_(resp) {
    resp = resp || {};
    var slots = (resp.ok && resp.slots) ? resp.slots : [];
    return {
      date:          resp.date || '',
      staffName:     resp.staffName || '',
      slots:         slots.map(buildSlotView_),
      hasAssignment: slots.length > 0
    };
  }

  // ── 日付ユーティリティ（純関数）──────────────────────────────────

  function ymd_(d) {
    var y = d.getFullYear();
    var m = ('0' + (d.getMonth() + 1)).slice(-2);
    var day = ('0' + d.getDate()).slice(-2);
    return y + '-' + m + '-' + day;
  }
  function addDays_(ymdStr, delta) {
    var parts = String(ymdStr).split('-');
    var d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    d.setDate(d.getDate() + delta);
    return ymd_(d);
  }

  // LIFF ログインの後、URL に残るトークン類（access_token / id_token / liff.state などが
  // query・hash に付く）を履歴から消すための「きれいな URL」を返す。純関数（Node テスト用）。
  // この画面は query を使わないので、search・hash は丸ごと落として pathname だけにする。
  // pathname が取れないときは '/'。
  function cleanLiffUrl_(loc) {
    loc = loc || {};
    return (loc.pathname != null && loc.pathname !== '') ? String(loc.pathname) : '/';
  }

  // ── Node テスト用エクスポート（ブラウザでは無視される）──────────

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      slotLabelOf_: slotLabelOf_,
      slotHeadText_: slotHeadText_,
      ROUTE_TITLE: ROUTE_TITLE,
      ROUTE_EMPTY: ROUTE_EMPTY,
      isDiagDebug_: isDiagDebug_,
      firstLinenCutoffCount_: firstLinenCutoffCount_,
      buildSlotView_: buildSlotView_,
      buildDayView_: buildDayView_,
      ymd_: ymd_,
      addDays_: addDays_,
      cleanLiffUrl_: cleanLiffUrl_
    };
    return; // Node ではここまで（DOM 糊付けは読み込まない）
  }

  // ── 以下はブラウザ専用の糊付け ──────────────────────────────────

  var CFG = window.DISPATCH_CONFIG || {};
  var S = { idToken: null, today: null, viewDate: null, busy: false };

  function esc_(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function callApi_(body) {
    body.idToken = S.idToken;
    return fetch(CFG.GAS_API_URL + '?api=1', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body)
    }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (data) {
      // 期限切れは {error:'unauthorized'} で 200 で返る。古い idToken を使い続けないよう印をつける。
      if (data && data.error === 'unauthorized') {
        var err = new Error('unauthorized'); err.isUnauthorized = true; throw err;
      }
      return data;
    });
  }

  // ログインし直す（pc-admin の doRelogin と同じ）。LINE アプリ内（isInClient）は logout/login が
  // 使えないので再読み込みで liff.init から入り直す。ボタンからだけ呼び、自動では呼ばない（ループ防止）。
  function doRelogin_() {
    if (S._reloggingIn) return;
    S._reloggingIn = true;
    try { if (typeof liff !== 'undefined' && liff.isInClient && liff.isInClient()) { location.reload(); return; } } catch (_) {}
    try { liff.logout(); } catch (_) {}
    try { liff.login(); } catch (_) { S._reloggingIn = false; }
  }

  // 期限切れの案内＋「ログインし直す」ボタンを #app に出す。再読み込みでは直らないので reload は出さない。
  function showRelogin_() {
    var app = document.getElementById('app');
    if (!app) return;
    app.innerHTML = '<div class="u-empty">ログインの有効期限が切れました。<br>' +
      '<button type="button" id="btn-relogin" style="margin-top:0.8rem;padding:0.4rem 1.1rem;font-weight:bold;cursor:pointer">ログインし直す</button></div>';
    var btn = document.getElementById('btn-relogin');
    if (btn) btn.addEventListener('click', doRelogin_);
  }

  // 乗車割り当ては共通部品に寄せる：カード＝u-card、停車の一覧＝u-row、空＝u-empty。
  // 色・サイズは driver.html の drv-* 補助クラス（中身は共通トークン）で付ける。
  function slotHtml_(sv) {
    var head = '<div class="drv-slot__head' + (sv.isDriver ? ' is-driver' : '') + '">' +
      esc_(slotHeadText_(sv)) + '</div>';
    // 車ごとの指示メモ（車の一番上。改行を保つ＝drv-memo は white-space:pre-wrap）。
    var memo = String(sv.notes || '').trim()
      ? '<div class="drv-memo">' + esc_(sv.notes) + '</div>' : '';
    if (!sv.isDriver) {
      return '<section class="u-card drv-slot"><div class="u-card__body">' + head + memo +
        '<div class="drv-meta">同乗（運転者：' + esc_(sv.driverName || '-') + '）</div></div></section>';
    }
    var meta =
      '<div class="drv-meta">あなたは運転者です</div>' +
      (sv.passengers.length ? '<div class="drv-meta">同乗者：' + esc_(sv.passengers.join(' / ')) + '</div>' : '') +
      (sv.areaCode ? '<div class="drv-meta">エリア：' + esc_(sv.areaCode) + '</div>' : '');

    var stops = sv.stops.length
      ? '<div class="drv-stops">' + sv.stops.map(function (st) {
          return '<div class="u-row"><span class="u-row__main">' +
            esc_(st.propertyName) +
            (st.cleaner ? ' <span class="drv-cl">（' + esc_(st.cleaner) + '）</span>' : '') +
            (st.isLinenCutoff ? ' <span class="drv-cut">← ここまでリネンを積む</span>' : '') +
          '</span></div>';
        }).join('') + '</div>'
      : '<div class="drv-meta">' + ROUTE_EMPTY + '</div>';

    var linen = sv.stops.length
      ? '<div class="drv-linen">積むリネン：停車' + sv.linenCount + '件ぶん（区切りまで）</div>' : '';

    return '<section class="u-card drv-slot"><div class="u-card__body">' + head + memo + meta +
      '<div class="drv-stops-title">' + ROUTE_TITLE + '</div>' + stops + linen + '</div></section>';
  }

  function render_(view) {
    var app = document.getElementById('app');
    document.getElementById('date-label').textContent = view.date || '';
    if (!view.hasAssignment) {
      app.innerHTML = '<div class="u-empty">本日の乗車割り当てはありません</div>';
      return;
    }
    app.innerHTML = view.slots.map(slotHtml_).join('');
  }

  function load_() {
    if (S.busy) return;
    S.busy = true;
    var app = document.getElementById('app');
    app.innerHTML = '<div class="u-empty">読み込み中…</div>';
    callApi_({ action: 'getMyVehicle', date: S.viewDate }).then(function (resp) {
      render_(buildDayView_(resp));
    }).catch(function (err) {
      if (err && err.isUnauthorized) { showRelogin_(); return; }
      app.innerHTML = '<div class="u-empty">読み込みに失敗しました' +
        (err && err.message ? '（' + esc_(err.message) + '）' : '') + '</div>';
    }).then(function () { S.busy = false; });
  }

  // 日付送りは「車の表示」と「移動タスク（driver-ops.js）」の両方に効かせる。
  // driver-ops.js は CFG.DRIVER_OPS_UI===true のときだけ window.DriverOps.setViewDate を公開する
  // （window.RoleNav と同じ作法）。未公開（フラグ off）なら何もしない＝従来の見え方のまま。
  // location.href は使わない（履歴を汚さず、同じ画面のまま日付だけ切り替える）。
  function notifyOps_() {
    if (window.DriverOps && typeof window.DriverOps.setViewDate === 'function') {
      window.DriverOps.setViewDate(S.viewDate);
    }
  }

  function attachNav_() {
    document.getElementById('nav-prev').addEventListener('click', function () {
      S.viewDate = addDays_(S.viewDate, -1); load_(); notifyOps_();
    });
    document.getElementById('nav-today').addEventListener('click', function () {
      S.viewDate = S.today; load_(); notifyOps_();
    });
    document.getElementById('nav-next').addEventListener('click', function () {
      S.viewDate = addDays_(S.viewDate, 1); load_(); notifyOps_();
    });
  }

  // 入口ガードで弾かれたときの表示（中身は読み込まない）。
  function renderBlocked_() {
    var app = document.getElementById('app');
    if (app) app.innerHTML = '<div class="u-empty">この画面は使えません</div>';
    var dl = document.getElementById('date-label');
    if (dl) dl.textContent = '';
  }

  function startApp_() {
    S.today    = ymd_(new Date());
    S.viewDate = S.today;
    attachNav_();
    load_();
  }

  function boot_() {
    if (typeof liff === 'undefined') { setTimeout(boot_, 150); return; }
    liff.init({ liffId: CFG.DRIVER_LIFF_ID }).then(function () {
      if (!liff.isLoggedIn()) { liff.login(); return; }
      S.idToken  = liff.getIDToken();
      // LIFF ログインで URL に付くトークン類（access_token / id_token / liff.state などの
      // query・hash）を履歴から消す。idToken は S に取り込み済みなので URL には残さない。
      if (window.history && window.history.replaceState) {
        window.history.replaceState(null, '', cleanLiffUrl_(window.location));
      }
      // 入口ガード：drive も admin も operate も無い人は中身を読み込まない。
      // caps が無い古い応答・role-nav.js 未ロード時は accessCheck が true を返す（従来どおり通す）。
      var check = (window.RoleNav && window.RoleNav.accessCheck)
        ? window.RoleNav.accessCheck('driver')
        : Promise.resolve(true);
      check.then(function (allowed) {
        if (allowed === false) { renderBlocked_(); return; }
        startApp_();
      });
    }).catch(function (err) {
      document.getElementById('app').innerHTML =
        '<div class="u-empty">初期化に失敗しました（' + esc_(err && err.message) + '）</div>';
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot_);
  } else {
    boot_();
  }
})();
