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

  // ── 表示整形（支払期日・税率・対象月）用の純関数 ─────────────────────────────

  var DUE_MONTHS_ = { Jan: '01', Feb: '02', Mar: '03', Apr: '04', May: '05', Jun: '06',
                      Jul: '07', Aug: '08', Sep: '09', Oct: '10', Nov: '11', Dec: '12' };

  /**
   * 支払期日を YYYY-MM-DD に整える（issue #1）。
   * GAS が期日セル（Date 値）を String() したため「Sun Jan 17 2027 00:00:00 GMT+0900 (日本標準時)」
   * のような JS Date.toString() 文字列で届くことがある。これを YYYY-MM-DD に直す。
   * すでに YYYY-MM-DD・空欄・想定外の文字列はそのまま返す（壊さない）。
   * タイムゾーンのズレを避けるため、Date には通さず文字列から「月名 日 年」を直接読む。
   * @param {*} v
   * @returns {string}
   */
  function formatDueDate_(v) {
    var s = String(v == null ? '' : v).trim();
    if (s === '') return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    var m = s.match(/\b([A-Z][a-z]{2})\s+(\d{1,2})\s+(\d{4})\b/);
    if (m && DUE_MONTHS_[m[1]]) {
      var day = m[2].length < 2 ? '0' + m[2] : m[2];
      return m[3] + '-' + DUE_MONTHS_[m[1]] + '-' + day;
    }
    return s;
  }

  /**
   * 明細の税率を表示用に整える（issue #2）。
   * 0.1→「10%」、0→「0%」、空・null→「—」。すでに「10%」等の % 付き文字列はそのまま。
   * 1 より大きい値など想定外の値はそのまま表示する。
   * @param {*} v
   * @returns {string}
   */
  function formatTaxRate_(v) {
    if (v == null) return '—';
    if (typeof v === 'number') {
      if (!isFinite(v)) return String(v);
      if (v === 0) return '0%';
      if (v > 0 && v <= 1) return Math.round(v * 100) + '%';
      return String(v);
    }
    var s = String(v).trim();
    if (s === '') return '—';
    if (/%$/.test(s)) return s;              // すでに「10%」等
    var n = Number(s);
    if (!isFinite(n)) return s;              // 数字でない → そのまま
    if (n === 0) return '0%';
    if (n > 0 && n <= 1) return Math.round(n * 100) + '%';
    return s;                                // 1 超など想定外 → そのまま
  }

  /**
   * ヘッダーの「対象月」を YYYY-MM で決める（issue #3）。
   * 最終形（FreeeInvoiceCsv）ビューでは data.yearMonth が空になることがある
   * （発行日セルが Date 値で届き、GAS 側の YYYY-MM 判定が外れるため）。
   * 件名は「10月 請負分」で年が無く、明細にも対象月は無いので、件名・明細だけでは
   * YYYY-MM を復元できない。そこで同時に読んでいる請求チェック状態
   * （getBillingCheckStatus の yearMonth＝BillingByProperty 由来で信頼できる）で補う。
   * どちらも使えなければ、空でない方を返す（無ければ ''）。
   * @param {object} data    プレビュー API（getBillingInvoicePreview / getBillingSource）の返事
   * @param {object} status  getBillingCheckStatus の返事
   * @returns {string}
   */
  function resolveYearMonth_(data, status) {
    var fromData = String((data && data.yearMonth) || '').trim();
    if (/^\d{4}-\d{2}$/.test(fromData)) return fromData;
    var fromStatus = String((status && status.yearMonth) || '').trim();
    if (/^\d{4}-\d{2}$/.test(fromStatus)) return fromStatus;
    return fromData || fromStatus || '';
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

  // エラーコード（B-3 API）→ 日本語の文
  var ERR_JA = {
    unauthorized:               '権限がありません（請求画面は ADMIN のみ）。',
    lock_timeout:               '他の保存と重なりました。少し待って、もう一度お試しください。',
    partner_required:           '請求先が指定されていません。',
    partner_not_found:          'その請求先が見つかりません。再読み込みしてください。',
    not_checkable:              '要確認が残っているのでチェックできません。先に直してください。',
    month_mismatch:             'この月はまだ生成されていません。本体の請求.js で再生成してください。',
    invalid_year_month:         '対象月が不正です。',
    source_error:               '請求データの読み込みに失敗しました。',
    no_billing_by_property:     'この月の請求データ（BillingByProperty）がまだ生成されていません。本体の請求.js（段階2）を実行してください。',
    billing_extra_header_error: 'BillingExtra シートのヘッダーが不正です。本体の追加対応請求の集計を確認してください。',
    invalid_kind:               '種別は「除外」か「追加」だけです（上書きは後段）。',
    reason_required:            '理由を入力してください（必須）。',
    target_required:            '除外には、物件か項目のどちらかが必要です。',
    add_fields_required:        '追加には、項目と金額（調整後の値）が必要です。',
    sheet_not_found:            '対象のシートが見つかりません。本体の準備（シート作成）が必要です。',
    sheet_config_error:         'シートのヘッダーが不正です。',
    invalid_date:              '実施日は YYYY-MM-DD の形で入力してください。',
    property_required:          '物件名を入力してください。',
    item_code_required:         'ItemCode を入力してください。',
    invalid_qty:                '数量は数字で入力してください。',
    invalid_actual_cost:        '実費額は数字で入力してください。',
    invalid_note:               '備考に改行は使えません。',
    // B-5d（プレビュー・CSV・作り直し）
    no_freee_csv:               '請求書（最終形）はまだ作成されていません。「請求書を作り直す」を押してください。',
    freee_csv_header_error:     'FreeeInvoiceCsv シートのヘッダーが不正です。本体の生成を確認してください。',
    not_all_checked:            '全オーナーがチェック済みではありません。',
    has_unchecked:              '未チェックの請求先があります。先に全てチェックしてください。',
    has_unassigned:             '請求先不明（要確認）が残っています。先に直してください。',
    has_warning:                '要確認の請求先があります。先に直してください。',
    no_partners:                '請求先がありません。'
  };

  /**
   * B-3 API の返事から、画面に出す日本語のエラー文を作る。
   * @param {object} res  { ok:false, error|reason: '<code>' }
   * @returns {string}
   */
  function errJa_(res) {
    var code = (res && (res.error || res.reason)) || '';
    return ERR_JA[code] || ('保存に失敗しました（' + (code || '不明') + '）。');
  }

  /**
   * CSV をダウンロードできない理由（getBillingCheckStatus の返事から）。
   * ダウンロードできる（全チェック済み）なら ''。
   * @param {object} status  getBillingCheckStatus の返事
   * @returns {string}
   */
  function csvDownloadReason_(status) {
    if (!status || !status.ok) return '請求状態を確認できませんでした。再読み込みしてください。';
    if (status.allChecked) return '';
    return ERR_JA[status.reason] || '全オーナーがチェック済みではありません。';
  }

  /**
   * 「明細を追加」フォーム用の選択肢を、masterSheetGet の返事3つから組み立てる。
   * masterSheetGet の rows は「ヘッダー名をキーにしたオブジェクト」。
   * @param {object} itemRes     追加対応マスタ（ItemCode・項目名）
   * @param {object} propRes     物件請求マスタ（物件名・請求先）
   * @param {object} partnerRes  請求先マスタ（請求先）
   * @returns {{items:Array<{code,name}>, props:Array<{name,partner}>, partners:Array<string>}}
   */
  function buildMasters_(itemRes, propRes, partnerRes) {
    var items = [];
    if (itemRes && itemRes.ok) (itemRes.rows || []).forEach(function(r) {
      var code = String((r && r.ItemCode) || '').trim();
      if (!code) return;
      var name = String((r && (r['項目名'] || r['品目'] || r['名称'])) || '').trim();
      items.push({ code: code, name: name });
    });

    var props = [];
    if (propRes && propRes.ok) (propRes.rows || []).forEach(function(r) {
      var name = String((r && r['物件名']) || '').trim();
      if (!name) return;
      props.push({ name: name, partner: String((r && r['請求先']) || '').trim() });
    });

    // 請求先の一覧＝請求先マスタ ∪ 物件請求マスタの請求先（清掃の無い請求先も拾う）
    var set = {};
    if (partnerRes && partnerRes.ok) (partnerRes.rows || []).forEach(function(r) {
      var p = String((r && r['請求先']) || '').trim();
      if (p) set[p] = true;
    });
    props.forEach(function(p) { if (p.partner) set[p.partner] = true; });
    var partners = Object.keys(set).sort();

    return { items: items, props: props, partners: partners };
  }

  /**
   * 止まった請求先（会社の都合で停止＝請求書が作られていない）の赤枠 HTML を作る。
   * - stops：getBillingStopList の stops 配列（[{yearMonth,billingName,reason,property,count}]）。
   * - yearMonth：表示中の月。渡されたら、その月（または月の無い行）だけに絞る。空なら全件。
   * - 1件も無ければ空文字（＝何も出さない）。
   */
  function renderStopBox_(stops, yearMonth) {
    var list = (stops || []).filter(function(s) {
      if (!s || !s.billingName) return false;
      if (yearMonth && s.yearMonth && s.yearMonth !== yearMonth) return false;
      return true;
    });
    if (!list.length) return '';
    var h = '<div class="bil-stop">';
    h += '<div class="sh">⚠ 請求書が作られていません（会社の都合で止めた請求先）</div>';
    h += '<table><thead><tr><th>請求先</th><th>理由</th><th>物件</th><th>件数</th></tr></thead><tbody>';
    list.forEach(function(s) {
      h += '<tr>' +
        '<td>' + esc(s.billingName) + '</td>' +
        '<td>' + esc(s.reason || '') + '</td>' +
        '<td>' + esc(s.property || '') + '</td>' +
        '<td class="num">' + esc(s.count != null && s.count !== '' ? s.count : '') + '</td>' +
        '</tr>';
    });
    h += '</tbody></table></div>';
    return h;
  }

  // ── Node.js テスト用エクスポート ─────────────────────────────────────────────
  if (typeof module !== 'undefined') {
    module.exports = {
      parseBillingSummary_:    parseBillingSummary_,
      parseBillingByProperty_: parseBillingByProperty_,
      toNum_:                  toNum_,
      formatYen_:              formatYen_,
      formatDueDate_:          formatDueDate_,
      formatTaxRate_:          formatTaxRate_,
      resolveYearMonth_:       resolveYearMonth_,
      sectionAmount_:          sectionAmount_,
      billingStats_:           billingStats_,
      csvGateReason_:          csvGateReason_,
      errJa_:                  errJa_,
      buildMasters_:           buildMasters_,
      csvDownloadReason_:      csvDownloadReason_,
      renderStopBox_:          renderStopBox_
    };
    return;
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // 以下はブラウザ専用コード
  // ─────────────────────────────────────────────────────────────────────────────

  // チェック保存 / 請求調整 / 追加対応 追記の書き込み API（B-3）を接続済み。
  var CHECK_WIRED = true;

  var S = {
    panelEl:  null,
    callApi:  null,
    data:     null,     // getBillingSource の返事
    status:   null,     // getBillingCheckStatus の返事
    stops:    null,     // getBillingStopList の返事（会社の都合で止めた請求先）
    selected: null,     // 選択中の請求先（billingName）
    filter:   '',       // 請求先フィルタ（'' = 全て）
    msg:      null,     // 画面上部の一時メッセージ {kind:'ok'|'warn', text}
    showAdjust: false,  // 請求調整フォームの開閉
    showAdd:    false,  // 明細を追加フォームの開閉
    busy:     false,    // 書き込み中（二重送信防止）
    masters:  null,     // {items,props,partners}（明細追加フォーム用・遅延読込）
    mastersLoading: false,
    view:     'invoice',// プレビューの見方：'invoice'（最終形）/ 'source'（元データ）
    dirty:    false,    // 調整・追加のあと＝作り直すと反映される
    rebuilding: false,  // 作り直し待ち（ポーリング中）
    rebuildTimer: null, // ポーリングの setTimeout id
    rebuildTries: 0     // ポーリング回数（上限ガード）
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
      '.bil-viewsw{display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.75rem;}',
      '.bil-vbtn{padding:0.3rem 0.9rem;border:1px solid var(--accent);border-radius:6px;background:var(--card);color:var(--accent);cursor:pointer;font-size:0.85rem;}',
      '.bil-vbtn.active{background:var(--accent);color:#fff;font-weight:bold;}',
      '.bil-vbtn:disabled{opacity:0.5;cursor:default;}',
      '.bil-rebuild{display:flex;align-items:center;gap:0.6rem;flex-wrap:wrap;margin-bottom:0.75rem;padding:0.5rem 0.6rem;background:#f7fafd;border:1px dashed var(--border);border-radius:8px;}',
      '.bil-banner{padding:0.5rem 0.75rem;border-radius:6px;margin-bottom:0.75rem;font-size:0.9rem;}',
      '.bil-banner.warn{background:var(--s-prob-bg);color:var(--s-prob-fg);border:1px solid #f3c0c0;}',
      '.bil-banner.info{background:var(--s-todo-bg);color:var(--s-todo-fg);border:1px solid var(--border);}',
      '.bil-layout{display:flex;gap:1rem;align-items:flex-start;flex-wrap:wrap;}',
      '.bil-list{flex:1 1 22rem;min-width:20rem;overflow-x:auto;}',
      '.bil-stop{margin-bottom:0.9rem;border:2px solid var(--s-prob-fg);border-radius:8px;overflow:hidden;}',
      '.bil-stop .sh{background:var(--s-prob-bg);color:var(--s-prob-fg);font-weight:bold;padding:0.5rem 0.75rem;}',
      '.bil-stop table{border-collapse:collapse;width:100%;font-size:0.85rem;}',
      '.bil-stop th,.bil-stop td{border:1px solid #f3c0c0;padding:0.35rem 0.5rem;text-align:left;vertical-align:top;}',
      '.bil-stop th{background:var(--s-prob-bg);color:var(--s-prob-fg);}',
      '.bil-stop td.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;}',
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
      '.bil-msg{padding:0.5rem 0.75rem;border-radius:6px;margin-bottom:0.75rem;font-size:0.9rem;}',
      '.bil-msg.ok{background:var(--s-done-bg);color:var(--s-done-fg);border:1px solid #a9d9bd;}',
      '.bil-msg.warn{background:var(--s-prob-bg);color:var(--s-prob-fg);border:1px solid #f3c0c0;}',
      '.bil-checked{color:var(--s-done-fg);font-weight:bold;}',
      '.bil-form{margin-top:0.75rem;padding:0.75rem;border:1px solid var(--border);border-radius:8px;background:#f9fcfe;}',
      '.bil-form h4{margin:0 0 0.5rem;font-size:0.9rem;}',
      '.bil-form label{display:block;font-size:0.8rem;color:var(--muted);margin:0.4rem 0 0.1rem;}',
      '.bil-form input,.bil-form select,.bil-form textarea{width:100%;box-sizing:border-box;padding:0.3rem 0.4rem;border:1px solid var(--border);border-radius:6px;background:var(--card);color:var(--fg);font-size:0.85rem;}',
      '.bil-form .req{color:var(--s-prob-fg);}',
      '.bil-form-row{display:flex;gap:0.6rem;flex-wrap:wrap;}',
      '.bil-form-row>div{flex:1 1 8rem;}',
      '.bil-form-actions{margin-top:0.6rem;display:flex;gap:0.5rem;}',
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
    if (r === 'no_freee_csv') return '請求書（最終形）はまだ作成されていません。「請求書を作り直す」を押すと作成します。';
    if (r === 'freee_csv_header_error') return ERR_JA.freee_csv_header_error;
    return '読み込みに失敗しました。時間をおいて再読み込みしてください。';
  }

  function mount(container, callApi) {
    S.panelEl    = container;
    S.callApi    = callApi;
    S.selected   = null;
    S.filter     = '';
    S.msg        = null;
    S.showAdjust = false;
    S.showAdd    = false;
    S.busy       = false;
    S.adjustDraft = {};
    S.addDraft    = {};
    S.masters       = null;
    S.mastersLoading = false;
    S.view        = 'invoice';
    S.dirty       = false;
    stopRebuild_();
    injectCss_();
    render_('<div class="bil-empty">読み込み中…</div>');
    load_();
  }

  function load_() {
    // 最終形＝getBillingInvoicePreview（FreeeInvoiceCsv）、元データ＝getBillingSource（12月つなぎ）
    var previewAction = (S.view === 'source') ? 'getBillingSource' : 'getBillingInvoicePreview';
    Promise.all([
      S.callApi({ action: previewAction }),
      S.callApi({ action: 'getBillingCheckStatus' }).catch(function() { return null; }),
      S.callApi({ action: 'getBillingStopList' }).catch(function() { return null; })
    ]).then(function(res) {
      S.data   = res[0] || {};
      S.status = res[1] || null;
      S.stops  = res[2] || null;
      // 既定の選択＝最初の請求先
      var ps = S.data.partners || [];
      if (ps.length && !ps.some(function(p) { return p.billingName === S.selected; })) {
        S.selected = ps[0].billingName;
      }
      renderData_();
    }).catch(function() {
      S.data = { ok: false, reason: '' };
      S.status = null;
      renderData_();
    });
  }

  /** 明細を追加フォーム用のマスタ（請求項目・物件・請求先）を遅延読込する */
  function loadMasters_() {
    if (S.masters || S.mastersLoading) return;
    S.mastersLoading = true;
    Promise.all([
      S.callApi({ action: 'masterSheetGet', sheetId: 'additional_master' }).catch(function() { return null; }),
      S.callApi({ action: 'masterSheetGet', sheetId: 'prop_billing_master' }).catch(function() { return null; }),
      S.callApi({ action: 'masterSheetGet', sheetId: 'partner_master' }).catch(function() { return null; })
    ]).then(function(res) {
      S.masters = buildMasters_(res[0], res[1], res[2]);
      S.mastersLoading = false;
      renderData_();
    }).catch(function() {
      S.masters = { items: [], props: [], partners: [] };
      S.mastersLoading = false;
      renderData_();
    });
  }

  /** getBillingCheckStatus の返事から partner→{checked,checkedBy,at} を引く map を作る */
  function checkMap_() {
    var map = {};
    var ps = (S.status && S.status.partners) || [];
    ps.forEach(function(p) {
      map[p.partner] = { checked: !!p.checked, checkedBy: p.checkedBy || '', at: p.at || '' };
    });
    return map;
  }

  /**
   * 書き込み API を呼び、結果メッセージを出して再読み込みする（二重送信防止つき）。
   * opts.dirty=true の操作（調整・追加・メモ）が成功したら、最終形は作り直しが要る印を立てる。
   */
  function doWrite_(body, okText, opts) {
    if (S.busy) return;
    S.busy = true;
    S.msg = { kind: 'ok', text: '保存中…' };
    renderData_();
    S.callApi(body).then(function(res) {
      if (res && res.ok) {
        S.msg = { kind: 'ok', text: okText };
        S.showAdjust = false;
        S.showAdd = false;
        S.adjustDraft = {};
        S.addDraft = {};
        if (opts && opts.dirty) S.dirty = true;
      } else {
        S.msg = { kind: 'warn', text: errJa_(res) };
      }
    }).catch(function() {
      S.msg = { kind: 'warn', text: '通信に失敗しました。時間をおいて、もう一度お試しください。' };
    }).then(function() {
      S.busy = false;
      load_();   // 成功・失敗どちらも最新状態を読み直す（msg は renderData_ で表示）
    });
  }

  function renderData_() {
    var data = S.data || {};
    var yearMonth = resolveYearMonth_(data, S.status) || '—';
    var html = '';

    // ヘッダー
    var stats = billingStats_(data);
    var cmap = checkMap_();
    var checkedCount = 0;
    (data.partners || []).forEach(function(p) { if (cmap[p.billingName] && cmap[p.billingName].checked) checkedCount++; });
    html += '<div class="bil-head">';
    html += '<span class="bil-month">対象月：' + esc(yearMonth) + '</span>';
    if (data.ok) {
      html += '<span class="bil-prog">チェック済 ' + checkedCount + ' / ' + stats.partnerCount + ' 件（チェック可 ' + stats.checkableCount + '）</span>';
      if (S.status && S.status.allChecked) html += '<span class="bil-badge ok">全チェック済</span>';
      if (stats.hasUnassigned) html += '<span class="bil-badge warn">請求先不明あり</span>';
    }
    html += '<button class="bil-reload" id="bil-reload-btn"' + (S.busy ? ' disabled' : '') + '>再読み込み</button>';
    html += '</div>';

    // プレビューの見方の切り替え（最終形／元データ）
    html += renderViewSwitch_();

    // 止まった請求先（会社の都合で停止＝請求書が作られていない）を上のほうに赤枠で出す。
    // 止まっていなければ何も出さない。シートが空・未生成でも崩れない。
    html += renderStopBox_((S.stops && S.stops.stops) || [], resolveYearMonth_(data, S.status));

    // 一時メッセージ（保存の結果・エラー）
    if (S.msg) html += '<div class="bil-msg ' + (S.msg.kind === 'warn' ? 'warn' : 'ok') + '">' + esc(S.msg.text) + '</div>';

    // 未生成・権限などのエラー
    if (!data.ok) {
      html += '<div class="bil-banner warn">' + esc(reasonText_(data)) + '</div>';
      // 最終形が空（まだ作っていない）→ 作り直すボタンを出す
      if (S.view === 'invoice' && data.reason === 'no_freee_csv') {
        html += renderRebuildBar_();
      }
      render_(html);
      bindEvents_();
      return;
    }

    if (data.monthMismatch) {
      html += '<div class="bil-banner warn">指定した月はまだ生成されていません（シートには別の月が入っています）。本体の請求.js で再生成してください。</div>';
    }

    // 最終形ビューでは「作り直す」バー（dirty のとき反映案内）
    if (S.view === 'invoice') html += renderRebuildBar_();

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
    html += renderAddForm_();
    html += renderCsvBar_(data);

    render_(html);
    bindEvents_();
  }

  /** プレビューの見方の切り替え（請求書＝最終形／元データ） */
  function renderViewSwitch_() {
    var inv = (S.view !== 'source');
    var h = '<div class="bil-viewsw">';
    h += '<button class="bil-vbtn' + (inv ? ' active' : '') + '" data-act="view-invoice"' + (S.busy ? ' disabled' : '') + '>請求書（最終形）</button>';
    h += '<button class="bil-vbtn' + (!inv ? ' active' : '') + '" data-act="view-source"' + (S.busy ? ' disabled' : '') + '>元データ</button>';
    h += '<span class="bil-hint">' + (inv ? 'freee に出す最終形（FreeeInvoiceCsv）を表示しています。' : '清掃・備品・追加対応の元データ（つなぎ）を表示しています。') + '</span>';
    h += '</div>';
    return h;
  }

  /** 「請求書を作り直す」バー（最終形ビュー）。作成待ち・反映案内もここに出す。 */
  function renderRebuildBar_() {
    var h = '<div class="bil-rebuild">';
    h += '<button class="bil-btn" data-act="rebuild"' + ((S.busy || S.rebuilding) ? ' disabled' : '') + '>請求書を作り直す</button>';
    if (S.rebuilding) {
      h += '<span class="bil-hint">作成待ち…（本体が最終形を作成しています。しばらくお待ちください）</span>';
    } else if (S.dirty) {
      h += '<span class="bil-hint" style="color:var(--s-prob-fg)">調整・追加・メモの変更は「請求書を作り直す」と最終形に反映されます。</span>';
    } else {
      h += '<span class="bil-hint">元データ（調整・追加）を変えたら、作り直すと最終形に反映されます。</span>';
    }
    h += '</div>';
    return h;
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
    var due = formatDueDate_(p.dueDate);
    if (due) meta.push('支払期日：' + esc(due));
    h += '<div class="bil-inv-meta">' + meta.join('　/　') + '</div>';

    (p.sections || []).forEach(function(sec) {
      h += renderSection_(sec);
    });

    h += '<div class="bil-total">合計（内税）：' + yen_(p.total) + '</div>';

    if (p.note) h += '<div class="bil-note">備考：' + esc(p.note) + '</div>';
    if (p.over500) h += '<div class="bil-warns">⚠ 明細が freee の上限（500行）に近づいています。請求書を分けることを検討してください。</div>';

    var warns = (p.warnings || []);
    if (warns.length) h += renderWarnings_(warns);

    // 操作ボタン（チェック／調整）
    var cst = checkMap_()[p.billingName] || { checked: false };
    h += '<div class="bil-actions">';
    if (cst.checked) {
      h += '<span class="bil-checked">✓ チェック済' + (cst.checkedBy ? '（' + esc(cst.checkedBy) + '）' : '') + '</span>';
      h += '<button class="bil-btn ghost" data-act="uncheck"' + (S.busy ? ' disabled' : '') + '>チェックを取消</button>';
    } else if (p.checkable) {
      h += '<button class="bil-btn" data-act="check"' + (S.busy ? ' disabled' : '') + '>このオーナーをチェック済みにする</button>';
    } else {
      h += '<button class="bil-btn" disabled>要確認を直すとチェックできます</button>';
    }
    h += '<button class="bil-btn ghost" data-act="toggle-adjust"' + (S.busy ? ' disabled' : '') + '>' +
      (S.showAdjust ? '請求調整を閉じる' : '請求調整を追加（除外／追加）') + '</button>';
    h += '<button class="bil-btn ghost" data-act="add-for-partner"' + (S.busy ? ' disabled' : '') + '>この請求先に明細を追加</button>';
    h += '</div>';

    if (S.showAdjust) h += renderAdjustForm_(p);

    h += '</div>';
    return h;
  }

  function dval_(obj, key) {
    return esc((obj && obj[key] != null) ? obj[key] : '');
  }

  /** 請求調整フォーム（除外／追加・理由必須）。請求先・対象月はプレビューから固定。 */
  function renderAdjustForm_(p) {
    var ym = (S.data && S.data.yearMonth) || '';
    var d = S.adjustDraft || {};
    var kindAdd = (d.kind === '追加');
    var h = '<div class="bil-form" id="bil-adjust-form">';
    h += '<h4>請求調整を追加（' + esc(p.billingName) + ' / ' + esc(ym) + '）</h4>';
    h += '<div class="bil-hint">元データは書き換えません。ここで積んだ「除外／追加」を、一括 CSV のときに重ねます（上書きは後段）。</div>';
    h += '<div class="bil-form-row">';
    h += '<div><label>種別 <span class="req">*</span></label><select id="adj-kind">' +
      '<option value="除外"' + (kindAdd ? '' : ' selected') + '>除外（この明細を落とす）</option>' +
      '<option value="追加"' + (kindAdd ? ' selected' : '') + '>追加（1行足す）</option></select></div>';
    h += '<div><label>物件（PropertyName）</label><input id="adj-property" value="' + dval_(d, 'property') + '" placeholder="除外は物件か項目が必要"></div>';
    h += '<div><label>項目（摘要／清掃・ItemCode 等）</label><input id="adj-item" value="' + dval_(d, 'item') + '" placeholder="追加は摘要として使う"></div>';
    h += '</div>';
    h += '<div class="bil-form-row">';
    h += '<div><label>元の値（監査用・任意）</label><input id="adj-orig" value="' + dval_(d, 'orig') + '"></div>';
    h += '<div><label>調整後の値（追加は金額・必須）</label><input id="adj-new" value="' + dval_(d, 'new') + '" placeholder="例 5000"></div>';
    h += '</div>';
    h += '<label>理由 <span class="req">*</span></label><input id="adj-reason" value="' + dval_(d, 'reason') + '" placeholder="なぜ直すか（必須）">';
    h += '<div class="bil-form-actions">';
    h += '<button class="bil-btn" data-act="submit-adjust"' + (S.busy ? ' disabled' : '') + '>保存する</button>';
    h += '<button class="bil-btn ghost" data-act="toggle-adjust">閉じる</button>';
    h += '</div></div>';
    return h;
  }

  /**
   * 明細を追加するフォーム（追加対応請求 へ1行 append）。
   * - 請求項目は「追加対応マスタ」（masterSheetGet）から選ぶ＝文字を打たない（§8）。
   * - 請求先を選ぶと物件を絞れる。清掃の無い請求先にも明細を足せる（§8・入口）。
   * 請求先に依らず PropertyName で入り、金額の計算は本体がまとめて行う。
   */
  function renderAddForm_() {
    var h = '<div class="bil-csvbar" style="border-style:solid;">';
    h += '<button class="bil-btn ghost" data-act="toggle-add"' + (S.busy ? ' disabled' : '') + '>' +
      (S.showAdd ? '明細の追加を閉じる' : '＋ 明細を追加（請求項目から選ぶ・清掃の無い請求先も）') + '</button>';
    h += '<span class="bil-hint">請求項目（追加対応マスタ）から選んで、追加対応請求に1行足します。金額の計算は本体がまとめて行います。</span>';
    h += '</div>';
    if (!S.showAdd) return h;

    if (!S.masters) {
      h += '<div class="bil-form"><div class="bil-empty">請求項目・物件の一覧を読み込み中…</div></div>';
      return h;
    }

    var d = S.addDraft || {};
    var partners = S.masters.partners || [];
    var items    = S.masters.items || [];
    // 物件は選択中の請求先で絞る（未選択なら全件）
    var props = (S.masters.props || []).filter(function(p) { return !d.partner || p.partner === d.partner; });

    h += '<div class="bil-form" id="bil-add-form">';
    h += '<h4>明細を追加</h4>';
    h += '<div class="bil-hint">請求先を選ぶと物件を絞れます。清掃の無い請求先（管理費だけ等）にも明細を足せます。</div>';

    h += '<div class="bil-form-row">';
    h += '<div><label>請求先</label><select id="add-partner"><option value="">（すべて）</option>';
    partners.forEach(function(p) { h += '<option value="' + esc(p) + '"' + (p === d.partner ? ' selected' : '') + '>' + esc(p) + '</option>'; });
    h += '</select></div>';
    h += '<div><label>物件 <span class="req">*</span></label><select id="add-property"><option value="">（選択）</option>';
    props.forEach(function(p) { h += '<option value="' + esc(p.name) + '"' + (p.name === d.property ? ' selected' : '') + '>' + esc(p.name) + '</option>'; });
    h += '</select></div>';
    h += '<div><label>日付 <span class="req">*</span></label><input id="add-date" value="' + dval_(d, 'date') + '" placeholder="YYYY-MM-DD"></div>';
    h += '</div>';

    h += '<div class="bil-form-row">';
    h += '<div><label>請求項目 <span class="req">*</span></label><select id="add-itemcode"><option value="">（選択）</option>';
    items.forEach(function(it) {
      var lbl = it.code + (it.name ? '　—　' + it.name : '');
      h += '<option value="' + esc(it.code) + '"' + (it.code === d.itemcode ? ' selected' : '') + '>' + esc(lbl) + '</option>';
    });
    h += '</select></div>';
    h += '<div><label>数量</label><input id="add-qty" value="' + dval_(d, 'qty') + '" placeholder="数字"></div>';
    h += '<div><label>実費額</label><input id="add-cost" value="' + dval_(d, 'cost') + '" placeholder="数字"></div>';
    h += '</div>';

    if (!items.length) h += '<div class="bil-hint" style="color:var(--s-prob-fg)">請求項目がありません（追加対応マスタが未セットアップの可能性）。</div>';

    h += '<label>備考</label><input id="add-note" value="' + dval_(d, 'note') + '">';
    h += '<div class="bil-form-actions">';
    h += '<button class="bil-btn" data-act="submit-add"' + (S.busy ? ' disabled' : '') + '>保存する</button>';
    h += '<button class="bil-btn ghost" data-act="toggle-add">閉じる</button>';
    h += '</div></div>';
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
        '<td>' + esc(formatTaxRate_(ln.taxRate)) + '</td>' +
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
    var reason = csvDownloadReason_(S.status);
    var canDownload = (reason === '');
    var h = '<div class="bil-csvbar">';
    h += '<button class="bil-btn" data-act="download-csv"' + ((canDownload && !S.busy) ? '' : ' disabled') + '>CSV をダウンロード</button>';
    h += '<span class="bil-hint">' + esc(canDownload ? '全オーナーがチェック済みです。freee にインポートできます。' : reason) + '</span>';
    h += '</div>';
    return h;
  }

  function render_(html) {
    if (S.panelEl) S.panelEl.innerHTML = html;
  }

  function val_(id) {
    var el = document.getElementById(id);
    return el ? String(el.value || '').trim() : '';
  }

  function bindEvents_() {
    if (!S.panelEl) return;

    var reload = document.getElementById('bil-reload-btn');
    if (reload) reload.addEventListener('click', function() {
      if (S.busy) return;
      S.msg = null;
      load_();
    });

    var filter = document.getElementById('bil-filter');
    if (filter) filter.addEventListener('change', function() {
      S.filter = filter.value || '';
      renderData_();
    });

    var rows = S.panelEl.querySelectorAll('.bil-row');
    Array.prototype.forEach.call(rows, function(tr) {
      tr.addEventListener('click', function() {
        if (S.busy) return;
        S.selected    = tr.getAttribute('data-partner');
        S.showAdjust  = false;      // 調整フォームは請求先ごと
        S.adjustDraft = {};
        S.msg         = null;
        renderData_();
      });
    });

    // 請求先を変えたら物件の選択肢を絞り直す（他の入力は下書きに退避して保つ）
    var addPartner = document.getElementById('add-partner');
    if (addPartner) addPartner.addEventListener('change', function() {
      captureAddDraft_();
      S.addDraft.property = '';   // 請求先が変わったら物件は選び直し
      renderData_();
    });

    var btns = S.panelEl.querySelectorAll('[data-act]');
    Array.prototype.forEach.call(btns, function(b) {
      b.addEventListener('click', function() { handleAct_(b.getAttribute('data-act')); });
    });
  }

  function handleAct_(act) {
    if (S.busy && act.indexOf('toggle') !== 0 && act.indexOf('view-') !== 0) return;
    // 最終形が空（no_freee_csv）のときは S.data.yearMonth が無いので、チェック状態の月で補う
    var ym = (S.data && S.data.yearMonth) || (S.status && S.status.yearMonth) || '';

    if (act === 'view-invoice' || act === 'view-source') {
      var v = (act === 'view-source') ? 'source' : 'invoice';
      if (v === S.view) return;
      S.view = v;
      S.msg = null;
      render_('<div class="bil-empty">読み込み中…</div>');
      load_();
      return;
    }

    if (act === 'rebuild')      { requestRebuild_(ym); return; }
    if (act === 'download-csv') { downloadCsv_(ym); return; }

    if (act === 'toggle-adjust') { S.showAdjust = !S.showAdjust; S.adjustDraft = {}; S.msg = null; renderData_(); return; }
    if (act === 'toggle-add')    { S.showAdd    = !S.showAdd;    S.addDraft    = {}; S.msg = null; if (S.showAdd) loadMasters_(); renderData_(); return; }
    if (act === 'add-for-partner') {   // プレビューの「この請求先に明細を追加」
      S.showAdd   = true;
      S.addDraft  = { partner: S.selected || '' };
      S.msg       = null;
      loadMasters_();
      renderData_();
      return;
    }

    if (act === 'check') {
      doWrite_({ action: 'saveBillingCheck', yearMonth: ym, partner: S.selected }, 'チェック済みにしました。');
      return;
    }
    if (act === 'uncheck') {
      doWrite_({ action: 'clearBillingCheck', yearMonth: ym, partner: S.selected }, 'チェックを取り消しました。');
      return;
    }

    if (act === 'submit-adjust') {
      var d = {
        kind:     val_('adj-kind') || '除外',
        property: val_('adj-property'),
        item:     val_('adj-item'),
        orig:     val_('adj-orig'),
        'new':    val_('adj-new'),
        reason:   val_('adj-reason')
      };
      S.adjustDraft = d;
      // 画面側の軽い確認（詳しい検証は GAS 側でも行い、日本語で返す）
      if (!d.reason) { S.msg = { kind: 'warn', text: ERR_JA.reason_required }; renderData_(); return; }
      if (d.kind === '除外' && !d.property && !d.item) { S.msg = { kind: 'warn', text: ERR_JA.target_required }; renderData_(); return; }
      if (d.kind === '追加' && (!d.item || d['new'] === '')) { S.msg = { kind: 'warn', text: ERR_JA.add_fields_required }; renderData_(); return; }
      doWrite_({
        action: 'addBillingAdjustment', yearMonth: ym, partner: S.selected,
        kind: d.kind, property: d.property, item: d.item,
        origValue: d.orig, newValue: d['new'], reason: d.reason
      }, '請求調整を保存しました（' + d.kind + '）。', { dirty: true });
      // 下書きは doWrite_ の成功時にクリアする（サーバーエラー時は残して再入力を省く）
      return;
    }

    if (act === 'submit-add') {
      var a = captureAddDraft_();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(a.date)) { S.msg = { kind: 'warn', text: ERR_JA.invalid_date }; renderData_(); return; }
      if (!a.property) { S.msg = { kind: 'warn', text: ERR_JA.property_required }; renderData_(); return; }
      if (!a.itemcode) { S.msg = { kind: 'warn', text: ERR_JA.item_code_required }; renderData_(); return; }
      doWrite_({
        action: 'addAdditionalBilling', date: a.date, property: a.property, itemCode: a.itemcode,
        qty: a.qty, actualCost: a.cost, note: a.note
      }, '明細（追加対応）を保存しました。', { dirty: true });
      return;
    }
  }

  // ── 作り直し（requestBillingRebuild → getBillingRebuildStatus ポーリング）──────

  var REBUILD_POLL_MS = 20000;   // 数十秒おき
  var REBUILD_MAX_TRIES = 30;    // 約10分であきらめる（取りこぼし防止）

  function stopRebuild_() {
    if (S.rebuildTimer) { clearTimeout(S.rebuildTimer); S.rebuildTimer = null; }
    S.rebuilding = false;
    S.rebuildTries = 0;
  }

  function requestRebuild_(ym) {
    if (S.busy || S.rebuilding) return;
    S.busy = true;
    S.msg = { kind: 'ok', text: '作り直しを依頼しています…' };
    renderData_();
    S.callApi({ action: 'requestBillingRebuild', yearMonth: ym }).then(function(res) {
      S.busy = false;
      if (res && res.ok) {
        // 追記できた／既に未処理あり、どちらも作成待ちとしてポーリング開始
        S.rebuilding = true;
        S.rebuildTries = 0;
        S.msg = { kind: 'ok', text: '作成待ち…（本体が最終形を作成しています）' };
        renderData_();
        S.rebuildTimer = setTimeout(pollRebuild_, REBUILD_POLL_MS);
      } else {
        S.msg = { kind: 'warn', text: errJa_(res) };
        renderData_();
      }
    }).catch(function() {
      S.busy = false;
      S.msg = { kind: 'warn', text: '通信に失敗しました。時間をおいて、もう一度お試しください。' };
      renderData_();
    });
  }

  function pollRebuild_() {
    S.rebuildTries++;
    S.callApi({ action: 'getBillingRebuildStatus' }).then(function(res) {
      var req = res && res.ok ? res.request : null;
      var status = req ? req.status : null;
      if (status === '完了') {
        stopRebuild_();
        S.dirty = false;
        S.msg = { kind: 'ok', text: '請求書を作り直しました。最終形を読み直します。' };
        load_();
        return;
      }
      if (S.rebuildTries >= REBUILD_MAX_TRIES) {
        stopRebuild_();
        S.msg = { kind: 'warn', text: 'まだ作成中のようです。あとで「再読み込み」で確認してください。' };
        renderData_();
        return;
      }
      // まだ未処理 → 作成待ちのまま次のポーリング
      S.msg = { kind: 'ok', text: '作成待ち…（本体が最終形を作成しています）' };
      renderData_();
      S.rebuildTimer = setTimeout(pollRebuild_, REBUILD_POLL_MS);
    }).catch(function() {
      if (S.rebuildTries >= REBUILD_MAX_TRIES) { stopRebuild_(); renderData_(); return; }
      S.rebuildTimer = setTimeout(pollRebuild_, REBUILD_POLL_MS);
    });
  }

  // ── CSV ダウンロード ─────────────────────────────────────────────────────────

  function downloadCsv_(ym) {
    if (S.busy) return;
    S.busy = true;
    S.msg = { kind: 'ok', text: 'CSV を取得しています…' };
    renderData_();
    S.callApi({ action: 'getFreeeInvoiceCsv', yearMonth: ym }).then(function(res) {
      S.busy = false;
      if (res && res.ok && typeof res.csv === 'string') {
        saveCsvFile_(res.filename || ('freee_invoice_' + (ym || '') + '.csv'), res.csv);
        S.msg = { kind: 'ok', text: 'CSV をダウンロードしました（' + (res.rowCount != null ? res.rowCount + ' 行・' : '') + 'freee にインポートできます）。' };
      } else {
        // not_all_checked は reason をあわせて日本語で
        S.msg = { kind: 'warn', text: errJa_({ error: (res && res.error), reason: (res && res.reason) }) };
      }
      renderData_();
    }).catch(function() {
      S.busy = false;
      S.msg = { kind: 'warn', text: '通信に失敗しました。時間をおいて、もう一度お試しください。' };
      renderData_();
    });
  }

  /** CSV 文字列を、返ってきたまま（変換なし）ファイルとして保存する */
  function saveCsvFile_(filename, csv) {
    var blob = new Blob([csv], { type: 'text/csv' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function() { URL.revokeObjectURL(url); }, 1000);
  }

  /** 明細を追加フォームの現在値を S.addDraft に読み取って返す（再描画で値を失わないため） */
  function captureAddDraft_() {
    var a = {
      partner:  val_('add-partner'),
      property: val_('add-property'),
      date:     val_('add-date'),
      itemcode: val_('add-itemcode'),
      qty:      val_('add-qty'),
      cost:     val_('add-cost'),
      note:     val_('add-note')
    };
    S.addDraft = a;
    return a;
  }

  global.PcSales = {
    mount:                   mount,
    _parseBillingSummary:    parseBillingSummary_,
    _parseBillingByProperty: parseBillingByProperty_,
    _formatYen:              formatYen_,
    _formatDueDate:          formatDueDate_,
    _formatTaxRate:          formatTaxRate_,
    _resolveYearMonth:       resolveYearMonth_,
    _sectionAmount:          sectionAmount_,
    _billingStats:           billingStats_,
    _csvGateReason:          csvGateReason_,
    _errJa:                  errJa_,
    _buildMasters:           buildMasters_,
    _csvDownloadReason:      csvDownloadReason_
  };

})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : {}));
