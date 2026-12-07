// driver-ops.js — ドライバー画面の「指示・進捗ボタン・タイムライン」セクション
//
// 既存の driver.js（閲覧専用）は触らず、新しいセクションだけをこのファイルで足す。
// 設定フラグ CFG.DRIVER_OPS_UI === true のときだけ描画する（既定 off なら
// いまの閲覧専用画面と完全に同じ見た目のまま＝このファイルは何もしない）。
//
// ボタンは「移動開始」「到着」「対応完了」の3つだけ。どの種類の指示でも同じ3つを出し、
// 状態は 指示済み → 移動中 → 到着 → 完了 の順に進む。リネン搬入の指示でも専用ボタンは
// 作らず「対応完了」を使う（完了すると進捗ボードに『リネン搬入済み』が反映される旨を表示）。
//
// 前提：自分の分だけ見える（サーバは idToken→Staff で本人の行だけ返す）。
// GAS 側 API はまだ無いので、データはモック。差し替え口は DriverOpsApi の
// USE_MOCK を false にして各関数を callApi_(...) に替えるだけ（1か所）。
//
// 表示整形は純関数に切り出して Node でテストする（driver.js と同じ方式）。

(function () {
  'use strict';

  // ── 純関数（表示整形）────────────────────────────────────────────

  // 指示 ID → 表示ラベル（§2-4）。
  var INSTRUCTION_LABELS = {
    move_prop:     '物件へ移動',
    pick_up:       '清掃員を乗せる',
    drop_off:      '清掃員を下ろす',
    wait_near:     '近くで待機',
    to_depot:      '倉庫に戻る',
    linen_load:    'リネン積込',
    linen_in:      'リネン搬入',
    linen_collect: 'リネン回収',
    trash:         'ゴミ回収',
    laundry:       'コインランドリー',
    shopping:      '買い物',
    gas:           'ガソリン',
    check:         'チェック',
    key_code:      '鍵・コード受け渡し',
    finish:        '業務終了'
  };
  function instructionLabel_(id) {
    return INSTRUCTION_LABELS[id] || String(id || '');
  }

  // 状態 → 表示ラベル（指示済み → 移動中 → 到着 → 完了）。
  var STATE_ORDER = ['assigned', 'moving', 'arrived', 'done'];
  var STATE_LABELS = { assigned: '指示済み', moving: '移動中', arrived: '到着', done: '完了' };
  function stateLabel_(state) {
    return STATE_LABELS[state] || '指示済み';
  }
  function stateIndex_(state) {
    var i = STATE_ORDER.indexOf(state);
    return i < 0 ? 0 : i;
  }

  // リネン搬入の指示か（完了の説明文を出すため。専用ボタンは作らない）。
  function isLinenDelivery_(instruction) {
    return !!(instruction && instruction.id === 'linen_in');
  }

  // 現在状態 → 3ボタン（移動開始・到着・対応完了）の状態。
  // 各ボタンは done（済）／ current（押せる）／ future（まだ押せない）。
  function buttonStates_(state) {
    var idx = stateIndex_(state);   // assigned=0, moving=1, arrived=2, done=3
    function st(step) { return step < idx ? 'done' : (step === idx ? 'current' : 'future'); }
    return { move: st(0), arrive: st(1), complete: st(2) };
  }

  // 停車配列 → 画面用タイムライン（並びは入力順＝時刻順の前提）。
  // 各停車に状態（指示済み・移動中・到着・完了）を付ける。
  function buildTimeline_(stops) {
    stops = stops || [];
    return stops.map(function (s) {
      var state = STATE_ORDER.indexOf(s.state) >= 0 ? s.state : 'assigned';
      return {
        seq: s.seq, time: s.time || '', propCode: s.propCode || '',
        state: state, cls: state, stateLabel: stateLabel_(state)
      };
    });
  }

  // ── Node テスト用エクスポート（ブラウザでは無視される）──────────

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      instructionLabel_: instructionLabel_,
      stateLabel_: stateLabel_,
      isLinenDelivery_: isLinenDelivery_,
      buttonStates_: buttonStates_,
      buildTimeline_: buildTimeline_
    };
    return; // Node ではここまで（DOM 糊付けは読み込まない）
  }

  // ── 以下はブラウザ専用の糊付け ──────────────────────────────────

  var CFG = window.DISPATCH_CONFIG || {};

  // 設定フラグ off なら何もしない（＝いまの閲覧専用画面のまま）。
  if (CFG.DRIVER_OPS_UI !== true) return;

  // ═══════════════════════════════════════════════════════════════════
  //  API 層（差し替え口はここ1か所だけ）
  //  GAS 側 API ができたら USE_MOCK を false にし、中身を callApi_(...) に。
  //  自分の分だけ返る前提（サーバで idToken→Staff の本人行に絞る）。
  // ═══════════════════════════════════════════════════════════════════
  var USE_MOCK = true;  // ← 本番 API ができたら false

  function callApi_(body) {
    body.idToken = S.idToken;   // idToken を毎回送る（driver.js / cleaner.html と同じ）
    return fetch(CFG.GAS_API_URL + '?api=1', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body)
    }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }

  var DriverOpsApi = {
    // いまの指示＋状態＋今日のタイムライン（案：getMyDriverOps(date)）
    getMine: function (date) {
      if (USE_MOCK) return Mock.getMine(date);
      return callApi_({ action: 'getMyDriverOps', date: date });
    },
    // 状態を1つ進める：'moving'（移動開始）/ 'arrived'（到着）/ 'done'（対応完了）
    advance: function (toState) {
      if (USE_MOCK) return Mock.advance(toState);
      return callApi_({ action: 'driverAdvanceState', toState: toState });
    }
  };

  // ═══════════════════════════════════════════════════════════════════
  //  状態
  // ═══════════════════════════════════════════════════════════════════
  var S = {
    idToken:    null,
    today:      null,
    data:       null,
    dataFetchedAt: null,
    refreshSec: 15,
    timer:      null,
    busy:       false,
    sample:     'linen'   // モックのサンプル
  };

  // ═══════════════════════════════════════════════════════════════════
  //  小物
  // ═══════════════════════════════════════════════════════════════════
  function esc_(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function ymd_(d) {
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
  }
  function clock_(d) {
    d = d || new Date();
    return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2) + ':' + ('0' + d.getSeconds()).slice(-2);
  }

  // ═══════════════════════════════════════════════════════════════════
  //  スタイル（このセクション用。off のときは注入しない＝見た目不変）
  // ═══════════════════════════════════════════════════════════════════
  function injectStyle_() {
    if (document.getElementById('driver-ops-style')) return;
    var css =
      '#driver-ops-root { padding: 0 14px; }' +
      '#driver-ops-root .ops-refresh { color:#6b7280; font-size:12px; text-align:right; margin:2px 0 8px; }' +
      '#driver-ops-root .ops-dot { display:inline-block; width:8px; height:8px; border-radius:50%; background:#16a34a; margin-left:4px; vertical-align:middle; }' +
      '#driver-ops-root .ops-dot.on { animation: opsPulse .9s ease-out; }' +
      '@keyframes opsPulse { 0%{transform:scale(.5);opacity:.4} 100%{transform:scale(1);opacity:1} }' +
      '#driver-ops-root .ops-card { background:#1d4ed8; color:#fff; border-radius:14px; padding:16px; margin:10px 0; box-shadow:0 1px 3px rgba(0,0,0,.12); }' +
      '#driver-ops-root .ops-card.none { background:#6b7280; }' +
      '#driver-ops-root .ops-card .lbl { font-size:13px; opacity:.85; display:flex; justify-content:space-between; align-items:center; }' +
      '#driver-ops-root .ops-card .state-badge { background:rgba(255,255,255,.22); border-radius:999px; padding:2px 10px; font-weight:700; font-size:13px; }' +
      '#driver-ops-root .ops-card .instr { font-size:28px; font-weight:800; line-height:1.25; margin:4px 0 6px; }' +
      '#driver-ops-root .ops-card .detail { font-size:16px; margin-bottom:8px; }' +
      '#driver-ops-root .ops-card .by { font-size:13px; opacity:.9; }' +
      '#driver-ops-root .ops-btns { display:flex; gap:8px; margin:10px 0 4px; }' +
      '#driver-ops-root .ops-btn { flex:1 1 0; min-height:64px; border:none; border-radius:12px; font-size:17px; font-weight:800; color:#fff; padding:6px 4px; }' +
      '#driver-ops-root .ops-btn.move { background:#2563eb; }' +
      '#driver-ops-root .ops-btn.arrive { background:#059669; }' +
      '#driver-ops-root .ops-btn.complete { background:#b45309; }' +
      '#driver-ops-root .ops-btn.is-done { background:#9ca3af; }' +
      '#driver-ops-root .ops-btn.is-future { opacity:.45; }' +
      '#driver-ops-root .ops-btn.is-current { outline:3px solid rgba(29,78,216,.25); }' +
      '#driver-ops-root .ops-btn:active { filter:brightness(.92); }' +
      '#driver-ops-root .ops-note { font-size:13px; color:#6b7280; margin:4px 2px 2px; }' +
      '#driver-ops-root .ops-tl-title { font-size:13px; color:#6b7280; margin:14px 0 6px; }' +
      '#driver-ops-root ol.ops-tl { list-style:none; margin:0; padding:0; }' +
      '#driver-ops-root ol.ops-tl li { display:flex; align-items:center; gap:10px; padding:10px 12px; background:#fff; border-radius:10px; margin:6px 0; box-shadow:0 1px 2px rgba(0,0,0,.05); }' +
      '#driver-ops-root ol.ops-tl li .time { font-weight:700; flex:0 0 auto; }' +
      '#driver-ops-root ol.ops-tl li .tx { flex:1 1 auto; }' +
      '#driver-ops-root ol.ops-tl li .st { font-size:12px; font-weight:700; border-radius:999px; padding:2px 10px; flex:0 0 auto; }' +
      '#driver-ops-root ol.ops-tl li.assigned .st { background:#f3f4f6; color:#6b7280; }' +
      '#driver-ops-root ol.ops-tl li.moving   { outline:2px solid #2563eb; }' +
      '#driver-ops-root ol.ops-tl li.moving   .st { background:#dbeafe; color:#1d4ed8; }' +
      '#driver-ops-root ol.ops-tl li.arrived  { outline:2px solid #059669; }' +
      '#driver-ops-root ol.ops-tl li.arrived  .st { background:#d1fae5; color:#047857; }' +
      '#driver-ops-root ol.ops-tl li.done .tx, #driver-ops-root ol.ops-tl li.done .time { color:#9ca3af; }' +
      '#driver-ops-root ol.ops-tl li.done .st { background:#dcfce7; color:#16a34a; }' +
      '#driver-ops-root .ops-sample { background:#263238; color:#cfd8dc; font-size:12px; display:flex; gap:6px; align-items:center; flex-wrap:wrap; padding:6px 8px; border-radius:8px; margin:8px 0; }' +
      '#driver-ops-root .ops-sample b { color:#fff; }' +
      '#driver-ops-root .ops-sample button { border:1px solid #546e7a; background:#37474f; color:#eceff1; border-radius:6px; padding:3px 8px; font-size:12px; }' +
      '#driver-ops-root .ops-sample button.active { background:#f59e0b; color:#222; border-color:#f59e0b; font-weight:700; }' +
      '#driver-ops-root .ops-divider { border:0; border-top:1px dashed #d1d5db; margin:14px 0 4px; }';
    var st = document.createElement('style');
    st.id = 'driver-ops-style';
    st.textContent = css;
    document.head.appendChild(st);
  }

  // ═══════════════════════════════════════════════════════════════════
  //  描画
  // ═══════════════════════════════════════════════════════════════════
  function render_() {
    var root = document.getElementById('driver-ops-root');
    if (!root) return;
    var d = S.data || {};
    var instr = d.instruction || null;
    var state = d.state || 'assigned';
    var tl = buildTimeline_(d.timeline);

    var sampleBar = USE_MOCK ? (
      '<div class="ops-sample"><b>サンプル（モック）:</b>' +
      '<button data-sample="linen"' + (S.sample === 'linen' ? ' class="active"' : '') + '>リネン搬入</button>' +
      '<button data-sample="move"'  + (S.sample === 'move'  ? ' class="active"' : '') + '>物件へ移動</button>' +
      '<button data-sample="none"'  + (S.sample === 'none'  ? ' class="active"' : '') + '>指示なし</button>' +
      '</div>') : '';

    var card, btns = '', note = '';
    if (instr) {
      card =
        '<div class="ops-card">' +
          '<div class="lbl"><span>いまの指示</span><span class="state-badge">' + esc_(stateLabel_(state)) + '</span></div>' +
          '<div class="instr">' + esc_(instructionLabel_(instr.id)) + '</div>' +
          (instr.detail ? '<div class="detail">' + esc_(instr.detail) + '</div>' : '') +
          '<div class="by">指示：' + esc_(instr.by || '—') + '　' + esc_(instr.at || '') + '</div>' +
        '</div>';

      var bs = buttonStates_(state);
      btns =
        '<div class="ops-btns">' +
        btn_('ops-move', 'move', bs.move, '移動開始', 'moving') +
        btn_('ops-arrive', 'arrive', bs.arrive, '到着', 'arrived') +
        btn_('ops-complete', 'complete', bs.complete, '対応完了', 'done') +
        '</div>';

      if (isLinenDelivery_(instr)) {
        note = '<div class="ops-note">「対応完了」を押すと、進捗ボードに「リネン搬入済み」が反映されます。</div>';
      }
    } else {
      card = '<div class="ops-card none"><div class="lbl"><span>いまの指示</span></div>' +
             '<div class="instr">指示なし（待機）</div></div>';
    }

    var timeline =
      '<div class="ops-tl-title">今日の予定</div>' +
      (tl.length
        ? '<ol class="ops-tl">' + tl.map(function (t) {
            return '<li class="' + t.cls + '">' +
              '<span class="time">' + esc_(t.time) + '</span>' +
              '<span class="tx">物件〔' + esc_(t.propCode) + '〕</span>' +
              '<span class="st">' + esc_(t.stateLabel) + '</span>' +
              '</li>';
          }).join('') + '</ol>'
        : '<div class="note">予定はまだありません</div>');

    var refresh = '<div class="ops-refresh">自動更新 ' + S.refreshSec + 's' +
      '<span class="ops-dot" id="ops-dot"></span>　最終取得 ' + clock_(S.dataFetchedAt) + '</div>';

    root.innerHTML = sampleBar + refresh + card + btns + note + timeline + '<hr class="ops-divider">';
    root.hidden = false;

    wire_();
  }

  // 1ボタンの HTML。current のときだけ押せる。done は済み表示、future は淡色で押せない。
  function btn_(id, kind, status, label, toState) {
    var cls = 'ops-btn ' + kind + ' is-' + status;
    var disabled = (status === 'current') ? '' : ' disabled';
    var text = (status === 'done') ? (label + ' ✓') : label;
    return '<button class="' + cls + '" id="' + id + '" data-to="' + toState + '"' + disabled + '>' + text + '</button>';
  }

  function wire_() {
    var root = document.getElementById('driver-ops-root');
    ['ops-move', 'ops-arrive', 'ops-complete'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener('click', function () {
        var to = el.getAttribute('data-to');
        act_(DriverOpsApi.advance(to));
      });
    });

    var sb = root.querySelector('.ops-sample');
    if (sb) sb.addEventListener('click', function (e) {
      var s = e.target && e.target.getAttribute && e.target.getAttribute('data-sample');
      if (!s) return;
      S.sample = s;
      Mock.reset(s);
      load_();
    });
  }

  function act_(promise) {
    promise.then(function (res) {
      if (res && res.ok && res.data) { S.data = res.data; S.dataFetchedAt = new Date(); render_(); }
    }).catch(function () { /* 失敗時は次の自動更新で整合 */ });
  }

  // ═══════════════════════════════════════════════════════════════════
  //  読み込み・自動更新
  // ═══════════════════════════════════════════════════════════════════
  function load_() {
    if (S.busy) return Promise.resolve();
    S.busy = true;
    pulse_();
    return DriverOpsApi.getMine(S.today).then(function (data) {
      S.data = data;
      S.dataFetchedAt = new Date();
      render_();
    }).catch(function () {
      // 失敗しても既存の閲覧画面には影響を与えない（このセクションだけ空に）
    }).then(function () { S.busy = false; });
  }

  function pulse_() {
    var dot = document.getElementById('ops-dot');
    if (!dot) return;
    dot.classList.remove('on'); void dot.offsetWidth; dot.classList.add('on');
  }

  function startAutoRefresh_() {
    if (S.timer) clearInterval(S.timer);
    S.timer = setInterval(load_, S.refreshSec * 1000);
  }

  // ═══════════════════════════════════════════════════════════════════
  //  起動（LIFF：driver.js と同じ DRIVER_LIFF_ID。ブラウザ確認用に
  //  LIFF 不在/失敗時はモックへフォールバック。location.href は出さない）
  // ═══════════════════════════════════════════════════════════════════
  function boot_() {
    injectStyle_();
    S.today = ymd_(new Date());

    var liffId = CFG.DRIVER_LIFF_ID;
    if (typeof liff === 'undefined' || !liffId) {
      S.idToken = 'MOCK';
      startAfterAuth_();
      return;
    }
    liff.init({ liffId: liffId }).then(function () {
      if (!liff.isLoggedIn()) { liff.login(); return; }
      S.idToken = liff.getIDToken();
      if (window.history && window.history.replaceState) {
        window.history.replaceState(null, '', window.location.pathname);
      }
      startAfterAuth_();
    }).catch(function () {
      S.idToken = 'MOCK';
      startAfterAuth_();
    });
  }

  function startAfterAuth_() {
    load_().then(startAutoRefresh_);
  }

  // ═══════════════════════════════════════════════════════════════════
  //  モック（公開リポジトリのため架空ラベルのみ・自分の分だけ）
  // ═══════════════════════════════════════════════════════════════════
  var Mock = (function () {
    var state = null;

    function make(sample) {
      var base = {
        date: ymd_(new Date()),
        state: 'assigned',   // 指示済み → 移動中 → 到着 → 完了
        timeline: [
          { seq: 1, time: '08:30', propCode: 'A01', state: 'done' },
          { seq: 2, time: '09:30', propCode: 'A02', state: 'assigned' },
          { seq: 3, time: '11:00', propCode: 'A03', state: 'assigned' },
          { seq: 4, time: '13:00', propCode: 'A04', state: 'assigned' }
        ]
      };
      if (sample === 'move') {
        base.instruction = { id: 'move_prop', by: 'オペレーターP', at: '09:40', detail: '物件〔A02〕へ移動' };
      } else if (sample === 'none') {
        base.instruction = null;
      } else {
        base.instruction = { id: 'linen_in', by: 'オペレーターP', at: '09:12', detail: '物件〔A02〕へリネンを搬入' };
      }
      return base;
    }
    function ensure() { if (!state) state = make('linen'); return state; }
    function clone(o) { return JSON.parse(JSON.stringify(o)); }

    // 「いまの指示」が指す停車（ここではタイムラインの最初の assigned）に状態を映す。
    function currentStopIndex(s) {
      for (var i = 0; i < s.timeline.length; i++) if (s.timeline[i].state !== 'done') return i;
      return -1;
    }

    return {
      reset: function (sample) { state = make(sample); return state; },
      getMine: function () { return Promise.resolve(clone(ensure())); },
      advance: function (toState) {
        var s = ensure();
        if (!s.instruction) return Promise.resolve({ ok: true, data: clone(s) });
        s.state = toState;
        var idx = currentStopIndex(s);
        if (idx >= 0) s.timeline[idx].state = toState;
        return Promise.resolve({ ok: true, data: clone(s) });
      }
    };
  })();

  // 起動
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot_);
  } else {
    boot_();
  }
})();
