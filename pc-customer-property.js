/**
 * PC 管理画面 — 顧客・物件タブ（CP-2）
 * window.PcCustomerProperty.mount(container, callApi) で使う。
 * pc-admin.html が「顧客・物件」タブ（data-tab="custprop"）として読み込む。
 *
 * callApi(body): Promise<object>  ← pc-admin.html の callApi と同じシグネチャ
 *
 * データ元：DispatchHub GAS の読み取り合成 API（CP-1・CP-3。すべて ADMIN・読むだけ）。
 *   listProperties {q, area}  … 物件の軽い一覧（入室情報は含まない）
 *   getProperty    {property} … 1物件の詳細（ICalLinks＋物件請求マスタ＋PropertyGeo＋PropertyDefaults）
 *   listCustomers  {q}        … 請求先の軽い一覧
 *   getCustomer    {partner}  … 1請求先の詳細（請求先マスタ＋FreeePartners(読)＋物件一覧＋当月の請求/チェック状態）
 * 返事の形：src/CustomerProperty.js、計画書 cleaninghub docs/plans/2026-12-22-customer-property.md（§6）。
 *
 * この段階（CP-2）は「表示だけ」。編集は作らない（保存 API は CP-4 以降で既存の
 *   masterUpdateProperty／masterSheetUpdate に接続する）。
 *
 * 画面の約束：
 *   - 顧客と物件を相互にリンクする（物件詳細の「請求先」→顧客詳細、顧客詳細の物件一覧→物件詳細）。
 *   - 入室情報（Password・CheckinTime）は物件の「詳細」だけに出す。一覧には出さない（API も返さない）。
 *   - 公開リポジトリのため、実在の物件名・オーナー名・金額・住所はコード・テストに入れない。
 */
