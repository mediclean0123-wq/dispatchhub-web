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
      'ゴミ回収の方式', 'ゴミ回収の対応費', 'ゴミ回収の袋単価', '請求書の備考',
      '税の方式', 'エリア', '別名'];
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

  // ── 請求先マスタの編集（CP-4b。純関数：フォーム項目・差分・リクエスト組み立て）──
  //
  // 顧客画面から請求先マスタ（partner_master）を既存の masterSheetUpdate で編集する。
  //   - キー列（請求先）はロック（expectedKey に入れるが changes には入れない）
  //   - 設定表 SHEET_CONFIGS_PMS_ の許可列だけ・変えた列だけを送る
  //   - 行全体の rowToken（getCustomer が返す master.rowToken）で競合検知
  //   - 全成功/全中止は GAS 側 masterSheetUpdate_ の 2 フェーズが担う
  // 支払期日・送付方法は「選択肢＋自由入力」（combo＝datalist）。
  // 税の方式・エリア・備品代行費の方式は選択（既存値が選択肢に無ければ値を保つ）。

  var PARTNER_EDIT_SPECS_ = [
    { col: '請求書グループ',     type: 'text' },
    { col: '件名パターン',       type: 'text' },
    { col: '支払期日',           type: 'combo',  suggestions: ['翌月10日', '翌月末日'] },
    { col: '備品代行費の方式',   type: 'select', options: [
        { value: '',             label: 'なし' },
        { value: '固定額',       label: '固定額' },
        { value: '部屋数×単価',  label: '部屋数×単価' } ] },
    { col: '備品代行費の名称',   type: 'text' },
    { col: '備品代行費の金額',   type: 'number' },
    { col: '備品実費のまとめ方', type: 'text' },
    { col: 'ゴミ回収の方式',     type: 'text' },
    { col: 'ゴミ回収の対応費',   type: 'number' },
    { col: 'ゴミ回収の袋単価',   type: 'number' },
    { col: '請求書の備考',       type: 'textarea' },
    { col: '送付方法',           type: 'combo',  suggestions: ['メール', '郵送'] },
    { col: '送付先',             type: 'text' },
    { col: '宛先メモ',           type: 'text' },
    { col: '税の方式',           type: 'select', options: [
        { value: '',     label: '内税（空欄）' },
        { value: '外税', label: '外税' } ] },
    { col: 'エリア',             type: 'select', options: [
        { value: '東京', label: '東京' },
        { value: '大阪', label: '大阪' },
        { value: '福岡', label: '福岡' } ] },
    { col: '別名',               type: 'text' }
  ];
  // キー列（請求先）は編集フォームに出さない（改名はこの画面では扱わない）。

  /** 入力値を保存用の文字列に正規化する。number は ¥・カンマを外す（空は空）。他は trim。 */
  function partnerEditNormalize_(spec, raw) {
    if (spec && spec.type === 'number') {
      if (raw === '' || raw == null) return '';
      return String(toNum_(raw));
    }
    return String(raw == null ? '' : raw).trim();
  }

  /**
   * 選択（select）の選択肢を作る。現在値が定義済みの選択肢に無ければ、
   * 値を失わないよう現在値を先頭に足して選択状態にする。
   * @returns {Array<{value:string,label:string,selected:boolean}>}
   */
  function partnerSelectOptions_(spec, currentValue) {
    var cur = String(currentValue == null ? '' : currentValue).trim();
    var opts = (spec && spec.options ? spec.options : []).map(function(o) {
      return { value: o.value, label: o.label, selected: o.value === cur };
    });
    var has = opts.some(function(o) { return o.value === cur; });
    if (!has) opts.unshift({ value: cur, label: cur === '' ? '（空欄）' : cur, selected: true });
    return opts;
  }

  /**
   * 元の値（master.fields）とフォームの値を比べ、変わった列だけを返す。
   * 比較も保存も partnerEditNormalize_ を通す（number は数値文字列、他は trim）。
   * @param {object} original  master.fields（number 列は数値 or 空文字）
   * @param {object} form      { 列名: 入力文字列 }
   * @returns {object} changes  変わった列だけ { 列名: 正規化後の文字列 }
   */
  function partnerDiffChanges_(original, form) {
    var orig = original || {};
    var f = form || {};
    var changes = {};
    PARTNER_EDIT_SPECS_.forEach(function(spec) {
      var origNorm = partnerEditNormalize_(spec, orig[spec.col]);
      var newNorm  = partnerEditNormalize_(spec, f[spec.col]);
      if (origNorm !== newNorm) changes[spec.col] = newNorm;
    });
    return changes;
  }

  /**
   * masterSheetUpdate（partner_master）のリクエスト本文を組み立てる。変更が無ければ null。
   * キー列（請求先）は expectedKey に入れ、changes には入れない（GAS 側でロック）。
   * rowToken は getCustomer が返す master.rowToken（行全体のハッシュ・競合検知用）。
   */
  function buildPartnerUpdateRequest_(partner, master, changes) {
    if (!partner || !master || !master.found) return null;
    if (!changes || !Object.keys(changes).length) return null;
    return {
      action:      'masterSheetUpdate',
      sheetId:     'partner_master',
      rowNumber:   master.rowNumber,
      expectedKey: { '請求先': partner },
      rowToken:    master.rowToken,
      changes:     changes
    };
  }

  // ── 物件請求マスタの編集（CP-4c。純関数：差分・リクエスト組み立て・食い違い直し）──
  //
  // 物件画面から 物件請求マスタ（prop_billing_master）の「請求書グループ・請求先」だけを
  // 既存の masterSheetUpdate で編集する（決定済みの範囲。ICalLinks の属性＝Area・Owner・
  // 入室情報 は CP-4c では触らない）。
  //   - キー列（物件名）はロック（expectedKey に入れ、changes には入れない）
  //   - 行全体の rowToken（getProperty が返す billing.rowToken）で競合検知
  //   - 全成功/全中止は GAS 側 masterSheetUpdate_ の 2 フェーズが担う
  // 請求先は請求先マスタに在る名前から選べるようにし（combo＝datalist）、
  // マスタに無い自由入力は警告つき（partnerNameWarning_）で保存自体は妨げない。

  var PROP_BILLING_EDIT_SPECS_ = [
    { col: '請求書グループ', type: 'text' },
    { col: '請求先',         type: 'combo' }   // 候補＝請求先マスタの名前（実行時に渡す）
  ];
  // キー列（物件名）は編集フォームに出さない（物件の改名はこの画面では扱わない）。

  /**
   * 元の値（billing.fields）とフォームの値を比べ、変わった列だけを返す。
   * 正規化は partnerEditNormalize_ を流用（text/combo は trim）。
   * @param {object} original  billing.fields
   * @param {object} form      { 列名: 入力文字列 }
   * @returns {object} changes  変わった列だけ
   */
  function propBillingDiffChanges_(original, form) {
    var orig = original || {};
    var f = form || {};
    var changes = {};
    PROP_BILLING_EDIT_SPECS_.forEach(function(spec) {
      var o = partnerEditNormalize_(spec, orig[spec.col]);
      var n = partnerEditNormalize_(spec, f[spec.col]);
      if (o !== n) changes[spec.col] = n;
    });
    return changes;
  }

  /**
   * masterSheetUpdate（prop_billing_master）のリクエスト本文を組み立てる。変更が無ければ null。
   * キー列（物件名）は expectedKey に入れ、changes には入れない（GAS 側でロック）。
   * rowToken は getProperty が返す billing.rowToken（行全体のハッシュ・競合検知用）。
   */
  function buildPropBillingUpdateRequest_(property, billing, changes) {
    if (!property || !billing || !billing.found) return null;
    if (!changes || !Object.keys(changes).length) return null;
    return {
      action:      'masterSheetUpdate',
      sheetId:     'prop_billing_master',
      rowNumber:   billing.rowNumber,
      expectedKey: { '物件名': property },
      rowToken:    billing.rowToken,
      changes:     changes
    };
  }

  /**
   * 請求先が請求先マスタに無い（自由入力）なら警告文、空・既知なら ''。
   * 保存自体は妨げない（名前の打ち間違い・未登録に気づくための案内）。
   */
  function partnerNameWarning_(partner, knownNames) {
    var p = String(partner == null ? '' : partner).trim();
    if (p === '') return '';
    var known = (knownNames || []).map(function(n) { return String(n == null ? '' : n).trim(); });
    if (known.indexOf(p) >= 0) return '';
    return 'この請求先は請求先マスタにありません。名前が合っているか確認してください' +
      '（新しい請求先は顧客タブで追加）。';
  }

  // ── 食い違い（ICalLinks.BillingTo ≠ 物件請求マスタ.請求先）を直す（計画 §3-4）──
  // 正本は 物件請求マスタ.請求先。片方しか行が無い（billing.found=false）ときは getProperty が
  // mismatch=false を返すので、ここは両方に行があるときだけ出る。

  /** 食い違いの直しボタンを出すか・両側の値をまとめる。 */
  function mismatchFixView_(data) {
    var m = data && data.billingMismatch;
    if (!m || !m.mismatch) return { show: false, icalBillingTo: '', billingMasterPartner: '' };
    return {
      show: true,
      icalBillingTo:        m.icalBillingTo || '',
      billingMasterPartner: m.billingMasterPartner || ''
    };
  }

  /**
   * （おすすめ）ICalLinks.BillingTo ← 物件請求マスタ.請求先。
   * 既存の masterUpdateProperty（expectedPropertyName＋rowToken＝ical の行ハッシュ）で 1 列だけ直す。
   */
  function buildAlignIcalToMaster_(property, ical, billingMasterPartner) {
    if (!property || !ical || !ical.rowNumber || !ical.rowToken) return null;
    return {
      action:               'masterUpdateProperty',
      rowNumber:            ical.rowNumber,
      expectedPropertyName: property,
      rowToken:             ical.rowToken,
      changes:              { 'BillingTo': String(billingMasterPartner == null ? '' : billingMasterPartner) }
    };
  }

  /**
   * 物件請求マスタ.請求先 ← ICalLinks.BillingTo（表示側が正しいと分かっているとき）。
   * 既存の masterSheetUpdate（prop_billing_master・物件名キーロック・rowToken＝billing の行ハッシュ）。
   */
  function buildAlignMasterToIcal_(property, billing, icalBillingTo) {
    if (!property || !billing || !billing.found) return null;
    return {
      action:      'masterSheetUpdate',
      sheetId:     'prop_billing_master',
      rowNumber:   billing.rowNumber,
      expectedKey: { '物件名': property },
      rowToken:    billing.rowToken,
      changes:     { '請求先': String(icalBillingTo == null ? '' : icalBillingTo) }
    };
  }

  // ── 案件レジストリ 段階1（登録が足りない物件・請求先の新規登録）の純関数 ─────────

  // getRegistryGaps の種類コード → 日本語ラベル。
  var GAP_LABELS_ = {
    no_billing_master:     '物件請求マスタに行が無い',
    empty_price:           '単価が空',
    empty_partner:         '請求先が空',
    partner_not_in_master: '請求先が請求先マスタに無い',
    partner_not_in_freee:  '請求先が FreeePartners に無い',
    billing_mismatch:      'ICalLinks と物件請求マスタで請求先が違う'
  };
  function gapTypeLabel_(code) { return GAP_LABELS_[code] || code; }

  /** getRegistryGaps の gaps 配列 → 件数と種類別の内訳。 */
  function summarizeRegistryGaps_(gaps) {
    gaps = gaps || [];
    var byType = {};
    gaps.forEach(function(g) { (g.types || []).forEach(function(t) { byType[t] = (byType[t] || 0) + 1; }); });
    var typeList = Object.keys(GAP_LABELS_).filter(function(c) { return byType[c]; })
      .map(function(c) { return { code: c, label: GAP_LABELS_[c], count: byType[c] }; });
    return { total: gaps.length, byType: byType, typeList: typeList };
  }

  /** listCustomers の rows → オーナー名の一覧（重複なし・空は除く・ソート済み）。 */
  function ownerOptionsFromCustomers_(customers) {
    var seen = {}, out = [];
    (customers || []).forEach(function(c) {
      var o = String((c && c.owner) || '').trim();
      if (o && !seen[o]) { seen[o] = true; out.push(o); }
    });
    out.sort();
    return out;
  }

  /** 請求先の候補をオーナーで絞る（owner 空＝全件）。請求設定で請求先を選ぶときに使う。 */
  function partnerCandidatesForOwner_(customers, owner) {
    owner = String(owner || '').trim();
    return (customers || []).filter(function(c) { return !owner || String((c && c.owner) || '').trim() === owner; });
  }

  /** listCustomers の rows → オーナーの一覧（請求先数・物件数を集計・ソート済み・空オーナーは除く）。 */
  function ownerListFromCustomers_(customers) {
    var map = {};
    (customers || []).forEach(function(c) {
      var o = String((c && c.owner) || '').trim();
      if (!o) return;
      if (!map[o]) map[o] = { owner: o, partnerCount: 0, propertyCount: 0 };
      map[o].partnerCount += 1;
      map[o].propertyCount += toNum_(c && c.propertyCount);
    });
    return Object.keys(map).sort().map(function(k) { return map[k]; });
  }

  // ── 物件まるごと編集（案件 段階2。1画面＝基本・予約・現場・請求の4ブロック）──
  //
  // 「物件」タブ（ICalLinks 編集）と「顧客・物件」タブを「案件」に統合したので、物件の属性は
  // ここで1画面で直す。保存は既存の検証済み経路を順に呼ぶ（新しい一括経路は GAS に作らない）：
  //   - ICalLinks … masterUpdateProperty（許可列・rowToken・iCalURL は confirmUrlChange）
  //   - 物件請求マスタ … masterSheetUpdate（単価・請求先・請求書グループ。行が無いときは「行を作る」導線）
  //   - 住所 … savePropertyAddress（PropertyGeo。段階2で新設・ADMIN のみ）
  // 入室情報（Password）はこの編集フォームの中だけに出す（一覧・詳細表示には出さない）。

  // 各 spec：col=ICalLinks の列名、src=getProperty の ical オブジェクトのキー、block=4ブロックの区分。
  var ICAL_BLOCKS_ = [
    { id: 'basic', label: '基本' },
    { id: 'resv',  label: '予約' },
    { id: 'site',  label: '現場' }
  ];
  var ICAL_EDIT_SPECS_ = [
    { col: 'DisplayName',         src: 'displayName',         label: '表示名',             block: 'basic', type: 'text' },
    { col: 'Area',                src: 'area',                label: 'エリア',             block: 'basic', type: 'combo', choice: 'areas' },
    { col: 'Owner',               src: 'owner',               label: 'オーナー',           block: 'basic', type: 'combo', choice: 'owners' },
    { col: 'Source',              src: 'source',              label: '取り込み元',         block: 'basic', type: 'text' },
    { col: 'Active',              src: 'active',              label: '有効',               block: 'basic', type: 'bool' },
    { col: 'iCalURL',             src: 'iCalURL',             label: '予約カレンダー（iCal）URL', block: 'resv', type: 'text' },
    { col: 'ManualUrl',           src: 'manualUrl',           label: 'マニュアルURL',       block: 'resv', type: 'text' },
    { col: 'ManualShortUrl',      src: 'manualShortUrl',      label: 'マニュアル短縮URL',   block: 'resv', type: 'text' },
    { col: 'CalendarId',          src: 'calendarId',          label: 'GoogleカレンダーID',  block: 'resv', type: 'text' },
    { col: 'CalendarSyncEnabled', src: 'calendarSyncEnabled', label: 'カレンダー同期',      block: 'resv', type: 'bool' },
    { col: 'NotifyEnabled',       src: 'notifyEnabled',       label: '通知',               block: 'resv', type: 'bool' },
    { col: 'AirhostListingCore',  src: 'airhostListingCore',  label: 'Airhost 照合キー',    block: 'resv', type: 'text' },
    { col: 'CheckinTime',         src: 'checkinTime',         label: 'チェックイン時間',    block: 'site', type: 'text' },
    { col: 'LinenType',           src: 'linenType',           label: 'リネン種別',          block: 'site', type: 'combo', choice: 'linenTypes' },
    { col: 'DefaultCleaner',      src: 'defaultCleaner',      label: '既定の清掃員',        block: 'site', type: 'combo', choice: 'cleaners' },
    { col: 'CleanHours',          src: 'cleanHours',          label: '清掃時間(h)',         block: 'site', type: 'number' },
    { col: 'AlbumRequired',       src: 'albumRequired',       label: 'アルバム必須',        block: 'site', type: 'bool' },
    { col: 'AnomalyMuted',        src: 'anomalyMuted',        label: '異常検知の対象外',    block: 'site', type: 'bool' },
    { col: 'OtherTags',           src: 'otherTags',           label: 'その他タグ',          block: 'site', type: 'text' },
    { col: 'Password',            src: 'password',            label: '入室情報（暗証番号など）', block: 'site', type: 'text', sensitive: true }
  ];

  /** bool 列を 'TRUE'/'FALSE'/'' にそろえる（TRUE/true/1/はい/有効 → TRUE、空 → ''）。 */
  function icalBoolNorm_(v) {
    var s = String(v == null ? '' : v).trim();
    if (s === '') return '';
    var up = s.toUpperCase();
    if (up === 'TRUE' || up === '1' || up === 'YES' || s === 'はい' || s === '有効' || up === 'ON') return 'TRUE';
    if (up === 'FALSE' || up === '0' || up === 'NO' || s === 'いいえ' || s === '無効' || up === 'OFF') return 'FALSE';
    return s;
  }

  /** 入力値を保存・比較用の文字列に正規化する（bool→TRUE/FALSE、number→数値文字列、他 trim）。 */
  function icalNormalize_(spec, raw) {
    if (spec && spec.type === 'bool')   return icalBoolNorm_(raw);
    if (spec && spec.type === 'number') {
      if (raw === '' || raw == null) return '';
      return String(toNum_(raw));
    }
    return String(raw == null ? '' : raw).trim();
  }

  /** getProperty の ical オブジェクト → { 列名: 現在値の文字列 }（フォームの初期値用）。 */
  function icalFormFromDetail_(ical) {
    ical = ical || {};
    var form = {};
    ICAL_EDIT_SPECS_.forEach(function(spec) { form[spec.col] = ical[spec.src] == null ? '' : String(ical[spec.src]); });
    return form;
  }

  /**
   * 元の ical と フォームを比べ、変わった列だけを返す（列名は ICalLinks の列名）。
   * bool/number は正規化してから比較する（表示ゆれで誤検知しない）。
   */
  function icalDiffChanges_(ical, form) {
    ical = ical || {};
    form = form || {};
    var changes = {};
    ICAL_EDIT_SPECS_.forEach(function(spec) {
      var o = icalNormalize_(spec, ical[spec.src]);
      var n = icalNormalize_(spec, form[spec.col]);
      if (o !== n) changes[spec.col] = n;
    });
    return changes;
  }

  /**
   * masterUpdateProperty（ICalLinks）のリクエスト本文。変更が無ければ null。
   * iCalURL を変えるときは GAS 側が確認を要求するので、confirmUrlChange を呼び出し側で
   * 明示的に true にしたときだけ付ける（＝画面で変更前後を見せて「はい」のときだけ）。
   * 自動では付けない（間違って URL を書き換えたまま保存するのを防ぐ）。
   */
  function buildIcalUpdateRequest_(property, ical, changes, confirmUrlChange) {
    if (!property || !ical || !ical.rowNumber || !ical.rowToken) return null;
    if (!changes || !Object.keys(changes).length) return null;
    var body = {
      action:               'masterUpdateProperty',
      rowNumber:            ical.rowNumber,
      expectedPropertyName: property,
      rowToken:             ical.rowToken,
      changes:              changes
    };
    if (confirmUrlChange === true && Object.prototype.hasOwnProperty.call(changes, 'iCalURL')) {
      body.confirmUrlChange = true;
    }
    return body;
  }

  /** iCal URL を変えるかどうかの確認文（変更前・変更後を見せる）。 */
  function icalUrlConfirmMessage_(oldUrl, newUrl) {
    return '予約カレンダー（iCal）URL を変更します。間違えると予約の取り込み先が変わります。\n\n' +
      '変更前：' + (oldUrl == null || oldUrl === '' ? '（空欄）' : oldUrl) + '\n' +
      '変更後：' + (newUrl == null || newUrl === '' ? '（空欄）' : newUrl) + '\n\n' +
      'このURLに変更してよろしいですか？';
  }

  // 案件の物件編集フォーム「請求」ブロックで直す物件請求マスタの列（単価＋請求先・グループ）。
  // 既存の「請求先・グループを編集」モーダル（PROP_BILLING_EDIT_SPECS_）とは別に持つ（あちらは単価を出さない）。
  var CASE_BILLING_SPECS_ = [
    { col: '単価',           type: 'number' },
    { col: '請求書グループ', type: 'text' },
    { col: '請求先',         type: 'combo' }
  ];

  /** 物件請求マスタ（単価・請求先・グループ）の差分。正規化は partnerEditNormalize_ を流用。 */
  function caseBillingDiffChanges_(original, form) {
    var orig = original || {};
    var f = form || {};
    var changes = {};
    CASE_BILLING_SPECS_.forEach(function(spec) {
      var o = partnerEditNormalize_(spec, orig[spec.col]);
      var n = partnerEditNormalize_(spec, f[spec.col]);
      if (o !== n) changes[spec.col] = n;
    });
    return changes;
  }

  /** savePropertyAddress（PropertyGeo）のリクエスト本文。変わっていなければ null。 */
  function buildAddressSaveRequest_(property, currentAddress, newAddress) {
    var cur = String(currentAddress == null ? '' : currentAddress).trim();
    var next = String(newAddress == null ? '' : newAddress).trim();
    if (!property || cur === next) return null;
    return { action: 'savePropertyAddress', property: property, address: next };
  }

  /**
   * 物件編集フォームの入力から、saveCaseProperty（1回・全検証→1回書き）のリクエスト本文を作る。
   * ICalLinks・物件請求マスタ・住所をまとめて1回で送る（GAS 側が全部検証してから書く）。
   * 物件請求マスタ.請求先 を送ると GAS が ICalLinks.BillingTo も同じ値にそろえる（送り側では触らない）。
   * @param {object} d           getProperty の返事（mode:'edit' のとき）。mode:'add' のときは {propertyName} だけでよい。
   * @param {object} icalForm    { ICalLinks列名: 入力値 }
   * @param {object} billingForm { 単価, 請求先, 請求書グループ }（請求ブロックを出しているとき）
   * @param {string} addressVal  住所の入力値
   * @param {boolean} confirmUrlChange  iCal URL 変更を確認済みなら true
   * @param {string} mode        'edit' | 'add'
   * @returns {{body:object|null, hasChanges:boolean, urlChanging:boolean}}
   */
  function planPropertySave_(d, icalForm, billingForm, addressVal, confirmUrlChange, mode) {
    mode = mode === 'add' ? 'add' : 'edit';
    var property = d && d.propertyName;
    var ical = (d && d.ical) || {};
    var billing = (d && d.billing) || { found: false, fields: {} };
    var curAddr = (d && d.geo && d.geo.fields && d.geo.fields.address != null) ? String(d.geo.fields.address) : '';

    var icalChanges, urlChanging, billingPayload = null, billingHasChange = false;

    if (mode === 'add') {
      // add は入力された非空の列をそのまま送る（PropertyName は GAS 側で property から入れる）。
      icalChanges = {};
      ICAL_EDIT_SPECS_.forEach(function(spec) {
        var v = icalNormalize_(spec, (icalForm || {})[spec.col]);
        if (v !== '') icalChanges[spec.col] = v;
      });
      urlChanging = Object.prototype.hasOwnProperty.call(icalChanges, 'iCalURL');
      if (billingForm) {
        var bAdd = {};
        CASE_BILLING_SPECS_.forEach(function(spec) {
          var v = partnerEditNormalize_(spec, billingForm[spec.col]);
          if (v !== '') bAdd[spec.col] = v;
        });
        if (Object.keys(bAdd).length) { billingPayload = bAdd; billingHasChange = true; }
      }
    } else {
      icalChanges = icalDiffChanges_(ical, icalForm || {});
      urlChanging = Object.prototype.hasOwnProperty.call(icalChanges, 'iCalURL');
      if (billingForm) {
        if (billing.found) {
          // 既存行は「現在値＋変更」をまとめて送る（GAS 側で差分だけ書く）。
          var bChanges = caseBillingDiffChanges_(billing.fields, billingForm);
          billingPayload = {};
          CASE_BILLING_SPECS_.forEach(function(spec) { billingPayload[spec.col] = partnerEditNormalize_(spec, billingForm[spec.col]); });
          billingHasChange = Object.keys(bChanges).length > 0;
        } else {
          // §6-2：行が無い物件でも、入力があれば送って GAS に行を作らせる。
          var bNew = {};
          CASE_BILLING_SPECS_.forEach(function(spec) {
            var v = partnerEditNormalize_(spec, billingForm[spec.col]);
            if (v !== '') bNew[spec.col] = v;
          });
          if (Object.keys(bNew).length) { billingPayload = bNew; billingHasChange = true; }
        }
      }
    }

    var addressChanged = String(addressVal == null ? '' : addressVal).trim() !== curAddr.trim();
    var hasChanges = Object.keys(icalChanges).length > 0 || billingHasChange || addressChanged ||
      (mode === 'add');

    var body = {
      action:   'saveCaseProperty',
      mode:     mode,
      property: property,
      ical:     icalChanges,
      address:  String(addressVal == null ? '' : addressVal)
    };
    if (mode === 'edit') { body.icalRowToken = ical.rowToken; if (billing.found) body.billingRowToken = billing.rowToken; }
    if (billingPayload) body.billing = billingPayload;
    if (confirmUrlChange === true) body.confirmUrlChange = true;

    return { body: hasChanges ? body : null, hasChanges: hasChanges, urlChanging: urlChanging };
  }

  // ── Node.js テスト用エクスポート（DOM に触る前に return する）────────────────
  if (typeof module !== 'undefined') {
    module.exports = {
      gapTypeLabel_:             gapTypeLabel_,
      summarizeRegistryGaps_:    summarizeRegistryGaps_,
      ownerOptionsFromCustomers_: ownerOptionsFromCustomers_,
      partnerCandidatesForOwner_: partnerCandidatesForOwner_,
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
      billingStatusView_: billingStatusView_,
      PARTNER_EDIT_SPECS_:      PARTNER_EDIT_SPECS_,
      partnerEditNormalize_:    partnerEditNormalize_,
      partnerSelectOptions_:    partnerSelectOptions_,
      partnerDiffChanges_:      partnerDiffChanges_,
      buildPartnerUpdateRequest_: buildPartnerUpdateRequest_,
      PROP_BILLING_EDIT_SPECS_:    PROP_BILLING_EDIT_SPECS_,
      propBillingDiffChanges_:     propBillingDiffChanges_,
      buildPropBillingUpdateRequest_: buildPropBillingUpdateRequest_,
      partnerNameWarning_:         partnerNameWarning_,
      mismatchFixView_:            mismatchFixView_,
      buildAlignIcalToMaster_:     buildAlignIcalToMaster_,
      buildAlignMasterToIcal_:     buildAlignMasterToIcal_,
      ownerListFromCustomers_:     ownerListFromCustomers_,
      ICAL_EDIT_SPECS_:            ICAL_EDIT_SPECS_,
      ICAL_BLOCKS_:                ICAL_BLOCKS_,
      icalBoolNorm_:               icalBoolNorm_,
      icalNormalize_:              icalNormalize_,
      icalFormFromDetail_:         icalFormFromDetail_,
      icalDiffChanges_:            icalDiffChanges_,
      buildIcalUpdateRequest_:     buildIcalUpdateRequest_,
      icalUrlConfirmMessage_:      icalUrlConfirmMessage_,
      buildAddressSaveRequest_:    buildAddressSaveRequest_,
      CASE_BILLING_SPECS_:         CASE_BILLING_SPECS_,
      caseBillingDiffChanges_:     caseBillingDiffChanges_,
      planPropertySave_:           planPropertySave_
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
    detailLoading: false,
    gaps: null,              // getRegistryGaps の返事（登録が足りない物件）
    gapsOpen: false,         // 登録が足りない物件の一覧を開いているか
    propActive: ''           // 物件モードの有効/無効フィルタ（''=すべて／'TRUE'／'FALSE'）§6-1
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
      '.cp-proplist li{padding:0.3rem 0;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;gap:0.5rem;}',
      '.cp-editbtn{margin-left:auto;padding:0.15rem 0.7rem;border:1px solid var(--accent);border-radius:6px;background:var(--card);color:var(--accent);cursor:pointer;font-size:0.8rem;font-family:inherit;}',
      '.cp-modal-bg{display:none;position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:1000;}',
      '.cp-modal{display:none;position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);background:var(--card);border-radius:10px;padding:1.1rem 1.3rem;width:min(96vw,520px);max-height:90vh;overflow:auto;z-index:1001;}',
      '.cp-modal h3{margin:0 0 0.4rem;font-size:1rem;color:var(--accent-dark);}',
      '.cp-modal-key{font-size:0.82rem;color:var(--muted);margin-bottom:0.75rem;}',
      '.cp-fld{margin-bottom:0.6rem;}',
      '.cp-fld label{display:block;font-size:0.8rem;color:var(--muted);margin-bottom:0.2rem;}',
      '.cp-fld input,.cp-fld select,.cp-fld textarea{width:100%;padding:0.4rem 0.5rem;border:1px solid var(--border);border-radius:6px;font-size:0.88rem;font-family:inherit;background:var(--card);color:var(--fg);box-sizing:border-box;}',
      '.cp-fld textarea{min-height:3.5rem;resize:vertical;}',
      '.cp-fld-warn{margin-top:0.3rem;font-size:0.8rem;color:var(--s-prob-fg);background:var(--s-prob-bg);border:1px solid #f3c0c0;border-radius:6px;padding:0.3rem 0.5rem;}',
      '.cp-fix-btns{margin-top:0.5rem;display:flex;gap:0.5rem;flex-wrap:wrap;}',
      '.cp-modal-foot{margin-top:0.9rem;text-align:right;}',
      '.cp-btn{padding:0.4rem 1.1rem;border:1px solid var(--accent);border-radius:6px;background:var(--accent);color:#fff;cursor:pointer;font-size:0.88rem;font-family:inherit;}',
      '.cp-btn[disabled]{opacity:0.6;cursor:default;}',
      '.cp-btn.ghost{background:var(--card);color:var(--accent);margin-left:0.5rem;}'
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
          '<button class="cp-swbtn' + (S.mode === 'owner' ? ' active' : '') + '" data-mode="owner">オーナー</button>' +
          '<button class="cp-swbtn' + (S.mode === 'customer' ? ' active' : '') + '" data-mode="customer">請求先</button>' +
          '<button class="cp-swbtn' + (S.mode === 'property' ? ' active' : '') + '" data-mode="property">物件</button>' +
        '</div>' +
        '<input class="cp-search" id="cp-search" type="search" placeholder="' + esc(searchPlaceholder_()) + '" value="' + esc(S.query) + '">' +
        (S.mode === 'property' ?
          '<select class="cp-search" id="cp-active-filter" style="min-width:7rem;">' +
            '<option value=""' + (S.propActive === '' ? ' selected' : '') + '>すべて</option>' +
            '<option value="TRUE"' + (S.propActive === 'TRUE' ? ' selected' : '') + '>有効のみ</option>' +
            '<option value="FALSE"' + (S.propActive === 'FALSE' ? ' selected' : '') + '>無効のみ</option>' +
          '</select>' : '') +
        '<button class="cp-swbtn" id="cp-new-partner">＋ 請求先を新規登録</button>' +
        (S.mode === 'property' ? '<button class="cp-swbtn" id="cp-new-property">＋ 物件を新規追加</button>' : '') +
      '</div>' +
      '<div id="cp-gaps"></div>' +
      '<div class="cp-layout">' +
        '<div class="cp-list" id="cp-list"></div>' +
        '<div class="cp-detail" id="cp-detail"></div>' +
      '</div>';

    p.querySelectorAll('.cp-swbtn[data-mode]').forEach(function(btn) {
      btn.addEventListener('click', function() { switchMode_(btn.getAttribute('data-mode')); });
    });
    var newBtn = p.querySelector('#cp-new-partner');
    if (newBtn) newBtn.addEventListener('click', openNewPartner_);
    var newPropBtn = p.querySelector('#cp-new-property');
    if (newPropBtn) newPropBtn.addEventListener('click', openPropertyAdd_);
    var activeFilter = p.querySelector('#cp-active-filter');
    if (activeFilter) activeFilter.addEventListener('change', function() { S.propActive = activeFilter.value; renderList_(); });
    var search = p.querySelector('#cp-search');
    var timer = null;
    search.addEventListener('input', function() {
      S.query = search.value;
      if (timer) clearTimeout(timer);
      timer = setTimeout(function() { reloadList_(); }, 250);
    });

    renderGapsBand_();
    renderList_();
    renderDetail_();
  }

  // ── 登録が足りない物件（getRegistryGaps）──────────────────────────────────────

  function loadGaps_() {
    S.callApi({ action: 'getRegistryGaps' }).then(function(res) {
      S.gaps = (res && res.ok) ? res : { gaps: [] };
      renderGapsBand_();
    }).catch(function() {
      S.gaps = { gaps: [] };
      renderGapsBand_();
    });
  }

  function renderGapsBand_() {
    var host = S.panelEl && S.panelEl.querySelector('#cp-gaps');
    if (!host) return;
    if (S.gaps == null) { host.innerHTML = ''; return; }
    var all = (S.gaps && S.gaps.gaps) || [];
    var sum = summarizeRegistryGaps_(all);
    if (!sum.total) {
      host.innerHTML = '<div class="cp-note info">登録の抜けは見つかりませんでした（Active な物件）。</div>';
      return;
    }
    var h = '<div class="cp-note warn"><b>登録が足りない物件：' + sum.total + ' 件</b>' +
      ' <button class="cp-editbtn" id="cp-gaps-toggle">' + (S.gapsOpen ? '閉じる' : '一覧を見る') + '</button>' +
      '<div style="margin-top:0.3rem;font-size:0.82rem;">' +
      sum.typeList.map(function(t) { return esc(t.label) + ' ' + t.count; }).join(' ／ ') + '</div>';
    if (S.gapsOpen) {
      h += '<ul class="cp-proplist" style="margin-top:0.4rem;">';
      all.forEach(function(g) {
        h += '<li><span class="cp-link" data-gap-prop="' + esc(g.property) + '">' + esc(g.property) + '</span>' +
          '<span class="cp-li-sub">' + (g.types || []).map(gapTypeLabel_).map(esc).join('・') + '</span></li>';
      });
      h += '</ul>';
    }
    h += '</div>';
    host.innerHTML = h;
    var tg = host.querySelector('#cp-gaps-toggle');
    if (tg) tg.addEventListener('click', function() { S.gapsOpen = !S.gapsOpen; renderGapsBand_(); });
    host.querySelectorAll('[data-gap-prop]').forEach(function(el) {
      el.addEventListener('click', function() { openProperty_(el.getAttribute('data-gap-prop')); });
    });
  }

  function searchPlaceholder_() {
    if (S.mode === 'owner') return 'オーナー名で検索';
    if (S.mode === 'customer') return '請求先・別名で検索';
    return '物件名で検索';
  }

  function switchMode_(mode) {
    if (mode !== 'property' && mode !== 'customer' && mode !== 'owner') return;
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
    // 物件モード：有効/無効の絞り込み（§6-1。無効＝Active が FALSE。空・それ以外は有効扱い）。
    if (S.mode === 'property' && S.propActive) {
      rows = rows.filter(function(r) {
        var inactive = String(r.active == null ? '' : r.active).toUpperCase() === 'FALSE';
        return S.propActive === 'FALSE' ? inactive : !inactive;
      });
    }
    if (!rows.length) { host.innerHTML = '<div class="cp-empty" style="padding:0.75rem;">該当なし</div>'; return; }
    host.innerHTML = rows.map(function(r) {
      if (S.mode === 'property') return propLi_(r);
      if (S.mode === 'owner')    return ownerLi_(r);
      return custLi_(r);
    }).join('');
    host.querySelectorAll('.cp-li').forEach(function(li) {
      li.addEventListener('click', function() {
        var key = li.getAttribute('data-key');
        if (S.mode === 'property') openProperty_(key);
        else if (S.mode === 'owner') openOwner_(key);
        else openCustomer_(key);
      });
    });
  }

  function ownerLi_(r) {
    var sel = (S.detailKind === 'owner' && S.detailKey === r.owner) ? ' sel' : '';
    return '<div class="cp-li' + sel + '" data-key="' + esc(r.owner) + '">' +
      '<div><div>' + esc(r.owner) + '</div></div>' +
      '<div class="cp-li-sub">請求先 ' + (r.partnerCount || 0) + ' ・ 物件 ' + (r.propertyCount || 0) + '</div></div>';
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
    host.innerHTML = (S.detailKind === 'property') ? propertyDetailHtml_(S.detail)
      : (S.detailKind === 'owner') ? ownerDetailHtml_(S.detail)
      : customerDetailHtml_(S.detail);
    // 相互リンク
    host.querySelectorAll('[data-link-customer]').forEach(function(el) {
      el.addEventListener('click', function() { openCustomer_(el.getAttribute('data-link-customer')); });
    });
    host.querySelectorAll('[data-link-property]').forEach(function(el) {
      el.addEventListener('click', function() { openProperty_(el.getAttribute('data-link-property')); });
    });
    var editBtn = host.querySelector('#cp-edit-partner');
    if (editBtn) editBtn.addEventListener('click', openPartnerEdit_);
    var editPropAllBtn = host.querySelector('#cp-edit-property');
    if (editPropAllBtn) editPropAllBtn.addEventListener('click', openPropertyEdit_);
    var editPropBtn = host.querySelector('#cp-edit-propbilling');
    if (editPropBtn) editPropBtn.addEventListener('click', openPropBillingEdit_);
    var createPropBtn = host.querySelector('#cp-create-propbilling');
    if (createPropBtn) createPropBtn.addEventListener('click', function() { createMissingBilling_(S.detail); });
    var fixToMaster = host.querySelector('#cp-fix-to-master');
    if (fixToMaster) fixToMaster.addEventListener('click', function() { confirmMismatchFix_('toMaster'); });
    var fixToIcal = host.querySelector('#cp-fix-to-ical');
    if (fixToIcal) fixToIcal.addEventListener('click', function() { confirmMismatchFix_('toIcal'); });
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
      '<div class="cp-title" style="display:flex;align-items:center;gap:0.5rem;">' +
        '<span>' + esc(d.propertyName) + '</span>' +
        '<button class="cp-editbtn" id="cp-edit-property">物件を編集</button>' +
      '</div>';
    if (note) html += '<div class="cp-note warn">' + esc(note) + '</div>';
    html += '<div class="cp-sec">iCal・取り込み</div>' + rowsTable_(propIcalRows_(d));
    html += '<div class="cp-sec">入室情報（この画面のみ）</div>' + rowsTable_(propEntryRows_(d));
    html += '<div class="cp-sec">住所</div>' + rowsTable_(propGeoRows_(d));
    var canEditBilling = !!(d.billing && d.billing.found);
    html += '<div class="cp-sec" style="display:flex;align-items:center;gap:0.5rem;">' +
      '<span>単価・請求</span>' +
      (canEditBilling ? '<button class="cp-editbtn" id="cp-edit-propbilling">請求先・グループを編集</button>' : '') +
      '</div>';
    if (!canEditBilling) {
      html += '<div class="cp-note info">物件請求マスタに行がありません。' +
        '<button class="cp-editbtn" id="cp-create-propbilling">物件請求マスタに行を作る</button></div>';
    }
    html += rowsTable_(propBillingRows_(d));
    // 食い違い（⚠）を直す導線（両側に行があるときだけ。正本＝物件請求マスタ.請求先）
    var fix = mismatchFixView_(d);
    if (fix.show) {
      html += '<div class="cp-note warn">' +
        '請求先が食い違っています。どちらかに合わせてください（請求の正本は物件請求マスタ）。' +
        '<div class="cp-fix-btns">' +
          '<button class="cp-btn" id="cp-fix-to-master">物件請求マスタに合わせる（おすすめ）</button>' +
          '<button class="cp-btn ghost" id="cp-fix-to-ical">ICalLinks 側に合わせる</button>' +
        '</div></div>';
    }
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

    var canEdit = !!(d.master && d.master.found);
    html += '<div class="cp-sec" style="display:flex;align-items:center;gap:0.5rem;">' +
      '<span>請求ルール・送付</span>' +
      (canEdit ? '<button class="cp-editbtn" id="cp-edit-partner">編集</button>' : '') +
      '</div>';
    if (!canEdit) html += '<div class="cp-note info">請求先マスタに行がありません。</div>';
    html += rowsTable_(custSendRows_(d));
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

  function ownerDetailHtml_(d) {
    var partners = (d && d.partners) || [];
    var totalProps = partners.reduce(function(s, p) { return s + toNum_(p.propertyCount); }, 0);
    var html = '<div class="cp-card">' +
      '<div class="cp-title">' + esc(d.owner) + '</div>' +
      '<div class="cp-sec">請求先（' + partners.length + '）・物件 ' + totalProps + '</div>';
    if (!partners.length) {
      html += '<div class="cp-note info">このオーナーに紐づく請求先がありません（請求先マスタの「オーナー」列）。</div>';
    } else {
      html += '<ul class="cp-proplist">' + partners.map(function(p) {
        return '<li><span class="cp-link" data-link-customer="' + esc(p.partner) + '">' + esc(p.partner) + '</span>' +
          '<span class="cp-li-sub">物件 ' + (p.propertyCount || 0) + (p.group ? ' / ' + esc(p.group) : '') + '</span></li>';
      }).join('') + '</ul>';
    }
    html += '<div class="cp-note info">新しい請求先は上の「＋ 請求先を新規登録」から追加できます（オーナーを選べます）。</div>';
    html += '</div>';
    return html;
  }

  // ── データ取得 ─────────────────────────────────────────────────────────────

  function reloadList_() {
    S.listLoading = true;
    renderList_();
    if (S.mode === 'owner') {
      // オーナー一覧は請求先一覧（listCustomers）から集計する。絞り込みは手元で行う。
      S.callApi({ action: 'listCustomers', q: '' }).then(function(res) {
        S.listLoading = false;
        var rows = (res && res.ok && res.rows) ? res.rows : [];
        S.lists.customer = rows;   // 顧客一覧キャッシュも温める
        var owners = ownerListFromCustomers_(rows);
        var q = String(S.query || '').trim();
        S.lists.owner = q ? owners.filter(function(o) { return o.owner.indexOf(q) >= 0; }) : owners;
        renderList_();
      }).catch(function() {
        S.listLoading = false;
        S.lists.owner = [];
        renderList_();
      });
      return;
    }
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

  /** 他タブ（請求タブの「登録・修正」）から対象を開く入口。kind='property'|'customer'。 */
  function openTarget_(kind, key) {
    if (!key || !S.panelEl) return;
    if (kind === 'customer') openCustomer_(key); else openProperty_(key);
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

  /** オーナーを開く（詳細＝そのオーナーの請求先一覧。顧客一覧キャッシュから作る）。 */
  function openOwner_(owner) {
    if (!owner) return;
    if (S.mode !== 'owner') { S.mode = 'owner'; S.query = ''; render_(); }
    S.detailKind = 'owner';
    S.detailKey = owner;
    S.detailLoading = false;
    function show(customers) {
      var partners = (customers || []).filter(function(c) { return String((c && c.owner) || '').trim() === owner; });
      S.detail = { ok: true, owner: owner, partners: partners };
      renderList_();
      renderDetail_();
    }
    if (S.lists.customer) { show(S.lists.customer); return; }
    S.detail = null; S.detailLoading = true; renderDetail_();
    S.callApi({ action: 'listCustomers', q: '' }).then(function(res) {
      S.detailLoading = false;
      var rows = (res && res.ok && res.rows) ? res.rows : [];
      S.lists.customer = rows;
      show(rows);
    }).catch(function() { S.detailLoading = false; show([]); });
  }

  // ── 請求先を新規登録（案件レジストリ 段階1。createBillingPartner）──────────────

  var NEW_PARTNER_ERR_ = {
    partner_required:        '請求先名を入力してください。',
    partner_exists:          'その請求先は既に登録されています。',
    owner_column_missing:    'オーナー列がありません。setupCaseRegistry を実行してください。',
    freee_partners_not_found: 'FreeePartners シートがありません。本体の準備が必要です。',
    master_owners_not_found: 'オーナーマスターがありません。本体の準備が必要です。',
    partner_master_not_found: '請求先マスタがありません。本体の準備が必要です。',
    sheet_config_error:      'シートのヘッダーが不正です。',
    unauthorized:            '権限がありません（ADMIN のみ）。',
    lock_timeout:            '他の保存と重なりました。少し待ってお試しください。'
  };
  function newPartnerErr_(r) {
    r = r || {};
    return NEW_PARTNER_ERR_[r.error] || ('登録に失敗しました（' + (r.error || '不明') + '）。');
  }

  /** 「請求先を新規登録」。既存オーナーの候補を取ってからモーダルを開く。 */
  function openNewPartner_() {
    var cached = S.lists.customer;
    if (cached) { showNewPartnerModal_(ownerOptionsFromCustomers_(cached)); return; }
    S.callApi({ action: 'listCustomers', q: '' }).then(function(res) {
      var rows = (res && res.ok && res.rows) || [];
      showNewPartnerModal_(ownerOptionsFromCustomers_(rows));
    }).catch(function() { showNewPartnerModal_([]); });
  }

  function showNewPartnerModal_(owners) {
    var opts = owners.map(function(o) { return '<option value="' + esc(o) + '">'; }).join('');
    openModal_(
      '<h3>請求先を新規登録</h3>' +
      '<div class="cp-modal-key">請求先マスタ・FreeePartners・（新しいオーナーなら）オーナーマスターに登録します。freee 本体の取引先登録は手作業のままです。</div>' +
      '<div class="cp-fld"><label for="cp-np-name">請求先名（必須）</label><input id="cp-np-name" type="text"></div>' +
      '<div class="cp-fld"><label for="cp-np-owner">オーナー（運営会社）</label>' +
        '<input id="cp-np-owner" type="text" list="cp-np-owners" placeholder="既存を選ぶか、新しく入力"><datalist id="cp-np-owners">' + opts + '</datalist></div>' +
      '<div class="cp-fld"><label for="cp-np-group">請求書グループ（任意）</label><input id="cp-np-group" type="text"></div>' +
      '<div class="cp-fld"><label><input id="cp-np-busy" type="checkbox" checked> 繁忙期料金を適用する</label></div>' +
      '<div id="cp-np-msg" class="cp-fld-warn" style="display:none;"></div>' +
      '<div class="cp-modal-foot">' +
        '<button class="cp-btn" id="cp-np-save">登録</button>' +
        '<button class="cp-btn ghost" id="cp-np-cancel">キャンセル</button>' +
      '</div>'
    );
    document.getElementById('cp-np-cancel').addEventListener('click', closeModal_);
    document.getElementById('cp-np-save').addEventListener('click', submitNewPartner_);
  }

  function submitNewPartner_() {
    var name = String((document.getElementById('cp-np-name').value) || '').trim();
    var msg = document.getElementById('cp-np-msg');
    function showMsg(t) { msg.style.display = 'block'; msg.textContent = t; }
    if (!name) { showMsg('請求先名を入力してください。'); return; }
    var body = {
      action: 'createBillingPartner',
      partner: name,
      owner: String((document.getElementById('cp-np-owner').value) || '').trim(),
      group: String((document.getElementById('cp-np-group').value) || '').trim(),
      busyApplies: !!document.getElementById('cp-np-busy').checked
    };
    var saveBtn = document.getElementById('cp-np-save');
    saveBtn.disabled = true; saveBtn.textContent = '登録中…';
    S.callApi(body).then(function(r) {
      if (r && r.ok) {
        closeModal_();
        toast_('請求先を登録しました');
        S.lists.customer = null;   // 一覧キャッシュを捨てて取り直す
        loadGaps_();
        openCustomer_(name);       // 顧客モードに切り替え、登録した請求先を開く
      } else {
        saveBtn.disabled = false; saveBtn.textContent = '登録';
        if (r && r.error === 'unauthorized' && window.showReloginPrompt) { window.showReloginPrompt(); return; }
        showMsg(newPartnerErr_(r));
      }
    }).catch(function() {
      saveBtn.disabled = false; saveBtn.textContent = '登録';
      showMsg('通信エラー。時間をおいてお試しください。');
    });
  }

  // ── 請求先マスタの編集（モーダル・DOM。純関数は上の PARTNER_EDIT_SPECS_ ほか）──

  function toast_(msg) { if (window.showToast) window.showToast(msg); }

  /** position:fixed のモーダルを body に 1 組だけ用意する（render_ の innerHTML 差し替えで消えない）。 */
  function ensureModal_() {
    if (document.getElementById('cp-modal')) return;
    var bg = document.createElement('div');
    bg.id = 'cp-modal-bg';
    bg.className = 'cp-modal-bg';
    bg.addEventListener('click', closeModal_);
    var modal = document.createElement('div');
    modal.id = 'cp-modal';
    modal.className = 'cp-modal';
    document.body.appendChild(bg);
    document.body.appendChild(modal);
  }

  function openModal_(innerHtml) {
    ensureModal_();
    var modal = document.getElementById('cp-modal');
    modal.innerHTML = innerHtml;
    document.getElementById('cp-modal-bg').style.display = 'block';
    modal.style.display = 'block';
  }

  function closeModal_() {
    var modal = document.getElementById('cp-modal');
    var bg = document.getElementById('cp-modal-bg');
    if (modal) { modal.style.display = 'none'; modal.innerHTML = ''; }
    if (bg) bg.style.display = 'none';
  }

  /** 1 項目の入力欄の HTML（spec・現在値・連番 idx）。idx を id に使う（列名に記号があるため）。 */
  function partnerFieldHtml_(spec, idx, value) {
    var id = 'cp-ef-' + idx;
    var v  = (value == null) ? '' : value;
    var label = '<label for="' + id + '">' + esc(spec.col) + '</label>';
    var inner;
    if (spec.type === 'number') {
      inner = '<input type="number" id="' + id + '" min="0" step="1" value="' + esc(v) + '">';
    } else if (spec.type === 'textarea') {
      inner = '<textarea id="' + id + '">' + esc(v) + '</textarea>';
    } else if (spec.type === 'select') {
      inner = '<select id="' + id + '">' + partnerSelectOptions_(spec, v).map(function(o) {
        return '<option value="' + esc(o.value) + '"' + (o.selected ? ' selected' : '') + '>' + esc(o.label) + '</option>';
      }).join('') + '</select>';
    } else if (spec.type === 'combo') {
      var listId = 'cp-dl-' + idx;
      inner = '<input type="text" id="' + id + '" list="' + listId + '" value="' + esc(v) + '">' +
        '<datalist id="' + listId + '">' + (spec.suggestions || []).map(function(s) {
          return '<option value="' + esc(s) + '"></option>';
        }).join('') + '</datalist>';
    } else {
      inner = '<input type="text" id="' + id + '" value="' + esc(v) + '">';
    }
    return '<div class="cp-fld">' + label + inner + '</div>';
  }

  function openPartnerEdit_() {
    var d = S.detail;
    if (!d || !d.ok || S.detailKind !== 'customer') return;
    var master = d.master;
    if (!master || !master.found) return;
    var f = master.fields || {};
    var fields = PARTNER_EDIT_SPECS_.map(function(spec, idx) {
      return partnerFieldHtml_(spec, idx, f[spec.col]);
    }).join('');
    openModal_(
      '<h3>請求ルール・送付の編集</h3>' +
      '<div class="cp-modal-key">請求先：' + esc(d.partner) + '（変更不可）</div>' +
      '<div>' + fields + '</div>' +
      '<div class="cp-modal-foot">' +
        '<button class="cp-btn" id="cp-save-partner">保存</button>' +
        '<button class="cp-btn ghost" id="cp-cancel-partner">キャンセル</button>' +
      '</div>'
    );
    var saveBtn = document.getElementById('cp-save-partner');
    var cancelBtn = document.getElementById('cp-cancel-partner');
    if (cancelBtn) cancelBtn.addEventListener('click', closeModal_);
    if (saveBtn) saveBtn.addEventListener('click', function() { submitPartnerEdit_(d.partner, master, saveBtn); });
  }

  function submitPartnerEdit_(partner, master, saveBtn) {
    var form = {};
    PARTNER_EDIT_SPECS_.forEach(function(spec, idx) {
      var inp = document.getElementById('cp-ef-' + idx);
      if (inp) form[spec.col] = inp.value;
    });
    var changes = partnerDiffChanges_(master.fields, form);
    if (!Object.keys(changes).length) { closeModal_(); toast_('変更はありません'); return; }

    var body = buildPartnerUpdateRequest_(partner, master, changes);
    if (!body) { closeModal_(); return; }

    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = '保存中…'; }
    S.callApi(body).then(function(r) {
      handlePartnerSave_(r, partner, saveBtn);
    }).catch(function(e) {
      if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = '保存'; }
      alert('通信エラー: ' + ((e && e.message) || ''));
    });
  }

  function handlePartnerSave_(r, partner, saveBtn) {
    r = r || {};
    if (!r.ok) {
      if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = '保存'; }
      if (r.error === 'unauthorized' && window.showReloginPrompt) { window.showReloginPrompt(); return; }
      var msg = r.error || '不明なエラー';
      if (r.details && r.details.length) {
        msg += '\n' + r.details.map(function(dt) { return dt.column + ': ' + dt.reason; }).join('\n');
      }
      alert('保存に失敗しました: ' + msg);
      // 競合（他の人が先に更新）のときは閉じて再読込（新しい rowToken を取り直す）。
      if (r.error === 'conflict') { closeModal_(); openCustomer_(partner); }
      return;
    }
    closeModal_();
    toast_('保存しました');
    openCustomer_(partner);   // getCustomer を取り直して表示を更新（新しい rowToken も入る）
  }

  /** 物件請求マスタに行が無い物件に、その場で1行作る（既存の masterSheetAdd を使う）。 */
  function createMissingBilling_(d) {
    if (!d || !d.ok || S.detailKind !== 'property' || !d.propertyName) return;
    var name = d.propertyName;
    var billTo = (d.ical && d.ical.billingTo) ? String(d.ical.billingTo).trim() : '';
    var changes = { '物件名': name };
    if (billTo) changes['請求先'] = billTo;   // ICalLinks.BillingTo を正本（物件請求マスタ）にも入れる
    S.callApi({ action: 'masterSheetAdd', sheetId: 'prop_billing_master', changes: changes }).then(function(r) {
      if (r && r.ok) {
        toast_('物件請求マスタに行を作りました。単価・請求先を設定してください。');
        loadGaps_();
        openProperty_(name);   // 作った行を含めて開き直す
      } else {
        if (r && r.error === 'unauthorized' && window.showReloginPrompt) { window.showReloginPrompt(); return; }
        alert('行の作成に失敗しました（' + ((r && r.error) || '不明') + '）。');
      }
    }).catch(function() { alert('通信エラー。時間をおいてお試しください。'); });
  }

  // ── 物件請求マスタの編集・食い違い直し（CP-4c。モーダル・DOM）──────────────

  /** 物件画面の「請求先・グループを編集」。請求先の候補をオーナーで絞ってからモーダルを開く。 */
  function openPropBillingEdit_() {
    var d = S.detail;
    if (!d || !d.ok || S.detailKind !== 'property') return;
    var billing = d.billing;
    if (!billing || !billing.found) return;
    var owner = (d.ical && d.ical.owner) ? String(d.ical.owner).trim() : '';
    // 候補が取れなくても自由入力でき、警告だけ出す（通信失敗で編集を止めない）。
    S.callApi({ action: 'listCustomers', q: '' }).then(function(res) {
      var rows = (res && res.ok && res.rows) ? res.rows : [];
      var allNames = rows.map(function(r) { return r.partner; }).filter(Boolean);
      var cand = partnerCandidatesForOwner_(rows, owner).map(function(r) { return r.partner; }).filter(Boolean);
      if (!cand.length) cand = allNames;   // オーナーで絞って0件なら全件を候補にする
      showPropBillingModal_(d.propertyName, billing, cand, allNames, owner);
    }).catch(function() {
      showPropBillingModal_(d.propertyName, billing, [], [], owner);
    });
  }

  function showPropBillingModal_(property, billing, candidateNames, allNames, owner) {
    candidateNames = candidateNames || [];
    allNames = (allNames && allNames.length) ? allNames : candidateNames;
    var f = billing.fields || {};
    var group   = f['請求書グループ'] == null ? '' : f['請求書グループ'];
    var partner = f['請求先'] == null ? '' : f['請求先'];
    // 請求先が空で、オーナーの候補がちょうど1つなら自動で入れる。
    if (!String(partner).trim() && candidateNames.length === 1) partner = candidateNames[0];
    var ownerHint = owner
      ? '<div class="cp-note info">オーナー「' + esc(owner) + '」の請求先候補を出しています（他の請求先も入力できます）。</div>'
      : '';
    openModal_(
      '<h3>請求先・請求書グループの編集</h3>' +
      '<div class="cp-modal-key">物件：' + esc(property) + '（変更不可）</div>' +
      ownerHint +
      '<div class="cp-fld">' +
        '<label for="cp-pf-group">請求書グループ</label>' +
        '<input type="text" id="cp-pf-group" value="' + esc(group) + '">' +
      '</div>' +
      '<div class="cp-fld">' +
        '<label for="cp-pf-partner">請求先</label>' +
        '<input type="text" id="cp-pf-partner" list="cp-pf-partner-dl" value="' + esc(partner) + '">' +
        '<datalist id="cp-pf-partner-dl">' +
          candidateNames.map(function(n) { return '<option value="' + esc(n) + '"></option>'; }).join('') +
        '</datalist>' +
        '<div class="cp-fld-warn" id="cp-pf-warn" style="display:none;"></div>' +
      '</div>' +
      '<div class="cp-modal-foot">' +
        '<button class="cp-btn" id="cp-save-propbilling">保存</button>' +
        '<button class="cp-btn ghost" id="cp-cancel-propbilling">キャンセル</button>' +
      '</div>'
    );
    var partnerInput = document.getElementById('cp-pf-partner');
    var warnEl = document.getElementById('cp-pf-warn');
    function refreshWarn() {
      // 警告は全請求先（allNames）に対して出す（別オーナーの既存請求先を誤警告しない）。
      var w = partnerNameWarning_(partnerInput.value, allNames);
      if (w) { warnEl.textContent = w; warnEl.style.display = 'block'; }
      else { warnEl.textContent = ''; warnEl.style.display = 'none'; }
    }
    if (partnerInput) partnerInput.addEventListener('input', refreshWarn);
    refreshWarn();
    var saveBtn = document.getElementById('cp-save-propbilling');
    var cancelBtn = document.getElementById('cp-cancel-propbilling');
    if (cancelBtn) cancelBtn.addEventListener('click', closeModal_);
    if (saveBtn) saveBtn.addEventListener('click', function() { submitPropBillingEdit_(property, billing, saveBtn); });
  }

  function submitPropBillingEdit_(property, billing, saveBtn) {
    var form = {
      '請求書グループ': (document.getElementById('cp-pf-group') || {}).value || '',
      '請求先':        (document.getElementById('cp-pf-partner') || {}).value || ''
    };
    var changes = propBillingDiffChanges_(billing.fields, form);
    if (!Object.keys(changes).length) { closeModal_(); toast_('変更はありません'); return; }
    var body = buildPropBillingUpdateRequest_(property, billing, changes);
    if (!body) { closeModal_(); return; }
    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = '保存中…'; }
    S.callApi(body).then(function(r) {
      handlePropSave_(r, property, saveBtn, '保存');
    }).catch(function(e) {
      if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = '保存'; }
      alert('通信エラー: ' + ((e && e.message) || ''));
    });
  }

  /** 食い違いを直す確認モーダル（変更前の値を見せてから はい／キャンセル）。which: 'toMaster' | 'toIcal'。 */
  function confirmMismatchFix_(which) {
    var d = S.detail;
    if (!d || !d.ok || S.detailKind !== 'property') return;
    var fix = mismatchFixView_(d);
    if (!fix.show) return;
    var property = d.propertyName;
    var icalVal   = fix.icalBillingTo || '（空欄）';
    var masterVal = fix.billingMasterPartner || '（空欄）';
    var body, msg;
    if (which === 'toMaster') {
      body = buildAlignIcalToMaster_(property, d.ical, fix.billingMasterPartner);
      msg = 'ICalLinks の請求先（BillingTo）を「' + esc(icalVal) + '」から「' + esc(masterVal) + '」に合わせます。よろしいですか？';
    } else {
      body = buildAlignMasterToIcal_(property, d.billing, fix.icalBillingTo);
      msg = '物件請求マスタの請求先を「' + esc(masterVal) + '」から「' + esc(icalVal) + '」に合わせます。よろしいですか？';
    }
    if (!body) return;
    openModal_(
      '<h3>請求先の食い違いを直す</h3>' +
      '<div class="cp-note warn" style="margin-top:0;">' + msg + '</div>' +
      '<div class="cp-modal-foot">' +
        '<button class="cp-btn" id="cp-fix-yes">はい</button>' +
        '<button class="cp-btn ghost" id="cp-fix-no">キャンセル</button>' +
      '</div>'
    );
    var yes = document.getElementById('cp-fix-yes');
    var no = document.getElementById('cp-fix-no');
    if (no) no.addEventListener('click', closeModal_);
    if (yes) yes.addEventListener('click', function() {
      yes.disabled = true; yes.textContent = '保存中…';
      S.callApi(body).then(function(r) {
        handlePropSave_(r, property, yes, 'はい');
      }).catch(function(e) {
        yes.disabled = false; yes.textContent = 'はい';
        alert('通信エラー: ' + ((e && e.message) || ''));
      });
    });
  }

  /** 物件側の保存結果（編集・食い違い直し 共通）。成功で getProperty を取り直す。 */
  function handlePropSave_(r, property, saveBtn, origLabel) {
    r = r || {};
    if (!r.ok) {
      if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = origLabel || '保存'; }
      if (r.error === 'unauthorized' && window.showReloginPrompt) { window.showReloginPrompt(); return; }
      var msg = r.error || '不明なエラー';
      if (r.details && r.details.length) {
        msg += '\n' + r.details.map(function(dt) { return dt.column + ': ' + dt.reason; }).join('\n');
      }
      alert('保存に失敗しました: ' + msg);
      // 競合（他の人が先に更新）・キー不一致は閉じて再読込（新しい rowToken を取り直す）。
      if (r.error === 'conflict' || r.error === 'property_name_mismatch') { closeModal_(); openProperty_(property); }
      return;
    }
    closeModal_();
    toast_('保存しました');
    openProperty_(property);   // getProperty を取り直して表示・食い違い印・rowToken を更新
  }

  // ── 物件まるごと編集フォーム（案件 段階2。4ブロック・モーダル・DOM）──────────

  /** 「物件を編集」。選択肢（オーナー・リネン種別・清掃員・エリア）を取ってからフォームを開く。 */
  function openPropertyEdit_() {
    var d = S.detail;
    if (!d || !d.ok || S.detailKind !== 'property') return;
    // 取れなくても自由入力（combo）で続行する。
    S.callApi({ action: 'masterGetProperties' }).then(function(res) {
      showPropertyEditModal_('edit', d, (res && res.ok && res.choices) ? res.choices : {});
    }).catch(function() { showPropertyEditModal_('edit', d, {}); });
  }

  /** 「物件を新規追加」。空フォームを開く（物件タブ撤去に伴い案件タブに集約）。 */
  function openPropertyAdd_() {
    S.callApi({ action: 'masterGetProperties' }).then(function(res) {
      showPropertyEditModal_('add', null, (res && res.ok && res.choices) ? res.choices : {});
    }).catch(function() { showPropertyEditModal_('add', null, {}); });
  }

  /** ICalLinks の1列ぶんの入力欄（bool は select・combo は datalist・number は数値）。id は列名を使う。 */
  function icalEditFieldHtml_(spec, value, choices) {
    var id = 'cp-pe-' + spec.col;
    var v = value == null ? '' : value;
    var label = '<label for="' + id + '">' + esc(spec.label) + (spec.sensitive ? '（この編集フォームのみ）' : '') + '</label>';
    var inner;
    if (spec.type === 'bool') {
      var nv = icalBoolNorm_(v);
      inner = '<select id="' + id + '">' +
        '<option value=""' + (nv === '' ? ' selected' : '') + '>（未設定）</option>' +
        '<option value="TRUE"' + (nv === 'TRUE' ? ' selected' : '') + '>TRUE（する）</option>' +
        '<option value="FALSE"' + (nv === 'FALSE' ? ' selected' : '') + '>FALSE（しない）</option>' +
        '</select>';
    } else if (spec.type === 'number') {
      inner = '<input type="number" id="' + id + '" step="any" value="' + esc(v) + '">';
    } else if (spec.type === 'combo') {
      var list = (choices && choices[spec.choice]) || [];
      var listId = id + '-dl';
      inner = '<input type="text" id="' + id + '" list="' + listId + '" value="' + esc(v) + '">' +
        '<datalist id="' + listId + '">' + list.map(function(o) { return '<option value="' + esc(o) + '"></option>'; }).join('') + '</datalist>';
    } else {
      inner = '<input type="text" id="' + id + '" value="' + esc(v) + '">';
    }
    return '<div class="cp-fld">' + label + inner + '</div>';
  }

  function showPropertyEditModal_(mode, d, choices) {
    var isAdd = mode === 'add';
    var ical = (d && d.ical) || {};
    var billing = (d && d.billing) || { found: false, fields: {} };
    var geoAddr = (d && d.geo && d.geo.fields && d.geo.fields.address != null) ? d.geo.fields.address : '';

    var html = '<h3>' + (isAdd ? '物件を新規追加' : '物件を編集') + '</h3>';
    if (isAdd) {
      html += '<div class="cp-fld"><label for="cp-pe-newname">物件名（PropertyName・あとで変更不可）</label>' +
        '<input type="text" id="cp-pe-newname" value=""></div>';
    } else {
      html += '<div class="cp-modal-key">物件：' + esc(d.propertyName) + '（物件名は変更不可）</div>';
    }

    ICAL_BLOCKS_.forEach(function(blk) {
      html += '<div class="cp-sec">' + esc(blk.label) + '</div>';
      ICAL_EDIT_SPECS_.filter(function(s) { return s.block === blk.id; }).forEach(function(spec) {
        html += icalEditFieldHtml_(spec, isAdd ? '' : ical[spec.src], choices);
      });
      if (blk.id === 'site') {
        html += '<div class="cp-fld"><label for="cp-pe-address">住所（PropertyGeo）</label>' +
          '<input type="text" id="cp-pe-address" value="' + esc(geoAddr) + '">' +
          '<div style="margin-top:0.2rem;font-size:0.78rem;color:var(--muted);">住所を変えると緯度経度はいったん空に戻り、後で geocodePropertyGeo で付け直します。</div></div>';
      }
    });

    html += '<div class="cp-sec">請求（物件請求マスタ）</div>';
    // §6-2：編集でも請求欄を常に出す。行が無ければ、入力して保存すると物件請求マスタに行を作る。
    var hasBillingRow = !isAdd && billing.found;
    var bf = billing.fields || {};
    var partnerNames = (S.lists.customer || []).map(function(c) { return c.partner; }).filter(Boolean);
    if (!hasBillingRow) {
      html += '<div class="cp-note info">物件請求マスタに行がありません。単価・請求先を入れて保存すると、行を作ります。</div>';
    }
    html += '<div class="cp-fld"><label for="cp-pe-bill-0">単価</label><input type="number" id="cp-pe-bill-0" step="1" min="0" value="' + esc(hasBillingRow ? bf['単価'] : '') + '"></div>' +
      '<div class="cp-fld"><label for="cp-pe-bill-1">請求書グループ</label><input type="text" id="cp-pe-bill-1" value="' + esc(hasBillingRow ? bf['請求書グループ'] : '') + '"></div>' +
      '<div class="cp-fld"><label for="cp-pe-bill-2">請求先</label>' +
        '<input type="text" id="cp-pe-bill-2" list="cp-pe-bill-2-dl" value="' + esc(hasBillingRow ? bf['請求先'] : '') + '">' +
        '<datalist id="cp-pe-bill-2-dl">' + partnerNames.map(function(n) { return '<option value="' + esc(n) + '"></option>'; }).join('') + '</datalist>' +
      '</div>';

    html += '<div class="cp-modal-foot">' +
      '<button class="cp-btn" id="cp-pe-save">' + (isAdd ? '追加' : '保存') + '</button>' +
      '<button class="cp-btn ghost" id="cp-pe-cancel">キャンセル</button>' +
      '</div>';
    openModal_(html);
    var cancelBtn = document.getElementById('cp-pe-cancel');
    var saveBtn = document.getElementById('cp-pe-save');
    if (cancelBtn) cancelBtn.addEventListener('click', closeModal_);
    if (saveBtn) saveBtn.addEventListener('click', function() { submitPropertyEdit_(mode, d, saveBtn); });
  }

  var CASE_SAVE_ERR_ = {
    conflict: '他の人が先に更新しました。開き直して、もう一度お試しください。',
    ical_url_change_requires_confirm: '予約カレンダーURLの変更が確認されていません。',
    property_exists: 'その物件名は既にあります。',
    property_not_found: '物件が見つかりません。開き直してお試しください。',
    property_required: '物件名を入力してください。',
    billing_sheet_not_found: '物件請求マスタのシートがありません。',
    billing_sheet_config_error: '物件請求マスタのヘッダーが不正です。',
    sheet_config_error: 'ICalLinks のヘッダーが不正です。',
    unauthorized: '権限がありません（ADMIN のみ）。',
    lock_timeout: '他の保存と重なりました。少し待ってお試しください。'
  };

  /** 物件まるごと保存（edit/add 共通）。saveCaseProperty を1回だけ呼ぶ（全検証→1回書き）。 */
  function submitPropertyEdit_(mode, d, saveBtn) {
    var isAdd = mode === 'add';
    if (!isAdd && (!d || !d.ok || S.detailKind !== 'property')) return;
    var property = isAdd
      ? String((document.getElementById('cp-pe-newname') || {}).value || '').trim()
      : d.propertyName;
    if (isAdd && !property) { alert('物件名を入力してください。'); return; }

    var icalForm = {};
    ICAL_EDIT_SPECS_.forEach(function(spec) {
      var inp = document.getElementById('cp-pe-' + spec.col);
      if (inp) icalForm[spec.col] = inp.value;
    });
    var billingForm = null;
    if (document.getElementById('cp-pe-bill-0')) {
      billingForm = {
        '単価':         (document.getElementById('cp-pe-bill-0') || {}).value || '',
        '請求書グループ': (document.getElementById('cp-pe-bill-1') || {}).value || '',
        '請求先':        (document.getElementById('cp-pe-bill-2') || {}).value || ''
      };
    }
    var addr = (document.getElementById('cp-pe-address') || {}).value || '';

    // iCal URL を変えるなら確認（edit のみ。add は新規なので確認不要）。キャンセルは入力を残す。
    var confirmUrl = false;
    if (!isAdd) {
      var icalChanges = icalDiffChanges_(d.ical || {}, icalForm);
      if (Object.prototype.hasOwnProperty.call(icalChanges, 'iCalURL')) {
        var oldUrl = (d.ical && d.ical.iCalURL) || '';
        if (!window.confirm(icalUrlConfirmMessage_(oldUrl, icalChanges.iCalURL))) return;
        confirmUrl = true;
      }
    }

    var dForPlan = isAdd ? { propertyName: property, ical: {}, billing: { found: false, fields: {} }, geo: { fields: {} } } : d;
    var plan = planPropertySave_(dForPlan, icalForm, billingForm, addr, confirmUrl, mode);
    if (!plan.hasChanges || !plan.body) { closeModal_(); toast_('変更はありません'); return; }

    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = isAdd ? '追加中…' : '保存中…'; }
    S.callApi(plan.body).then(function(r) { finishPropertyEdit_(mode, property, r || {}, saveBtn); })
      .catch(function(e) {
        if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = isAdd ? '追加' : '保存'; }
        alert('通信エラー: ' + ((e && e.message) || ''));
      });
  }

  function finishPropertyEdit_(mode, property, r, saveBtn) {
    if (!r.ok) {
      if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = mode === 'add' ? '追加' : '保存'; }
      if (r.error === 'unauthorized' && window.showReloginPrompt) { window.showReloginPrompt(); return; }
      var msg = CASE_SAVE_ERR_[r.error] || ('保存に失敗しました（' + (r.error || '不明') + '）。');
      if (r.details && r.details.length) {
        msg += '\n' + r.details.map(function(dt) { return dt.column + '：' + dt.reason; }).join('\n');
      }
      alert(msg);
      if (r.error === 'conflict') { closeModal_(); openProperty_(property); }
      return;   // それ以外は編集フォームを残して直せるようにする（原子的保存なので半端な書き込みは無い）
    }
    closeModal_();
    toast_(mode === 'add' ? '物件を追加しました' : '保存しました');
    S.lists.property = null;        // 一覧キャッシュを捨てて取り直す
    reloadList_();
    openProperty_(property);        // 最新状態・rowToken を取り直す（add でも開ける）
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
    S.gaps = null;
    S.gapsOpen = false;
    S.propActive = '';
    injectCss_();
    render_();
    reloadList_();
    loadGaps_();
  }

  global.PcCustomerProperty = {
    mount:               mount,
    openTarget:          openTarget_,
    _formatYen:          formatYen_,
    _propEntryRows:      propEntryRows_,
    _propBillingRows:    propBillingRows_,
    _mismatchNote:       mismatchNote_,
    _custContactRows:    custContactRows_,
    _billingStatusView:  billingStatusView_,
    _summarizeRegistryGaps:    summarizeRegistryGaps_,
    _ownerOptionsFromCustomers: ownerOptionsFromCustomers_,
    _partnerCandidatesForOwner: partnerCandidatesForOwner_
  };

})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : {}));
