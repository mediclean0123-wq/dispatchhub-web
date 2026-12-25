/**
 * PC 管理画面 — カレンダータブ（段階 P-2）
 * window.PcCalendar.mount(container, callApi) で使う。
 * pc-admin.html が「カレンダー」タブとして読み込む。
 *
 * callApi(body): Promise<object>  ← pc-admin.html の callApi と同じシグネチャ
 *
 * データ元：DispatchHub の getCalendarMonth（CleanSchedule を読むだけ）。
 * 各日のマスに 清掃件数 / 担当あり / 担当なし を色分けで表示する。
 * 担当あり/なしの判定は GAS 側で、日付ポップアップ（getAdminSummary）と同じ基準
 * （Assignments シートの上書きを優先）で算出される。画面はその結果を表示するだけ。
 * 日付クリックで、その日の一覧（既存 getAdminSummary＝今日の一覧と同じ）をポップアップ表示する。
 * CleanSchedule 更新中（updating:true）は「更新中」と出して再読み込みを促す。
 */
(function(global) {
  'use strict';

  // ── Pure functions (Node.js テスト用) ───────────────────────────────────────

  /** 'yyyy-MM' に delta か月を足した 'yyyy-MM' を返す。 */
  function addMonth_(yearMonth, delta) {
    var p = String(yearMonth).split('-');
    var y = Number(p[0]);
    var m = Number(p[1]) - 1 + Number(delta);   // 0始まり
    y += Math.floor(m / 12);
    m = ((m % 12) + 12) % 12;
    return y + '-' + (m + 1 < 10 ? '0' : '') + (m + 1);
  }

  /**
   * 'yyyy-MM' の月について、日曜始まりのカレンダーに並べるセル配列を返す。
   * 月初より前・月末より後は null（空セル）で埋め、7の倍数に整える。
   * @returns {Array<{ymd:string, day:number}|null>}
   */
  function monthGridDays_(yearMonth) {
    var p = String(yearMonth).split('-');
    var y = Number(p[0]), m = Number(p[1]);         // m は1始まり
    var first = new Date(Date.UTC(y, m - 1, 1));
    var lead = first.getUTCDay();                    // 0=日
    var daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();

    var cells = [];
    for (var i = 0; i < lead; i++) cells.push(null);
    for (var d = 1; d <= daysInMonth; d++) {
      var ymd = y + '-' + (m < 10 ? '0' : '') + m + '-' + (d < 10 ? '0' : '') + d;
      cells.push({ ymd: ymd, day: d });
    }
    while (cells.length % 7 !== 0) cells.push(null);
    return cells;
  }

  /** 今月を 'yyyy-MM'（Asia/Tokyo）で返す。 */
  function todayJstYm_() {
    var d = new Date(Date.now() + 9 * 60 * 60 * 1000);
    return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0');
  }

  // ── 週ビュー用の純関数（段階1。計画 docs/plans/2026-12-26-schedule-visibility.md）──

  function pad2_(n) { return (n < 10 ? '0' : '') + n; }

  /** 'yyyy-MM-dd' に n 日足した 'yyyy-MM-dd' を返す（月・年またぎ対応）。 */
  function addDays_(ymd, n) {
    var p = String(ymd).split('-');
    var d = new Date(Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2])));
    d.setUTCDate(d.getUTCDate() + Number(n));
    return d.getUTCFullYear() + '-' + pad2_(d.getUTCMonth() + 1) + '-' + pad2_(d.getUTCDate());
  }

  /** ymd を含む週の月曜日（'yyyy-MM-dd'）を返す。月曜始まり。 */
  function weekStartMonday_(ymd) {
    var p = String(ymd).split('-');
    var wd = new Date(Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2]))).getUTCDay(); // 0=日..6=土
    return addDays_(ymd, -((wd + 6) % 7));   // 日曜は 6 日戻す
  }

  /** 月曜始点から num 日ぶんの 'yyyy-MM-dd' 配列を返す（既定 14＝2週）。 */
  function weekViewDays_(startMonday, num) {
    num = num || 14;
    var out = [];
    for (var i = 0; i < num; i++) out.push(addDays_(startMonday, i));
    return out;
  }

  /** 今日を 'yyyy-MM-dd'（Asia/Tokyo）で返す。 */
  function todayJstYmd_() {
    var d = new Date(Date.now() + 9 * 60 * 60 * 1000);
    return d.getUTCFullYear() + '-' + pad2_(d.getUTCMonth() + 1) + '-' + pad2_(d.getUTCDate());
  }

  /** 列見出し用に {md:'M/d', wd:'月', wdIdx:0..6(0=日)} を返す。 */
  function dayColLabel_(ymd) {
    var p = String(ymd).split('-');
    var m = Number(p[1]), day = Number(p[2]);
    var wdIdx = new Date(Date.UTC(Number(p[0]), m - 1, day)).getUTCDay();
    return { md: m + '/' + day, wd: ['日', '月', '火', '水', '木', '金', '土'][wdIdx], wdIdx: wdIdx };
  }

  /** 件数を負荷バケットに割り当てる（色分け用）。0=空き／1-3=lo／4-5=mid／6+=hi。 */
  function loadBucket_(count) {
    count = Number(count) || 0;
    if (count <= 0) return 'empty';
    if (count <= 3) return 'lo';
    if (count <= 5) return 'mid';
    return 'hi';
  }

  /** getCleanerList の cleaners から、休止(active=false)を除いた名前配列を作る。 */
  function rosterNames_(cleaners) {
    if (!Array.isArray(cleaners)) return [];
    var out = [];
    cleaners.forEach(function (c) {
      var name = (c && typeof c === 'object') ? c.name : c;
      name = String(name == null ? '' : name).trim();
      if (!name) return;
      if (c && typeof c === 'object' && c.active === false) return;  // 明示的に false の人だけ除外
      if (out.indexOf(name) < 0) out.push(name);
    });
    return out;
  }

  /**
   * 担当別マトリクス。byDate=getScheduleRange の byDate（{ymd:{items:[...]}}）、
   * days=表示する 'yyyy-MM-dd' 配列、roster=先に並べたい担当名（任意）。
   * @returns {{rows:Array<{staff,cells:number[],total:number}>, unassigned:number[], totals:number[]}}
   */
  function buildStaffMatrix_(byDate, days, roster) {
    byDate = byDate || {};
    days = days || [];
    var counts = {};   // staff -> { ymd: n }
    var order = [];
    function ensure(s) { if (!(s in counts)) { counts[s] = {}; order.push(s); } }
    (roster || []).forEach(ensure);

    days.forEach(function (ymd) {
      var items = ((byDate[ymd] || {}).items) || [];
      items.forEach(function (it) {
        if (it && it.cancelled) return;
        var s = String((it && it.staff) || '').trim();
        if (!s) return;   // 未割当は別集計
        ensure(s);
        counts[s][ymd] = (counts[s][ymd] || 0) + 1;
      });
    });

    var rows = order.map(function (s) {
      var cells = days.map(function (ymd) { return counts[s][ymd] || 0; });
      return { staff: s, cells: cells, total: cells.reduce(function (a, b) { return a + b; }, 0) };
    });

    function dayCount(ymd, pred) {
      var items = ((byDate[ymd] || {}).items) || [];
      return items.filter(function (it) { return !(it && it.cancelled) && pred(it); }).length;
    }
    var unassigned = days.map(function (ymd) { return dayCount(ymd, function (it) { return !String((it && it.staff) || '').trim(); }); });
    var totals     = days.map(function (ymd) { return dayCount(ymd, function () { return true; }); });
    return { rows: rows, unassigned: unassigned, totals: totals };
  }

  /**
   * 物件別マトリクス。行＝物件、セル＝{has, staff}（has=その日に清掃がある／staff 空＝未割当）。
   * @returns {Array<{propertyName:string, cells:Array<{has:boolean,staff:string}>}>}
   */
  function buildPropertyMatrix_(byDate, days) {
    byDate = byDate || {};
    days = days || [];
    var map = {}, order = [];
    days.forEach(function (ymd) {
      var items = ((byDate[ymd] || {}).items) || [];
      items.forEach(function (it) {
        if (it && it.cancelled) return;
        var p = String((it && it.propertyName) || '').trim();
        if (!p) return;
        if (!(p in map)) { map[p] = {}; order.push(p); }
        map[p][ymd] = String((it && it.staff) || '').trim();
      });
    });
    return order.map(function (p) {
      return {
        propertyName: p,
        cells: days.map(function (ymd) {
          return (ymd in map[p]) ? { has: true, staff: map[p][ymd] } : { has: false, staff: '' };
        })
      };
    });
  }

  // ── Node.js テスト用エクスポート ─────────────────────────────────────────────
  if (typeof module !== 'undefined') {
    module.exports = {
      addMonth_:          addMonth_,
      monthGridDays_:     monthGridDays_,
      todayJstYm_:        todayJstYm_,
      addDays_:           addDays_,
      weekStartMonday_:   weekStartMonday_,
      weekViewDays_:      weekViewDays_,
      todayJstYmd_:       todayJstYmd_,
      dayColLabel_:       dayColLabel_,
      loadBucket_:        loadBucket_,
      rosterNames_:       rosterNames_,
      buildStaffMatrix_:  buildStaffMatrix_,
      buildPropertyMatrix_: buildPropertyMatrix_
    };
    return;
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // 以下はブラウザ専用コード
  // ─────────────────────────────────────────────────────────────────────────────

  var S = {
    panelEl: null,
    callApi: null,
    month:   todayJstYm_(),
    days:    {},
    // 週ビュー（段階1）
    view:       'month',   // 'month' | 'week'
    weekStart:  null,      // 表示中の2週の起点（月曜）'yyyy-MM-dd'
    weekMode:   'staff',   // 'staff'（担当別・既定）| 'prop'（物件別）
    weekByDate: {},        // getScheduleRange の byDate
    roster:     []         // getCleanerList の担当名（手の空いた人も出すため）
  };

  var WD = ['日', '月', '火', '水', '木', '金', '土'];

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function injectCss_() {
    if (document.getElementById('pc-cal-css')) return;
    var st = document.createElement('style');
    st.id = 'pc-cal-css';
    st.textContent = [
      '.cal-head{display:flex;align-items:center;gap:0.75rem;margin-bottom:0.6rem;}',
      '.cal-title{font-size:1.1rem;font-weight:bold;color:var(--accent-dark);min-width:7rem;text-align:center;}',
      '.cal-nav{padding:0.3rem 0.7rem;border:1px solid var(--accent);border-radius:6px;background:var(--card);color:var(--accent);cursor:pointer;}',
      '.cal-legend{display:flex;gap:0.8rem;font-size:0.78rem;color:var(--muted);margin-left:auto;flex-wrap:wrap;}',
      '.cal-legend .dot{display:inline-block;width:0.7rem;height:0.7rem;border-radius:2px;margin-right:0.2rem;vertical-align:middle;}',
      '.cal-grid{display:grid;grid-template-columns:repeat(7,1fr);gap:2px;}',
      '.cal-wd{background:var(--th-bg);text-align:center;font-size:0.78rem;padding:0.2rem 0;font-weight:bold;}',
      '.cal-wd.sun{color:#c0392b;} .cal-wd.sat{color:#2470b8;}',
      '.cal-cell{background:var(--card);border:1px solid var(--border);min-height:4.2rem;padding:0.2rem 0.3rem;cursor:pointer;}',
      '.cal-cell.empty{background:transparent;border:none;cursor:default;}',
      '.cal-cell:hover:not(.empty){border-color:var(--accent);}',
      '.cal-day{font-size:0.8rem;color:var(--fg);}',
      '.cal-day.sun{color:#c0392b;} .cal-day.sat{color:#2470b8;}',
      '.cal-counts{margin-top:0.25rem;display:flex;flex-direction:column;gap:1px;font-size:0.72rem;}',
      '.cal-counts .c{display:flex;justify-content:space-between;padding:0 0.15rem;border-radius:2px;}',
      '.cal-c-total{background:#eef5fb;color:#16315a;}',
      '.cal-c-assigned{background:#e4f5e9;color:#1d7a3e;}',
      '.cal-c-unassigned{background:#fdeccf;color:#a8600a;}',
      '.cal-updating{color:var(--muted);padding:0.6rem 0;}',
      '.cal-ov{position:fixed;inset:0;background:rgba(0,0,0,0.4);display:flex;align-items:center;justify-content:center;z-index:50;}',
      '.cal-modal{background:var(--card);border-radius:10px;max-width:92vw;width:34rem;max-height:84vh;overflow:auto;padding:1rem;}',
      '.cal-modal h3{font-size:1.05rem;margin-bottom:0.5rem;}',
      '.cal-modal .close{float:right;border:none;background:transparent;font-size:1.2rem;cursor:pointer;color:var(--muted);}',
      '.cal-modal table{border-collapse:collapse;width:100%;font-size:0.85rem;}',
      '.cal-modal th,.cal-modal td{border:1px solid var(--border);padding:0.3rem 0.5rem;text-align:left;}',
      '.cal-modal th{background:var(--th-bg);}',
      '.cal-modal .unassigned{color:#a8600a;}',
      '.cal-nav.active{background:var(--accent);color:#fff;}',
      '.cal-viewtoggle,.cal-wkmode{display:inline-flex;gap:0.3rem;}',
      '.cal-wk-note{font-size:0.75rem;color:var(--muted);margin:0.2rem 0 0.4rem;}',
      '.cal-wk-wrap{overflow-x:auto;}',
      '.cal-wk{border-collapse:collapse;font-size:0.72rem;}',
      '.cal-wk th,.cal-wk td{border:1px solid var(--border);padding:0.15rem 0.3rem;text-align:center;white-space:nowrap;}',
      '.cal-wk th.daycol{cursor:pointer;line-height:1.1;}',
      '.cal-wk th.daycol:hover{color:var(--accent);}',
      '.cal-wk th.sun{color:#c0392b;} .cal-wk th.sat{color:#2470b8;}',
      '.cal-wk th.today{outline:2px solid var(--accent);outline-offset:-2px;}',
      '.cal-wk .rowhdr{position:sticky;left:0;background:var(--th-bg);text-align:left;z-index:1;min-width:5rem;max-width:9rem;overflow:hidden;text-overflow:ellipsis;}',
      '.cal-wk tr.totals td{font-weight:bold;background:var(--th-bg);}',
      '.cal-wk .wk-empty{color:#c8c8c8;}',
      '.cal-wk .wk-lo{background:#e4f5e9;color:#1d7a3e;}',
      '.cal-wk .wk-mid{background:#fdf2cf;color:#8a6d0a;}',
      '.cal-wk .wk-hi{background:#fde0e0;color:#b02a2a;font-weight:bold;}',
      '.cal-wk .wk-unassigned{background:#fdeccf;color:#a8600a;}'
    ].join('\n');
    document.head.appendChild(st);
  }

  function mount(container, callApi) {
    S.panelEl = container;
    S.callApi = callApi;
    S.month = todayJstYm_();
    S.view = 'month';
    S.weekStart = weekStartMonday_(todayJstYmd_());
    S.weekMode = 'staff';
    injectCss_();
    reload_();
  }

  /** 現在のビューに応じて読み込みをやり直す。 */
  function reload_() { if (S.view === 'week') loadWeek_(); else load_(); }

  /** 月／週の切り替えボタン。 */
  function viewToggleHtml_() {
    return '<span class="cal-viewtoggle">' +
      '<button class="cal-nav' + (S.view === 'month' ? ' active' : '') + '" data-view="month">月</button>' +
      '<button class="cal-nav' + (S.view === 'week'  ? ' active' : '') + '" data-view="week">週</button>' +
      '</span>';
  }

  function bindViewToggle_() {
    S.panelEl.querySelectorAll('[data-view]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var v = btn.getAttribute('data-view');
        if (v === S.view) return;
        S.view = v;
        reload_();
      });
    });
  }

  function load_() {
    renderFrame_('<div class="cal-updating">読み込み中…</div>');
    S.callApi({ action: 'getCalendarMonth', yearMonth: S.month }).then(function(res) {
      res = res || {};
      if (!res.ok) { renderFrame_('<div class="cal-updating">読み込みに失敗しました。再読み込みしてください。</div>'); return; }
      if (res.updating) {
        renderFrame_('<div class="cal-updating">スケジュール更新中です。少し待って「再読み込み」を押してください。</div>');
        return;
      }
      S.days = res.days || {};
      renderFrame_(renderGrid_());
    }).catch(function() {
      renderFrame_('<div class="cal-updating">読み込みに失敗しました。再読み込みしてください。</div>');
    });
  }

  function renderFrame_(inner) {
    var p = S.month.split('-');
    var html = '';
    html += '<div class="cal-head">';
    html += viewToggleHtml_();
    html += '<button class="cal-nav" data-nav="-1">‹ 前月</button>';
    html += '<span class="cal-title">' + esc(p[0]) + '年' + esc(Number(p[1])) + '月</span>';
    html += '<button class="cal-nav" data-nav="1">翌月 ›</button>';
    html += '<button class="cal-nav" data-nav="0">再読み込み</button>';
    html += '<span class="cal-legend">' +
      '<span><span class="dot cal-c-total"></span>件数</span>' +
      '<span><span class="dot cal-c-assigned"></span>担当あり</span>' +
      '<span><span class="dot cal-c-unassigned"></span>担当なし</span></span>';
    html += '</div>';
    html += '<div id="cal-body">' + inner + '</div>';
    if (S.panelEl) S.panelEl.innerHTML = html;
    bindNav_();
    bindViewToggle_();
  }

  function renderGrid_() {
    var cells = monthGridDays_(S.month);
    var h = '<div class="cal-grid">';
    for (var i = 0; i < 7; i++) {
      var cls = i === 0 ? ' sun' : (i === 6 ? ' sat' : '');
      h += '<div class="cal-wd' + cls + '">' + WD[i] + '</div>';
    }
    cells.forEach(function(c, idx) {
      var wd = idx % 7;
      var wcls = wd === 0 ? ' sun' : (wd === 6 ? ' sat' : '');
      if (!c) { h += '<div class="cal-cell empty"></div>'; return; }
      var agg = S.days[c.ymd];
      var counts = '';
      if (agg && agg.total) {
        counts = '<div class="cal-counts">' +
          '<span class="c cal-c-total"><span>件</span><span>' + agg.total + '</span></span>' +
          '<span class="c cal-c-assigned"><span>担</span><span>' + agg.assigned + '</span></span>' +
          (agg.unassigned ? '<span class="c cal-c-unassigned"><span>無</span><span>' + agg.unassigned + '</span></span>' : '') +
          '</div>';
      }
      h += '<div class="cal-cell" data-ymd="' + esc(c.ymd) + '">' +
        '<div class="cal-day' + wcls + '">' + c.day + '</div>' + counts + '</div>';
    });
    h += '</div>';
    return h;
  }

  function bindNav_() {
    S.panelEl.querySelectorAll('.cal-nav').forEach(function(btn) {
      btn.addEventListener('click', function() {
        var delta = Number(btn.getAttribute('data-nav'));
        if (delta !== 0) S.month = addMonth_(S.month, delta);
        load_();
      });
    });
    S.panelEl.querySelectorAll('.cal-cell[data-ymd]').forEach(function(cell) {
      cell.addEventListener('click', function() { openDay_(cell.getAttribute('data-ymd')); });
    });
  }

  // ── 週ビュー（段階1・読むだけ）─────────────────────────────────────────────

  function renderWeekFrame_(inner) {
    var days = weekViewDays_(S.weekStart, 14);
    var label = dayColLabel_(days[0]).md + '〜' + dayColLabel_(days[days.length - 1]).md;
    var html = '';
    html += '<div class="cal-head">';
    html += viewToggleHtml_();
    html += '<button class="cal-nav" data-wnav="-1">‹ 前の2週</button>';
    html += '<span class="cal-title">' + esc(label) + '</span>';
    html += '<button class="cal-nav" data-wnav="1">次の2週 ›</button>';
    html += '<button class="cal-nav" data-wnav="0">再読み込み</button>';
    html += '<span class="cal-wkmode">' +
      '<button class="cal-nav' + (S.weekMode === 'staff' ? ' active' : '') + '" data-wkmode="staff">担当別</button>' +
      '<button class="cal-nav' + (S.weekMode === 'prop'  ? ' active' : '') + '" data-wkmode="prop">物件別</button>' +
      '</span>';
    html += '</div>';
    html += '<div id="cal-body">' + inner + '</div>';
    if (S.panelEl) S.panelEl.innerHTML = html;
    bindViewToggle_();
    bindWeekNav_();
  }

  function bindWeekNav_() {
    S.panelEl.querySelectorAll('[data-wnav]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var delta = Number(btn.getAttribute('data-wnav'));
        if (delta !== 0) S.weekStart = addDays_(S.weekStart, delta * 14);
        loadWeek_();
      });
    });
    S.panelEl.querySelectorAll('[data-wkmode]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var m = btn.getAttribute('data-wkmode');
        if (m === S.weekMode) return;
        S.weekMode = m;
        renderWeekFrame_(renderWeek_());   // 取得済みデータを並べ替えて再描画
      });
    });
    S.panelEl.querySelectorAll('.cal-wk [data-ymd]').forEach(function (cell) {
      cell.addEventListener('click', function () { openDay_(cell.getAttribute('data-ymd')); });
    });
  }

  function loadWeek_() {
    renderWeekFrame_('<div class="cal-updating">読み込み中…</div>');
    var days = weekViewDays_(S.weekStart, 14);
    var from = days[0], to = days[days.length - 1];
    Promise.all([
      S.callApi({ action: 'getScheduleRange', fromDate: from, toDate: to }),
      S.callApi({ action: 'getCleanerList' }).catch(function () { return { ok: false }; })
    ]).then(function (r) {
      var sr = r[0] || {}, cl = r[1] || {};
      if (!sr.ok) { renderWeekFrame_('<div class="cal-updating">読み込みに失敗しました。再読み込みしてください。</div>'); return; }
      S.weekByDate = sr.byDate || {};
      S.roster = (cl && cl.ok) ? rosterNames_(cl.cleaners) : [];
      renderWeekFrame_(renderWeek_());
    }).catch(function () {
      renderWeekFrame_('<div class="cal-updating">読み込みに失敗しました。再読み込みしてください。</div>');
    });
  }

  function renderWeek_() {
    var days = weekViewDays_(S.weekStart, 14);
    var today = todayJstYmd_();
    var headRow = '<tr><th class="rowhdr"></th>';
    days.forEach(function (ymd) {
      var L = dayColLabel_(ymd);
      var wcls = L.wdIdx === 0 ? ' sun' : (L.wdIdx === 6 ? ' sat' : '');
      var tcls = (ymd === today) ? ' today' : '';
      headRow += '<th class="daycol' + wcls + tcls + '" data-ymd="' + esc(ymd) + '">' +
        esc(L.md) + '<br>' + esc(L.wd) + '</th>';
    });
    headRow += '</tr>';

    var h = '<div class="cal-wk-note">月曜始まり・今週＋来週の2週（読むだけ）。日付を押すとその日の一覧。件数の色＝その日の担当件数の目安。</div>';
    h += '<div class="cal-wk-wrap"><table class="cal-wk"><thead>' + headRow + '</thead><tbody>';

    if (S.weekMode === 'prop') {
      var pm = buildPropertyMatrix_(S.weekByDate, days);
      if (!pm.length) {
        h += '<tr><td class="rowhdr">—</td><td colspan="' + days.length + '">この期間の清掃はありません。</td></tr>';
      }
      pm.forEach(function (row) {
        h += '<tr><td class="rowhdr">' + esc(row.propertyName) + '</td>';
        row.cells.forEach(function (c) {
          if (!c.has) { h += '<td></td>'; return; }
          if (!c.staff) { h += '<td class="wk-unassigned">未割当</td>'; return; }
          h += '<td>' + esc(c.staff) + '</td>';
        });
        h += '</tr>';
      });
    } else {
      var sm = buildStaffMatrix_(S.weekByDate, days, S.roster);
      if (!sm.rows.length) {
        h += '<tr><td class="rowhdr">—</td><td colspan="' + days.length + '">この期間の担当はありません。</td></tr>';
      }
      sm.rows.forEach(function (row) {
        h += '<tr><td class="rowhdr">' + esc(row.staff) + '</td>';
        row.cells.forEach(function (n) {
          h += '<td class="wk-' + loadBucket_(n) + '">' + (n > 0 ? n : '·') + '</td>';
        });
        h += '</tr>';
      });
      h += '<tr class="totals"><td class="rowhdr">件数計</td>';
      sm.totals.forEach(function (n) { h += '<td>' + (n || 0) + '</td>'; });
      h += '</tr>';
      h += '<tr class="totals"><td class="rowhdr">未割当</td>';
      sm.unassigned.forEach(function (n) { h += '<td' + (n > 0 ? ' class="wk-unassigned"' : '') + '>' + (n || 0) + '</td>'; });
      h += '</tr>';
    }
    h += '</tbody></table></div>';
    return h;
  }

  function openDay_(ymd) {
    var ov = document.createElement('div');
    ov.className = 'cal-ov';
    ov.innerHTML = '<div class="cal-modal"><button class="close" aria-label="閉じる">×</button>' +
      '<h3>' + esc(ymd) + ' の清掃一覧</h3><div class="cal-modal-body">読み込み中…</div></div>';
    document.body.appendChild(ov);
    function close() { if (ov.parentNode) ov.parentNode.removeChild(ov); }
    ov.addEventListener('click', function(e) { if (e.target === ov) close(); });
    ov.querySelector('.close').addEventListener('click', close);

    S.callApi({ action: 'getAdminSummary', date: ymd }).then(function(res) {
      var body = ov.querySelector('.cal-modal-body');
      if (!body) return;
      res = res || {};
      if (!res.ok) { body.textContent = '読み込みに失敗しました。'; return; }
      var rows = res.rows || [];
      if (!rows.length) { body.textContent = 'この日の清掃はありません。'; return; }
      var h = '<table><thead><tr><th>物件名</th><th>担当者</th><th>状態</th></tr></thead><tbody>';
      rows.forEach(function(r) {
        var staff = String(r.assignedStaff || '').trim();
        h += '<tr><td>' + esc(r.propertyName) + '</td>' +
          '<td' + (staff ? '' : ' class="unassigned"') + '>' + esc(staff || '未割当') + '</td>' +
          '<td>' + esc(r.status || '') + '</td></tr>';
      });
      h += '</tbody></table>';
      body.innerHTML = h;
    }).catch(function() {
      var body = ov.querySelector('.cal-modal-body');
      if (body) body.textContent = '読み込みに失敗しました。';
    });
  }

  global.PcCalendar = {
    mount:          mount,
    _addMonth:      addMonth_,
    _monthGridDays: monthGridDays_
  };

})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : {}));
