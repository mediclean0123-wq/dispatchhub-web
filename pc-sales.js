/**
 * PC 管理画面 — 売上タブ（段階 P-1）
 * window.PcSales.mount(container, callApi) で使う。
 * pc-admin.html が「売上」タブとして読み込む。
 *
 * callApi(body): Promise<object>  ← pc-admin.html の callApi と同じシグネチャ
 *
 * データ元：本体 GAS（請求.js）が生成する BillingSummary / BillingByProperty シート。
 * DispatchHub の API（getBillingSummary / getBillingByProperty）は読むだけ。
 * これらのシートは月ごとに全上書きされるため、常に「直近に生成した1か月分」が入る。
 * 画面はその月（API が返す yearMonth）を表示する。
 */
(function(global) {
  'use strict';

  // ── Pure functions (Node.js テスト用) ───────────────────────────────────────

  /**
   * BillingSummary の2次元配列から清掃一覧（セクション1）を取り出す。
   * セクション1は「年月(yyyy-MM)・清掃日・物件名・担当者」の行。
   * 空行や「## …」の区切り以降（要確認・重複まとめ）は除く。
   * @param {Array<Array>} rows
   * @returns {{ cleanRows: Array<{date,propName,staff}>, count: number }}
   */
  function parseBillingSummary_(rows) {
    var out = [];
    (rows || []).forEach(function(r) {
      var ym = String((r && r[0]) == null ? '' : r[0]).trim();
      if (!/^\d{4}-\d{2}$/.test(ym)) return;   // 見出し・区切り・他セクションを除外
      out.push({
        date:     String(r[1] == null ? '' : r[1]).trim(),
        propName: String(r[2] == null ? '' : r[2]).trim(),
        staff:    String(r[3] == null ? '' : r[3]).trim()
      });
    });
    return { cleanRows: out, count: out.length };
  }

  /**
   * BillingByProperty の2次元配列から請求先ごとの明細・小計・総合計を取り出す。
   * メインセクションの見出し:
   *   ['請求先','表示名','表示名の由来','PropertyName','年月','清掃日の並び','回数','単価','税込金額']
   * 小計行は col0 が「小計（…）」で始まる。'## 要確認' 以降は集計しない。
   * @param {Array<Array>} rows
   * @returns {{ items: Array, subtotals: Array, grandCount: number, grandAmount: number }}
   */
  function parseBillingByProperty_(rows) {
    var items = [];
    var subtotals = [];
    var grandCount = 0;
    var grandAmount = 0;
    var inReview = false;
    (rows || []).forEach(function(r) {
      var c0 = String((r && r[0]) == null ? '' : r[0]).trim();
      if (c0.indexOf('##') === 0) { inReview = true; return; }   // 要確認セクションに入った
      if (inReview) return;
      if (c0 === '請求先' || c0 === '') return;                   // 見出し・空行
      if (c0.indexOf('小計') === 0) {
        var sCnt = toNum_(r[6]);
        var sAmt = toNum_(r[8]);
        subtotals.push({ billingName: c0, count: sCnt, amount: sAmt });
        grandCount += sCnt;
        grandAmount += sAmt;
        return;
      }
      items.push({
        billingName: c0,
        displayName: String(r[1] == null ? '' : r[1]).trim(),
        propName:    String(r[3] == null ? '' : r[3]).trim(),
        yearMonth:   String(r[4] == null ? '' : r[4]).trim(),
        dates:       String(r[5] == null ? '' : r[5]).trim(),
        count:       toNum_(r[6]),
        unit:        toNum_(r[7]),
        amount:      toNum_(r[8])
      });
    });
    return { items: items, subtotals: subtotals, grandCount: grandCount, grandAmount: grandAmount };
  }

  function toNum_(v) {
    if (typeof v === 'number') return v;
    var n = Number(String(v == null ? '' : v).replace(/[,¥円\s]/g, ''));
    return isFinite(n) ? n : 0;
  }

  /** 1234567 → '¥1,234,567' */
  function formatYen_(n) {
    var v = toNum_(n);
    return '¥' + v.toLocaleString('en-US', { maximumFractionDigits: 0 });
  }

  // ── Node.js テスト用エクスポート ─────────────────────────────────────────────
  if (typeof module !== 'undefined') {
    module.exports = {
      parseBillingSummary_:    parseBillingSummary_,
      parseBillingByProperty_: parseBillingByProperty_,
      toNum_:                  toNum_,
      formatYen_:              formatYen_
    };
    return;
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // 以下はブラウザ専用コード
  // ─────────────────────────────────────────────────────────────────────────────

  var S = {
    panelEl: null,
    callApi: null,
    loaded:  false
  };

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function injectCss_() {
    if (document.getElementById('pc-sales-css')) return;
    var st = document.createElement('style');
    st.id = 'pc-sales-css';
    st.textContent = [
      '.sales-head{display:flex;align-items:center;gap:0.75rem;flex-wrap:wrap;margin-bottom:0.75rem;}',
      '.sales-month{font-size:1.1rem;font-weight:bold;color:var(--accent-dark);}',
      '.sales-reload{padding:0.3rem 0.8rem;border:1px solid var(--accent);border-radius:6px;background:var(--card);color:var(--accent);cursor:pointer;}',
      '.sales-reload:disabled{opacity:0.5;cursor:default;}',
      '.sales-cards{display:flex;gap:0.75rem;flex-wrap:wrap;margin-bottom:1rem;}',
      '.sales-card{background:var(--card);border:1px solid var(--border);border-radius:8px;padding:0.6rem 1rem;min-width:9rem;}',
      '.sales-card .k{font-size:0.75rem;color:var(--muted);}',
      '.sales-card .v{font-size:1.3rem;font-weight:bold;color:var(--fg);}',
      '.sales-sec-title{font-size:0.95rem;font-weight:bold;margin:1rem 0 0.4rem;}',
      '.sales-table{border-collapse:collapse;width:100%;font-size:0.85rem;}',
      '.sales-table th,.sales-table td{border:1px solid var(--border);padding:0.35rem 0.5rem;text-align:left;}',
      '.sales-table th{background:var(--th-bg);}',
      '.sales-table td.num{text-align:right;font-variant-numeric:tabular-nums;}',
      '.sales-table tr.subtotal td{background:#f3f8fc;font-weight:bold;}',
      '.sales-table tr.grand td{background:var(--band-bg);color:var(--band-fg);font-weight:bold;}',
      '.sales-empty{color:var(--muted);padding:0.5rem 0;}'
    ].join('\n');
    document.head.appendChild(st);
  }

  function reasonText_(reason) {
    if (reason === 'no_sheet') return 'この月の請求シートはまだ生成されていません（本体の請求.js を実行すると作成されます）。';
    if (reason === 'no_data')  return 'この月の清掃データがありません。';
    return '読み込みに失敗しました。';
  }

  function mount(container, callApi) {
    S.panelEl = container;
    S.callApi = callApi;
    injectCss_();
    render_('<div class="sales-empty">読み込み中…</div>');
    load_();
  }

  function load_() {
    Promise.all([
      S.callApi({ action: 'getBillingSummary' }),
      S.callApi({ action: 'getBillingByProperty' })
    ]).then(function(res) {
      renderData_(res[0] || {}, res[1] || {});
    }).catch(function() {
      render_('<div class="sales-empty">読み込みに失敗しました。時間をおいて再読み込みしてください。</div>');
    });
  }

  function renderData_(summary, byProp) {
    var yearMonth = summary.yearMonth || byProp.yearMonth || '—';
    var html = '';
    html += '<div class="sales-head">';
    html += '<span class="sales-month">対象月：' + esc(yearMonth) + '</span>';
    html += '<button class="sales-reload" id="sales-reload-btn">再読み込み</button>';
    html += '</div>';

    if (!summary.ok && !byProp.ok) {
      html += '<div class="sales-empty">' + esc(reasonText_(summary.reason || byProp.reason)) + '</div>';
      render_(html);
      bindReload_();
      return;
    }

    var sum = parseBillingSummary_(summary.ok ? summary.rows : []);
    var bp  = parseBillingByProperty_(byProp.ok ? byProp.rows : []);

    html += '<div class="sales-cards">';
    html += card_('清掃件数', String(sum.count) + ' 件');
    html += card_('請求総額', formatYen_(bp.grandAmount));
    html += '</div>';

    // 請求先ごとの内訳（BillingByProperty）
    html += '<div class="sales-sec-title">請求先ごとの内訳</div>';
    if (byProp.ok && bp.items.length) {
      html += renderByPropertyTable_(bp);
    } else {
      html += '<div class="sales-empty">' +
        esc(byProp.ok ? '明細がありません。' : reasonText_(byProp.reason)) + '</div>';
    }

    // 清掃一覧（BillingSummary）
    html += '<div class="sales-sec-title">清掃一覧</div>';
    if (summary.ok && sum.cleanRows.length) {
      html += renderSummaryTable_(sum);
    } else {
      html += '<div class="sales-empty">' +
        esc(summary.ok ? '清掃一覧がありません。' : reasonText_(summary.reason)) + '</div>';
    }

    render_(html);
    bindReload_();
  }

  function card_(k, v) {
    return '<div class="sales-card"><div class="k">' + esc(k) + '</div><div class="v">' + esc(v) + '</div></div>';
  }

  function renderByPropertyTable_(bp) {
    var h = '<table class="sales-table"><thead><tr>' +
      '<th>請求先</th><th>表示名</th><th>年月</th><th>回数</th><th>単価</th><th>税込金額</th>' +
      '</tr></thead><tbody>';
    bp.items.forEach(function(it) {
      h += '<tr>' +
        '<td>' + esc(it.billingName) + '</td>' +
        '<td>' + esc(it.displayName || it.propName) + '</td>' +
        '<td>' + esc(it.yearMonth) + '</td>' +
        '<td class="num">' + esc(it.count) + '</td>' +
        '<td class="num">' + esc(formatYen_(it.unit)) + '</td>' +
        '<td class="num">' + esc(formatYen_(it.amount)) + '</td>' +
        '</tr>';
    });
    h += '<tr class="grand"><td colspan="3">合計</td>' +
      '<td class="num">' + esc(bp.grandCount) + '</td><td></td>' +
      '<td class="num">' + esc(formatYen_(bp.grandAmount)) + '</td></tr>';
    h += '</tbody></table>';
    return h;
  }

  function renderSummaryTable_(sum) {
    var h = '<table class="sales-table"><thead><tr>' +
      '<th>清掃日</th><th>物件名</th><th>担当者</th>' +
      '</tr></thead><tbody>';
    sum.cleanRows.forEach(function(r) {
      h += '<tr><td>' + esc(r.date) + '</td><td>' + esc(r.propName) + '</td><td>' + esc(r.staff) + '</td></tr>';
    });
    h += '</tbody></table>';
    return h;
  }

  function render_(html) {
    if (S.panelEl) S.panelEl.innerHTML = html;
  }

  function bindReload_() {
    var btn = document.getElementById('sales-reload-btn');
    if (!btn) return;
    btn.addEventListener('click', function() {
      btn.disabled = true;
      load_();
    });
  }

  global.PcSales = {
    mount:                   mount,
    _parseBillingSummary:    parseBillingSummary_,
    _parseBillingByProperty: parseBillingByProperty_,
    _formatYen:              formatYen_
  };

})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : {}));
