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

  var S = { panelEl: null, callApi: null, month: todayJstYm_() };

  // 表示専用の注記（金額の正は請求画面・清掃は日割りしない・備品は立替＝請求書本体の外）。
  var NOTE = '表示専用。清掃代行の金額は日ごとに割らず、金額の正は請求画面です。備品は立替ぶん（請求書本体の合計の外）です。';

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
      '.cr-warn{color:#a8600a;font-size:0.78rem;margin:0 0 0.6rem;}'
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
    renderFrame_('<div class="cr-empty">読み込み中…</div>');
    S.callApi({ action: 'getCleaningResultsMonth', yearMonth: S.month }).then(function (res) {
      res = res || {};
      if (!res.ok) { renderFrame_('<div class="cr-empty">読み込みに失敗しました。再読み込みしてください。</div>'); return; }
      if (res.updating) {
        renderFrame_('<div class="cr-empty">スケジュール更新中です。少し待って「再読み込み」を押してください。</div>');
        return;
      }
      renderFrame_(renderBody_(res));
    }).catch(function () {
      renderFrame_('<div class="cr-empty">読み込みに失敗しました。再読み込みしてください。</div>');
    });
  }

  function renderFrame_(inner) {
    var p = S.month.split('-');
    var html = '';
    html += '<div class="cr-head">';
    html += '<button class="cr-nav" data-nav="-1">‹ 前月</button>';
    html += '<span class="cr-title">' + esc(p[0]) + '年' + esc(Number(p[1])) + '月</span>';
    html += '<button class="cr-nav" data-nav="1">翌月 ›</button>';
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
        if (delta !== 0) S.month = addMonth_(S.month, delta);
        load_();
      });
    });
  }

  function renderBody_(res) {
    var days = res.days || [];
    var t = res.totals || recountTotals_(days);
    var h = '';

    // 月合計
    h += '<div class="cr-summary">';
    h += sumCard_('清掃案件', t.caseCount + ' 件', '完了 ' + (t.doneCount || 0));
    h += sumCard_('稼働清掃員', (t.cleanerCount || 0) + ' 人', '');
    h += sumCard_('システム備品', yen_(t.supplyAmount), (t.supplyCount || 0) + ' 件');
    h += sumCard_('現地立替', yen_(t.expenseAmount), (t.expenseCount || 0) + ' 件');
    h += sumCard_('追加対応', yen_(t.additionalAmount), (t.additionalCount || 0) + ' 件');
    h += '</div>';

    // 請求対象月と違う月を見ているときの注記（備品・追加対応は請求対象月に紐づく）
    if (res.billingMonth && res.billingMonth !== res.yearMonth) {
      h += '<div class="cr-warn">備品・追加対応は請求対象月（' + esc(res.billingMonth) + '）のデータです。選んだ月（' +
        esc(res.yearMonth) + '）とは異なるため、この月では表示されないことがあります。</div>';
    }
    if (t.additionalUndatedCount) {
      h += '<div class="cr-warn">追加対応のうち ' + t.additionalUndatedCount + ' 件は日付が無いため、日ごとの表には出していません（月合計には含みます）。</div>';
    }
    if (res.expenseError) {
      h += '<div class="cr-warn">' + esc(expenseErrorText_(res.expenseError)) + '（ほかの表示は続けています）</div>';
    }

    if (!days.length) {
      h += '<div class="cr-empty">この月の清掃実績はありません。</div>';
      return h;
    }

    days.forEach(function (d) { h += renderDay_(d); });
    return h;
  }

  function sumCard_(label, big, sub) {
    return '<div class="cr-sum">' + esc(label) + '<b>' + esc(big) + '</b>' +
      (sub ? '<span>' + esc(sub) + '</span>' : '') + '</div>';
  }

  function renderDay_(d) {
    var L = dayLabel_(d.date);
    var wcls = L.wdIdx === 0 ? ' sun' : (L.wdIdx === 6 ? ' sat' : '');
    var h = '<div class="cr-day"><div class="cr-day-hd">';
    h += '<span class="' + wcls.trim() + '">' + esc(L.text) + '</span>';
    h += '<span class="mini">案件 ' + (d.cases || []).length + ' 件' +
      '・清掃員 ' + (d.cleaners || []).length + ' 人' +
      '・備品 ' + (d.supplies || []).length + ' 件' +
      '・追加対応 ' + (d.additional || []).length + ' 件</span>';
    h += '</div><div class="cr-day-bd">';

    // 清掃した案件
    if ((d.cases || []).length) {
      h += '<div class="cr-block"><h4>清掃した案件</h4><table class="cr-tbl"><thead><tr>' +
        '<th>物件名</th><th>担当</th><th>エリア</th><th>状態</th></tr></thead><tbody>';
      d.cases.forEach(function (c) {
        var badge = c.done ? '<span class="cr-badge done">完了</span>'
                           : '<span class="cr-badge plan">' + esc(caseStatusLabel_(c)) + '</span>';
        h += '<tr class="' + (c.done ? 'done' : '') + '">' +
          '<td>' + esc(c.propertyName) + '</td>' +
          '<td>' + esc(c.staff || '未割当') + '</td>' +
          '<td>' + esc(c.area || '') + '</td>' +
          '<td>' + badge + '</td></tr>';
      });
      h += '</tbody></table></div>';
    }

    // 稼働した清掃員
    if ((d.cleaners || []).length) {
      h += '<div class="cr-block"><h4>稼働した清掃員</h4><div class="cr-chips">';
      d.cleaners.forEach(function (c) {
        var cls = c.worked ? ' worked' : '';
        var mark = c.worked ? '<span class="cr-badge done">実績</span>' : '<span class="cr-badge plan">予定</span>';
        h += '<span class="cr-chip' + cls + '">' + esc(c.name) + ' ' + mark +
          '<span class="n">' + (c.doneCount || 0) + '/' + (c.totalCount || 0) + '</span></span>';
      });
      h += '</div></div>';
    }

    // その日のシステム備品（SupplyRequest 納品済み）
    if ((d.supplies || []).length) {
      h += '<div class="cr-block"><h4>システム備品（SupplyRequest）</h4><table class="cr-tbl"><thead><tr>' +
        '<th>物件名</th><th>品目</th><th>数量</th><th>金額</th></tr></thead><tbody>';
      d.supplies.forEach(function (s) {
        h += '<tr><td>' + esc(s.propName) + '</td><td>' + esc(s.item) + '</td>' +
          '<td class="num">' + (s.qty != null ? esc(s.qty) : '—') + '</td>' +
          '<td class="num">' + esc(yen_(s.amount)) + '</td></tr>';
      });
      h += '</tbody></table></div>';
    }

    // その日の現地立替（経費まとめシート・備品/固定備品）
    if ((d.expenses || []).length) {
      h += '<div class="cr-block"><h4>現地立替（経費まとめシート）</h4><table class="cr-tbl"><thead><tr>' +
        '<th>物件名</th><th>品目</th><th>カテゴリー</th><th>金額</th></tr></thead><tbody>';
      d.expenses.forEach(function (e) {
        h += '<tr><td>' + esc(e.propName) + '</td><td>' + esc(e.item) + '</td>' +
          '<td>' + esc(e.category) + '</td>' +
          '<td class="num">' + esc(yen_(e.amount)) + '</td></tr>';
      });
      h += '</tbody></table></div>';
    }

    // その日の追加対応
    if ((d.additional || []).length) {
      h += '<div class="cr-block"><h4>追加対応</h4><table class="cr-tbl"><thead><tr>' +
        '<th>物件名</th><th>項目</th><th>数量</th><th>金額</th></tr></thead><tbody>';
      d.additional.forEach(function (a) {
        h += '<tr><td>' + esc(a.propName) + '</td><td>' + esc(a.item) + '</td>' +
          '<td class="num">' + (a.qty != null ? esc(a.qty) : '—') + '</td>' +
          '<td class="num">' + esc(yen_(a.amount)) + '</td></tr>';
      });
      h += '</tbody></table></div>';
    }

    h += '</div></div>';
    return h;
  }

  global.PcCleaningResults = {
    mount:      mount,
    _addMonth:  addMonth_,
    _recount:   recountTotals_
  };

})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : {}));
