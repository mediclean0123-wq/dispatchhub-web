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

  // ── 週まとめ自動提案の純関数（段階2。計画 docs/plans/2026-12-26-schedule-visibility.md）──

  /**
   * getAutoAssignSuggestion の suggestions を {propertyName: {staff, reason, runnerUps}} にする。
   * pc-assign.js の buildSuggestionMap_ と同じ考え方（週ビューでは staff だけ使うが reason 等も保持）。
   * 古い API（runnerUps 等が無い）でも壊れない。
   */
  function weekSuggestionMap_(suggestions) {
    var map = {};
    (suggestions || []).forEach(function (s) {
      if (s && s.propertyName) {
        map[s.propertyName] = {
          staff:     s.suggestedStaff || '',
          reason:    s.reason || '',
          runnerUps: Array.isArray(s.runnerUps) ? s.runnerUps.filter(function (x) { return x; }) : []
        };
      }
    });
    return map;
  }

  /** その日の未割当件数（担当なし・未キャンセル）。提案の有無は問わない。 */
  function countUnassigned_(items) {
    var n = 0;
    (items || []).forEach(function (it) {
      if (!it || it.cancelled) return;
      if (!String((it && it.staff) || '').trim()) n++;
    });
    return n;
  }

  /** その日の未割当のうち、提案で埋められる件数（＝実際に反映される件数）。 */
  function countFillable_(items, suggestionMap) {
    suggestionMap = suggestionMap || {};
    var n = 0;
    (items || []).forEach(function (it) {
      if (!it || it.cancelled) return;
      if (String((it && it.staff) || '').trim()) return;   // すでに担当あり
      var sug = suggestionMap[it.propertyName];
      if (sug && sug.staff) n++;
    });
    return n;
  }

  /**
   * saveAssignments 用の全行を作る（空欄の行だけ提案を入れ、既存の担当は変えない）。
   * saveAssignments はその日の全行を丸ごと置き換えるので、変更なしの行・キャンセル行も全件返す。
   * pc-assign.js の buildAssignRows_ ＋ applySuggestionsToSelections_（空欄だけ反映）と同じ契約。
   * @returns {{rows:Array<{propertyName,uid,staff,order}>, filled:number}}
   */
  function buildDayFillRows_(items, suggestionMap) {
    suggestionMap = suggestionMap || {};
    var filled = 0;
    var rows = (items || []).map(function (it) {
      var staff = String((it && it.staff) || '');
      if (it && !it.cancelled && !staff.trim()) {
        var sug = suggestionMap[it.propertyName];
        if (sug && sug.staff) { staff = sug.staff; filled++; }   // 空欄の行だけ提案を入れる
      }
      return {
        propertyName: (it && it.propertyName) || '',
        uid:          (it && it.uid) || '',
        staff:        staff,
        order:        (it && it.order) || 0
      };
    });
    return { rows: rows, filled: filled };
  }

  /**
   * 日ビュー（表示専用）の行と件数を作る。byDate=getScheduleRange の byDate（{ymd:{items:[...]}}）。
   * キャンセルは下に回し件数からは除く。並びは エリア→順番→物件名（キャンセルは最後）。
   * 書き込みはしない（表示専用）。空入力でも落ちない。
   * @returns {{rows:Array<{propertyName,staff,area,order,sameDayIn,cancelled,unassigned}>, total:number, assigned:number, unassigned:number}}
   */
  function buildDayRows_(byDate, ymd) {
    var items = (byDate && byDate[ymd] && byDate[ymd].items) || [];
    var rows = items.map(function (it) {
      var staff = String((it && it.staff) || '').trim();
      var cancelled = !!(it && it.cancelled);
      return {
        propertyName: (it && it.propertyName) || '',
        staff:        staff,
        area:         (it && it.area) || '',
        order:        Number((it && it.order) || 0),
        sameDayIn:    !!(it && it.isSameDayIn),
        cancelled:    cancelled,
        unassigned:   !cancelled && !staff
      };
    });
    rows.sort(function (a, b) {
      if (a.cancelled !== b.cancelled) return a.cancelled ? 1 : -1;
      if (a.area !== b.area) return a.area < b.area ? -1 : 1;
      if (a.order !== b.order) return a.order - b.order;
      return a.propertyName < b.propertyName ? -1 : (a.propertyName > b.propertyName ? 1 : 0);
    });
    var total = 0, assigned = 0, unassigned = 0;
    rows.forEach(function (r) {
      if (r.cancelled) return;
      total++;
      if (r.staff) assigned++; else unassigned++;
    });
    return { rows: rows, total: total, assigned: assigned, unassigned: unassigned };
  }

  /** コマの日本語ラベル（午前/午後/終日）。 */
  function slotLabel_(slot) {
    if (slot === 'AM')  return '午前';
    if (slot === 'PM')  return '午後';
    if (slot === 'ALL') return '終日';
    return slot || '';
  }

  /**
   * getVehicleBoard の vehicles から、1台=1行の読み取り用サマリを作る（表示専用）。
   * driver：ALL コマがあればその運転者、無ければ 午前/午後 を併記。passengers：全コマを重複なくまとめる。
   * 表示ロジックは配車タブ（pc-vehicle.js）に合わせる。書き込みはしない。空入力でも落ちない。
   * @returns {Array<{name:string,type:string,driver:string,passengers:string[],hasData:boolean}>}
   */
  function buildVehicleRows_(board) {
    var vehicles = (board && board.vehicles) || [];
    return vehicles.map(function (v) {
      v = v || {};
      var isCarshare = v.vehicleId === 'CARSHARE' || v.type === 'CARSHARE';
      var name = isCarshare ? String(v.carshareLabel || 'カーシェア')
                            : String(v.name || v.vehicleId || '');
      var slots = [];
      if (v.allSlot) slots.push({ slot: 'ALL', data: v.allSlot });
      if (v.amSlot)  slots.push({ slot: 'AM',  data: v.amSlot });
      if (v.pmSlot)  slots.push({ slot: 'PM',  data: v.pmSlot });
      var driverParts = [], passengers = [];
      slots.forEach(function (s) {
        var d = (s.data && s.data.driver) ? String(s.data.driver).trim() : '';
        driverParts.push({ slot: s.slot, driver: d });
        var pax = (s.data && Array.isArray(s.data.passengers)) ? s.data.passengers : [];
        pax.forEach(function (p) {
          p = String(p == null ? '' : p).trim();
          if (p && passengers.indexOf(p) < 0) passengers.push(p);
        });
      });
      var driver;
      if (v.allSlot) {
        driver = driverParts.length ? driverParts[0].driver : '';
      } else {
        driver = driverParts.filter(function (p) { return p.driver; })
                            .map(function (p) { return slotLabel_(p.slot) + ': ' + p.driver; })
                            .join(' / ');
      }
      return { name: name, type: String(v.type || ''), driver: driver, passengers: passengers, hasData: slots.length > 0 };
    });
  }

  // 日ビューの注記（表示専用。割り当て・確定は管理ボードで行う旨）。本体は管理ボードが正。
  var DAY_VIEW_NOTE = '表示専用。担当の割り当て・確定は管理ボードで行います。';

  // ── Node.js テスト用エクスポート ─────────────────────────────────────────────
  if (typeof module !== 'undefined') {
    module.exports = {
      DAY_VIEW_NOTE:      DAY_VIEW_NOTE,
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
      buildPropertyMatrix_: buildPropertyMatrix_,
      weekSuggestionMap_: weekSuggestionMap_,
      countUnassigned_:   countUnassigned_,
      countFillable_:     countFillable_,
      buildDayFillRows_:  buildDayFillRows_,
      buildDayRows_:      buildDayRows_,
      slotLabel_:         slotLabel_,
      buildVehicleRows_:  buildVehicleRows_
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
    // 日ビュー（表示専用）
    day:        todayJstYmd_(), // 表示中の日 'yyyy-MM-dd'
    dayByDate:  {},        // getScheduleRange の byDate（単日）
    dayVehicle: null,      // getVehicleBoard の返事（読み取り・失敗時 null）
    // 週ビュー（段階1）
    view:       'month',   // 'day' | 'week' | 'month'
    weekStart:  null,      // 表示中の2週の起点（月曜）'yyyy-MM-dd'
    weekMode:   'staff',   // 'staff'（担当別・既定）| 'prop'（物件別）
    weekByDate: {},        // getScheduleRange の byDate
    roster:     [],        // getCleanerList の担当名（手の空いた人も出すため）
    // 週まとめ自動提案（段階2）
    weekSuggest:    null,  // {ymd:{map,unassigned,fillable,applied,saving,error,latestUpdatedAt}} 一括提案後のみ
    weekSuggesting: false, // 一括提案の実行中（1日ずつ順に取得）
    weekSuggestProgress: '' // 「提案中… 3/10日」などの表示
  };

  var WD = ['日', '月', '火', '水', '木', '金', '土'];

  // 週まとめ提案の注記（forecast と同じ考え方＝先の日ほど予約が増える旨を必ず出す）。
  var WEEK_SUGGEST_NOTE = '現時点の予約ベースの提案です。先の日ほど予約は増える（直近2週間は精度が高く、3週目以降は目安）ため、反映後も空欄が増えることがあります。反映は日ごと・空欄にだけ入れ、今ある担当は変えません。';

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
      '.cal-day-band{display:flex;flex-direction:row;gap:0.4rem;margin:0 0 0.4rem;font-size:0.78rem;}',
      '.cal-day-band .c{min-width:5rem;}',
      '.cal-day-sub{font-weight:bold;color:var(--accent-dark);margin:0.9rem 0 0.4rem;}',
      '.cal-day-tbl{border-collapse:collapse;width:100%;font-size:0.85rem;}',
      '.cal-day-tbl th,.cal-day-tbl td{border:1px solid var(--border);padding:0.3rem 0.5rem;text-align:left;white-space:nowrap;}',
      '.cal-day-tbl th{background:var(--th-bg);}',
      '.cal-day-tbl .unassigned{color:#a8600a;font-weight:bold;}',
      '.cal-day-tbl tr.day-cancelled td{color:var(--muted);text-decoration:line-through;}',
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
      '.cal-wk .wk-unassigned{background:#fdeccf;color:#a8600a;}',
      '.cal-sg{border:1px solid var(--border);border-radius:8px;background:var(--th-bg);padding:0.5rem 0.6rem;margin-bottom:0.6rem;}',
      '.cal-sg-head{display:flex;align-items:center;gap:0.6rem;flex-wrap:wrap;margin-bottom:0.35rem;}',
      '.cal-sg-title{font-weight:bold;color:var(--accent-dark);}',
      '.cal-sg-note{font-size:0.75rem;color:var(--muted);margin:0.1rem 0 0.4rem;}',
      '.cal-sg-list{display:flex;flex-direction:column;gap:0.25rem;}',
      '.cal-sg-row{display:flex;align-items:center;gap:0.5rem;font-size:0.82rem;flex-wrap:wrap;}',
      '.cal-sg-row .d{min-width:5.5rem;}',
      '.cal-sg-row .n{color:#1d7a3e;}',
      '.cal-sg-row .z{color:var(--muted);}',
      '.cal-sg-row .applied{color:#1d7a3e;font-weight:bold;}',
      '.cal-sg-row .err{color:#b02a2a;}',
      '.cal-sg-apply{padding:0.2rem 0.6rem;border:1px solid var(--accent);border-radius:6px;background:var(--card);color:var(--accent);cursor:pointer;}',
      '.cal-sg-apply:disabled{opacity:0.5;cursor:default;}'
    ].join('\n');
    document.head.appendChild(st);
  }

  function mount(container, callApi) {
    S.panelEl = container;
    S.callApi = callApi;
    S.month = todayJstYm_();
    S.view = 'month';
    S.day = todayJstYmd_();
    S.dayByDate = {};
    S.dayVehicle = null;
    S.weekStart = weekStartMonday_(todayJstYmd_());
    S.weekMode = 'staff';
    S.weekSuggest = null;
    S.weekSuggesting = false;
    S.weekSuggestProgress = '';
    injectCss_();
    reload_();
  }

  /** 現在のビューに応じて読み込みをやり直す。 */
  function reload_() {
    if (S.view === 'day') loadDay_();
    else if (S.view === 'week') loadWeek_();
    else load_();
  }

  /** 月／週の切り替えボタン。 */
  function viewToggleHtml_() {
    return '<span class="cal-viewtoggle">' +
      '<button class="cal-nav' + (S.view === 'day'   ? ' active' : '') + '" data-view="day">日</button>' +
      '<button class="cal-nav' + (S.view === 'week'  ? ' active' : '') + '" data-view="week">週</button>' +
      '<button class="cal-nav' + (S.view === 'month' ? ' active' : '') + '" data-view="month">月</button>' +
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
      cell.addEventListener('click', function() { goToDay_(cell.getAttribute('data-ymd')); });
    });
  }

  // ── 日ビュー（表示専用）───────────────────────────────────────────────────

  /** 月ビューで日付を押したら、その日の詳細（日ビュー）へ切り替える。月へは日/週/月トグルの「月」で戻る。 */
  function goToDay_(ymd) {
    if (!ymd) return;
    S.day = ymd;
    S.month = ymd.slice(0, 7);   // 「月」で戻ったとき同じ月に戻れるようにする
    S.view = 'day';
    loadDay_();
  }

  function loadDay_() {
    renderDayFrame_('<div class="cal-updating">読み込み中…</div>');
    // 清掃一覧（getScheduleRange）と、車・ドライバー（既存の読み取り API getVehicleBoard）を並行で読む。
    // 車の取得に失敗しても清掃一覧は出す（graceful）。どちらも読むだけ・書き込みはしない。
    Promise.all([
      S.callApi({ action: 'getScheduleRange', fromDate: S.day, toDate: S.day }),
      S.callApi({ action: 'getVehicleBoard', date: S.day }).catch(function () { return { ok: false }; })
    ]).then(function (r) {
      var res = r[0] || {}, vb = r[1] || {};
      if (!res.ok) { renderDayFrame_('<div class="cal-updating">読み込みに失敗しました。再読み込みしてください。</div>'); return; }
      S.dayByDate = res.byDate || {};
      S.dayVehicle = (vb && vb.ok) ? vb : null;
      renderDayFrame_(renderDay_());
    }).catch(function () {
      renderDayFrame_('<div class="cal-updating">読み込みに失敗しました。再読み込みしてください。</div>');
    });
  }

  function renderDayFrame_(inner) {
    var L = dayColLabel_(S.day);
    var html = '';
    html += '<div class="cal-head">';
    html += viewToggleHtml_();
    html += '<button class="cal-nav" data-dback="1">‹ 月に戻る</button>';
    html += '<button class="cal-nav" data-dnav="-1">‹ 前日</button>';
    html += '<span class="cal-title">' + esc(S.day) + '（' + esc(L.wd) + '）</span>';
    html += '<button class="cal-nav" data-dnav="1">翌日 ›</button>';
    html += '<button class="cal-nav" data-dnav="0">再読み込み</button>';
    html += '<span class="cal-legend">' +
      '<span><span class="dot cal-c-total"></span>件数</span>' +
      '<span><span class="dot cal-c-assigned"></span>担当あり</span>' +
      '<span><span class="dot cal-c-unassigned"></span>担当なし</span></span>';
    html += '</div>';
    html += '<div id="cal-body">' + inner + '</div>';
    if (S.panelEl) S.panelEl.innerHTML = html;
    bindViewToggle_();
    bindDayNav_();
  }

  function bindDayNav_() {
    S.panelEl.querySelectorAll('[data-dback]').forEach(function (btn) {
      btn.addEventListener('click', function () { S.view = 'month'; load_(); });
    });
    S.panelEl.querySelectorAll('[data-dnav]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var delta = Number(btn.getAttribute('data-dnav'));
        if (delta !== 0) { S.day = addDays_(S.day, delta); S.month = S.day.slice(0, 7); }
        loadDay_();
      });
    });
  }

  function renderDay_() {
    var d = buildDayRows_(S.dayByDate, S.day);
    var h = '';
    h += '<div class="cal-counts cal-day-band">' +
      '<span class="c cal-c-total"><span>件数</span><span>' + d.total + '</span></span>' +
      '<span class="c cal-c-assigned"><span>担当あり</span><span>' + d.assigned + '</span></span>' +
      '<span class="c cal-c-unassigned"><span>担当なし</span><span>' + d.unassigned + '</span></span>' +
      '</div>';
    h += '<div class="cal-wk-note">' + esc(DAY_VIEW_NOTE) + '</div>';
    if (!d.rows.length) {
      h += '<div class="cal-updating">この日の清掃はありません。</div>';
    } else {
      h += '<div class="cal-wk-wrap"><table class="cal-day-tbl"><thead><tr>' +
        '<th>物件名</th><th>担当者</th><th>エリア</th><th>印</th></tr></thead><tbody>';
      d.rows.forEach(function (r) {
        var marks = (r.sameDayIn ? '同日イン ' : '') + (r.cancelled ? 'キャンセル' : '');
        h += '<tr' + (r.cancelled ? ' class="day-cancelled"' : '') + '>' +
          '<td>' + esc(r.propertyName) + '</td>' +
          '<td' + (r.unassigned ? ' class="unassigned"' : '') + '>' + esc(r.staff || '未割当') + '</td>' +
          '<td>' + esc(r.area) + '</td>' +
          '<td>' + esc(marks) + '</td></tr>';
      });
      h += '</tbody></table></div>';
    }
    h += renderVehicleSection_();
    return h;
  }

  /** 日の詳細の「ドライバー・車」セクション（表示専用）。getVehicleBoard の読み取りだけ。 */
  function renderVehicleSection_() {
    var h = '<div class="cal-day-sub">ドライバー・車（表示専用）</div>';
    if (!S.dayVehicle) {
      return h + '<div class="cal-wk-note">車・ドライバーの情報を読み込めませんでした。</div>';
    }
    var rows = buildVehicleRows_(S.dayVehicle).filter(function (r) { return r.hasData; });
    if (!rows.length) {
      return h + '<div class="cal-updating">この日の車・ドライバーの割り当てはありません。</div>';
    }
    h += '<div class="cal-wk-wrap"><table class="cal-day-tbl"><thead><tr>' +
      '<th>車</th><th>ドライバー</th><th>乗せる人</th></tr></thead><tbody>';
    rows.forEach(function (r) {
      h += '<tr><td>' + esc(r.name) + '</td>' +
        '<td' + (r.driver ? '' : ' class="unassigned"') + '>' + esc(r.driver || '未割当') + '</td>' +
        '<td>' + esc(r.passengers.join('・')) + '</td></tr>';
    });
    h += '</tbody></table></div>';
    return h;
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
    html += '<button class="cal-nav" data-wsuggest="1"' + (S.weekSuggesting ? ' disabled' : '') + '>空欄を一括提案</button>';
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
        renderWeekFrame_(renderWeek_());   // 取得済みデータ・提案を並べ替えて再描画
      });
    });
    var sgBtn = S.panelEl.querySelector('[data-wsuggest]');
    if (sgBtn) sgBtn.addEventListener('click', function () { runWeekSuggest_(); });
    bindDaySuggestApply_();
    S.panelEl.querySelectorAll('.cal-wk [data-ymd]').forEach(function (cell) {
      cell.addEventListener('click', function () { openDay_(cell.getAttribute('data-ymd')); });
    });
  }

  /** 日ごとの「この日の空欄に反映」ボタンを結び直す（提案パネルの再描画後にも呼ぶ）。 */
  function bindDaySuggestApply_() {
    S.panelEl.querySelectorAll('[data-sgapply]').forEach(function (btn) {
      btn.addEventListener('click', function () { applyDaySuggest_(btn.getAttribute('data-sgapply')); });
    });
  }

  function loadWeek_() {
    // データを読み直すので、前回の一括提案は破棄する（別の2週・最新データと食い違わせない）。
    S.weekSuggest = null;
    S.weekSuggesting = false;
    S.weekSuggestProgress = '';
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

    var h = '<div id="cal-wk-suggest">' + suggestPanelHtml_() + '</div>';
    h += '<div class="cal-wk-note">月曜始まり・今週＋来週の2週。日付を押すとその日の一覧。件数の色＝その日の担当件数の目安。</div>';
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

  // ── 週まとめ自動提案（段階2）────────────────────────────────────────────────

  /** 提案パネルの HTML（週ビュー本文の先頭）。未実行なら空。 */
  function suggestPanelHtml_() {
    if (S.weekSuggesting) {
      return '<div class="cal-sg">' +
        '<div class="cal-sg-head"><span class="cal-sg-title">空欄を一括提案</span>' +
        '<span class="cal-sg-note">' + esc(S.weekSuggestProgress || '提案中…') + '</span></div>' +
        '<div class="cal-sg-note">' + esc(WEEK_SUGGEST_NOTE) + '</div>' +
        '</div>';
    }
    if (!S.weekSuggest) return '';
    var days = weekViewDays_(S.weekStart, 14);
    var rowsHtml = '';
    var totalFill = 0;
    days.forEach(function (ymd) {
      var d = S.weekSuggest[ymd];
      if (!d) return;                          // その日は提案対象外（未割当0）
      var L = dayColLabel_(ymd);
      var labelCls = L.wdIdx === 0 ? ' sun' : (L.wdIdx === 6 ? ' sat' : '');
      var right;
      if (d.error) {
        right = '<span class="err">' + esc(d.error) + '</span>';
      } else if (d.applied) {
        right = '<span class="applied">反映済み（' + d.applied + '件）</span>';
      } else if (d.saving) {
        right = '<button class="cal-sg-apply" disabled>反映中…</button>';
      } else if (d.fillable > 0) {
        totalFill += d.fillable;
        right = '<span class="n">空欄 ' + d.fillable + ' 件に提案</span>' +
          '<button class="cal-sg-apply" data-sgapply="' + esc(ymd) + '">この日の空欄に反映</button>';
      } else {
        right = '<span class="z">提案できる空欄なし</span>';
      }
      rowsHtml += '<div class="cal-sg-row"><span class="d' + labelCls + '">' +
        esc(L.md) + '(' + esc(L.wd) + ')</span>' + right + '</div>';
    });
    if (!rowsHtml) {
      rowsHtml = '<div class="cal-sg-row"><span class="z">この2週に未割当の空欄はありませんでした。</span></div>';
    }
    return '<div class="cal-sg">' +
      '<div class="cal-sg-head"><span class="cal-sg-title">空欄を一括提案（反映できる合計 ' + totalFill + ' 件）</span></div>' +
      '<div class="cal-sg-note">' + esc(WEEK_SUGGEST_NOTE) + '</div>' +
      '<div class="cal-sg-list">' + rowsHtml + '</div>' +
      '</div>';
  }

  /** 提案パネルとヘッダのボタンだけ差し替える（マトリクスは触らない）。 */
  function refreshSuggestPanel_() {
    if (!S.panelEl) return;
    var el = S.panelEl.querySelector('#cal-wk-suggest');
    if (el) { el.innerHTML = suggestPanelHtml_(); bindDaySuggestApply_(); }
    var sgBtn = S.panelEl.querySelector('[data-wsuggest]');
    if (sgBtn) sgBtn.disabled = !!S.weekSuggesting;
  }

  /**
   * 「空欄を一括提案」：未割当がある日だけ getAutoAssignSuggestion を1日ずつ順に呼ぶ
   * （GAS の実行時間 5〜6分を避けるため範囲版APIは作らず、forecast と同じく逐次）。
   * 休みの人は GAS 側の getAutoAssignSuggestion が StaffAbsence を見て候補から外す。
   */
  function runWeekSuggest_() {
    if (S.weekSuggesting) return;
    var days = weekViewDays_(S.weekStart, 14);
    var targets = days.filter(function (ymd) {
      return countUnassigned_(((S.weekByDate[ymd] || {}).items) || []) > 0;
    });
    S.weekSuggest = {};
    if (!targets.length) { renderWeekFrame_(renderWeek_()); return; }  // 空欄なし＝提案不要

    S.weekSuggesting = true;
    S.weekSuggestProgress = '提案中… 0/' + targets.length + ' 日（1日ずつ）';
    renderWeekFrame_(renderWeek_());

    var startWeek = S.weekStart;   // 途中で週が変わったら結果を捨てる印
    var i = 0;
    function next() {
      if (i >= targets.length) {
        S.weekSuggesting = false;
        S.weekSuggestProgress = '';
        refreshSuggestPanel_();
        return;
      }
      var ymd = targets[i];
      S.callApi({ action: 'getAutoAssignSuggestion', date: ymd }).then(function (r) {
        if (S.weekStart !== startWeek || !S.weekSuggest) return;
        r = r || {};
        var items = ((S.weekByDate[ymd] || {}).items) || [];
        if (r.ok) {
          var map = weekSuggestionMap_(r.suggestions || []);
          S.weekSuggest[ymd] = {
            map: map, unassigned: countUnassigned_(items),
            fillable: countFillable_(items, map), applied: 0, saving: false, error: ''
          };
        } else {
          S.weekSuggest[ymd] = {
            map: {}, unassigned: countUnassigned_(items), fillable: 0, applied: 0, saving: false,
            error: '提案に失敗: ' + ((r.reason || r.error) || '不明')
          };
        }
      }).catch(function () {
        if (S.weekStart !== startWeek || !S.weekSuggest) return;
        var items = ((S.weekByDate[ymd] || {}).items) || [];
        S.weekSuggest[ymd] = { map: {}, unassigned: countUnassigned_(items), fillable: 0, applied: 0, saving: false, error: '通信エラー' };
      }).then(function () {
        if (S.weekStart !== startWeek || !S.weekSuggest) return;   // 週が変わった＝連鎖を止める
        i++;
        S.weekSuggestProgress = '提案中… ' + i + '/' + targets.length + ' 日（1日ずつ）';
        refreshSuggestPanel_();
        next();
      });
    }
    next();
  }

  /** 「この日の空欄に反映」：その1日ぶんを既存の saveAssignments（単日・楽観ロック）で保存。 */
  function applyDaySuggest_(ymd) {
    if (!S.weekSuggest || !S.weekSuggest[ymd]) return;
    var d = S.weekSuggest[ymd];
    if (d.saving || d.applied || d.fillable <= 0) return;

    var items = ((S.weekByDate[ymd] || {}).items) || [];
    var built = buildDayFillRows_(items, d.map);
    if (!built.filled) { d.error = '反映できる空欄がありません。'; refreshSuggestPanel_(); return; }

    d.saving = true; d.error = '';
    refreshSuggestPanel_();

    var known = ((S.weekByDate[ymd] || {}).latestUpdatedAt) || '';
    S.callApi({ action: 'saveAssignments', date: ymd, rows: built.rows, knownUpdatedAt: known }).then(function (r) {
      r = r || {};
      d.saving = false;
      if (r.ok) {
        // built.rows は items と同じ順・同じ件数なので index で staff を反映（セルの色・未割当計を更新）。
        items.forEach(function (it, idx) { if (built.rows[idx]) it.staff = built.rows[idx].staff; });
        if (S.weekByDate[ymd]) S.weekByDate[ymd].latestUpdatedAt = r.latestUpdatedAt || S.weekByDate[ymd].latestUpdatedAt;
        d.applied  = built.filled;
        d.fillable = 0;
        renderWeekFrame_(renderWeek_());   // マトリクスも更新して描き直す
      } else if (r.error === 'conflict') {
        d.error = '他の人が更新しました。「再読み込み」してからやり直してください。';
        refreshSuggestPanel_();
      } else {
        d.error = '反映に失敗: ' + (r.error || '不明');
        refreshSuggestPanel_();
      }
    }).catch(function (e) {
      d.saving = false;
      d.error = '通信エラー: ' + ((e && e.message) || '不明');
      refreshSuggestPanel_();
    });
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
