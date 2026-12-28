/**
 * PC 管理画面 — 清掃実績タブ（フェーズ1・表示専用）
 * window.PcCleaningResults.mount(container, callApi) で使う。
 *
 * 計画：本体リポジトリ cleaninghub の docs/plans/2026-12-27-cleaning-data.md
 *   （画面名は「清掃実績」。備品タブは移設せずそのまま残す）。
 *
 * データ元：DispatchHub の getCleaningResultsMonth（読むだけ）。
 *   対象月を選ぶと、日ごとに「清掃した案件・稼働した清掃員・その日の備品・追加対応」を並べる。
 *   新しいデータ入力・編集はしない。金額の正は請求画面（清掃代行の金額は日ごとに割らない）。
 *
 * pc-calendar.js（読み取り専用・月ナビ・mount(container, callApi) だけ）を雛形にしている。
 */
(function (global) {
  'use strict';

  // ── 純関数（Node.js テスト用）───────────────────────────────────────────────

  /** 'yyyy-MM' に delta か月を足した 'yyyy-MM' を返す。 */
  function addMonth_(yearMonth, delta) {
    var p = String(yearMonth).split('-');
    var y = Number(p[0]);
    var m = Number(p[1]) - 1 + Number(delta);
    y += Math.floor(m / 12);
    m = ((m % 12) + 12) % 12;
    return y + '-' + (m + 1 < 10 ? '0' : '') + (m + 1);
  }

  /** 今月を 'yyyy-MM'（Asia/Tokyo）で返す。 */
  function todayJstYm_() {
    var d = new Date(Date.now() + 9 * 60 * 60 * 1000);
    return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0');
  }

  /** 今日を 'yyyy-MM-dd'（Asia/Tokyo）で返す。 */
  function todayJstYmd_() {
    var d = new Date(Date.now() + 9 * 60 * 60 * 1000);
    return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0');
  }

  /** 'yyyy-MM-dd' に delta 日を足した 'yyyy-MM-dd' を返す。 */
  function addDay_(ymd, delta) {
    var p = String(ymd).split('-');
    var dt = new Date(Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2]) + Number(delta)));
    return dt.getUTCFullYear() + '-' + String(dt.getUTCMonth() + 1).padStart(2, '0') + '-' + String(dt.getUTCDate()).padStart(2, '0');
  }

  /** 'yyyy-MM-dd' の月（'yyyy-MM'）を返す。 */
  function monthOf_(ymd) { return String(ymd).slice(0, 7); }

  var WD = ['日', '月', '火', '水', '木', '金', '土'];

  /** 'yyyy-MM-dd' を 'M/D(曜)' にする。曜日の添字（0=日..6=土）も返す。 */
  function dayLabel_(ymd) {
    var p = String(ymd).split('-');
    if (p.length < 3) return { text: String(ymd), wdIdx: -1 };
    var y = Number(p[0]), m = Number(p[1]), d = Number(p[2]);
    var wdIdx = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    return { text: m + '/' + d + '(' + WD[wdIdx] + ')', wdIdx: wdIdx };
  }

  /** 金額を「¥1,234」表記にする。null・非数は '—'。 */
  function yen_(n) {
    if (n == null || isNaN(Number(n))) return '—';
    return '¥' + Number(n).toLocaleString('ja-JP');
  }

  /** 案件の状態ラベル（完了報告ベース）。done=true→完了、status があれば その値、無ければ 予定。 */
  function caseStatusLabel_(c) {
    if (c && c.done) return '完了';
    var st = c ? String(c.status || '').trim() : '';
    if (st && st.toUpperCase() !== 'TODO') return st;   // PROBLEM など特殊状態はそのまま
    return '予定';
  }

  /**
   * days 配列から月合計を数え直す（サーバの totals の検算・表示用）。
   * サーバと同じ定義：追加対応・備品は金額あり、清掃は件数のみ（金額は割らない）。
   */
  function recountTotals_(days) {
    var t = { caseCount: 0, doneCount: 0, cleanerCount: 0, supplyCount: 0, supplyAmount: 0, expenseCount: 0, expenseAmount: 0, additionalCount: 0, additionalAmount: 0 };
    var cleaners = {};
    (days || []).forEach(function (d) {
      (d.cases || []).forEach(function (c) { t.caseCount++; if (c.done) t.doneCount++; });
      (d.cleaners || []).forEach(function (c) { cleaners[c.name] = true; });
      (d.supplies || []).forEach(function (s) { t.supplyCount++; if (typeof s.amount === 'number') t.supplyAmount += s.amount; });
      (d.expenses || []).forEach(function (e) { t.expenseCount++; if (typeof e.amount === 'number') t.expenseAmount += e.amount; });
      (d.additional || []).forEach(function (a) { t.additionalCount++; if (typeof a.amount === 'number') t.additionalAmount += a.amount; });
    });
    t.cleanerCount = Object.keys(cleaners).length;
    return t;
  }

  /** 現地立替（経費シート）が読めなかったときの理由を人に見える文へ。 */
  function expenseErrorText_(reason) {
    switch (String(reason || '')) {
      case 'prop_missing':   return '現地立替（経費まとめシート）の ID が未設定です。';
      case 'open_failed':    return '現地立替（経費まとめシート）を開けませんでした。';
      case 'tab_not_found':  return '現地立替（経費まとめシート）の当月タブが見つかりません。';
      case 'header_layout':
      case 'missing_columns':return '現地立替（経費まとめシート）の並びが想定と違います。';
      default:               return '現地立替（経費まとめシート）を読み込めませんでした。';
    }
  }

  // ── Node.js テスト用エクスポート ───────────────────────────────────────────────
  if (typeof module !== 'undefined') {
    module.exports = {
      addMonth_:         addMonth_,
      todayJstYm_:       todayJstYm_,
      todayJstYmd_:      todayJstYmd_,
      addDay_:           addDay_,
      monthOf_:          monthOf_,
      dayLabel_:         dayLabel_,
      yen_:              yen_,
      caseStatusLabel_:  caseStatusLabel_,
      recountTotals_:    recountTotals_,
      expenseErrorText_: expenseErrorText_
    };
    return;
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // 以下はブラウザ専用コード
  // ─────────────────────────────────────────────────────────────────────────────

  // 1日を選んで、その日に起きたことを見る（月ぶんを1回読み、同じ月の日切替は読み直さない）。
  var S = { panelEl: null, callApi: null, day: todayJstYmd_(), month: null, data: null, loading: false };

  // 表示専用の注記（金額の正は請求画面・清掃は日割りしない・備品は立替＝請求書本体の外）。
  var NOTE = '表示専用。金額の正は請求画面です。備品は立替ぶん（請求書本体の合計の外）です。';

  /** 行配列の金額合計（数値のみ）。 */
  function sumAmt_(rows) {
    var t = 0;
    (rows || []).forEach(function (r) { if (typeof r.amount === 'number') t += r.amount; });
    return t;
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function injectCss_() {
    if (document.getElementById('pc-cr-css')) return;
    var st = document.createElement('style');
    st.id = 'pc-cr-css';
    st.textContent = [
      '.cr-head{display:flex;align-items:center;gap:0.75rem;margin-bottom:0.6rem;flex-wrap:wrap;}',
      '.cr-title{font-size:1.1rem;font-weight:bold;color:var(--accent-dark);min-width:7rem;text-align:center;}',
      '.cr-nav{padding:0.3rem 0.7rem;border:1px solid var(--accent);border-radius:6px;background:var(--card);color:var(--accent);cursor:pointer;}',
      '.cr-note{font-size:0.78rem;color:var(--muted);margin:0 0 0.6rem;}',
      '.cr-summary{display:flex;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.8rem;}',
      '.cr-sum{border:1px solid var(--border);border-radius:8px;background:var(--th-bg);padding:0.35rem 0.6rem;font-size:0.82rem;min-width:6rem;}',
      '.cr-sum b{display:block;font-size:1.05rem;color:var(--accent-dark);}',
      '.cr-day{border:1px solid var(--border);border-radius:10px;margin-bottom:0.7rem;overflow:hidden;}',
      '.cr-day-hd{background:var(--th-bg);padding:0.4rem 0.7rem;font-weight:bold;color:var(--fg);display:flex;gap:0.8rem;align-items:baseline;flex-wrap:wrap;}',
      '.cr-day-hd .sun{color:#c0392b;} .cr-day-hd .sat{color:#2470b8;}',
      '.cr-day-hd .mini{font-weight:normal;font-size:0.78rem;color:var(--muted);}',
      '.cr-day-bd{padding:0.5rem 0.7rem;}',
      '.cr-block{margin-bottom:0.6rem;}',
      '.cr-block:last-child{margin-bottom:0;}',
      '.cr-block h4{font-size:0.85rem;margin:0 0 0.3rem;color:var(--accent-dark);}',
      '.cr-tbl{border-collapse:collapse;width:100%;font-size:0.85rem;}',
      '.cr-tbl th,.cr-tbl td{border:1px solid var(--border);padding:0.25rem 0.5rem;text-align:left;}',
      '.cr-tbl th{background:var(--th-bg);}',
      '.cr-tbl td.num{text-align:right;white-space:nowrap;}',
      '.cr-tbl tr.done td{background:#f1faf3;}',
      '.cr-badge{display:inline-block;font-size:0.72rem;border-radius:10px;padding:0.05rem 0.5rem;}',
      '.cr-badge.done{background:#e4f5e9;color:#1d7a3e;}',
      '.cr-badge.plan{background:#eef2f7;color:#5a6b80;}',
      '.cr-chips{display:flex;gap:0.35rem;flex-wrap:wrap;}',
      '.cr-chip{display:inline-flex;align-items:center;gap:0.3rem;border:1px solid var(--border);border-radius:14px;padding:0.1rem 0.6rem;font-size:0.82rem;background:var(--card);}',
      '.cr-chip.worked{border-color:#1d7a3e;}',
      '.cr-chip .n{color:var(--muted);font-size:0.74rem;}',
      '.cr-empty{color:var(--muted);padding:0.8rem 0;}',
      '.cr-warn{color:#a8600a;font-size:0.78rem;margin:0 0 0.6rem;}',
      '.cr-date{padding:0.3rem 0.4rem;border:1px solid var(--border);border-radius:6px;font-size:0.95rem;}',
      '.cr-mtotal{font-size:0.8rem;color:var(--muted);margin:0 0 0.6rem;padding:0.3rem 0.5rem;background:var(--th-bg);border-radius:6px;}',
      '.cr-mtotal b{color:var(--accent-dark);}',
      '.cr-sub{font-weight:normal;font-size:0.78rem;color:var(--muted);margin-left:0.4rem;}',
      '.cr-tbl td.total,.cr-tbl td.num.total{font-weight:bold;background:var(--th-bg);}'
    ].join('\n');
    document.head.appendChild(st);
  }

  function mount(container, callApi) {
    S.panelEl = container;
    S.callApi = callApi;
    S.day = todayJstYmd_();
    S.month = null;
    S.data = null;
    injectCss_();
    goToDay_(S.day);
  }

  /** 日を選ぶ。未来は今日に丸める。読み込み済みの月なら読み直さない。 */
  function goToDay_(d) {
    var today = todayJstYmd_();
    if (String(d) > today) d = today;         // 未来の日は選べない
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d))) d = today;
    S.day = d;
    if (S.data && S.month === monthOf_(d)) { render_(); return; }   // 同じ月は読み直さない
    loadMonth_(monthOf_(d));
  }

  function loadMonth_(ym) {
    S.loading = true;
    renderFrame_('<div class="cr-empty">読み込み中…</div>');
    S.callApi({ action: 'getCleaningResultsMonth', yearMonth: ym }).then(function (res) {
      S.loading = false;
      res = res || {};
      if (!res.ok) { S.data = null; renderFrame_('<div class="cr-empty">読み込みに失敗しました。再読み込みしてください。</div>'); return; }
      if (res.updating) { S.data = null; renderFrame_('<div class="cr-empty">スケジュール更新中です。少し待って「再読み込み」を押してください。</div>'); return; }
      S.data = res;
      S.month = res.yearMonth || ym;
      render_();
    }).catch(function () {
      S.loading = false; S.data = null;
      renderFrame_('<div class="cr-empty">読み込みに失敗しました。再読み込みしてください。</div>');
    });
  }

  function renderFrame_(inner) {
    var L = dayLabel_(S.day);
    var html = '';
    html += '<div class="cr-head">';
    html += '<button class="cr-nav" data-nav="-1">◀ 前日</button>';
    html += '<input type="date" id="cr-date" class="cr-date" value="' + esc(S.day) + '" max="' + esc(todayJstYmd_()) + '">';
    html += '<button class="cr-nav" data-nav="1">翌日 ▶</button>';
    html += '<span class="cr-title">' + esc(L.text) + '</span>';
    html += '<button class="cr-nav" data-nav="0">再読み込み</button>';
    html += '</div>';
    html += '<div class="cr-note">' + esc(NOTE) + '</div>';
    html += '<div id="cr-body">' + inner + '</div>';
    if (S.panelEl) S.panelEl.innerHTML = html;
    bindNav_();
  }

  function bindNav_() {
    S.panelEl.querySelectorAll('.cr-nav').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var delta = Number(btn.getAttribute('data-nav'));
        if (delta === 0) { S.data = null; loadMonth_(monthOf_(S.day)); return; }   // 再読み込み
        goToDay_(addDay_(S.day, delta));
      });
    });
    var inp = S.panelEl.querySelector('#cr-date');
    if (inp) inp.addEventListener('change', function () { if (inp.value) goToDay_(inp.value); });
  }

  /** 月合計の1行サマリ（上に小さく残す）。 */
  function monthTotalLine_(res) {
    var t = res.totals || recountTotals_(res.days || []);
    var p = String(res.yearMonth || S.month || '').split('-');
    var label = p.length >= 2 ? (p[0] + '年' + Number(p[1]) + '月' + 'の合計') : '月合計';
    return '<div class="cr-mtotal">' + esc(label) + '：' +
      '清掃 <b>' + (t.caseCount || 0) + '</b>件（完了 ' + (t.doneCount || 0) + '）・' +
      '清掃員 <b>' + (t.cleanerCount || 0) + '</b>人・' +
      'システム備品 <b>' + yen_(t.supplyAmount) + '</b>・' +
      '現地立替 <b>' + yen_(t.expenseAmount) + '</b>・' +
      '追加対応 <b>' + yen_(t.additionalAmount) + '</b></div>';
  }

  function render_() {
    if (!S.data) return;
    var res = S.data;
    var day = (res.days || []).filter(function (d) { return d.date === S.day; })[0] || null;
    var h = '';

    h += monthTotalLine_(res);

    if (res.billingMonth && res.billingMonth !== (res.yearMonth || S.month)) {
      h += '<div class="cr-warn">備品・追加対応は請求対象月（' + esc(res.billingMonth) + '）のデータです。選んだ月とは異なるため、表示されないことがあります。</div>';
    }
    if (res.expenseError) {
      h += '<div class="cr-warn">' + esc(expenseErrorText_(res.expenseError)) + '（ほかの表示は続けています）</div>';
    }

    h += renderCases_(day);
    h += renderSupplies_(day, res.expenseError);
    if (day && (day.additional || []).length) h += renderAdditional_(day);

    renderFrame_(h);
  }

  // 清掃した案件（物件名は部屋番号まで＝サーバの propertyName そのまま・担当・件数・清掃員の人数）。
  function renderCases_(day) {
    var cases = (day && day.cases) || [];
    var cleaners = (day && day.cleaners) || [];
    var head = '<h4>清掃した案件<span class="cr-sub">' + cases.length + ' 件・清掃員 ' + cleaners.length + ' 人</span></h4>';
    if (!cases.length) return '<div class="cr-block">' + head + '<div class="cr-empty">この日の清掃案件はありません。</div></div>';
    var h = '<div class="cr-block">' + head + '<table class="cr-tbl"><thead><tr>' +
      '<th>物件名</th><th>担当</th><th>エリア</th><th>状態</th></tr></thead><tbody>';
    cases.forEach(function (c) {
      var badge = c.done ? '<span class="cr-badge done">完了</span>'
                         : '<span class="cr-badge plan">' + esc(caseStatusLabel_(c)) + '</span>';
      h += '<tr class="' + (c.done ? 'done' : '') + '">' +
        '<td>' + esc(c.propertyName) + '</td>' +
        '<td>' + esc(c.staff || '未割当') + '</td>' +
        '<td>' + esc(c.area || '') + '</td>' +
        '<td>' + badge + '</td></tr>';
    });
    h += '</tbody></table></div>';
    return h;
  }

  // 備品：現地立替とシステム備品を区別して表示し、合計額も出す。
  function renderSupplies_(day, expenseError) {
    var supplies = (day && day.supplies) || [];
    var expenses = (day && day.expenses) || [];
    var sTotal = sumAmt_(supplies), eTotal = sumAmt_(expenses);
    var h = '<div class="cr-block"><h4>備品<span class="cr-sub">システム備品 ' + yen_(sTotal) + '・現地立替 ' + yen_(eTotal) + '</span></h4>';

    // 現地立替（経費まとめシート）を先に（主役）
    h += '<div class="cr-block"><h4>現地立替（経費まとめシート）</h4>';
    if (expenseError) {
      h += '<div class="cr-warn">' + esc(expenseErrorText_(expenseError)) + '</div>';
    } else if (!expenses.length) {
      h += '<div class="cr-empty">現地立替はありません。</div>';
    } else {
      h += '<table class="cr-tbl"><thead><tr><th>物件名</th><th>品目</th><th>カテゴリー</th><th>金額</th></tr></thead><tbody>';
      expenses.forEach(function (e) {
        h += '<tr><td>' + esc(e.propName) + '</td><td>' + esc(e.item) + '</td><td>' + esc(e.category) + '</td>' +
          '<td class="num">' + esc(yen_(e.amount)) + '</td></tr>';
      });
      h += '<tr><td class="total" colspan="3">合計</td><td class="num total">' + esc(yen_(eTotal)) + '</td></tr>';
      h += '</tbody></table>';
    }
    h += '</div>';

    // システム備品（SupplyRequest）
    h += '<div class="cr-block"><h4>システム備品（SupplyRequest）</h4>';
    if (!supplies.length) {
      h += '<div class="cr-empty">システム備品はありません。</div>';
    } else {
      h += '<table class="cr-tbl"><thead><tr><th>物件名</th><th>品目</th><th>数量</th><th>金額</th></tr></thead><tbody>';
      supplies.forEach(function (s) {
        h += '<tr><td>' + esc(s.propName) + '</td><td>' + esc(s.item) + '</td>' +
          '<td class="num">' + (s.qty != null ? esc(s.qty) : '—') + '</td>' +
          '<td class="num">' + esc(yen_(s.amount)) + '</td></tr>';
      });
      h += '<tr><td class="total" colspan="3">合計</td><td class="num total">' + esc(yen_(sTotal)) + '</td></tr>';
      h += '</tbody></table>';
    }
    h += '</div>';

    h += '</div>';
    return h;
  }

  // 追加対応はその日にあるときだけ下に出す。
  function renderAdditional_(day) {
    var additional = (day && day.additional) || [];
    var h = '<div class="cr-block"><h4>追加対応</h4><table class="cr-tbl"><thead><tr>' +
      '<th>物件名</th><th>項目</th><th>数量</th><th>金額</th></tr></thead><tbody>';
    additional.forEach(function (a) {
      h += '<tr><td>' + esc(a.propName) + '</td><td>' + esc(a.item) + '</td>' +
        '<td class="num">' + (a.qty != null ? esc(a.qty) : '—') + '</td>' +
        '<td class="num">' + esc(yen_(a.amount)) + '</td></tr>';
    });
    h += '</tbody></table></div>';
    return h;
  }

  global.PcCleaningResults = {
    mount:      mount,
    _addMonth:  addMonth_,
    _addDay:    addDay_,
    _recount:   recountTotals_
  };

})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : {}));
