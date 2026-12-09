// driver.js — ドライバー画面（スマホ・閲覧のみ）
//
// 自分が運転する車の「送り順（route）」と「積むリネンの件数（区切りまで）」を日付ごとに出す。
// データは getMyVehicle（運転者のスロットには route が入る。同乗者のスロットは route=[]）。
// 表示整形は純関数に切り出して Node でテストする。DOM・ネットワークは薄く保つ。

(function () {
  'use strict';

  // ── 純関数（表示整形）────────────────────────────────────────────

  function slotLabelOf_(slot) {
    if (slot === 'AM') return '午前';
    if (slot === 'PM') return '午後';
    return String(slot || '');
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
    });
  }

  function slotHtml_(sv) {
    var head = '<div class="slot-head">' + esc_(sv.slotLabel) + '：' + esc_(sv.vehicleName) + '</div>';
    if (!sv.isDriver) {
      return '<section class="slot passenger">' + head +
        '<div class="note">同乗（運転者：' + esc_(sv.driverName || '-') + '）</div></section>';
    }
    var meta =
      '<div class="meta">あなたは運転者です</div>' +
      (sv.passengers.length ? '<div class="meta">同乗者：' + esc_(sv.passengers.join(' / ')) + '</div>' : '') +
      (sv.areaCode ? '<div class="meta">エリア：' + esc_(sv.areaCode) + '</div>' : '');

    var stops = sv.stops.length
      ? '<ol class="stops">' + sv.stops.map(function (st) {
          return '<li' + (st.isLinenCutoff ? ' class="cutoff"' : '') + '>' +
            esc_(st.propertyName) +
            (st.cleaner ? ' <span class="cl">（' + esc_(st.cleaner) + '）</span>' : '') +
            (st.isLinenCutoff ? ' <span class="cut">← ここまでリネンを積む</span>' : '') +
          '</li>';
        }).join('') + '</ol>'
      : '<div class="note">送り順はまだ登録されていません</div>';

    var linen = sv.stops.length
      ? '<div class="linen">積むリネン：停車' + sv.linenCount + '件ぶん（区切りまで）</div>' : '';

    return '<section class="slot driver">' + head + meta +
      '<div class="stops-title">送り順（停車）</div>' + stops + linen + '</section>';
  }

  function render_(view) {
    var app = document.getElementById('app');
    document.getElementById('date-label').textContent = view.date || '';
    if (!view.hasAssignment) {
      app.innerHTML = '<div class="empty">本日の乗車割り当てはありません</div>';
      return;
    }
    app.innerHTML = view.slots.map(slotHtml_).join('');
  }

  function load_() {
    if (S.busy) return;
    S.busy = true;
    var app = document.getElementById('app');
    app.innerHTML = '<div class="empty">読み込み中…</div>';
    callApi_({ action: 'getMyVehicle', date: S.viewDate }).then(function (resp) {
      render_(buildDayView_(resp));
    }).catch(function (err) {
      app.innerHTML = '<div class="empty">読み込みに失敗しました' +
        (err && err.message ? '（' + esc_(err.message) + '）' : '') + '</div>';
    }).then(function () { S.busy = false; });
  }

  function attachNav_() {
    document.getElementById('nav-prev').addEventListener('click', function () {
      S.viewDate = addDays_(S.viewDate, -1); load_();
    });
    document.getElementById('nav-today').addEventListener('click', function () {
      S.viewDate = S.today; load_();
    });
    document.getElementById('nav-next').addEventListener('click', function () {
      S.viewDate = addDays_(S.viewDate, 1); load_();
    });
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
      S.today    = ymd_(new Date());
      S.viewDate = S.today;
      attachNav_();
      load_();
    }).catch(function (err) {
      document.getElementById('app').innerHTML =
        '<div class="empty">初期化に失敗しました（' + esc_(err && err.message) + '）</div>';
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot_);
  } else {
    boot_();
  }
})();
