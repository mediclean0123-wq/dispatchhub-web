// capacity.js — 先の人手の見通しと「休み候補」の表示（読み取り専用）。
//
// 新しい画面だけ足す。既存の forecast.html / forecast.js / board.html / pc-assign.js などは触らない。
// バックエンドは getForecast（段階1）。GAS 側（Capacity.js）が各日に capacity を足して返す。
//   この画面は capacity があればそれを表示し、無ければ同じ式で手元計算する（モック・古い API でも動く）。
//
// 黒木さんの決定（計画 §10）：管理者は数えない／cap=9h／全員運転可（車4台・2人1組だけで判定）／
//   先の日（3週目以降）は係数1.2で控えめに。しきい値は下の定数で後から直せる。
//
// 公開リポジトリのため、実在の担当者名・物件名・社内情報・キー類は入れない。名前は実行時に API から。
// ページ遷移の location 書き換えはしない。日付・整形・カレンダー枠は forecast.js の純関数を使う。
//
// ブラウザでは window.Capacity、Node（テスト）では module.exports として公開する。

(function (root, factory) {
  'use strict';
  var Forecast = (typeof require === 'function') ? require('./forecast.js') : (root.Forecast || null);
  var api = factory(Forecast);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.Capacity = api;
})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : this), function (Forecast) {
  'use strict';

  var TOTAL_DAYS = (Forecast && Forecast.TOTAL_DAYS) || 30;
  var CHUNK = (Forecast && Forecast.CHUNK) || 7;

  // ── しきい値（黒木さんが後から直せる定数。GAS Capacity.js と同じ値）────────────
  var CAP_HOURS = 9;
  var CAP_CONSERVATIVE_FACTOR = 1.2;
  var CAP_FAR_DAY_FROM = 14;
  var CAP_CARS = 4;
  var CAP_SEATS_PER_CAR = 2;
  var CAP_CANDIDATE_MIN_REST = 1;
  function capParams_() {
    return { cap: CAP_HOURS, conservativeFactor: CAP_CONSERVATIVE_FACTOR, farDayFrom: CAP_FAR_DAY_FROM,
      cars: CAP_CARS, seatsPerCar: CAP_SEATS_PER_CAR, candidateMinRest: CAP_CANDIDATE_MIN_REST };
  }

  // 日付ヘルパ（forecast.js を使う。無い環境向けに最小の実装も持つ）。
  function addDays_(iso, n) { return Forecast ? Forecast.fcAddDays_(iso, n) : iso; }
  function fmtDateLabel_(iso) { return Forecast ? Forecast.fmtDateLabel_(iso) : String(iso); }
  function fmtHours_(h) { return Forecast ? Forecast.fmtHours_(h) : (h + 'h'); }
  function daysBetween_(aIso, bIso) {
    var a = Date.parse(aIso + 'T00:00:00Z'), b = Date.parse(bIso + 'T00:00:00Z');
    if (isNaN(a) || isNaN(b)) return 0;
    return Math.round((b - a) / 86400000);
  }

  // ── 休み候補の判定（純関数。GAS Capacity.js の capComputeDay_ と同じ式）──────────
  function capacityOfDay_(day, offset, params) {
    params = params || capParams_();
    var W = Math.max(0, Number(day && day.estTotalHours) || 0);
    var N = Math.max(0, ((day && day.attendees) ? day.attendees.length : 0));
    var conservativeApplied = (Number(offset) || 0) >= params.farDayFrom;
    var Wadj = conservativeApplied ? W * params.conservativeFactor : W;
    var needPeople = (W <= 0) ? 0 : Math.ceil(Wadj / params.cap);
    var shortage = Math.max(0, needPeople - N);
    var canRest = Math.max(0, N - needPeople);
    var workers = Math.min(needPeople, N);
    var driversNeeded = Math.ceil(workers / params.seatsPerCar);
    var carShortage = !!(day && day.carShortage) || (needPeople > params.cars * params.seatsPerCar);
    var status;
    if (shortage > 0 || carShortage) status = 'short';
    else if (canRest >= params.candidateMinRest) status = 'candidate';
    else status = 'full';
    return { status: status, available: N, needPeople: needPeople, canRest: canRest, shortage: shortage,
      driversNeeded: driversNeeded, carShortage: carShortage, conservativeApplied: conservativeApplied, cap: params.cap };
  }
  // API が capacity を付けていればそれを使う。無ければ手元で計算する。
  function dayCapacity_(day, offset) {
    if (day && day.capacity && typeof day.capacity.status === 'string') return day.capacity;
    return capacityOfDay_(day, offset);
  }

  function statusMeta_(status) {
    switch (status) {
      case 'candidate': return { key: 'candidate', label: '休み候補', cls: 'cap-candidate' };
      case 'short':     return { key: 'short', label: '委託・下請けが要る', cls: 'cap-short' };
      case 'full':      return { key: 'full', label: '休み不可', cls: 'cap-full' };
      default:          return { key: 'none', label: '—', cls: 'cap-none' };
    }
  }
  // セルや行に出す短い文（あと◯人／不足◯人／余力なし）。
  function restText_(cap) {
    if (!cap) return '';
    if (cap.status === 'candidate') return 'あと' + cap.canRest + '人休ませられる';
    if (cap.status === 'short') return '不足 ' + cap.shortage + '人';
    return '余力なし';
  }
  // 赤の日の管理者の説明（管理者は数えていないため、別に出す）。
  function adminFillText_(cap) {
    if (!cap || cap.status !== 'short') return '';
    return '管理者が' + cap.shortage + '人入れば回る（それでも足りなければ委託）';
  }

  function bannerLines_() {
    return [
      '現時点の予約ベースの見込みです。先の日ほど件数は少なめに出ます（直近2週間は精度が高い）。',
      '休み候補・不足は目安です。最終判断は現場で。担当は仮の割り振りで、確定ではありません。',
      '管理者は人手に数えていません（ネパスタッフだけで計算）。赤の日に管理者で埋める人数を出します。',
      '先の日は予約が増える余地があるため、人手を少し控えめに見ています。'
    ];
  }

  function buildTableRows_(dayByDate, orderedDates, todayIso) {
    return (orderedDates || []).map(function (date) {
      var day = dayByDate[date];
      if (!day) return { date: date, missing: true };
      var cap = dayCapacity_(day, daysBetween_(todayIso, date));
      return { date: date, count: day.count || 0, available: cap.available, needPeople: cap.needPeople,
        canRest: cap.canRest, driversNeeded: cap.driversNeeded, shortage: cap.shortage, status: cap.status };
    });
  }

  // ── API（fetch 注入でテスト可能。baseDate=today を毎回送る＝先の日の控えめ判定のため）──
  function makeApi_(cfg) {
    cfg = cfg || {};
    var useMock = !!cfg.useMock, mock = cfg.mock || null;
    return {
      isMock: function () { return useMock; },
      getForecast: function (startIso, days, baseDate) {
        if (useMock && mock) return Promise.resolve(mock.getForecast(startIso, days, baseDate));
        var body = { action: 'getForecast', startDate: startIso, days: days, baseDate: baseDate, idToken: cfg.getIdToken ? cfg.getIdToken() : null };
        var fetchFn = cfg.fetchFn || (typeof fetch !== 'undefined' ? fetch : null);
        if (!fetchFn) return Promise.reject(new Error('no fetch'));
        return fetchFn(cfg.apiUrl + '?api=1', {
          method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body)
        }).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
      }
    };
  }
  // モック（GAS 未反映でも動く）。forecast の形の日を返し、capacity は付けない（この画面が手元計算する）。
  function makeMock_(todayIso) {
    var fm = Forecast ? Forecast.makeMock_(todayIso) : null;
    return { getForecast: function (startIso, days) { return fm ? fm.getForecast(startIso, days) : { ok: true, byDate: [] }; } };
  }

  function loadWeek_(api, week, baseDate) {
    return api.getForecast(week.start, week.days, baseDate)
      .then(function (res) { return { week: week, res: res }; })
      .catch(function (e) { return { week: week, res: null, error: (e && e.message) || 'error' }; });
  }
  function loadAll_(api, todayIso, opts) {
    opts = opts || {};
    var weeks = Forecast.planWeeks_(todayIso, opts.totalDays || TOTAL_DAYS, opts.chunk || CHUNK);
    return Promise.all(weeks.map(function (w) { return loadWeek_(api, w, todayIso); })).then(function (parts) {
      var dayByDate = {}, failed = [], authError = false;
      parts.forEach(function (p) {
        var res = p.res;
        if (!res || res.ok !== true) {
          if (res && res.error === 'unauthorized') authError = true;
          failed.push({ start: p.week.start, days: p.week.days, error: (res && (res.error || res.reason)) || p.error || 'error' });
          return;
        }
        (res.byDate || []).forEach(function (d) { if (d && d.date) dayByDate[d.date] = d; });
      });
      return { dayByDate: dayByDate, failed: failed, authError: authError };
    });
  }

  // ── 描画（注入 document）──────────────────────────────────────────────
  function el_(doc, tag, opts, kids) {
    var e = doc.createElement(tag); opts = opts || {};
    if (opts.cls) e.className = opts.cls;
    if (opts.text != null) e.textContent = String(opts.text);
    if (opts.attrs) Object.keys(opts.attrs).forEach(function (k) { e.setAttribute(k, opts.attrs[k]); });
    if (opts.onClick && e.addEventListener) e.addEventListener('click', opts.onClick);
    (kids || []).forEach(function (k) { if (k) e.appendChild(k); });
    return e;
  }
  function renderBanner_(doc) {
    var box = el_(doc, 'div', { cls: 'cap-banner', attrs: { role: 'note' } });
    bannerLines_().forEach(function (line) { box.appendChild(el_(doc, 'p', { text: '※ ' + line })); });
    return box;
  }
  function renderCalendar_(doc, todayIso, dayByDate, onPick) {
    var wrap = el_(doc, 'div', { cls: 'cap-cal' });
    Forecast.coveredMonths_(todayIso, TOTAL_DAYS).forEach(function (m) {
      wrap.appendChild(el_(doc, 'h3', { cls: 'cap-cal-title', text: m.year + '年' + m.month + '月' }));
      var grid = el_(doc, 'table', { cls: 'cap-cal-grid' });
      var head = el_(doc, 'tr', {});
      ['日', '月', '火', '水', '木', '金', '土'].forEach(function (w) { head.appendChild(el_(doc, 'th', { text: w })); });
      grid.appendChild(head);
      Forecast.monthGrid_(m.year, m.month).forEach(function (week) {
        var tr = el_(doc, 'tr', {});
        week.forEach(function (date) {
          if (!date) { tr.appendChild(el_(doc, 'td', { cls: 'cap-cell cap-empty' })); return; }
          var dayNum = +date.slice(8, 10), day = dayByDate[date];
          if (!day) { tr.appendChild(el_(doc, 'td', { cls: 'cap-cell cap-nodata', text: String(dayNum) })); return; }
          var cap = dayCapacity_(day, daysBetween_(todayIso, date)), meta = statusMeta_(cap.status);
          var cell = el_(doc, 'td', { cls: 'cap-cell ' + meta.cls, attrs: { 'data-date': date, tabindex: '0' },
            onClick: function () { if (onPick) onPick(date); } });
          cell.appendChild(el_(doc, 'div', { cls: 'cap-cell-day', text: String(dayNum) }));
          cell.appendChild(el_(doc, 'div', { cls: 'cap-cell-count', text: (day.count || 0) + '件' }));
          cell.appendChild(el_(doc, 'div', { cls: 'cap-cell-rest', text: restText_(cap) }));
          tr.appendChild(cell);
        });
        grid.appendChild(tr);
      });
      wrap.appendChild(grid);
    });
    return wrap;
  }
  function renderTable_(doc, dayByDate, orderedDates, todayIso, onPick) {
    var rows = buildTableRows_(dayByDate, orderedDates, todayIso);
    var table = el_(doc, 'table', { cls: 'cap-table' });
    var head = el_(doc, 'tr', {});
    ['日付', '件数', '出られる', '必要人数', '休ませられる', '車目安', '判定'].forEach(function (h) { head.appendChild(el_(doc, 'th', { text: h })); });
    table.appendChild(head);
    rows.forEach(function (r) {
      if (r.missing) {
        var trM = el_(doc, 'tr', { cls: 'cap-row-missing' });
        trM.appendChild(el_(doc, 'td', { text: fmtDateLabel_(r.date) }));
        trM.appendChild(el_(doc, 'td', { attrs: { colspan: '6' }, text: '（この週はまだ読めていません）' }));
        table.appendChild(trM); return;
      }
      var meta = statusMeta_(r.status);
      var tr = el_(doc, 'tr', { cls: 'cap-row ' + meta.cls, attrs: { 'data-date': r.date, tabindex: '0' }, onClick: function () { if (onPick) onPick(r.date); } });
      tr.appendChild(el_(doc, 'td', { text: fmtDateLabel_(r.date) }));
      tr.appendChild(el_(doc, 'td', { text: r.count }));
      tr.appendChild(el_(doc, 'td', { text: r.available + '人' }));
      tr.appendChild(el_(doc, 'td', { text: r.needPeople + '人' }));
      tr.appendChild(el_(doc, 'td', { text: (r.status === 'short' ? ('不足' + r.shortage) : r.canRest + '人') }));
      tr.appendChild(el_(doc, 'td', { text: r.driversNeeded + '台' }));
      tr.appendChild(el_(doc, 'td', { cls: meta.cls, text: meta.label }));
      table.appendChild(tr);
    });
    return table;
  }
  function renderDetail_(doc, date, day, todayIso) {
    var box = el_(doc, 'div', { cls: 'cap-detail' });
    box.appendChild(el_(doc, 'h3', { text: fmtDateLabel_(date) + ' の人手' }));
    if (!day) { box.appendChild(el_(doc, 'p', { text: 'この日のデータはまだ読めていません。' })); return box; }
    var cap = dayCapacity_(day, daysBetween_(todayIso, date)), meta = statusMeta_(cap.status);
    box.appendChild(el_(doc, 'p', { cls: meta.cls, text: meta.label + '：' + restText_(cap) }));
    box.appendChild(el_(doc, 'p', { text: '件数 ' + (day.count || 0) + '件／必要作業時間の見込み ' + fmtHours_(day.estTotalHours) +
      '／出られるネパスタッフ ' + cap.available + '人／必要 ' + cap.needPeople + '人／車の目安 ' + cap.driversNeeded + '台' }));
    var admin = adminFillText_(cap);
    if (admin) box.appendChild(el_(doc, 'p', { cls: 'cap-admin', text: admin }));
    // 参考：人ごとの仮の担当と終わる時間（forecast と同じ）。
    var ps = day.perStaff || {};
    var names = Object.keys(ps);
    if (names.length) {
      var table = el_(doc, 'table', { cls: 'cap-detail-table' });
      var hr = el_(doc, 'tr', {}); ['担当（仮）', '見込み件数', '終わる時間'].forEach(function (h) { hr.appendChild(el_(doc, 'th', { text: h })); });
      table.appendChild(hr);
      names.sort(function (a, b) { return (ps[b].finishHours || 0) - (ps[a].finishHours || 0); }).forEach(function (n) {
        var tr = el_(doc, 'tr', {});
        tr.appendChild(el_(doc, 'td', { text: n }));
        tr.appendChild(el_(doc, 'td', { text: (ps[n].jobs || 0) + '件' }));
        tr.appendChild(el_(doc, 'td', { text: fmtHours_(ps[n].finishHours) }));
        table.appendChild(tr);
      });
      box.appendChild(table);
    }
    return box;
  }

  // ── 画面の組み立て ─────────────────────────────────────────────────
  function mount(opts) {
    opts = opts || {};
    var doc = opts.doc || (typeof document !== 'undefined' ? document : null);
    var container = opts.container, api = opts.api;
    var todayIso = opts.todayIso || (Forecast ? Forecast.fcTodayIso_() : null);
    if (!doc || !container || !Forecast) return null;

    var state = { view: 'calendar', dayByDate: {}, failed: [], authError: false, picked: null, loading: false };
    var orderedDates = [];
    for (var i = 0; i < TOTAL_DAYS; i++) orderedDates.push(addDays_(todayIso, i));

    function clear_(n) { while (n.firstChild) n.removeChild(n.firstChild); }
    function pick_(date) { state.picked = date; render_(); }

    function render_() {
      clear_(container);
      container.appendChild(renderBanner_(doc));
      if (state.authError) {
        container.appendChild(el_(doc, 'div', { cls: 'cap-auth-error', text: 'この画面は管理者・オペレーターのみ利用できます。権限のあるアカウントで開き直してください。' }));
        return;
      }
      var toggle = el_(doc, 'div', { cls: 'cap-toggle' });
      toggle.appendChild(el_(doc, 'button', { cls: state.view === 'calendar' ? 'cap-tab cap-tab-on' : 'cap-tab', attrs: { type: 'button' }, text: 'カレンダー', onClick: function () { state.view = 'calendar'; render_(); } }));
      toggle.appendChild(el_(doc, 'button', { cls: state.view === 'table' ? 'cap-tab cap-tab-on' : 'cap-tab', attrs: { type: 'button' }, text: '日ごとの一覧', onClick: function () { state.view = 'table'; render_(); } }));
      container.appendChild(toggle);
      if (state.loading) container.appendChild(el_(doc, 'div', { cls: 'cap-loading', text: '読み込み中…' }));
      if (state.failed.length) {
        var fbox = el_(doc, 'div', { cls: 'cap-failed' });
        fbox.appendChild(el_(doc, 'span', { text: '読めなかった週があります：' }));
        state.failed.forEach(function (w) { fbox.appendChild(el_(doc, 'button', { cls: 'cap-retry', attrs: { type: 'button' }, text: w.start + ' から再試行', onClick: function () { retry_(w); } })); });
        container.appendChild(fbox);
      }
      if (state.view === 'calendar') container.appendChild(renderCalendar_(doc, todayIso, state.dayByDate, pick_));
      else container.appendChild(renderTable_(doc, state.dayByDate, orderedDates, todayIso, pick_));
      if (state.picked) container.appendChild(renderDetail_(doc, state.picked, state.dayByDate[state.picked], todayIso));
    }
    function retry_(week) {
      state.loading = true; render_();
      loadWeek_(api, { start: week.start, days: week.days }, todayIso).then(function (part) {
        var res = part.res;
        if (res && res.ok) { (res.byDate || []).forEach(function (d) { if (d && d.date) state.dayByDate[d.date] = d; }); state.failed = state.failed.filter(function (f) { return f.start !== week.start; }); }
        else if (res && res.error === 'unauthorized') state.authError = true;
        state.loading = false; render_();
      });
    }
    function reload_() {
      state.loading = true; render_();
      return loadAll_(api, todayIso, { totalDays: TOTAL_DAYS, chunk: CHUNK }).then(function (m) {
        state.dayByDate = m.dayByDate; state.failed = m.failed; state.authError = m.authError; state.loading = false;
        if (m.authError && opts.onUnauthorized) opts.onUnauthorized();
        render_(); return m;
      });
    }
    render_();
    var p = reload_();
    return { reload: reload_, getState: function () { return state; }, _loaded: p };
  }

  return {
    capParams_: capParams_, capacityOfDay_: capacityOfDay_, dayCapacity_: dayCapacity_,
    statusMeta_: statusMeta_, restText_: restText_, adminFillText_: adminFillText_,
    buildTableRows_: buildTableRows_, bannerLines_: bannerLines_, daysBetween_: daysBetween_,
    makeApi_: makeApi_, makeMock_: makeMock_, loadAll_: loadAll_, loadWeek_: loadWeek_,
    renderCalendar_: renderCalendar_, renderTable_: renderTable_, renderDetail_: renderDetail_, renderBanner_: renderBanner_,
    mount: mount, TOTAL_DAYS: TOTAL_DAYS, CHUNK: CHUNK
  };
});
