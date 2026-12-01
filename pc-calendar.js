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

  // ── Node.js テスト用エクスポート ─────────────────────────────────────────────
  if (typeof module !== 'undefined') {
    module.exports = {
      addMonth_:      addMonth_,
      monthGridDays_: monthGridDays_,
      todayJstYm_:    todayJstYm_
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
    days:    {}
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
      '.cal-modal .unassigned{color:#a8600a;}'
    ].join('\n');
    document.head.appendChild(st);
  }

  function mount(container, callApi) {
    S.panelEl = container;
    S.callApi = callApi;
    S.month = todayJstYm_();
    injectCss_();
    load_();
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
          '<span class="c cal-c-assigned"><span>済</span><span>' + agg.assigned + '</span></span>' +
          (agg.unassigned ? '<span class="c cal-c-unassigned"><span>未</span><span>' + agg.unassigned + '</span></span>' : '') +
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
