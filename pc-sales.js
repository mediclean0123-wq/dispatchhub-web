/**
 * PC 管理画面 — 請求タブ（B-5：請求元データ画面）
 * window.PcSales.mount(container, callApi) で使う。
 * pc-admin.html が「請求」タブ（data-tab="sales"）として読み込む。
 *
 * callApi(body): Promise<object>  ← pc-admin.html の callApi と同じシグネチャ
 *
 * データ元：DispatchHub GAS の読み取り合成 API `getBillingSource`（B-2）。
 *   本体 GAS（請求.js）が生成する BillingByProperty / BillingExtra / SupplyRequest を
 *   請求先別に組み立てて返す。シートは月ごとに全上書きされるため常に直近1か月分。
 * 返事の形（§report 2026-12-21-billing-source-api.md）：
 *   { ok, yearMonth, partners[], unassigned{}, summary{}, monthMismatch }
 *   partners[] = 請求書1通、sections[] = 見出し別明細、unassigned = 請求先不明の別枠。
 *
 * この段階（B-5）は「一覧とプレビューの表示」だけ。
 *   チェック状態の保存・取消、請求調整（除外・追加）、追加対応の追記は
 *   B-3 の書き込み API ができてから接続する（今はボタンを無効で置くだけ）。
 *
 * 旧 getBillingSummary / getBillingByProperty 用の純粋関数（parseBillingSummary_ ほか）は
 *   既存テスト（tests/test-pc-sales.js）との互換のため残してある。
 */