(function(global) {
  'use strict';

  // ── 数値・金額・表示のユーティリティ（純関数）─────────────────────────────

  function toNum_(v) {
    if (typeof v === 'number') return v;
    var n = Number(String(v == null ? '' : v).replace(/[,¥円\s]/g, ''));
    return isFinite(n) ? n : 0;
  }

  /** 1234567 → '¥1,234,567'。空・非数は '—'。 */
  function formatYen_(v) {
    if (v == null || v === '') return '—';
    return '¥' + toNum_(v).toLocaleString('en-US', { maximumFractionDigits: 0 });
  }

  /** 値があればそのまま、空なら '—'。 */
  function fmtVal_(v) {
    return (v == null || v === '') ? '—' : String(v);
  }

  // FreeePartners のキー列（請求先名と一致する通称列）。連絡先の一覧では重複なので省く。
  var FREEE_KEY_COL_ = '名前（通称）';

  // 物件請求マスタの表示順（請求先は相互リンクにするため isPartner で印を付ける）。
  var PROP_BILLING_LABELS_ = ['単価', '請求先', '請求書グループ', 'リネン', '備品代行', 'ごみ回収', '備考'];
  // 金額として ¥ 表示にする列。
  var YEN_FIELDS_ = { '単価': true, '備品代行費の金額': true, 'ゴミ回収の対応費': true, 'ゴミ回収の袋単価': true };

  // ── 物件詳細の行づくり（純関数。{label, value, ...} の配列を返す）──────────

  /** 入室情報（この画面の詳細だけに出す）。Password・CheckinTime を必ず行として返す。 */
  function propEntryRows_(data) {
    var ical = (data && data.ical) || {};
    return [
      { label: 'チェックイン', value: fmtVal_(ical.checkinTime) },
      { label: 'パスワード',   value: fmtVal_(ical.password), sensitive: true }
    ];
  }

  /** iCal・取り込みのブロック。 */
  function propIcalRows_(data) {
    var ical = (data && data.ical) || {};
    return [
      { label: 'iCal URL',      value: fmtVal_(ical.iCalURL) },
      { label: 'マニュアルURL',  value: fmtVal_(ical.manualUrl) },
      { label: '取り込み元',     value: fmtVal_(ical.source) },
      { label: 'カレンダーID',   value: fmtVal_(ical.calendarId) },
      { label: 'カレンダー同期', value: fmtVal_(ical.calendarSyncEnabled) },
      { label: '通知',          value: fmtVal_(ical.notifyEnabled) }
    ];
  }

  /** 住所（PropertyGeo。lat/lng は参考表示）。 */
  function propGeoRows_(data) {
    var geo = (data && data.geo) || { found: false, fields: {} };
    var f = geo.fields || {};
    var rows = [{ label: '住所', value: fmtVal_(f.address) }];
    if (f.lat !== '' && f.lat != null) rows.push({ label: '緯度・経度', value: fmtVal_(f.lat) + ', ' + fmtVal_(f.lng) });
    return rows;
  }

  /** 単価・請求（物件請求マスタ）。請求先は isPartner で印（相互リンク用）。 */
  function propBillingRows_(data) {
    var billing = (data && data.billing) || { found: false, fields: {} };
    var f = billing.fields || {};
    return PROP_BILLING_LABELS_.map(function(label) {
      var row = { label: label, value: YEN_FIELDS_[label] ? formatYen_(f[label]) : fmtVal_(f[label]) };
      if (label === '請求先') { row.isPartner = true; row.partner = fmtVal_(f['請求先']); }
      return row;
    });
  }

  /** 物件の属性（ICalLinks）。 */
  function propAttrRows_(data) {
    var ical = (data && data.ical) || {};
    return [
      { label: 'エリア',        value: fmtVal_(ical.area) },
      { label: '表示名',        value: fmtVal_(ical.displayName) },
      { label: 'オーナー',      value: fmtVal_(ical.owner) },
      { label: 'リネン種別',    value: fmtVal_(ical.linenType) },
      { label: '既定の清掃員',  value: fmtVal_(ical.defaultCleaner) },
      { label: 'アルバム必須',  value: fmtVal_(ical.albumRequired) },
      { label: '清掃時間(h)',   value: fmtVal_(ical.cleanHours) },
      { label: '有効',          value: fmtVal_(ical.active) }
    ];
  }

  /** 請求先の食い違い（ICalLinks.BillingTo ≠ 物件請求マスタ.請求先）の注意文。無ければ ''。 */
  function mismatchNote_(data) {
    var m = data && data.billingMismatch;
    if (!m || !m.mismatch) return '';
    return 'ICalLinks の請求先（' + fmtVal_(m.icalBillingTo) + '）と ' +
      '物件請求マスタの請求先（' + fmtVal_(m.billingMasterPartner) + '）が食い違っています。' +
      '請求の正本は物件請求マスタです。';
  }

  // ── 顧客詳細の行づくり（純関数）────────────────────────────────────────────

  /** 連絡先（FreeePartners・読むだけ）。ヘッダー順で、空とキー列は除く。 */
  function custContactRows_(data) {
    var freee = (data && data.freee) || { found: false, fields: {} };
    var f = freee.fields || {};
    var rows = [];
    Object.keys(f).forEach(function(key) {
      if (!key || key === FREEE_KEY_COL_) return;
      var v = f[key];
      if (v == null || v === '') return;
      rows.push({ label: key, value: String(v) });
    });
    return rows;
  }

  /** 送付（請求先マスタ）。 */
  function custSendRows_(data) {
    var f = ((data && data.master) || {}).fields || {};
    return [
      { label: '送付方法', value: fmtVal_(f['送付方法']) },
      { label: '送付先',   value: fmtVal_(f['送付先']) },
      { label: '宛先メモ', value: fmtVal_(f['宛先メモ']) }
    ];
  }

  /** 請求ルール（請求先マスタ）。金額列は ¥ 表示。 */
  function custRuleRows_(data) {
    var f = ((data && data.master) || {}).fields || {};
    var labels = ['請求書グループ', '件名パターン', '支払期日',
      '備品代行費の方式', '備品代行費の名称', '備品代行費の金額', '備品実費のまとめ方',
      'ゴミ回収の方式', 'ゴミ回収の対応費', 'ゴミ回収の袋単価', '請求書の備考', 'エリア', '別名'];
    return labels.map(function(label) {
      return { label: label, value: YEN_FIELDS_[label] ? formatYen_(f[label]) : fmtVal_(f[label]) };
    });
  }

  /**
   * 当月の請求・入金の状態を表示用にまとめる。
   * 返り値：{ text, cls, warnings } — cls は 'ok' / 'warn' / 'muted'。
   */
  function billingStatusView_(data) {
    var b = (data && data.billing) || { available: false };
    if (!b.available) return { text: '当月の請求データはまだありません', cls: 'muted', warnings: [] };
    var warnings = b.warnings || [];
    if (!b.found) return { text: (b.yearMonth || '') + ' の請求はありません', cls: 'muted', warnings: warnings };
    var parts = [];
    if (b.yearMonth) parts.push(b.yearMonth);
    parts.push('合計 ' + formatYen_(b.total));
    parts.push('明細 ' + toNum_(b.detailCount) + ' 件');
    parts.push(b.checked ? 'チェック済み' : '未チェック');
    return { text: parts.join(' ・ '), cls: b.checked ? 'ok' : 'warn', warnings: warnings };
  }

  // ── Node.js テスト用エクスポート（DOM に触る前に return する）────────────────
  if (typeof module !== 'undefined') {
    module.exports = {
      toNum_:            toNum_,
      formatYen_:        formatYen_,
      fmtVal_:           fmtVal_,
      propEntryRows_:    propEntryRows_,
      propIcalRows_:     propIcalRows_,
      propGeoRows_:      propGeoRows_,
      propBillingRows_:  propBillingRows_,
      propAttrRows_:     propAttrRows_,
      mismatchNote_:     mismatchNote_,
      custContactRows_:  custContactRows_,
      custSendRows_:     custSendRows_,
      custRuleRows_:     custRuleRows_,
      billingStatusView_: billingStatusView_
    };
    return;
  }

  // ── ここから下はブラウザ（DOM）────────────────────────────────────────────

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  var S = {
    panelEl: null,
    callApi: null,
    mode: 'property',        // 'property' | 'customer'（左の一覧がどちらか）
    query: '',
    lists: {},               // { property: [...], customer: [...] }（取得済みキャッシュ）
    listLoading: false,
    detailKind: null,        // 'property' | 'customer'
    detailKey: null,         // 物件名 / 請求先名
    detail: null,
    detailLoading: false
  };

  function injectCss_() {
    if (document.getElementById('pc-custprop-css')) return;
    var st = document.createElement('style');
    st.id = 'pc-custprop-css';
    st.textContent = [
      '.cp-head{display:flex;align-items:center;gap:0.75rem;flex-wrap:wrap;margin-bottom:0.75rem;}',
      '.cp-sw{display:flex;gap:0.4rem;}',
      '.cp-swbtn{padding:0.3rem 0.9rem;border:1px solid var(--accent);border-radius:6px;background:var(--card);color:var(--accent);cursor:pointer;font-size:0.9rem;}',
      '.cp-swbtn.active{background:var(--accent);color:#fff;font-weight:bold;}',
      '.cp-search{padding:0.3rem 0.5rem;border:1px solid var(--border);border-radius:6px;background:var(--card);color:var(--fg);min-width:12rem;}',
      '.cp-layout{display:flex;gap:1rem;align-items:flex-start;flex-wrap:wrap;}',
      '.cp-list{flex:1 1 20rem;min-width:17rem;max-height:70vh;overflow:auto;border:1px solid var(--border);border-radius:8px;}',
      '.cp-detail{flex:2 1 28rem;min-width:22rem;}',
      '.cp-li{display:flex;justify-content:space-between;gap:0.5rem;padding:0.4rem 0.6rem;border-bottom:1px solid var(--border);cursor:pointer;}',
      '.cp-li:hover{background:#f3f8fc;}',
      '.cp-li.sel{background:var(--band-bg);color:var(--band-fg);}',
      '.cp-li-sub{font-size:0.78rem;color:var(--muted);}',
      '.cp-li.sel .cp-li-sub{color:var(--band-fg);}',
      '.cp-flag{color:var(--s-prob-fg);font-weight:bold;margin-left:0.3rem;}',
      '.cp-card{background:var(--card);border:1px solid var(--border);border-radius:8px;padding:0.9rem 1rem;margin-bottom:0.9rem;}',
      '.cp-title{font-size:1.15rem;font-weight:bold;color:var(--accent-dark);margin-bottom:0.2rem;}',
      '.cp-sec{font-weight:bold;margin:0.9rem 0 0.4rem;color:var(--accent-dark);border-bottom:1px solid var(--border);padding-bottom:0.2rem;}',
      '.cp-sec:first-child{margin-top:0;}',
      '.cp-tbl{border-collapse:collapse;width:100%;font-size:0.88rem;}',
      '.cp-tbl th,.cp-tbl td{border:1px solid var(--border);padding:0.3rem 0.5rem;text-align:left;vertical-align:top;}',
      '.cp-tbl th{background:var(--th-bg);white-space:nowrap;width:9rem;}',
      '.cp-link{color:var(--accent);cursor:pointer;text-decoration:underline;}',
      '.cp-badge{display:inline-block;padding:0.1rem 0.5rem;border-radius:10px;font-size:0.78rem;font-weight:bold;}',
      '.cp-badge.ok{background:var(--s-done-bg);color:var(--s-done-fg);}',
      '.cp-badge.warn{background:var(--s-prob-bg);color:var(--s-prob-fg);}',
      '.cp-badge.muted{background:var(--th-bg);color:var(--muted);}',
      '.cp-note{margin:0.4rem 0;padding:0.5rem 0.6rem;border-radius:6px;font-size:0.85rem;}',
      '.cp-note.warn{background:var(--s-prob-bg);color:var(--s-prob-fg);border:1px solid #f3c0c0;}',
      '.cp-note.info{background:#f7fafd;color:var(--muted);border:1px dashed var(--border);}',
      '.cp-empty{color:var(--muted);padding:0.75rem 0;}',
      '.cp-proplist{list-style:none;margin:0;padding:0;}',
      '.cp-proplist li{padding:0.3rem 0;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;gap:0.5rem;}'
    ].join('');
    document.head.appendChild(st);
  }

  // ── 画面の描画 ─────────────────────────────────────────────────────────────

  function render_() {
    var p = S.panelEl;
    if (!p) return;
    p.innerHTML =
      '<div class="cp-head">' +
        '<div class="cp-sw">' +
          '<button class="cp-swbtn' + (S.mode === 'property' ? ' active' : '') + '" data-mode="property">物件</button>' +
          '<button class="cp-swbtn' + (S.mode === 'customer' ? ' active' : '') + '" data-mode="customer">顧客</button>' +
        '</div>' +
        '<input class="cp-search" id="cp-search" type="search" placeholder="' +
          (S.mode === 'property' ? '物件名で検索' : '請求先・別名で検索') + '" value="' + esc(S.query) + '">' +
      '</div>' +
      '<div class="cp-layout">' +
        '<div class="cp-list" id="cp-list"></div>' +
        '<div class="cp-detail" id="cp-detail"></div>' +
      '</div>';

    p.querySelectorAll('.cp-swbtn').forEach(function(btn) {
      btn.addEventListener('click', function() { switchMode_(btn.getAttribute('data-mode')); });
    });
    var search = p.querySelector('#cp-search');
    var timer = null;
    search.addEventListener('input', function() {
      S.query = search.value;
      if (timer) clearTimeout(timer);
      timer = setTimeout(function() { reloadList_(); }, 250);
    });

    renderList_();
    renderDetail_();
  }

  function switchMode_(mode) {
    if (mode !== 'property' && mode !== 'customer') return;
    if (mode === S.mode) return;
    S.mode = mode;
    S.query = '';
    render_();
    reloadList_();
  }

  function renderList_() {
    var host = S.panelEl && S.panelEl.querySelector('#cp-list');
    if (!host) return;
    if (S.listLoading) { host.innerHTML = '<div class="cp-empty" style="padding:0.75rem;">読み込み中…</div>'; return; }
    var rows = S.lists[S.mode] || [];
    if (!rows.length) { host.innerHTML = '<div class="cp-empty" style="padding:0.75rem;">該当なし</div>'; return; }
    host.innerHTML = rows.map(function(r) {
      if (S.mode === 'property') return propLi_(r);
      return custLi_(r);
    }).join('');
    host.querySelectorAll('.cp-li').forEach(function(li) {
      li.addEventListener('click', function() {
        var key = li.getAttribute('data-key');
        if (S.mode === 'property') openProperty_(key); else openCustomer_(key);
      });
    });
  }

  function propLi_(r) {
    var sel = (S.detailKind === 'property' && S.detailKey === r.propertyName) ? ' sel' : '';
    var sub = [r.area, r.billingTo].filter(Boolean).map(esc).join(' / ');
    var flag = r.billingMismatch ? '<span class="cp-flag" title="請求先が食い違い">⚠</span>' : '';
    var inactive = (String(r.active).toUpperCase() === 'FALSE') ? ' （無効）' : '';
    return '<div class="cp-li' + sel + '" data-key="' + esc(r.propertyName) + '">' +
      '<div><div>' + esc(r.propertyName) + flag + esc(inactive) + '</div>' +
      (sub ? '<div class="cp-li-sub">' + sub + '</div>' : '') + '</div></div>';
  }

  function custLi_(r) {
    var sel = (S.detailKind === 'customer' && S.detailKey === r.partner) ? ' sel' : '';
    var sub = [r.area, r.alias].filter(Boolean).map(esc).join(' / ');
    return '<div class="cp-li' + sel + '" data-key="' + esc(r.partner) + '">' +
      '<div><div>' + esc(r.partner) + '</div>' +
      (sub ? '<div class="cp-li-sub">' + sub + '</div>' : '') + '</div>' +
      '<div class="cp-li-sub">物件 ' + (r.propertyCount || 0) + '</div></div>';
  }

  function renderDetail_() {
    var host = S.panelEl && S.panelEl.querySelector('#cp-detail');
    if (!host) return;
    if (S.detailLoading) { host.innerHTML = '<div class="cp-empty">読み込み中…</div>'; return; }
    if (!S.detail) { host.innerHTML = '<div class="cp-empty">左の一覧から選んでください。</div>'; return; }
    if (!S.detail.ok) { host.innerHTML = '<div class="cp-note warn">読み込めませんでした（' + esc(S.detail.error || '') + '）。</div>'; return; }
    host.innerHTML = (S.detailKind === 'property') ? propertyDetailHtml_(S.detail) : customerDetailHtml_(S.detail);
    // 相互リンク
    host.querySelectorAll('[data-link-customer]').forEach(function(el) {
      el.addEventListener('click', function() { openCustomer_(el.getAttribute('data-link-customer')); });
    });
    host.querySelectorAll('[data-link-property]').forEach(function(el) {
      el.addEventListener('click', function() { openProperty_(el.getAttribute('data-link-property')); });
    });
  }

  /** {label,value} の配列を table にする。isPartner の行は顧客詳細へのリンクにする。 */
  function rowsTable_(rows) {
    if (!rows.length) return '<div class="cp-empty">—</div>';
    return '<table class="cp-tbl"><tbody>' + rows.map(function(row) {
      var val;
      if (row.isPartner && row.partner && row.partner !== '—') {
        val = '<span class="cp-link" data-link-customer="' + esc(row.partner) + '">' + esc(row.partner) + '</span>';
      } else {
        val = esc(row.value);
      }
      return '<tr><th>' + esc(row.label) + '</th><td>' + val + '</td></tr>';
    }).join('') + '</tbody></table>';
  }

  function propertyDetailHtml_(d) {
    var note = mismatchNote_(d);
    var html = '<div class="cp-card">' +
      '<div class="cp-title">' + esc(d.propertyName) + '</div>';
    if (note) html += '<div class="cp-note warn">' + esc(note) + '</div>';
    html += '<div class="cp-sec">iCal・取り込み</div>' + rowsTable_(propIcalRows_(d));
    html += '<div class="cp-sec">入室情報（この画面のみ）</div>' + rowsTable_(propEntryRows_(d));
    html += '<div class="cp-sec">住所</div>' + rowsTable_(propGeoRows_(d));
    html += '<div class="cp-sec">単価・請求</div>';
    if (!d.billing || !d.billing.found) html += '<div class="cp-note info">物件請求マスタに行がありません。</div>';
    html += rowsTable_(propBillingRows_(d));
    html += '<div class="cp-sec">物件の属性</div>' + rowsTable_(propAttrRows_(d));
    html += '</div>';
    return html;
  }

  function customerDetailHtml_(d) {
    var html = '<div class="cp-card">' +
      '<div class="cp-title">' + esc(d.partner) + '</div>';

    var contact = custContactRows_(d);
    html += '<div class="cp-sec">連絡先（freee・読むだけ）</div>';
    html += contact.length ? rowsTable_(contact) : '<div class="cp-note info">FreeePartners に行がありません。</div>';

    html += '<div class="cp-sec">送付</div>' + rowsTable_(custSendRows_(d));
    html += '<div class="cp-sec">請求ルール</div>';
    if (!d.master || !d.master.found) html += '<div class="cp-note info">請求先マスタに行がありません。</div>';
    html += rowsTable_(custRuleRows_(d));

    var st = billingStatusView_(d);
    html += '<div class="cp-sec">当月の請求・入金</div>';
    html += '<div><span class="cp-badge ' + st.cls + '">' + esc(st.text) + '</span></div>';
    if (st.warnings && st.warnings.length) {
      html += '<div class="cp-note warn">要確認：<ul style="margin:0.25rem 0 0;padding-left:1.2rem;">' +
        st.warnings.map(function(w) { return '<li>' + esc(w) + '</li>'; }).join('') + '</ul></div>';
    }

    html += '<div class="cp-sec">持っている物件（' + ((d.properties || []).length) + '）</div>';
    var props = d.properties || [];
    if (!props.length) {
      html += '<div class="cp-empty">—</div>';
    } else {
      html += '<ul class="cp-proplist">' + props.map(function(p) {
        return '<li><span class="cp-link" data-link-property="' + esc(p.propertyName) + '">' + esc(p.propertyName) + '</span>' +
          '<span class="cp-li-sub">' + esc(formatYen_(p.price)) + (p.group ? ' / ' + esc(p.group) : '') + '</span></li>';
      }).join('') + '</ul>';
    }
    html += '</div>';
    return html;
  }

  // ── データ取得 ─────────────────────────────────────────────────────────────

  function reloadList_() {
    S.listLoading = true;
    renderList_();
    var action = (S.mode === 'property') ? 'listProperties' : 'listCustomers';
    S.callApi({ action: action, q: S.query }).then(function(res) {
      S.listLoading = false;
      S.lists[S.mode] = (res && res.ok && res.rows) ? res.rows : [];
      renderList_();
    }).catch(function() {
      S.listLoading = false;
      S.lists[S.mode] = [];
      renderList_();
    });
  }

  function openProperty_(name) {
    if (!name) return;
    if (S.mode !== 'property') { S.mode = 'property'; S.query = ''; render_(); reloadList_(); }
    S.detailKind = 'property';
    S.detailKey = name;
    S.detail = null;
    S.detailLoading = true;
    renderList_();
    renderDetail_();
    S.callApi({ action: 'getProperty', property: name }).then(function(res) {
      S.detailLoading = false;
      S.detail = res || { ok: false, error: '' };
      renderDetail_();
    }).catch(function() {
      S.detailLoading = false;
      S.detail = { ok: false, error: '' };
      renderDetail_();
    });
  }

  function openCustomer_(partner) {
    if (!partner) return;
    if (S.mode !== 'customer') { S.mode = 'customer'; S.query = ''; render_(); reloadList_(); }
    S.detailKind = 'customer';
    S.detailKey = partner;
    S.detail = null;
    S.detailLoading = true;
    renderList_();
    renderDetail_();
    S.callApi({ action: 'getCustomer', partner: partner }).then(function(res) {
      S.detailLoading = false;
      S.detail = res || { ok: false, error: '' };
      renderDetail_();
    }).catch(function() {
      S.detailLoading = false;
      S.detail = { ok: false, error: '' };
      renderDetail_();
    });
  }

  // ── マウント ───────────────────────────────────────────────────────────────

  function mount(container, callApi) {
    S.panelEl = container;
    S.callApi = callApi;
    S.mode = 'property';
    S.query = '';
    S.lists = {};
    S.detailKind = null;
    S.detailKey = null;
    S.detail = null;
    S.detailLoading = false;
    injectCss_();
    render_();
    reloadList_();
  }

  global.PcCustomerProperty = {
    mount:               mount,
    _formatYen:          formatYen_,
    _propEntryRows:      propEntryRows_,
    _propBillingRows:    propBillingRows_,
    _mismatchNote:       mismatchNote_,
    _custContactRows:    custContactRows_,
    _billingStatusView:  billingStatusView_
  };

})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : {}));
