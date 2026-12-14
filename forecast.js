// forecast.js — 先の稼働予定（1か月先まで）の見通し画面のロジック。
//
// 新しい画面だけ足す。既存の board.html・pc-assign.js・pc-admin.html・board-prep.js は触らない。
// バックエンドは段階1の読み取り専用 API getForecast（dispatchhub feat/forecast-1）。
//   応答：{ ok, start, days, dates, truncated, note, assumptions:{...},
//     byDate:[ { date, count, totalStandardHours, totalWeightedHours, estTotalHours,
//       perStaff:{ 名前:{jobs,workHours,travelHours,finishHours} },
//       sameDayInCount, sameDayInWindow, attendees, workingCleaners, driversHint, carShortage, status } ] }
//
// 公開リポジトリのため、実在の担当者名・物件名・運用メモ・キー類は入れない。名前は実行時に API から
// 受け取って表示するだけ。テストのダミーは A/B/C などの仮名。ページ遷移（window.location の書き換え）はしない。
//
// 表示整形・リクエスト組み立て・週分割・マージは純関数に切り出して Node（DOM なし）でテストする。
// API 層も makeApi_（fetch を注入）で Node からテストできる。描画は注入された document で動く。
//
// ブラウザでは window.Forecast、Node（テスト）では module.exports として同じ API を公開する。