(function(global) {
  'use strict';

  // ── 数値・金額ユーティリティ ───────────────────────────────────────────────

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

  // ── 旧 API 用（互換のため残置：この画面では未使用）─────────────────────────

  function parseBillingSummary_(rows) {
    var out = [];
    (rows || []).forEach(function(r) {
      var ym = String((r && r[0]) == null ? '' : r[0]).trim();
      if (!/^\d{4}-\d{2}$/.test(ym)) return;
      out.push({
        date:     String(r[1] == null ? '' : r[1]).trim(),
        propName: String(r[2] == null ? '' : r[2]).trim(),
        staff:    String(r[3] == null ? '' : r[3]).trim()
      });
    });
    return { cleanRows: out, count: out.length };
  }

  function parseBillingByProperty_(rows) {
    var items = [];
    var subtotals = [];
    var grandCount = 0;
    var grandAmount = 0;
    var inReview = false;
    (rows || []).forEach(function(r) {
      var c0 = String((r && r[0]) == null ? '' : r[0]).trim();
      if (c0.indexOf('##') === 0) { inReview = true; return; }
      if (inReview) return;
      if (c0 === '請求先' || c0 === '') return;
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

  // ── 新 API（getBillingSource）用の純粋関数 ─────────────────────────────────

  /**
   * 1セクションの明細金額の合計（表示用。amount が null の行は 0 とみなす）。
   * @param {{lines:Array}} section
   * @returns {number}
   */
  function sectionAmount_(section) {
    var sum = 0;
    ((section && section.lines) || []).forEach(function(ln) {
      sum += toNum_(ln && ln.amount);
    });
    return sum;
  }

  /**
   * getBillingSource の返事から、ヘッダー表示用の集計を作る。
   * summary が無くても partners[] / unassigned から再計算する（画面の整合用）。
   * @param {object} data
   * @returns {{partnerCount:number, checkableCount:number, hasUnassigned:boolean, totalAmount:number}}
   */
  function billingStats_(data) {
    var partners = (data && data.partners) || [];
    var checkable = 0;
    var total = 0;
    partners.forEach(function(p) {
      if (p && p.checkable) checkable++;
      total += toNum_(p && p.total);
    });
    var un = (data && data.unassigned) || null;
    var hasUn = !!(un && un.lines && un.lines.length);
    return {
      partnerCount:   partners.length,
      checkableCount: checkable,
      hasUnassigned:  hasUn,
      totalAmount:    total
    };
  }

  /**
   * 一括 CSV ボタンを押せない理由を返す（押せる条件がそろえば ''）。
   * B-3（チェック保存）未接続の間は、条件がそろっても「準備中」で無効のまま。
   * @param {object} data
   * @param {boolean} checkWired  チェック保存 API が接続済みか
   * @returns {string}
   */
  function csvGateReason_(data, checkWired) {
    var s = billingStats_(data);
    if (s.partnerCount === 0) return '請求先がありません。';
    if (s.hasUnassigned)      return '請求先不明（要確認）が残っています。先に直してください。';
    if (s.checkableCount < s.partnerCount) return '要確認の請求先があります。先に直してください。';
    if (!checkWired)          return 'チェック機能の接続後（B-3）に有効になります。';
    return '';
  }

  // ── Node.js テスト用エクスポート ─────────────────────────────────────────────
  if (typeof module !== 'undefined') {
    module.exports = {
      parseBillingSummary_:    parseBillingSummary_,
      parseBillingByProperty_: parseBillingByProperty_,
      toNum_:                  toNum_,
      formatYen_:              formatYen_,
      sectionAmount_:          sectionAmount_,
      billingStats_:           billingStats_,
      csvGateReason_:          csvGateReason_
    };
    return;
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // 以下はブラウザ専用コード
  // ─────────────────────────────────────────────────────────────────────────────

  // チェック保存 / 請求調整 / 追加対応 追記の書き込み API（B-3）は未接続。
  // 接続したら true にして、各ボタンの無効化を外す。
  var CHECK_WIRED = false;

  var S = {
    panelEl:  null,
    callApi:  null,
    data:     null,     // getBillingSource の返事
    selected: null,     // 選択中の請求先（billingName）
    filter:   ''        // 請求先フィルタ（'' = 全て）
  };

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function num_(v) {
    return (v == null || v === '') ? '—' : esc(v);
  }

  function yen_(v) {
    return (v == null) ? '—' : esc(formatYen_(v));
  }

  function injectCss_() {
    if (document.getElementById('pc-sales-css')) return;
    var st = document.createElement('style');
    st.id = 'pc-sales-css';
    st.textContent = [
      '.bil-head{display:flex;align-items:center;gap:0.75rem;flex-wrap:wrap;margin-bottom:0.75rem;}',
      '.bil-month{font-size:1.1rem;font-weight:bold;color:var(--accent-dark);}',
      '.bil-prog{font-size:0.9rem;color:var(--muted);}',
      '.bil-badge{display:inline-block;padding:0.1rem 0.5rem;border-radius:10px;font-size:0.75rem;font-weight:bold;}',
      '.bil-badge.ok{background:var(--s-done-bg);color:var(--s-done-fg);}',
      '.bil-badge.warn{background:var(--s-prob-bg);color:var(--s-prob-fg);}',
      '.bil-reload{padding:0.3rem 0.8rem;border:1px solid var(--accent);border-radius:6px;background:var(--card);color:var(--accent);cursor:pointer;}',
      '.bil-reload:disabled{opacity:0.5;cursor:default;}',
      '.bil-banner{padding:0.5rem 0.75rem;border-radius:6px;margin-bottom:0.75rem;font-size:0.9rem;}',
      '.bil-banner.warn{background:var(--s-prob-bg);color:var(--s-prob-fg);border:1px solid #f3c0c0;}',
      '.bil-banner.info{background:var(--s-todo-bg);color:var(--s-todo-fg);border:1px solid var(--border);}',
      '.bil-layout{display:flex;gap:1rem;align-items:flex-start;flex-wrap:wrap;}',
      '.bil-list{flex:1 1 22rem;min-width:20rem;}',
      '.bil-preview{flex:2 1 30rem;min-width:24rem;}',
      '.bil-sec-title{font-size:0.95rem;font-weight:bold;margin:0.25rem 0 0.4rem;}',
      '.bil-filter{padding:0.25rem 0.4rem;border:1px solid var(--border);border-radius:6px;background:var(--card);color:var(--fg);}',
      '.bil-table{border-collapse:collapse;width:100%;font-size:0.85rem;}',
      '.bil-table th,.bil-table td{border:1px solid var(--border);padding:0.35rem 0.5rem;text-align:left;vertical-align:top;}',
      '.bil-table th{background:var(--th-bg);}',
      '.bil-table td.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;}',
      '.bil-row{cursor:pointer;}',
      '.bil-row:hover td{background:#f3f8fc;}',
      '.bil-row.sel td{background:var(--band-bg);color:var(--band-fg);}',
      '.bil-flag{color:var(--s-prob-fg);font-weight:bold;}',
      '.bil-invoice{background:var(--card);border:1px solid var(--border);border-radius:8px;padding:0.9rem 1rem;}',
      '.bil-inv-subject{font-size:1.05rem;font-weight:bold;color:var(--fg);}',
      '.bil-inv-meta{font-size:0.8rem;color:var(--muted);margin:0.15rem 0 0.75rem;}',
      '.bil-inv-group{display:inline-block;margin-left:0.4rem;padding:0.05rem 0.4rem;border-radius:8px;background:var(--th-bg);color:var(--accent-dark);font-size:0.72rem;}',
      '.bil-heading{font-weight:bold;margin:0.75rem 0 0.3rem;color:var(--accent-dark);}',
      '.bil-heading .mini{font-weight:normal;font-size:0.72rem;color:var(--muted);margin-left:0.4rem;}',
      '.bil-table tr.sub td{background:#f3f8fc;font-weight:bold;}',
      '.bil-total{margin-top:0.75rem;padding-top:0.5rem;border-top:2px solid var(--border);text-align:right;font-size:1.05rem;font-weight:bold;}',
      '.bil-note{margin-top:0.6rem;padding:0.4rem 0.6rem;background:#f7fafd;border:1px dashed var(--border);border-radius:6px;font-size:0.82rem;color:var(--muted);white-space:pre-wrap;}',
      '.bil-warns{margin-top:0.6rem;padding:0.5rem 0.6rem;background:var(--s-prob-bg);color:var(--s-prob-fg);border:1px solid #f3c0c0;border-radius:6px;font-size:0.82rem;}',
      '.bil-warns ul{margin:0.25rem 0 0;padding-left:1.2rem;}',
      '.bil-actions{margin-top:0.9rem;display:flex;gap:0.6rem;flex-wrap:wrap;align-items:center;}',
      '.bil-btn{padding:0.4rem 0.9rem;border-radius:6px;border:1px solid var(--accent);background:var(--accent);color:#fff;cursor:pointer;font-weight:bold;}',
      '.bil-btn:disabled{opacity:0.5;cursor:default;}',
      '.bil-btn.ghost{background:var(--card);color:var(--accent);}',
      '.bil-hint{font-size:0.78rem;color:var(--muted);}',
      '.bil-csvbar{margin-top:1rem;padding:0.75rem;border:1px dashed var(--border);border-radius:8px;display:flex;gap:0.75rem;align-items:center;flex-wrap:wrap;}',
      '.bil-empty{color:var(--muted);padding:0.5rem 0;}',
      '.bil-unassigned{margin-top:1rem;border:1px solid #f3c0c0;border-radius:8px;overflow:hidden;}',
      '.bil-unassigned .uh{background:var(--s-prob-bg);color:var(--s-prob-fg);font-weight:bold;padding:0.5rem 0.75rem;}',
      '.bil-unassigned .ub{padding:0.5rem 0.75rem;}'
    ].join('\n');
    document.head.appendChild(st);
  }

  function reasonText_(data) {
    if (data && data.error === 'unauthorized') return '権限がありません（請求画面は ADMIN のみ）。';
    var r = data && data.reason;
    if (r === 'no_billing_by_property') return 'この月の請求データ（BillingByProperty）がまだ生成されていません。本体の請求.js（段階2）を実行してください。';
    if (r === 'billing_extra_header_error') return 'BillingExtra シートのヘッダーが不正です。本体の追加対応請求の集計を確認してください。';
    if (r === 'no_sheet') return 'この月の請求シートはまだ生成されていません。';
    if (r === 'no_data')  return 'この月の請求データがありません。';
    return '読み込みに失敗しました。時間をおいて再読み込みしてください。';
  }

  function mount(container, callApi) {
    S.panelEl  = container;
    S.callApi  = callApi;
    S.selected = null;
    S.filter   = '';
    injectCss_();
    render_('<div class="bil-empty">読み込み中…</div>');
    load_();
  }

  function load_() {
    S.callApi({ action: 'getBillingSource' }).then(function(res) {
      S.data = res || {};
      // 既定の選択＝最初の請求先
      var ps = S.data.partners || [];
      if (ps.length && !ps.some(function(p) { return p.billingName === S.selected; })) {
        S.selected = ps[0].billingName;
      }
      renderData_();
    }).catch(function() {
      S.data = { ok: false, reason: '' };
      renderData_();
    });
  }

  function renderData_() {
    var data = S.data || {};
    var yearMonth = data.yearMonth || '—';
    var html = '';

    // ヘッダー
    var stats = billingStats_(data);
    html += '<div class="bil-head">';
    html += '<span class="bil-month">対象月：' + esc(yearMonth) + '</span>';
    if (data.ok) {
      html += '<span class="bil-prog">チェック可 ' + stats.checkableCount + ' / ' + stats.partnerCount + ' 件</span>';
      if (stats.hasUnassigned) html += '<span class="bil-badge warn">請求先不明あり</span>';
    }
    html += '<button class="bil-reload" id="bil-reload-btn">再読み込み</button>';
    html += '</div>';

    // 未生成・権限などのエラー
    if (!data.ok) {
      html += '<div class="bil-banner warn">' + esc(reasonText_(data)) + '</div>';
      render_(html);
      bindEvents_();
      return;
    }

    if (data.monthMismatch) {
      html += '<div class="bil-banner warn">指定した月はまだ生成されていません（シートには別の月が入っています）。本体の請求.js で再生成してください。</div>';
    }

    // B-5 の範囲メモ（書き込みは未接続）
    html += '<div class="bil-banner info">この画面は今は<strong>一覧とプレビューの表示だけ</strong>です。チェック・請求調整（除外／追加）・追加対応の追記・一括 CSV は、書き込み API（B-3）の接続後に有効になります。</div>';

    var partners = data.partners || [];
    if (!partners.length) {
      html += '<div class="bil-empty">この月の請求先がありません。</div>';
      // unassigned だけある場合もあるので続けて出す
      html += renderUnassigned_(data.unassigned);
      render_(html);
      bindEvents_();
      return;
    }

    html += '<div class="bil-layout">';
    html += '<div class="bil-list">' + renderInvoiceList_(partners) + '</div>';
    html += '<div class="bil-preview">' + renderPreview_(partners) + '</div>';
    html += '</div>';

    html += renderUnassigned_(data.unassigned);
    html += renderCsvBar_(data);

    render_(html);
    bindEvents_();
  }

  function renderInvoiceList_(partners) {
    var h = '<div class="bil-sec-title">請求書の一覧（請求先ごと）';
    h += ' <select class="bil-filter" id="bil-filter">';
    h += '<option value="">全ての請求先</option>';
    partners.forEach(function(p) {
      var sel = (p.billingName === S.filter) ? ' selected' : '';
      h += '<option value="' + esc(p.billingName) + '"' + sel + '>' + esc(p.billingName) + '</option>';
    });
    h += '</select></div>';

    h += '<table class="bil-table"><thead><tr>' +
      '<th>請求先</th><th>件名</th><th>明細</th><th>合計(税込)</th><th>状態</th>' +
      '</tr></thead><tbody>';
    partners.forEach(function(p) {
      if (S.filter && p.billingName !== S.filter) return;
      var sel = (p.billingName === S.selected) ? ' sel' : '';
      var status = p.checkable
        ? '<span class="bil-badge ok">チェック可</span>'
        : '<span class="bil-badge warn">要確認</span>';
      if (p.over500) status += ' <span class="bil-badge warn">500行注意</span>';
      h += '<tr class="bil-row' + sel + '" data-partner="' + esc(p.billingName) + '">' +
        '<td>' + esc(p.billingName) + '</td>' +
        '<td>' + esc(p.subject || '') + (p.group ? '<span class="bil-inv-group">' + esc(p.group) + '</span>' : '') + '</td>' +
        '<td class="num">' + esc(p.detailCount != null ? p.detailCount : '') + '</td>' +
        '<td class="num">' + yen_(p.total) + '</td>' +
        '<td>' + status + '</td>' +
        '</tr>';
    });
    h += '</tbody></table>';
    return h;
  }

  function renderPreview_(partners) {
    var p = null;
    for (var i = 0; i < partners.length; i++) {
      if (partners[i].billingName === S.selected) { p = partners[i]; break; }
    }
    if (!p) return '<div class="bil-empty">左の一覧から請求先を選ぶと、請求書のプレビューを表示します。</div>';

    var h = '<div class="bil-invoice">';
    h += '<div class="bil-inv-subject">' + esc(p.subject || p.billingName);
    if (p.group) h += '<span class="bil-inv-group">' + esc(p.group) + '</span>';
    h += '</div>';
    var meta = [];
    meta.push('請求先：' + esc(p.billingName));
    if (p.dueDate) meta.push('支払期日：' + esc(p.dueDate));
    h += '<div class="bil-inv-meta">' + meta.join('　/　') + '</div>';

    (p.sections || []).forEach(function(sec) {
      h += renderSection_(sec);
    });

    h += '<div class="bil-total">合計（内税）：' + yen_(p.total) + '</div>';

    if (p.note) h += '<div class="bil-note">備考：' + esc(p.note) + '</div>';
    if (p.over500) h += '<div class="bil-warns">⚠ 明細が freee の上限（500行）に近づいています。請求書を分けることを検討してください。</div>';

    var warns = (p.warnings || []);
    if (warns.length) h += renderWarnings_(warns);

    // 操作ボタン（B-3 未接続なので無効）
    h += '<div class="bil-actions">';
    h += '<button class="bil-btn" disabled title="B-3（チェック保存 API）の接続後に有効になります">' +
      (p.checkable ? 'このオーナーをチェック済みにする' : '要確認を直すとチェックできます') + '</button>';
    h += '<span class="bil-hint">（チェック・請求調整・追加対応の追記は準備中）</span>';
    h += '</div>';

    h += '</div>';
    return h;
  }

  function renderSection_(sec) {
    var billable = !!sec.billable;
    var h = '<div class="bil-heading">' + esc(sec.heading || '');
    if (!billable) h += '<span class="mini">（表示のみ・合計に含めない）</span>';
    if (sec.note)  h += '<span class="mini">' + esc(sec.note) + '</span>';
    h += '</div>';

    var lines = sec.lines || [];
    if (!lines.length) {
      h += '<div class="bil-empty">（明細なし）</div>';
      return h;
    }

    h += '<table class="bil-table"><thead><tr>' +
      '<th>品目</th><th>数量</th><th>単価</th><th>金額</th><th>税率</th><th>摘要</th>' +
      '</tr></thead><tbody>';
    lines.forEach(function(ln) {
      var name = esc(ln.name || '');
      if (ln.flag) name += ' <span class="bil-flag">［' + esc(ln.flag) + '］</span>';
      var qty = (ln.qty == null) ? '—' : esc(ln.qty) + (ln.unit ? ' ' + esc(ln.unit) : '');
      h += '<tr>' +
        '<td>' + name + '</td>' +
        '<td class="num">' + qty + '</td>' +
        '<td class="num">' + yen_(ln.unitPrice) + '</td>' +
        '<td class="num">' + yen_(ln.amount) + '</td>' +
        '<td>' + num_(ln.taxRate) + '</td>' +
        '<td>' + esc(ln.note || '') + '</td>' +
        '</tr>';
    });
    var subLabel = billable ? '小計' : '小計（合計外）';
    h += '<tr class="sub"><td colspan="3">' + subLabel + '</td>' +
      '<td class="num">' + yen_(sectionAmount_(sec)) + '</td><td colspan="2"></td></tr>';
    h += '</tbody></table>';
    return h;
  }

  function renderWarnings_(warns) {
    var h = '<div class="bil-warns">要確認：<ul>';
    warns.forEach(function(w) {
      if (typeof w === 'string') { h += '<li>' + esc(w) + '</li>'; return; }
      var parts = [];
      if (w.kind)     parts.push(esc(w.kind));
      if (w.propName) parts.push(esc(w.propName));
      if (w.detail)   parts.push(esc(w.detail));
      h += '<li>' + parts.join('：') + '</li>';
    });
    h += '</ul></div>';
    return h;
  }

  function renderUnassigned_(un) {
    if (!un || !un.lines || !un.lines.length) return '';
    var h = '<div class="bil-unassigned">';
    h += '<div class="uh">' + esc(un.heading || '請求先不明（要確認）') + '</div>';
    h += '<div class="ub">';
    h += '<div class="bil-hint">請求先を引けなかったものです。請求書用マスタや追加対応請求を直すと、各請求先に入ります。直すまで一括 CSV には進めません。</div>';
    h += '<table class="bil-table"><thead><tr>' +
      '<th>品目</th><th>数量</th><th>金額</th><th>種別</th><th>要確認</th>' +
      '</tr></thead><tbody>';
    un.lines.forEach(function(ln) {
      h += '<tr>' +
        '<td>' + esc(ln.name || '') + '</td>' +
        '<td class="num">' + (ln.qty == null ? '—' : esc(ln.qty)) + '</td>' +
        '<td class="num">' + yen_(ln.amount) + '</td>' +
        '<td>' + esc(ln.source || '') + '</td>' +
        '<td class="bil-flag">' + esc(ln.flag || '') + '</td>' +
        '</tr>';
    });
    h += '</tbody></table>';
    if (un.warnings && un.warnings.length) h += renderWarnings_(un.warnings);
    h += '</div></div>';
    return h;
  }

  function renderCsvBar_(data) {
    var reason = csvGateReason_(data, CHECK_WIRED);
    var h = '<div class="bil-csvbar">';
    h += '<button class="bil-btn" disabled>一括 CSV を出す</button>';
    h += '<span class="bil-hint">' + esc(reason || '全オーナーがチェック済みです。') + '</span>';
    h += '</div>';
    return h;
  }

  function render_(html) {
    if (S.panelEl) S.panelEl.innerHTML = html;
  }

  function bindEvents_() {
    var reload = document.getElementById('bil-reload-btn');
    if (reload) reload.addEventListener('click', function() {
      reload.disabled = true;
      load_();
    });

    var filter = document.getElementById('bil-filter');
    if (filter) filter.addEventListener('change', function() {
      S.filter = filter.value || '';
      renderData_();
    });

    var rows = S.panelEl ? S.panelEl.querySelectorAll('.bil-row') : [];
    Array.prototype.forEach.call(rows, function(tr) {
      tr.addEventListener('click', function() {
        S.selected = tr.getAttribute('data-partner');
        renderData_();
      });
    });
  }

  global.PcSales = {
    mount:                   mount,
    _parseBillingSummary:    parseBillingSummary_,
    _parseBillingByProperty: parseBillingByProperty_,
    _formatYen:              formatYen_,
    _sectionAmount:          sectionAmount_,
    _billingStats:           billingStats_,
    _csvGateReason:          csvGateReason_
  };

})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : {}));