(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.Forecast = api;
})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : this), function () {
  'use strict';

  var TOTAL_DAYS = 30;   // 今日から30日先まで
  var CHUNK = 7;         // 7日ずつ呼ぶ
  var WEEK = ['日', '月', '火', '水', '木', '金', '土'];

  function pad2_(n) { return ('0' + n).slice(-2); }

  // ── 日付（UTC 計算で DST の影響を受けない。'yyyy-mm-dd' だけ扱う）──────────────
  function fcAddDays_(iso, n) {
    var p = String(iso).split('-');
    var dt = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]));
    dt.setUTCDate(dt.getUTCDate() + Number(n));
    return dt.getUTCFullYear() + '-' + pad2_(dt.getUTCMonth() + 1) + '-' + pad2_(dt.getUTCDate());
  }
  function fcTodayIso_() {
    var j = new Date(Date.now() + 9 * 60 * 60 * 1000); // JST
    return j.getUTCFullYear() + '-' + pad2_(j.getUTCMonth() + 1) + '-' + pad2_(j.getUTCDate());
  }
  // 'yyyy-mm-dd' → '曜'（JST。日付のみはローカル生成で曜日が正しく出る）。
  function weekdayOf_(iso) {
    var p = String(iso).split('-');
    if (p.length !== 3) return '';
    var d = new Date(+p[0], +p[1] - 1, +p[2]);
    return isNaN(d.getTime()) ? '' : WEEK[d.getDay()];
  }
  function fmtDateLabel_(iso) {
    var w = weekdayOf_(iso);
    return w ? (iso + '(' + w + ')') : String(iso);
  }
  function fmtHours_(h) {
    var n = Number(h);
    if (!isFinite(n) || n <= 0) return '0h';
    return (Math.round(n * 10) / 10) + 'h';
  }

  // ── 7日ずつの呼び出し計画。30日なら 7・7・7・7・2。純関数。──────────────────
  function planWeeks_(startIso, totalDays, chunk) {
    totalDays = totalDays || TOTAL_DAYS; chunk = chunk || CHUNK;
    var weeks = [], off = 0;
    while (off < totalDays) {
      var d = Math.min(chunk, totalDays - off);
      weeks.push({ start: fcAddDays_(startIso, off), days: d });
      off += d;
    }
    return weeks;
  }

  // ── API リクエストの組み立て（idToken は毎回。URL は含めない）。純関数。────────────
  function buildRequest_(startIso, days, idToken) {
    return { action: 'getForecast', startDate: startIso, days: days, idToken: idToken };
  }

  // ── 判定（short/ok/loose）の見た目。純関数。────────────────────────────────
  function statusMeta_(status) {
    switch (status) {
      case 'short': return { key: 'short', label: '人手が不足ぎみ', cls: 'fc-short' };
      case 'loose': return { key: 'loose', label: '余裕あり', cls: 'fc-loose' };
      case 'ok':    return { key: 'ok', label: 'ちょうど良い', cls: 'fc-ok' };
      default:      return { key: 'none', label: '—', cls: 'fc-none' };
    }
  }

  // その日の「一番遅い人の終わる時間」。純関数。
  function latestFinish_(day) {
    if (!day || !day.perStaff) return 0;
    var mx = 0;
    Object.keys(day.perStaff).forEach(function (name) {
      var f = day.perStaff[name] && day.perStaff[name].finishHours;
      if (typeof f === 'number' && f > mx) mx = f;
    });
    return mx;
  }

  // ── 週ごとの応答を日付→日 の辞書にまとめる。純関数。──────────────────────────
  function mergeWeeks_(parts) {
    var dayByDate = {}, failed = [], authError = false, truncated = false, note = '', assumptions = null;
    (parts || []).forEach(function (p) {
      var res = p && p.res;
      if (!res || res.ok !== true) {
        if (res && res.error === 'unauthorized') authError = true;
        failed.push({ start: p.week.start, days: p.week.days, error: (res && (res.error || res.reason)) || (p && p.error) || 'error' });
        return;
      }
      if (res.truncated) truncated = true;
      if (!note && res.note) note = res.note;
      if (!assumptions && res.assumptions) assumptions = res.assumptions;
      (res.byDate || []).forEach(function (d) { if (d && d.date) dayByDate[d.date] = d; });
    });
    return { dayByDate: dayByDate, failed: failed, authError: authError, truncated: truncated, note: note, assumptions: assumptions };
  }

  // 全週を読む（失敗した週は failed に残す。1週だけの再試行は loadWeek_）。
  function loadForecast_(api, startIso, opts) {
    opts = opts || {};
    var weeks = planWeeks_(startIso, opts.totalDays || TOTAL_DAYS, opts.chunk || CHUNK);
    return Promise.all(weeks.map(function (w) { return loadWeek_(api, w); }))
      .then(function (parts) { return mergeWeeks_(parts); });
  }
  function loadWeek_(api, week) {
    return api.getForecast(week.start, week.days)
      .then(function (res) { return { week: week, res: res }; })
      .catch(function (e) { return { week: week, res: null, error: (e && e.message) || 'error' }; });
  }

  // ── 一覧（表）の行モデル。純関数。────────────────────────────────────────────
  function buildTableRows_(dayByDate, orderedDates) {
    return (orderedDates || []).map(function (date) {
      var day = dayByDate[date];
      if (!day) return { date: date, missing: true };
      return {
        date: date,
        count: day.count || 0,
        totalStandardHours: day.totalStandardHours || 0,
        workingCleaners: day.workingCleaners || 0,
        latestFinish: latestFinish_(day),
        sameDayInCount: day.sameDayInCount || 0,
        driversHint: day.driversHint || 0,
        carShortage: !!day.carShortage,
        status: day.status || 'none'
      };
    });
  }

  // ── 詳細（日をタップ）：人ごとの見込み件数と終わる時間。終わる時間の遅い順。純関数。──
  function buildDetailRows_(day) {
    if (!day || !day.perStaff) return [];
    return Object.keys(day.perStaff).map(function (name) {
      var p = day.perStaff[name] || {};
      return { name: name, jobs: p.jobs || 0, finishHours: (typeof p.finishHours === 'number') ? p.finishHours : 0 };
    }).sort(function (a, b) {
      if (b.finishHours !== a.finishHours) return b.finishHours - a.finishHours;
      return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0);
    });
  }

  // ── カレンダー（月表示）用：窓がかかる月の一覧。純関数。────────────────────────
  function coveredMonths_(startIso, totalDays) {
    var seen = {}, out = [];
    for (var i = 0; i < totalDays; i++) {
      var iso = fcAddDays_(startIso, i);
      var ym = iso.slice(0, 7);
      if (!seen[ym]) { seen[ym] = true; out.push({ year: +iso.slice(0, 4), month: +iso.slice(5, 7) }); }
    }
    return out;
  }
  // 月のグリッド（日曜始まり）。各セルは 'yyyy-mm-dd'（当月）または null（前後の余白）。純関数。
  function monthGrid_(year, month) {
    var first = new Date(year, month - 1, 1);
    var startPad = first.getDay();                 // 0=日
    var daysInMonth = new Date(year, month, 0).getDate();
    var cells = [];
    for (var p = 0; p < startPad; p++) cells.push(null);
    for (var d = 1; d <= daysInMonth; d++) cells.push(year + '-' + pad2_(month) + '-' + pad2_(d));
    while (cells.length % 7 !== 0) cells.push(null);
    var weeks = [];
    for (var i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
    return weeks;
  }

  // 画面の上に必ず出す注記（計画 §4）。
  function bannerLines_() {
    return [
      '現時点の予約ベースの見込みです。先の日ほど件数は少なめに出ます（直近2週間は精度が高い）。',
      '担当は仮の割り振りで、確定ではありません。',
      'ドライバー台数は目安です。'
    ];
  }

  // ═══ API 層（fetch 注入でテスト可能。idToken 毎回・text/plain POST・?api=1）═══════
  function makeApi_(cfg) {
    cfg = cfg || {};
    var useMock = !!cfg.useMock;
    var mock = cfg.mock || null;
    return {
      isMock: function () { return useMock; },
      getForecast: function (startIso, days) {
        if (useMock && mock) return Promise.resolve(mock.getForecast(startIso, days));
        var body = buildRequest_(startIso, days, cfg.getIdToken ? cfg.getIdToken() : null);
        var fetchFn = cfg.fetchFn || (typeof fetch !== 'undefined' ? fetch : null);
        if (!fetchFn) return Promise.reject(new Error('no fetch'));
        return fetchFn(cfg.apiUrl + '?api=1', {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify(body)
        }).then(function (r) {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return r.json();
        });
      }
    };
  }

  // ═══ モック（本番 API と同じ形。架空の仮名 A/B/C のみ。GAS 未反映でも画面が動く）═══
  function makeMock_(todayIso) {
    var CLEANERS = ['A', 'B', 'C', 'D', 'E'];
    function dayModel_(iso, offset) {
      // 先の日ほど件数を少なめに（現時点の予約ベースの雰囲気を再現）。
      var base = Math.max(0, 16 - Math.floor(offset / 3));
      var count = (offset % 7 === 6) ? 0 : base;                 // 週1日は予約なしの例
      var workers = count === 0 ? 0 : Math.min(5, Math.max(1, Math.ceil(count / 4)));
      var perStaff = {};
      for (var i = 0; i < workers; i++) {
        var nm = CLEANERS[i % CLEANERS.length];
        var jobs = Math.ceil(count / workers);
        var finish = Math.round((jobs * 1.3 + 0.5) * 10) / 10;
        perStaff[nm] = { jobs: jobs, workHours: Math.round(jobs * 1.1 * 10) / 10, travelHours: 0.5, finishHours: finish };
      }
      var maxFinish = 0; Object.keys(perStaff).forEach(function (k) { if (perStaff[k].finishHours > maxFinish) maxFinish = perStaff[k].finishHours; });
      var status = count === 0 ? 'loose' : (maxFinish > 9 ? 'short' : (maxFinish < 4.5 ? 'loose' : 'ok'));
      var drivers = Math.ceil(workers / 2);
      return {
        date: iso, count: count,
        totalStandardHours: Math.round(count * 2.5 * 10) / 10,
        totalWeightedHours: Math.round(count * 2.3 * 10) / 10,
        estTotalHours: Math.round(count * 2.6 * 10) / 10,
        perStaff: perStaff,
        sameDayInCount: count === 0 ? 0 : (offset % 4 === 0 ? 2 : 1),
        sameDayInWindow: '10-16',
        attendees: CLEANERS.slice(0, 5),
        workingCleaners: workers,
        driversHint: drivers, carShortage: drivers > 4,
        status: status
      };
    }
    return {
      getForecast: function (startIso, days) {
        var byDate = [], dates = [];
        for (var i = 0; i < days; i++) {
          var iso = fcAddDays_(startIso, i);
          var offset = Math.round((Date.parse(iso + 'T00:00:00Z') - Date.parse(todayIso + 'T00:00:00Z')) / 86400000);
          dates.push(iso); byDate.push(dayModel_(iso, offset));
        }
        return {
          ok: true, start: startIso, days: days, dates: dates, truncated: false,
          note: '現時点の予約ベース（モック）。',
          assumptions: { engine: 'v3', liveEngine: 'v3', speedFactorSource: 'default',
            travel: { speedKmh: 18, overheadMin: 10, defaultHopMin: 20 }, workHoursCap: 9, carsAvailable: 4, seatsPerCar: 2 },
          byDate: byDate
        };
      }
    };
  }

  // ═══ 描画（注入された document で動く。純関数は上で済ませ、ここは DOM 組み立てだけ）═══
  function el_(doc, tag, opts, kids) {
    var e = doc.createElement(tag);
    opts = opts || {};
    if (opts.cls) e.className = opts.cls;
    if (opts.text != null) e.textContent = String(opts.text);
    if (opts.attrs) Object.keys(opts.attrs).forEach(function (k) { e.setAttribute(k, opts.attrs[k]); });
    if (opts.onClick && e.addEventListener) e.addEventListener('click', opts.onClick);
    (kids || []).forEach(function (k) { if (k) e.appendChild(k); });
    return e;
  }

  function renderBanner_(doc) {
    var box = el_(doc, 'div', { cls: 'fc-banner', attrs: { role: 'note' } });
    bannerLines_().forEach(function (line) { box.appendChild(el_(doc, 'p', { text: '※ ' + line })); });
    return box;
  }

  function renderTable_(doc, dayByDate, orderedDates, onPickDate) {
    var rows = buildTableRows_(dayByDate, orderedDates);
    var table = el_(doc, 'table', { cls: 'fc-table' });
    var head = el_(doc, 'tr', {});
    ['日付', '件数', '標準時間計', '出勤', '最も遅い終了', '同日イン', '車目安', '判定'].forEach(function (h) {
      head.appendChild(el_(doc, 'th', { text: h }));
    });
    table.appendChild(head);
    rows.forEach(function (r) {
      if (r.missing) {
        var trM = el_(doc, 'tr', { cls: 'fc-row-missing' });
        trM.appendChild(el_(doc, 'td', { text: fmtDateLabel_(r.date) }));
        trM.appendChild(el_(doc, 'td', { attrs: { colspan: '7' }, text: '（この週はまだ読めていません）' }));
        table.appendChild(trM);
        return;
      }
      var meta = statusMeta_(r.status);
      var tr = el_(doc, 'tr', { cls: 'fc-row ' + meta.cls, attrs: { 'data-date': r.date, tabindex: '0' },
        onClick: function () { if (onPickDate) onPickDate(r.date); } });
      tr.appendChild(el_(doc, 'td', { text: fmtDateLabel_(r.date) }));
      tr.appendChild(el_(doc, 'td', { text: r.count }));
      tr.appendChild(el_(doc, 'td', { text: fmtHours_(r.totalStandardHours) }));
      tr.appendChild(el_(doc, 'td', { text: r.workingCleaners }));
      tr.appendChild(el_(doc, 'td', { text: fmtHours_(r.latestFinish) }));
      tr.appendChild(el_(doc, 'td', { text: r.sameDayInCount }));
      var carText = r.driversHint + '台' + (r.carShortage ? ' ⚠車不足' : '');
      tr.appendChild(el_(doc, 'td', { cls: r.carShortage ? 'fc-car-short' : '', text: carText }));
      tr.appendChild(el_(doc, 'td', { cls: meta.cls, text: meta.label }));
      table.appendChild(tr);
    });
    return table;
  }

  function renderCalendar_(doc, startIso, dayByDate, onPickDate) {
    var wrap = el_(doc, 'div', { cls: 'fc-cal' });
    coveredMonths_(startIso, TOTAL_DAYS).forEach(function (m) {
      wrap.appendChild(el_(doc, 'h3', { cls: 'fc-cal-title', text: m.year + '年' + m.month + '月' }));
      var grid = el_(doc, 'table', { cls: 'fc-cal-grid' });
      var head = el_(doc, 'tr', {});
      WEEK.forEach(function (w) { head.appendChild(el_(doc, 'th', { text: w })); });
      grid.appendChild(head);
      monthGrid_(m.year, m.month).forEach(function (week) {
        var tr = el_(doc, 'tr', {});
        week.forEach(function (date) {
          if (!date) { tr.appendChild(el_(doc, 'td', { cls: 'fc-cell fc-empty' })); return; }
          var day = dayByDate[date];
          var dayNum = +date.slice(8, 10);
          if (!day) { tr.appendChild(el_(doc, 'td', { cls: 'fc-cell fc-cell-nodata', text: String(dayNum) })); return; }
          var meta = statusMeta_(day.status);
          var cell = el_(doc, 'td', { cls: 'fc-cell ' + meta.cls, attrs: { 'data-date': date, tabindex: '0' },
            onClick: function () { if (onPickDate) onPickDate(date); } });
          cell.appendChild(el_(doc, 'div', { cls: 'fc-cell-day', text: String(dayNum) }));
          cell.appendChild(el_(doc, 'div', { cls: 'fc-cell-count', text: day.count + '件' }));
          cell.appendChild(el_(doc, 'div', { cls: 'fc-cell-hours', text: fmtHours_(day.totalStandardHours) }));
          if (day.carShortage) cell.appendChild(el_(doc, 'div', { cls: 'fc-cell-car', text: '⚠車不足' }));
          tr.appendChild(cell);
        });
        grid.appendChild(tr);
      });
      wrap.appendChild(grid);
    });
    return wrap;
  }

  function renderDetail_(doc, date, day) {
    var box = el_(doc, 'div', { cls: 'fc-detail' });
    box.appendChild(el_(doc, 'h3', { text: fmtDateLabel_(date) + ' の見込み' }));
    if (!day) { box.appendChild(el_(doc, 'p', { text: 'この日のデータはまだ読めていません。' })); return box; }
    box.appendChild(el_(doc, 'p', {
      text: '件数 ' + (day.count || 0) + '件／標準時間計 ' + fmtHours_(day.totalStandardHours) +
        '／同日イン ' + (day.sameDayInCount || 0) + '件／車の目安 ' + (day.driversHint || 0) + '台' + (day.carShortage ? '（⚠不足）' : '')
    }));
    var rows = buildDetailRows_(day);
    if (!rows.length) { box.appendChild(el_(doc, 'p', { text: 'この日は仮の担当がありません。' })); return box; }
    var table = el_(doc, 'table', { cls: 'fc-detail-table' });
    var head = el_(doc, 'tr', {});
    ['担当（仮）', '見込み件数', '終わる時間'].forEach(function (h) { head.appendChild(el_(doc, 'th', { text: h })); });
    table.appendChild(head);
    rows.forEach(function (r) {
      var tr = el_(doc, 'tr', {});
      tr.appendChild(el_(doc, 'td', { text: r.name }));
      tr.appendChild(el_(doc, 'td', { text: r.jobs + '件' }));
      tr.appendChild(el_(doc, 'td', { text: fmtHours_(r.finishHours) }));
      table.appendChild(tr);
    });
    box.appendChild(table);
    return box;
  }

  // ═══ 画面の組み立て（mount）═══════════════════════════════════════════════
  // opts: { container, api, todayIso, doc, onUnauthorized }
  function mount(opts) {
    opts = opts || {};
    var doc = opts.doc || (typeof document !== 'undefined' ? document : null);
    var container = opts.container;
    var api = opts.api;
    var todayIso = opts.todayIso || fcTodayIso_();
    if (!doc || !container) return null;

    var state = { view: 'calendar', dayByDate: {}, failed: [], authError: false, picked: null, note: '' };
    var orderedDates = [];
    for (var i = 0; i < TOTAL_DAYS; i++) orderedDates.push(fcAddDays_(todayIso, i));

    function clear_(node) { while (node.firstChild) node.removeChild(node.firstChild); }

    function render_() {
      clear_(container);
      container.appendChild(renderBanner_(doc));

      if (state.authError) {
        container.appendChild(el_(doc, 'div', { cls: 'fc-auth-error',
          text: 'この画面は管理者・オペレーターのみ利用できます。権限のあるアカウントで開き直してください。' }));
        return;
      }

      // 表示の切り替え（カレンダー／一覧）。
      var toggle = el_(doc, 'div', { cls: 'fc-toggle' });
      toggle.appendChild(el_(doc, 'button', { cls: state.view === 'calendar' ? 'fc-tab fc-tab-on' : 'fc-tab',
        attrs: { type: 'button' }, text: 'カレンダー', onClick: function () { state.view = 'calendar'; render_(); } }));
      toggle.appendChild(el_(doc, 'button', { cls: state.view === 'table' ? 'fc-tab fc-tab-on' : 'fc-tab',
        attrs: { type: 'button' }, text: '日ごとの一覧', onClick: function () { state.view = 'table'; render_(); } }));
      container.appendChild(toggle);

      if (state.loading) container.appendChild(el_(doc, 'div', { cls: 'fc-loading', text: '読み込み中…' }));

      // 失敗した週の再試行。
      if (state.failed && state.failed.length) {
        var fbox = el_(doc, 'div', { cls: 'fc-failed' });
        fbox.appendChild(el_(doc, 'span', { text: '読めなかった週があります：' }));
        state.failed.forEach(function (w) {
          fbox.appendChild(el_(doc, 'button', { cls: 'fc-retry', attrs: { type: 'button' },
            text: w.start + ' から再試行', onClick: function () { retryWeek_(w); } }));
        });
        container.appendChild(fbox);
      }

      if (state.view === 'calendar') {
        container.appendChild(renderCalendar_(doc, todayIso, state.dayByDate, pickDate_));
      } else {
        container.appendChild(renderTable_(doc, state.dayByDate, orderedDates, pickDate_));
      }

      if (state.picked) {
        container.appendChild(renderDetail_(doc, state.picked, state.dayByDate[state.picked]));
      }
    }

    function pickDate_(date) { state.picked = date; render_(); }

    function retryWeek_(week) {
      state.loading = true; render_();
      loadWeek_(api, { start: week.start, days: week.days }).then(function (part) {
        var merged = mergeWeeks_([part]);
        if (merged.authError) state.authError = true;
        Object.keys(merged.dayByDate).forEach(function (d) { state.dayByDate[d] = merged.dayByDate[d]; });
        // この週を failed から外し、まだ失敗なら戻す。
        state.failed = state.failed.filter(function (f) { return f.start !== week.start; });
        merged.failed.forEach(function (f) { state.failed.push(f); });
        state.loading = false; render_();
      });
    }

    function loadAll_() {
      state.loading = true; render_();
      return loadForecast_(api, todayIso, { totalDays: TOTAL_DAYS, chunk: CHUNK }).then(function (merged) {
        state.dayByDate = merged.dayByDate;
        state.failed = merged.failed;
        state.authError = merged.authError;
        state.note = merged.note;
        state.loading = false;
        if (merged.authError && opts.onUnauthorized) opts.onUnauthorized();
        render_();
        return merged;
      });
    }

    render_();
    var p = loadAll_();
    return { reload: loadAll_, getState: function () { return state; }, _loaded: p };
  }

  return {
    // 純関数
    fcAddDays_: fcAddDays_, planWeeks_: planWeeks_, buildRequest_: buildRequest_,
    statusMeta_: statusMeta_, latestFinish_: latestFinish_, mergeWeeks_: mergeWeeks_,
    buildTableRows_: buildTableRows_, buildDetailRows_: buildDetailRows_,
    coveredMonths_: coveredMonths_, monthGrid_: monthGrid_, bannerLines_: bannerLines_,
    fmtDateLabel_: fmtDateLabel_, fmtHours_: fmtHours_, weekdayOf_: weekdayOf_,
    // API / 読み込み / モック
    makeApi_: makeApi_, makeMock_: makeMock_, loadForecast_: loadForecast_, loadWeek_: loadWeek_,
    // 描画 / 画面
    renderTable_: renderTable_, renderCalendar_: renderCalendar_, renderDetail_: renderDetail_,
    renderBanner_: renderBanner_, mount: mount, fcTodayIso_: fcTodayIso_,
    TOTAL_DAYS: TOTAL_DAYS, CHUNK: CHUNK
  };
});
