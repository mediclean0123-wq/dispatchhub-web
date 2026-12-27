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
    return confirmedCounts_((data && data.partners) || []);
  }

  /**
   * 要確認かどうかの共通判定（一覧のバッジ・件数・絞り込み・赤枠でそろえる）。
   * 確定後に変更あり／当たらない修正／要確認（単価なし・部屋番号なし等＝warnings）／
   * 「出力済み・要確認」の停止一覧に載っている請求先（attentionNames）を要確認とする。
   * ただし確定済み（state='確定'）で確定後に変更がないものは「チェック済み」のまま（要確認にしない）。
   * @param {object} p  請求先
   * @param {Object=} attentionNames  停止一覧（出力済み・要確認）の請求先名の集合 {name:true}
   */
  function partnerIsAttention_(p, attentionNames) {
    if (!p) return false;
    if (p.state === '対象外') return false;
    if (p.state === '確定' && !p.changedAfterFinalize) return false;   // 確定済み・変更なしは確定のまま
    if (p.changedAfterFinalize || p.hasUnmatched || (p.warnings && p.warnings.length)) return true;
    if (attentionNames && attentionNames[p.billingName]) return true;
    return false;
  }

  /** 確定モデルの集計：チェック済み/送付なしの数、要確認の数、合計金額。 */
  function confirmedCounts_(partners, attentionNames) {
    partners = partners || [];
    var confirmed = 0, attention = 0, total = 0;
    partners.forEach(function(p) {
      if (p && (p.state === '確定' || p.state === '対象外')) confirmed++;
      if (partnerIsAttention_(p, attentionNames)) attention++;
      total += toNum_(p && p.total);
    });
    return {
      partnerCount:   partners.length,
      confirmedCount: confirmed,
      attentionCount: attention,
      hasUnassigned:  false,
      totalAmount:    total
    };
  }

  /** 請求先の一覧／絞り込み（''＝全て、'unconfirmed'＝未チェックだけ、'attention'＝要確認だけ）。 */
  function filterPartners_(partners, mode, attentionNames) {
    return (partners || []).filter(function(p) {
      if (mode === 'unconfirmed') return !(p.state === '確定' || p.state === '対象外');
      if (mode === 'attention')   return partnerIsAttention_(p, attentionNames);
      return true;
    });
  }

  /** 赤枠「出力済み・要確認」に出す請求先（確定後の変更・当たらない修正・要確認）。停止一覧分は別途足す。 */
  function partnersNeedingAttention_(partners) {
    return (partners || []).filter(function(p) {
      return partnerIsAttention_(p, null);
    }).map(function(p) {
      var reason = p.changedAfterFinalize ? 'チェック後に変更あり'
        : p.hasUnmatched ? '当たらない修正あり'
        : '要確認';
      return { billingName: p.billingName, reason: reason };
    });
  }

  /** 請求先の状態バッジ（表示語：チェック済み／未チェック／送付なし／要確認）。値（確定/対象外）は変えない。 */
  function partnerBadge_(p, attentionNames) {
    p = p || {};
    if (p.state === '対象外') return { label: '送付なし', cls: 'warn' };
    if (partnerIsAttention_(p, attentionNames)) return { label: '要確認', cls: 'warn' };
    if (p.state === '確定')   return { label: 'チェック済み', cls: 'ok' };
    return { label: '未チェック', cls: 'todo' };
  }

  // ── 行編集（摘要の形を見分けて編集フォームを作る）─────────────────────────────

  /**
   * 摘要が清掃の行の形か見分ける。2つの形を受ける：
   *  - 通常：「名前 M/d,d,…」（例「物件P 12/5,8」）
   *  - 繁忙期料金：「名前 M/d（○○料金）」（例「物件P 12/28（年末年始料金）」。数量1・単価は割増後）
   * 繁忙期料金の行も清掃の行として直せるよう、末尾の（…料金）は suffix に取り、日付だけ編集させる。
   * @returns {{ok:true, base, datePart, suffix}|{ok:false}}
   */
  function parseCleaningName_(name) {
    var s = String(name == null ? '' : name);
    // 繁忙期料金の形（末尾が全角カッコの「…料金」）を先に試す
    var mb = s.match(/^(.*\S)\s+(\d{1,2}\/\d{1,2})\s*(（[^（）]*）)\s*$/);
    if (mb) return { ok: true, base: mb[1], datePart: mb[2].replace(/\s+/g, ''), suffix: mb[3] };
    var m = s.match(/^(.*\S)\s+(\d{1,2}\/\d{1,2}(?:\s*,\s*\d{1,2})*)\s*$/);
    if (!m) return { ok: false };
    return { ok: true, base: m[1], datePart: m[2].replace(/\s+/g, ''), suffix: '' };
  }

  /** 日付の数（＝回数）。"12/5,8,10" → 3。 */
  function countDays_(datePart) {
    return String(datePart || '').split(',').map(function(x) { return x.trim(); })
      .filter(function(x) { return x !== ''; }).length;
  }

  /** 名前＋日付（＋繁忙期料金の suffix）→ 摘要文字列（例「物件P 12/5,8」「物件P 12/28（年末年始料金）」）。 */
  function buildCleaningName_(base, datePart, suffix) {
    return String(base || '').trim() + ' ' + String(datePart || '').replace(/\s+/g, '') + (suffix ? String(suffix) : '');
  }

  /** プレビューの1行 → 編集フォームの初期値（清掃形か、それ以外か）。 */
  function lineFormModel_(line) {
    line = line || {};
    var c = parseCleaningName_(line.name);
    if (c.ok) {
      return { mode: 'cleaning', base: c.base, datePart: c.datePart, suffix: c.suffix || '',
        unitPrice: line.unitPrice != null ? line.unitPrice : '', taxRate: line.taxRate || '' };
    }
    return { mode: 'plain', name: line.name || '', qty: line.qty != null ? line.qty : '',
      unitPrice: line.unitPrice != null ? line.unitPrice : '', taxRate: line.taxRate || '' };
  }

  /** 編集フォーム → 調整後の値 JSON（行修正）。回数は日付の数から入れる。 */
  function buildLineEditNewValue_(form) {
    if (form && form.mode === 'cleaning') {
      return { name: buildCleaningName_(form.base, form.datePart, form.suffix), qty: countDays_(form.datePart),
        unitPrice: toNum_(form.unitPrice), taxRate: form.taxRate || '' };
    }
    return { name: String((form && form.name) || '').trim(), qty: toNum_(form && form.qty),
      unitPrice: toNum_(form && form.unitPrice), taxRate: (form && form.taxRate) || '' };
  }

  /** 行編集 API の body を作る（画面・テスト共用）。 */
  function lineAdjustRequest_(opts) {
    return {
      action: 'addBillingAdjustment', kind: opts.kind,
      yearMonth: opts.yearMonth, partner: opts.partner,
      origValue: JSON.stringify(opts.ident || {}),
      newValue: JSON.stringify(opts.newValue || {})
    };
  }

  /** 確定後の変更の中身（changeDetail）を人の読める文にする。 */
  function lineBrief_(l) {
    l = l || {};
    return (l.n || '') + '（数量' + (l.q == null ? '—' : l.q) + '・単価' + formatYen_(l.u) + '・税率' + formatTaxRate_(l.t) + '）';
  }
  function changeDetailText_(cd) {
    cd = cd || {};
    return {
      added:   (cd.added || []).map(function(l) { return '＋ ' + lineBrief_(l); }),
      removed: (cd.removed || []).map(function(l) { return '− ' + lineBrief_(l); }),
      changed: (cd.changed || []).map(function(c) { return (c.name || '') + '：' + lineBrief_(c.from) + ' → ' + lineBrief_(c.to); })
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
    needs_setup:                '繁忙期設定がありません。setupBusySeason を実行してください。',
    no_partners:                '請求先がありません。',
    partner_master_not_found:   '請求先マスタがありません。本体の準備（シート作成）が必要です。',
    invalid_note:               '備考に改行は使えません。',
    // B-5d（プレビュー・CSV・作り直し）
    no_freee_csv:               '請求書（最終形）はまだ作成されていません。「請求書を作り直す」を押してください。',
    freee_csv_header_error:     'FreeeInvoiceCsv シートのヘッダーが不正です。本体の生成を確認してください。',
    not_all_checked:            '未チェックの請求先があります。先に全てチェック済み（または送付なしに）してください。',
    has_unchecked:              '未チェックの請求先があります。先に全てチェックしてください。',
    has_unassigned:             '請求先不明（要確認）が残っています。先に直してください。',
    has_warning:                '要確認の請求先があります。先に直してください。',
    no_partners:                '請求先がありません。',
    // 確定モデル（2026-12-26）
    has_unfinalized:            '未チェックの請求先があります。先に全てチェック済み（または送付なしに）してください。',
    locked_finalized:           'チェック済みの間は直せません。先に「チェックを外す」を押してください。',
    has_unmatched:              '当たらない修正があります。取り消すか直し直してからチェックしてください。',
    confirm_too_large:          'チェック内容が大きすぎて固定できません（明細を分けてください）。',
    not_finalized:              'この請求先はまだチェックしていません。',
    invalid_target:             '対象の行が指定されていません。再読み込みしてください。',
    invalid_new_value:          '入力した値が不正です。'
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
    if (!status || !status.ok) return '請求の状態を確認できませんでした。再読み込みしてください。';
    if (status.allConfirmed) return '';
    if (status.reason === 'no_partners') return '請求先がありません。';
    return ERR_JA[status.reason] || '未チェックの請求先があります。先に全てチェック済み（または送付なしに）してください。';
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
  /** 停止一覧の行が「出力済み・要確認」か（＝未出力ではなく要確認の枠に入れる）。 */
  function billingStopIsBilled_(s) {
    return /^出力済み/.test(String((s && s.reason) || ''));
  }
  /** 停止一覧をその月に絞る共通フィルタ。 */
  function billingStopsForMonth_(stops, yearMonth) {
    return (stops || []).filter(function(s) {
      if (!s || !s.billingName) return false;
      if (yearMonth && s.yearMonth && s.yearMonth !== yearMonth) return false;
      return true;
    });
  }
  /** 停止一覧「出力済み・要確認」の請求先名の集合（一覧のバッジ・件数・絞り込みで要確認にそろえる）。 */
  function attentionNamesFromStops_(stops, yearMonth) {
    var set = {};
    billingStopsForMonth_(stops, yearMonth).filter(billingStopIsBilled_).forEach(function(s) { set[s.billingName] = true; });
    return set;
  }

  function renderStopBox_(stops, yearMonth) {
    // 未出力の枠には「出力済み・要確認」の行を入れない（そちらは要確認の枠へ）。
    var list = billingStopsForMonth_(stops, yearMonth).filter(function(s) { return !billingStopIsBilled_(s); });
    if (!list.length) return '';
    var h = '<div class="bil-stop">';
    h += '<div class="sh">⚠ 未出力（請求書が作られていません）</div>';
    h += '<table><thead><tr><th>請求先</th><th>理由</th><th>物件</th><th>件数</th><th></th></tr></thead><tbody>';
    list.forEach(function(s) {
      // 登録・修正 → 物件があればその物件、無ければ請求先（顧客）を「顧客・物件」タブで開く。
      var kind = s.property ? 'property' : 'customer';
      var key  = s.property ? s.property : s.billingName;
      h += '<tr>' +
        '<td>' + esc(s.billingName) + '</td>' +
        '<td>' + esc(s.reason || '') + '</td>' +
        '<td>' + esc(s.property || '') + '</td>' +
        '<td class="num">' + esc(s.count != null && s.count !== '' ? s.count : '') + '</td>' +
        '<td><button class="bil-mini-btn" data-act="goto-custprop" data-goto-kind="' + esc(kind) +
          '" data-goto-key="' + esc(key) + '">登録・修正</button></td>' +
        '</tr>';
    });
    h += '</tbody></table></div>';
    return h;
  }

  /**
   * 出力済み・要確認の請求先の赤枠（確定後に変更あり・当たらない修正・要確認）。
   * 各行の「登録・修正」で「顧客・物件」タブのその請求先を開く。無ければ何も出さない。
   */
  function renderAttentionBox_(partners, stops, yearMonth) {
    // プレビューの要確認（確定後変更・当たらない修正・要確認）＋ 停止一覧の「出力済み・要確認」行。
    var list = partnersNeedingAttention_(partners).map(function(a) {
      return { billingName: a.billingName, reason: a.reason, kind: 'customer', key: a.billingName };
    });
    billingStopsForMonth_(stops, yearMonth).filter(billingStopIsBilled_).forEach(function(s) {
      var kind = s.property ? 'property' : 'customer';
      list.push({ billingName: s.billingName, reason: s.reason || '出力済み・要確認',
        kind: kind, key: s.property ? s.property : s.billingName });
    });
    if (!list.length) return '';
    var h = '<div class="bil-stop bil-attention">';
    h += '<div class="sh">⚠ 出力済み・要確認</div>';
    h += '<table><thead><tr><th>請求先</th><th>状態</th><th></th></tr></thead><tbody>';
    list.forEach(function(a) {
      h += '<tr>' +
        '<td>' + esc(a.billingName) + '</td>' +
        '<td>' + esc(a.reason) + '</td>' +
        '<td><button class="bil-mini-btn" data-act="goto-custprop" data-goto-kind="' + esc(a.kind) + '" data-goto-key="' +
          esc(a.key) + '">登録・修正</button></td>' +
        '</tr>';
    });
    h += '</tbody></table></div>';
    return h;
  }

  /** 「顧客・物件」タブへ移り、対象の物件／請求先を開く（pc-admin.html の switchTab と連携）。 */
  function gotoCustProp_(kind, key) {
    if (!key) return;
    try {
      if (typeof window !== 'undefined' && typeof window.switchTab === 'function') window.switchTab('custprop');
    } catch (e) { /* タブ連携が無い環境では何もしない */ }
    if (typeof window !== 'undefined' && window.PcCustomerProperty && typeof window.PcCustomerProperty.openTarget === 'function') {
      window.PcCustomerProperty.openTarget(kind, key);
    }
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
      confirmedCounts_:        confirmedCounts_,
      filterPartners_:         filterPartners_,
      partnersNeedingAttention_: partnersNeedingAttention_,
      partnerIsAttention_:     partnerIsAttention_,
      attentionNamesFromStops_: attentionNamesFromStops_,
      invoiceTotals_:          invoiceTotals_,
      partnerBadge_:           partnerBadge_,
      parseCleaningName_:      parseCleaningName_,
      countDays_:              countDays_,
      buildCleaningName_:      buildCleaningName_,
      lineFormModel_:          lineFormModel_,
      buildLineEditNewValue_:  buildLineEditNewValue_,
      lineAdjustRequest_:      lineAdjustRequest_,
      changeDetailText_:       changeDetailText_,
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
    listFilter: '',     // 一覧の絞り込み（'' = 全て / 'unconfirmed' / 'attention'）
    msg:      null,     // 画面上部の一時メッセージ {kind:'ok'|'warn', text}
    editLine: null,     // 編集中の明細 {ident|addId, form} （行をクリックで開く）
    showAddLine: false, // 行を追加フォームの開閉（確定前の明細行追加）
    addLineDraft: {},   // 行を追加フォームの下書き
    showAdd:    false,  // 明細を追加（追加対応）フォームの開閉
    busy:     false,    // 書き込み中（二重送信防止）
    masters:  null,     // {items,props,partners}（明細追加フォーム用・遅延読込）
    mastersLoading: false,
    view:     'invoice',// プレビューの見方：'invoice'（最終形）/ 'source'（元データ）
    dirty:    false,    // 調整・追加のあと＝作り直すと反映される
    rebuilding: false,  // 作り直し待ち（ポーリング中）
    rebuildTimer: null, // ポーリングの setTimeout id
    rebuildTries: 0,    // ポーリング回数（上限ガード）
    busySeasonOpen: false,   // 繁忙期料金の設定パネルの開閉
    busySeason: null,        // getBusySeasonSettings の返事
    busySeasonLoading: false, // 繁忙期料金の設定を読込中
    paperZoom: false         // 紙プレビューの拡大オーバーレイ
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
      '.bil-badge{display:inline-block;padding:0.1rem 0.5rem;border-radius:10px;font-size:0.72rem;font-weight:bold;white-space:nowrap;}',
      '.bil-badge.ok{background:var(--s-done-bg);color:var(--s-done-fg);}',
      '.bil-badge.warn{background:var(--s-prob-bg);color:var(--s-prob-fg);}',
      '.bil-reload{padding:0.3rem 0.8rem;border:1px solid var(--accent);border-radius:6px;background:var(--card);color:var(--accent);cursor:pointer;}',
      '.bil-reload:disabled{opacity:0.5;cursor:default;}',
      '.bil-vbtn{padding:0.3rem 0.9rem;border:1px solid var(--accent);border-radius:6px;background:var(--card);color:var(--accent);cursor:pointer;font-size:0.85rem;}',
      '.bil-vbtn.active{background:var(--accent);color:#fff;font-weight:bold;}',
      '.bil-vbtn:disabled{opacity:0.5;cursor:default;}',
      '.bil-rebuild{display:flex;align-items:center;gap:0.6rem;flex-wrap:wrap;margin-bottom:0.75rem;padding:0.5rem 0.6rem;background:#f7fafd;border:1px dashed var(--border);border-radius:8px;}',
      '.bil-banner{padding:0.5rem 0.75rem;border-radius:6px;margin-bottom:0.75rem;font-size:0.9rem;}',
      '.bil-banner.warn{background:var(--s-prob-bg);color:var(--s-prob-fg);border:1px solid #f3c0c0;}',
      '.bil-banner.info{background:var(--s-todo-bg);color:var(--s-todo-fg);border:1px solid var(--border);}',
      // 請求タブ全体を一段小さく。flex 項目は min-width:0 で縮められるようにし、表は幅を枠内に固定して
      // ページ・各表が横スクロールしないようにする（プレビューの税率・直す列が切れないように）。
      '.bil-root{font-size:0.88rem;}',
      // pc-admin.html の table{min-width:580px; overflow:hidden; …} が .bil-table に効かないよう打ち消す
      // （class 祖先セレクタで詳細度を上げる）。これがないと右のプレビューの表が切れる。
      '.bil-root table{min-width:0;overflow:visible;box-shadow:none;border-radius:0;background:transparent;}',
      // 紙の中の表（fv-table）にも pc-admin の table 指定が効かないよう、詳細度を上げて明示。
      '.bil-page .fv-table{min-width:0;overflow:visible;box-shadow:none;border-radius:0;}',
      // pc-admin の th/td{height:36px; position:sticky}・tr:last-child td{border-bottom:none} を打ち消す。
      // これがないと行が高くなり A4 からはみ出し、明細表の一番下の罫線が消える。
      '.bil-root .bil-table th,.bil-root .bil-table td{height:auto;}',
      '.bil-page .fv-table th,.bil-page .fv-table td{height:auto;position:static;}',
      '.bil-page .fv-table tr:last-child td{border-bottom:1px solid #9aa7b4;}',
      // 1画面モード：.bil-root.fit は画面の高さに収めて flex 縦に積む（高さは JS が実測）。
      // 上（bil-top）・下（bil-bottom）は固定、中（bil-layout）が残りを受けて内側だけスクロール。
      '.bil-root.fit{display:flex;flex-direction:column;overflow:hidden;}',
      '.bil-top{flex:0 0 auto;}',
      '.bil-bottom{flex:0 0 auto;margin-top:0.2rem;}',
      '.bil-headrow{display:flex;align-items:center;gap:0.3rem 0.6rem;flex-wrap:wrap;margin-bottom:0.25rem;}',
      '.bil-head-sep{width:1px;align-self:stretch;min-height:1.1rem;background:var(--border);margin:0 0.1rem;}',
      '.bil-attn-sum{padding:0.25rem 0.7rem;border:1px solid var(--s-prob-fg);border-radius:6px;background:var(--s-prob-bg);color:var(--s-prob-fg);cursor:pointer;font-size:0.82rem;font-weight:bold;}',
      '.bil-bottombar{display:flex;align-items:center;gap:0.6rem;flex-wrap:wrap;padding:0.25rem 0 0;border-top:1px solid var(--border);}',
      '.bil-layout{display:flex;gap:0.8rem;align-items:flex-start;flex-wrap:wrap;}',
      '.bil-root.fit .bil-layout{flex:1 1 auto;min-height:0;align-items:stretch;flex-wrap:nowrap;}',
      '.bil-list{flex:1 1 18rem;min-width:0;overflow-x:auto;}',
      '.bil-root.fit .bil-list{display:flex;flex-direction:column;min-height:0;overflow-x:visible;}',
      '.bil-list-head{flex:0 0 auto;}',
      '.bil-list-scroll{overflow-x:auto;}',
      '.bil-root.fit .bil-list-scroll{flex:1 1 auto;min-height:0;overflow-y:auto;overflow-x:auto;}',
      // 内側スクロールの一覧は見出し行を固定する。
      '.bil-root.fit .bil-list-scroll .bil-table thead th{position:sticky;top:0;z-index:2;background:var(--th-bg);}',
      '.bil-stop{margin-bottom:0.9rem;border:2px solid var(--s-prob-fg);border-radius:8px;overflow:hidden;}',
      '.bil-stop .sh{background:var(--s-prob-bg);color:var(--s-prob-fg);font-weight:bold;padding:0.5rem 0.75rem;}',
      '.bil-stop table{border-collapse:collapse;width:100%;font-size:0.85rem;}',
      '.bil-stop th,.bil-stop td{border:1px solid #f3c0c0;padding:0.35rem 0.5rem;text-align:left;vertical-align:top;}',
      '.bil-stop th{background:var(--s-prob-bg);color:var(--s-prob-fg);}',
      '.bil-stop td.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;}',
      // 右：プレビュー（固定）。紙（A4 794×1123px）は残りの高さに合わせて縮小。ボタンは紙の右横に縦並び。
      '.bil-preview{flex:1.1 1 24rem;min-width:0;font-size:0.82rem;overflow:hidden;display:flex;flex-direction:column;}',
      '.bil-root.fit .bil-preview{min-height:0;}',
      '.bil-prevwrap{flex:1 1 auto;display:flex;flex-direction:column;min-height:0;}',
      '.bil-pv-banner{flex:0 0 auto;margin-bottom:0.3rem;}',
      // 紙（左）＋ ボタン縦並び（右）。中（mid）の高さいっぱいに広がる。
      '.bil-pv-main{flex:1 1 auto;display:flex;min-height:0;gap:0.5rem;}',
      '.bil-pv-side{flex:0 0 auto;margin-top:0;display:flex;flex-direction:column;gap:0.4rem;align-items:stretch;align-self:flex-start;}',
      '.bil-pv-side .bil-btn{width:100%;padding:0.35rem 0.6rem;font-size:0.8rem;white-space:nowrap;text-align:center;}',
      // 紙を並べる領域：A4 を中央に置き、残りの高さに縮小。複数ページははみ出す分だけ縦スクロール。
      '.bil-paper-area{flex:1 1 auto;min-width:0;min-height:12rem;overflow-y:auto;overflow-x:hidden;background:#e9edf1;border-radius:6px;padding:0.5rem;display:flex;flex-direction:column;}',
      '.bil-root.fit .bil-paper-area{min-height:0;}',
      '.bil-paper-fit{position:relative;overflow:hidden;margin:auto;}',
      // 中央オーバーレイ（フォーム・注意の詳細をここに重ねる。1画面を崩さず全項目を操作できる）。
      '.bil-overlay-bg{position:fixed;inset:0;background:rgba(20,30,45,0.5);z-index:1000;}',
      '.bil-overlay{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:1001;background:var(--card);border-radius:10px;box-shadow:0 10px 40px rgba(0,0,0,0.35);max-width:min(680px,92vw);max-height:86vh;display:flex;flex-direction:column;}',
      '.bil-overlay-head{flex:0 0 auto;display:flex;justify-content:flex-end;padding:0.4rem 0.5rem;border-bottom:1px solid var(--border);}',
      '.bil-overlay-body{flex:1 1 auto;overflow:auto;padding:0.5rem 1rem 0.9rem;}',
      '.bil-overlay-body .bil-form,.bil-overlay-body .bil-busy{margin-top:0;border:none;padding:0;background:transparent;}',
      '.bil-pages{width:794px;transform-origin:top left;}',  // JS が transform:scale で列幅に合わせる
      // A4 ページ（固定 794×1123px）。中の文字サイズは px で固定（紙に対して一定）。
      // 固定 A4（794×1123px）。overflow:hidden で常に A4 の縦横比（はみ出す明細は複数ページに分ける）。
      '.bil-page{width:794px;height:1123px;overflow:hidden;background:#fff;box-shadow:0 1px 6px rgba(30,60,100,0.25);border:1px solid #c9d2db;margin:0 auto 18px;box-sizing:border-box;}',
      '.bil-page .fv-doc{padding:34px 40px 28px;font-size:13px;color:#1a1a1a;line-height:1.5;}',
      '.fv-title{text-align:center;font-size:24px;font-weight:bold;letter-spacing:0.4em;margin-bottom:12px;}',
      '.fv-row1{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:10px;gap:16px;}',
      '.fv-to{max-width:55%;}',
      '.fv-to-name{font-size:17px;font-weight:bold;border-bottom:2px solid #333;padding-bottom:3px;display:inline-block;overflow-wrap:anywhere;}',
      '.fv-to-hon{font-size:15px;margin-top:2px;}',
      '.fv-issue{font-size:12px;text-align:right;color:#333;line-height:1.7;white-space:nowrap;}',
      '.fv-row2{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;margin-bottom:8px;}',
      '.fv-lead{font-size:13px;}',
      '.fv-subject{margin-top:6px;font-weight:bold;overflow-wrap:anywhere;}',
      '.fv-from{width:40%;min-height:72px;border:1px solid #bbb;border-radius:4px;padding:8px;font-size:11px;color:#777;background:#fafafa;}',
      '.fv-sum{border:2px solid #333;border-radius:4px;margin:0 0 8px;max-width:340px;}',
      '.fv-sum-r{display:flex;justify-content:space-between;gap:12px;padding:4px 12px;border-bottom:1px solid #ccc;font-size:13px;}',
      '.fv-sum-r:last-child{border-bottom:none;}',
      '.fv-sum-grand{background:#eef3f8;font-size:16px;font-weight:bold;}',
      '.fv-pay{font-size:12px;border:1px solid #bbb;border-radius:4px;padding:5px 10px;margin-bottom:10px;background:#fafafa;}',
      '.fv-table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:12px;}',
      '.fv-table th,.fv-table td{border:1px solid #9aa7b4;padding:3px 7px;overflow-wrap:anywhere;}',
      '.fv-table th{background:#dfe7ef;text-align:center;font-weight:bold;}',
      '.fv-c-name{width:52%;}', '.fv-c-qty{width:12%;}', '.fv-c-unit{width:18%;}', '.fv-c-amt{width:18%;}',
      '.fv-table td.num{text-align:right;white-space:normal;}',
      '.fv-sec td{background:#eef2f6;font-weight:bold;}',
      '.fv-editable{cursor:pointer;}',
      '.fv-editable:hover td{background:#eef7ff;}',
      '.bil-edit-mark{color:var(--accent);font-size:11px;opacity:0.7;}',
      '.fv-breakdown{margin-top:10px;margin-left:auto;max-width:300px;border:1px solid #9aa7b4;border-radius:4px;}',
      '.fv-breakdown-h{background:#dfe7ef;padding:4px 10px;font-weight:bold;font-size:12px;}',
      '.fv-note{margin-top:10px;padding:6px 10px;border:1px dashed #bbb;border-radius:4px;font-size:12px;white-space:pre-wrap;}',
      '.fv-pageno{text-align:center;font-size:11px;color:#666;margin-top:10px;}',
      // 拡大（原寸の紙を画面中央に重ねる）
      '.bil-zoom-bg{position:fixed;inset:0;background:rgba(20,30,45,0.55);z-index:1000;}',
      '.bil-zoom{position:fixed;inset:3vh 2vw;z-index:1001;background:#e9edf1;border-radius:8px;display:flex;flex-direction:column;box-shadow:0 8px 30px rgba(0,0,0,0.4);}',
      '.bil-zoom-head{flex:0 0 auto;padding:0.5rem;text-align:right;}',
      '.bil-zoom-scroll{flex:1 1 auto;overflow:auto;padding:1rem;text-align:center;}',
      '.bil-pages-native{display:inline-block;transform:none;width:794px;}',
      '.bil-sec-title{font-size:0.9rem;font-weight:bold;margin:0.25rem 0 0.4rem;}',
      '.bil-filter{padding:0.2rem 0.35rem;border:1px solid var(--border);border-radius:6px;background:var(--card);color:var(--fg);font-size:0.8rem;}',
      '.bil-table{border-collapse:collapse;width:100%;font-size:0.8rem;table-layout:auto;}',
      '.bil-table th,.bil-table td{border:1px solid var(--border);padding:0.25rem 0.4rem;text-align:left;vertical-align:top;word-break:break-word;}',
      '.bil-table th{background:var(--th-bg);white-space:nowrap;}',
      '.bil-table td.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;}',
      // 一覧（左）：表の幅を枠内に固定（横スクロールを出さない）。列幅を決め、請求先・件名は折り返す。
      // 明細・合計・状態は固定幅で、省略も折り返しもしない。その分の幅は件名（幅指定なし＝残りを受ける）
      // から回す。合計は ¥12,345,678 が入る幅、状態はバッジが入る幅。行は低く（詰める）。
      '.bil-list .bil-table{table-layout:fixed;}',
      '.bil-list .bil-table th,.bil-list .bil-table td{padding:0.14rem 0.35rem;}',
      '.bil-list .bil-table th:nth-child(1),.bil-list .bil-table td:nth-child(1){width:30%;}',
      '.bil-list .bil-table th:nth-child(3),.bil-list .bil-table td:nth-child(3){width:3rem;white-space:nowrap;text-align:right;}',
      '.bil-list .bil-table th:nth-child(4),.bil-list .bil-table td:nth-child(4){width:6.2rem;white-space:nowrap;}',
      '.bil-list .bil-table th:nth-child(5),.bil-list .bil-table td:nth-child(5){width:6.2rem;white-space:nowrap;text-align:center;}',
      // 請求先・件名だけ折り返す（合計・状態は上で nowrap・省略なし）。
      '.bil-list .bil-table td:nth-child(1),.bil-list .bil-table td:nth-child(2),.bil-list .bil-table th:nth-child(1),.bil-list .bil-table th:nth-child(2){overflow-wrap:anywhere;}',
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
      '.bil-inv-grp{border:1px solid var(--border);border-radius:6px;padding:0.4rem 0.55rem;margin-bottom:0.6rem;}',
      '.bil-inv-grp-h{font-weight:bold;color:var(--accent-dark);margin-bottom:0.3rem;font-size:0.85rem;}',
      '.bil-grp-total{text-align:right;font-weight:bold;margin-top:0.3rem;border-top:1px solid var(--border);padding-top:0.3rem;}',
      '.bil-total{margin-top:0.75rem;padding-top:0.5rem;border-top:2px solid var(--border);text-align:right;font-size:1.05rem;font-weight:bold;}',
      '.bil-note{margin-top:0.6rem;padding:0.4rem 0.6rem;background:#f7fafd;border:1px dashed var(--border);border-radius:6px;font-size:0.82rem;color:var(--muted);white-space:pre-wrap;}',
      '.bil-warns{margin-top:0.6rem;padding:0.5rem 0.6rem;background:var(--s-prob-bg);color:var(--s-prob-fg);border:1px solid #f3c0c0;border-radius:6px;font-size:0.82rem;}',
      '.bil-warns ul{margin:0.25rem 0 0;padding-left:1.2rem;}',
      '.bil-actions{margin-top:0.9rem;display:flex;gap:0.6rem;flex-wrap:wrap;align-items:center;}',
      '.bil-btn{padding:0.4rem 0.9rem;border-radius:6px;border:1px solid var(--accent);background:var(--accent);color:#fff;cursor:pointer;font-weight:bold;}',
      '.bil-btn:disabled{opacity:0.5;cursor:default;}',
      '.bil-btn.ghost{background:var(--card);color:var(--accent);}',
      '.bil-hint{font-size:0.78rem;color:var(--muted);}',
      '.bil-listfilter{display:flex;gap:0.4rem;flex-wrap:wrap;margin-bottom:0.35rem;}',
      '.bil-badge.todo{background:var(--s-todo-bg);color:var(--s-todo-fg);}',
      '.bil-flag{font-size:0.72rem;font-weight:bold;}',
      '.bil-mini-btn{padding:0.15rem 0.5rem;border:1px solid var(--accent);border-radius:5px;background:var(--card);color:var(--accent);cursor:pointer;font-size:0.72rem;}',
      '.bil-chg{margin-top:0.3rem;}',
      '.bil-chg ul{margin:0.15rem 0 0;padding-left:1.2rem;}',
      '.bil-lineedit td{background:#f9fcfe;}',
      '.bil-busy{margin-bottom:0.9rem;padding:0.6rem 0.75rem;border:1px solid var(--accent);border-radius:8px;background:#f7fcf9;}',
      '.bil-busy-head{display:flex;align-items:center;justify-content:space-between;gap:0.5rem;margin-bottom:0.4rem;}',
      '.bil-busy-tools{display:flex;gap:0.4rem;margin:0.3rem 0;}',
      '.bil-busy-list{display:flex;flex-wrap:wrap;gap:0.3rem 1rem;max-height:14rem;overflow:auto;padding:0.3rem 0;}',
      '.bil-busy-item{display:flex;align-items:center;gap:0.3rem;font-size:0.85rem;min-width:14rem;}',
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
    S.listFilter = '';
    S.msg        = null;
    S.editLine   = null;
    S.showAddLine = false;
    S.addLineDraft = {};
    S.showAdd    = false;
    S.busy       = false;
    S.addDraft    = {};
    S.masters       = null;
    S.mastersLoading = false;
    S.view        = 'invoice';
    S.dirty       = false;
    S.busySeasonOpen = false;
    S.busySeason     = null;
    S.busySeasonLoading = false;
    S.paperZoom      = false;
    S.attnOpen       = false;
    S.listScroll     = 0;
    stopRebuild_();
    injectCss_();
    if (!S.fitBound) {
      S.fitBound = true;
      if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('resize', layoutScreen_);
    }
    render_('<div class="bil-empty">読み込み中…</div>');
    load_();
  }

  /** 開いている中央オーバーレイ（フォーム・注意の詳細・拡大）をすべて閉じる。 */
  function closeOverlays_() {
    S.showAdd = false;
    S.showAddLine = false;
    S.editLine = null;
    S.busySeasonOpen = false;
    S.attnOpen = false;
    S.paperZoom = false;
  }

  /** 縦スクロールする祖先（= pc-admin の .main-content）を返す。無ければ .main-content を探す。 */
  function scrollParent_(el) {
    var n = el && el.parentNode;
    while (n && n.nodeType === 1) {
      var ov = (typeof getComputedStyle === 'function') ? getComputedStyle(n).overflowY : '';
      if (ov === 'auto' || ov === 'scroll') return n;
      n = n.parentNode;
    }
    return (typeof document !== 'undefined' && document.querySelector) ? document.querySelector('.main-content') : null;
  }

  /** 上の固定バー（pc-admin の .step-nav＝前日の準備）の高さ。見つからなければ 0。 */
  function stickyBarHeight_(scroller) {
    if (!scroller || !scroller.querySelector) return 0;
    var bar = scroller.querySelector('.step-nav');
    return bar ? bar.offsetHeight : 0;
  }

  /** 紙（A4 794×1123）を領域に合わせて縮小・中央に置く。bottomGap だけ下に余白を残す。 */
  function fitPaper_(bottomGap) {
    if (!S.panelEl) return;
    var fit = S.panelEl.querySelector('.bil-paper-fit');
    if (!fit) return;
    var pages = fit.querySelector('.bil-pages');
    if (!pages) return;
    var area = fit.parentNode;   // .bil-paper-area
    // 領域の内のり（padding 0.5rem×2＝16px）を引く。fit の幅には依存しない（JS が幅を上書きするため）。
    var availW = (area && area.clientWidth ? area.clientWidth : 0) - 16;
    if (!(availW > 0)) return;
    var availH = (area && area.clientHeight ? area.clientHeight : 0) - 16 - (bottomGap || 0);
    var sW = availW / 794;
    var sH = availH > 0 ? availH / 1123 : sW;
    var s = Math.min(sW, sH);
    if (!(s > 0)) s = sW;
    pages.style.transform = 'scale(' + s + ')';
    fit.style.width  = (794 * s) + 'px';
    fit.style.height = (pages.offsetHeight * s) + 'px';
  }

  /**
   * 請求画面を「1画面」に収める。ページ全体（.main-content）はスクロールさせず、
   * 一覧の中身だけ内側スクロール・右のプレビューは固定・下のバーは常に表示。
   * 一覧の高さが 200px 未満になるときは、従来どおりページ全体のスクロールに戻す（フォールバック）。
   * 紙は A4 比のまま残りの高さに合わせ、下に 16px 以上の余白を残す。
   */
  var FALLBACK_MIN_LIST = 200;   // 一覧がこの高さ未満ならページ全体スクロールに戻す
  var PAPER_BOTTOM_GAP  = 8;     // 紙の下に残す余白（px）
  function layoutScreen_() {
    if (!S.panelEl) return;
    var root   = S.panelEl.querySelector('.bil-root');
    var layout = S.panelEl.querySelector('.bil-layout');
    var scroller = scrollParent_(S.panelEl);

    function clearFit() { if (root) { root.classList.remove('fit'); root.style.height = ''; } }

    // 一覧・プレビューが無い画面（エラー・空）はそのまま（ページスクロール）。
    if (!root || !layout || !scroller) { clearFit(); fitPaper_(PAPER_BOTTOM_GAP); return; }

    // 使える高さ＝スクロール親の内のり − 固定バー − パネルの上下パディング。
    var navH = stickyBarHeight_(scroller);
    var panel = S.panelEl;
    var padV = 0;
    if (typeof getComputedStyle === 'function') {
      var pcs = getComputedStyle(panel);
      padV = (parseFloat(pcs.paddingTop) || 0) + (parseFloat(pcs.paddingBottom) || 0);
    }

    root.classList.add('fit');
    // role-nav.js が #app の前に役割バーを入れると #app(height:100vh) の下端が画面外へ出て、
    // scroller.clientHeight 基準だと 1 画面の高さが画面より下にはみ出し、下のバー（明細を追加・
    // CSV ダウンロード）が切れていた。bil-root の「実際の上端」から画面の下端までで高さを決め、
    // 下のバーが必ず画面内に収まるようにする（スクロール親の高さでも頭打ちにする）。
    var availH = scroller.clientHeight - navH - padV;
    var viewportH = (typeof window !== 'undefined' && window.innerHeight) ? window.innerHeight : 0;
    if (viewportH > 0 && root.getBoundingClientRect) {
      var rootTop = root.getBoundingClientRect().top;   // bil-root の上端（役割バー等で下がった位置）
      var availByViewport = viewportH - rootTop - PAPER_BOTTOM_GAP;  // ここに収めれば下のバーは画面内
      availH = Math.min(availH, availByViewport);
    }

    // 固定高さにして、一覧の内側スクロールの高さを測る。
    root.style.height = Math.max(0, availH) + 'px';
    var listScroll = S.panelEl.querySelector('.bil-list-scroll');
    var listH = listScroll ? listScroll.clientHeight : 0;

    // 低い画面：一覧が 200px 未満ならフォールバック（ページ全体スクロール）。
    if (!(availH > 0) || listH < FALLBACK_MIN_LIST) {
      clearFit();
      fitPaper_(PAPER_BOTTOM_GAP);
      return;
    }

    // 一覧スクロール位置を復元（高さ変更で動くことがあるため）。
    if (listScroll && S.listScroll) listScroll.scrollTop = S.listScroll;
    // 紙を残りの高さに合わせ、下に 16px 以上の余白を残す。
    fitPaper_(PAPER_BOTTOM_GAP);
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

  /** 確定状態の map（partner→{state,confirmedBy,at,changedAfterFinalize,hasUnmatched}） */
  function checkMap_() {
    var map = {};
    var ps = (S.status && S.status.partners) || [];
    ps.forEach(function(p) {
      map[p.partner] = { state: p.state || '未', checked: !!p.checked,
        confirmedBy: p.confirmedBy || '', at: p.at || '',
        changedAfterFinalize: !!p.changedAfterFinalize, hasUnmatched: !!p.hasUnmatched };
    });
    return map;
  }

  /**
   * 書き込み API を呼び、結果メッセージを出して再読み込みする（二重送信防止つき）。
   * opts.dirty=true の操作（行編集・追加）が成功したら、最終形は作り直しが要る印を立てる。
   */
  function doWrite_(body, okText, opts) {
    if (S.busy) return;
    S.busy = true;
    S.msg = { kind: 'ok', text: '保存中…' };
    renderData_();
    S.callApi(body).then(function(res) {
      if (res && res.ok) {
        S.msg = { kind: 'ok', text: okText };
        S.editLine = null;
        S.showAddLine = false;
        S.addLineDraft = {};
        S.showAdd = false;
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
    // 再描画の前に一覧の内側スクロール位置を退避（再描画後に bindEvents_ で復元する）
    var prevLs = S.panelEl && S.panelEl.querySelector('.bil-list-scroll');
    if (prevLs) S.listScroll = prevLs.scrollTop;

    var data = S.data || {};
    var yearMonth = resolveYearMonth_(data, S.status) || '—';
    var stopYm = resolveYearMonth_(data, S.status);
    // 停止一覧「出力済み・要確認」の請求先も要確認に含める（バッジ・件数・絞り込みでそろえる）
    var attn = attentionNamesFromStops_((S.stops && S.stops.stops) || [], stopYm);
    var stats = confirmedCounts_(data.partners || [], attn);
    var partners = data.partners || [];

    // 注意（未出力／出力済み・要確認）の件数＝1行要約に出す
    var stopsM  = billingStopsForMonth_((S.stops && S.stops.stops) || [], stopYm);
    var unbilledN = stopsM.filter(function(s) { return !billingStopIsBilled_(s); }).length;
    var attnN     = partnersNeedingAttention_(partners).length + stopsM.filter(billingStopIsBilled_).length;

    // ── 上（固定）：月・状態・表示切替・各ボタン・絞り込み・注意の1行要約を1行に（入らなければ折返し）──
    var html = '<div class="bil-top">';
    html += '<div class="bil-headrow">';
    html += '<span class="bil-month">対象月：' + esc(yearMonth) + '</span>';
    if (data.ok) {
      html += '<span class="bil-prog">チェック済み ' + stats.confirmedCount + ' / ' + stats.partnerCount + ' 件</span>';
      if (S.status && S.status.allConfirmed) html += '<span class="bil-badge ok">全てチェック済み</span>';
    }
    var inv = (S.view !== 'source');
    html += '<button class="bil-vbtn' + (inv ? ' active' : '') + '" data-act="view-invoice"' + (S.busy ? ' disabled' : '') +
      ' title="freee に出す最終形（FreeeInvoiceCsv）を表示します。">請求書（最終形）</button>';
    html += '<button class="bil-vbtn' + (!inv ? ' active' : '') + '" data-act="view-source"' + (S.busy ? ' disabled' : '') +
      ' title="清掃・備品・追加対応の元データ（つなぎ）を表示します。">元データ</button>';
    if (S.view === 'invoice') {
      var rbTitle = S.rebuilding ? '作成待ち…（本体が最終形を作成しています）'
        : (S.dirty ? '明細の修正・追加はすぐ画面に反映されます。作り直すは元データ（追加対応など）を本体で取り込み直すときに使います。'
                   : '追加対応など元データを変えたら、作り直すと最終形に取り込めます。');
      html += '<button class="bil-btn ghost" data-act="rebuild"' + ((S.busy || S.rebuilding) ? ' disabled' : '') +
        ' title="' + esc(rbTitle) + '">請求書を作り直す' + (S.rebuilding ? '（作成待ち…）' : '') + '</button>';
    }
    html += '<button class="bil-reload" data-act="busy-toggle"' + (S.busy ? ' disabled' : '') + '>繁忙期料金</button>';
    html += '<button class="bil-reload" id="bil-reload-btn"' + (S.busy ? ' disabled' : '') + '>再読み込み</button>';
    html += '</div>';
    // 注意の1行要約・絞り込みは、上の行ではなく左の一覧の上（絞り込みの行）に置く
    // ＝上の行を1行に収め、右のプレビューが絞り込みの行と同じ高さから始まるようにする。
    var attnSumHtml = '';
    if (unbilledN + attnN) {
      var sumParts = [];
      if (unbilledN) sumParts.push('未出力 ' + unbilledN);
      if (attnN)     sumParts.push('要確認 ' + attnN);
      attnSumHtml = '<button class="bil-attn-sum" data-act="attn-toggle" title="押すと詳細（登録・修正）を開きます。">⚠ ' + sumParts.join('・') + ' ▸</button>';
    }

    // 一時メッセージ（保存の結果・エラー）
    if (S.msg) html += '<div class="bil-msg ' + (S.msg.kind === 'warn' ? 'warn' : 'ok') + '">' + esc(S.msg.text) + '</div>';

    // 未生成・権限などのエラー（1画面にはせず、そのまま出す＝ページスクロール）
    if (!data.ok) {
      html += '<div class="bil-banner warn">' + esc(reasonText_(data)) + '</div>';
      if (S.view === 'invoice' && data.reason === 'no_freee_csv') html += renderRebuildBar_();
      html += '</div>'; // top
      html += renderOverlays_(partners, stopYm);
      render_(html);
      bindEvents_();
      return;
    }
    if (data.monthMismatch) {
      html += '<div class="bil-banner warn">指定した月はまだ生成されていません（シートには別の月が入っています）。本体の請求.js で再生成してください。</div>';
    }
    html += '</div>'; // top

    if (!partners.length) {
      html += '<div class="bil-empty">この月の請求先がありません。</div>';
      html += renderUnassigned_(data.unassigned);
      html += renderOverlays_(partners, stopYm);
      render_(html);
      bindEvents_();
      return;
    }

    // ── 中：左＝絞り込み＋一覧（見出し固定・中身だけ縦スクロール＋末尾に未割り当て）／右＝プレビュー ──
    // 絞り込みの行を一覧の上に置くので、右のプレビューはこの行と同じ高さから始まる。
    var filterRow = '<div class="bil-listfilter">';
    [['', '全て'], ['unconfirmed', '未チェックだけ'], ['attention', '要確認だけ']].forEach(function(f) {
      var active = (S.listFilter === f[0]) ? ' active' : '';
      filterRow += '<button class="bil-vbtn' + active + '" data-act="lf-' + (f[0] || 'all') + '"' + (S.busy ? ' disabled' : '') + '>' + f[1] + '</button>';
    });
    filterRow += attnSumHtml;   // 注意の1行要約を絞り込みの行に並べる
    filterRow += '</div>';
    html += '<div class="bil-layout">';
    html += '<div class="bil-list">' +
      '<div class="bil-list-head">' + filterRow + renderListHead_(partners) + '</div>' +
      '<div class="bil-list-scroll">' + renderInvoiceList_(partners, attn) + renderUnassigned_(data.unassigned) + '</div>' +
      '</div>';
    html += '<div class="bil-preview">' + renderPreview_(partners) + '</div>';
    html += '</div>';

    // ── 下（固定）：明細を追加・CSV ダウンロードの1行バー ──
    html += '<div class="bil-bottom">' + renderBottomBar_(data) + '</div>';

    // 中央オーバーレイ（フォーム・注意の詳細・拡大）
    html += renderOverlays_(partners, stopYm);

    render_(html);
    bindEvents_();
  }

  /** 一覧の見出し（タイトル＋請求先セレクト）。表本体は renderInvoiceList_。 */
  function renderListHead_(partners) {
    var h = '<div class="bil-sec-title">請求書の一覧（請求先ごと）';
    h += ' <select class="bil-filter" id="bil-filter">';
    h += '<option value="">全ての請求先</option>';
    partners.forEach(function(p) {
      var sel = (p.billingName === S.filter) ? ' selected' : '';
      h += '<option value="' + esc(p.billingName) + '"' + sel + '>' + esc(p.billingName) + '</option>';
    });
    h += '</select></div>';
    return h;
  }

  /** 下の1行バー：明細を追加（オーバーレイで開く）／CSV をダウンロード（押せない理由は短く）。 */
  function renderBottomBar_(data) {
    var reason = csvDownloadReason_(S.status);
    var canDownload = (reason === '');
    var changed = !!(S.status && S.status.hasChangedAfterFinalize);
    var okTitle = canDownload
      ? ('全ての請求先がチェック済み（または送付なし）です。チェックした内容で freee にインポートできます。' + (changed ? '（チェック後に変更ありの請求先があります。固定した内容で出します）' : ''))
      : reason;
    var h = '<div class="bil-bottombar">';
    h += '<button class="bil-btn ghost" data-act="toggle-add"' + (S.busy ? ' disabled' : '') +
      ' title="請求項目（追加対応マスタ）から選んで、追加対応請求に1行足します。清掃の無い請求先にも足せます。金額の計算は本体がまとめて行います。">＋ 明細を追加</button>';
    h += '<button class="bil-btn" data-act="download-csv"' + ((canDownload && !S.busy) ? '' : ' disabled') +
      ' title="' + esc(okTitle) + '">CSV をダウンロード</button>';
    if (!canDownload) h += '<span class="bil-hint">' + esc(reason) + '</span>';
    else if (changed) h += '<span class="bil-hint">チェック後に変更ありの請求先があります（固定した内容で出します）。</span>';
    h += '</div>';
    return h;
  }

  /**
   * 中央オーバーレイ：開いているもの（明細追加／行追加／行編集／繁忙期設定／注意の詳細／拡大）を1つ重ねる。
   * 背景クリックまたは「閉じる」で閉じる（overlay-close）。1画面を崩さず全項目を操作できる。
   */
  function renderOverlays_(partners, stopYm) {
    var body = '', isZoom = false;
    if (S.paperZoom) {
      isZoom = true;
    } else if (S.showAdd) {
      body = renderAddFormBody_();
    } else if (S.editLine) {
      var pe = selectedPartner_();
      var ln = pe ? editingLine_(pe) : null;
      body = ln ? renderLineEditForm_(ln) : '<div class="bil-empty">対象の行が見つかりません。</div>';
    } else if (S.showAddLine) {
      var pa = selectedPartner_();
      body = pa ? renderAddLineForm_(pa) : '';
    } else if (S.busySeasonOpen) {
      body = renderBusySeasonPanel_();
    } else if (S.attnOpen) {
      var detail = renderStopBox_((S.stops && S.stops.stops) || [], stopYm) +
        renderAttentionBox_((S.data && S.data.partners) || [], (S.stops && S.stops.stops) || [], stopYm);
      body = detail || '<div class="bil-empty">注意する請求先はありません。</div>';
    } else {
      return '';
    }

    // 拡大（原寸の紙を中央に重ねる）は従来どおり専用のオーバーレイ
    if (isZoom) {
      var pz = selectedPartner_();
      var editable = pz && (S.view === 'invoice' && pz.state !== '確定' && pz.state !== '対象外');
      var h = '<div class="bil-overlay-bg" data-act="overlay-close"></div>';
      h += '<div class="bil-zoom"><div class="bil-zoom-head"><button class="bil-btn ghost" data-act="overlay-close">閉じる</button></div>';
      h += '<div class="bil-zoom-scroll"><div class="bil-pages bil-pages-native">' + (pz ? renderAllPages_(pz, editable) : '') + '</div></div></div>';
      return h;
    }
    return '<div class="bil-overlay-bg" data-act="overlay-close"></div>' +
      '<div class="bil-overlay"><div class="bil-overlay-head"><button class="bil-btn ghost" data-act="overlay-close">閉じる</button></div>' +
      '<div class="bil-overlay-body">' + body + '</div></div>';
  }

  /** 編集中の明細行オブジェクトを、選択中の請求先から探す（S.editLine と照合）。 */
  function editingLine_(p) {
    var found = null;
    var groups = (p.invoiceGroups && p.invoiceGroups.length) ? p.invoiceGroups : [{ sections: p.sections || [] }];
    groups.forEach(function(g) {
      (g.sections || []).forEach(function(sec) {
        (sec.lines || []).forEach(function(ln) { if (!found && isEditingLine_(ln)) found = ln; });
      });
    });
    return found;
  }

  // ── 繁忙期料金の設定（年末年始など）────────────────────────────────────────

  function loadBusySeason_() {
    S.busySeasonLoading = true;
    renderData_();
    S.callApi({ action: 'getBusySeasonSettings' }).then(function(res) {
      S.busySeason = res || { ok: false, needsSetup: false, seasons: [], partners: [] };
      S.busySeasonLoading = false;
      renderData_();
    }).catch(function() {
      S.busySeason = { ok: false, needsSetup: false, seasons: [], partners: [] };
      S.busySeasonLoading = false;
      renderData_();
    });
  }

  /** 繁忙期料金の設定パネル（上：期間と割増率、下：全請求先のチェック一覧＋全選択/全解除＋保存）。 */
  function renderBusySeasonPanel_() {
    var bs = S.busySeason;
    var h = '<div class="bil-busy">';
    h += '<div class="bil-busy-head"><b>繁忙期料金の設定</b>' +
      '<button class="bil-vbtn" data-act="busy-close"' + (S.busy ? ' disabled' : '') + '>閉じる</button></div>';
    if (S.busySeasonLoading || !bs) { return h + '<div class="bil-empty">読み込み中…</div></div>'; }
    if (bs.needsSetup) {
      return h + '<div class="bil-banner warn">繁忙期設定がありません。setupBusySeason を実行してください。</div></div>';
    }

    // 上：期間と割増率
    h += '<div class="bil-sec-title">繁忙期（期間・割増率）</div>';
    h += '<table class="bil-table"><thead><tr><th>名称</th><th>期間</th><th>割増率</th><th>有効</th></tr></thead><tbody>';
    (bs.seasons || []).forEach(function(s) {
      h += '<tr><td>' + esc(s.name) + '</td><td>' + esc(s.startMd) + '〜' + esc(s.endMd) + '</td>' +
        '<td class="num">' + esc(Math.round((Number(s.rate) || 0) * 100)) + '%</td>' +
        '<td>' + (s.enabled ? '有効' : '無効') + '</td></tr>';
    });
    h += '</tbody></table>';

    // 下：全請求先のチェック一覧（適用する＝チェック。空欄も適用する扱い）
    h += '<div class="bil-sec-title">請求先ごとに適用する（チェック＝適用する）</div>';
    h += '<div class="bil-busy-tools">' +
      '<button class="bil-vbtn" data-act="busy-all"' + (S.busy ? ' disabled' : '') + '>全選択</button>' +
      '<button class="bil-vbtn" data-act="busy-none"' + (S.busy ? ' disabled' : '') + '>全解除</button></div>';
    var ps = bs.partners || [];
    if (!ps.length) {
      h += '<div class="bil-empty">請求先がありません（請求先マスタを確認してください）。</div>';
    } else {
      h += '<div class="bil-busy-list">';
      ps.forEach(function(p) {
        h += '<label class="bil-busy-item"><input type="checkbox" class="busy-chk" data-partner="' +
          esc(p.partner) + '"' + (p.applies ? ' checked' : '') + '> ' + esc(p.partner) + '</label>';
      });
      h += '</div>';
      h += '<div class="bil-actions"><button class="bil-btn" data-act="busy-save"' + (S.busy ? ' disabled' : '') + '>保存する</button>' +
        '<span class="bil-hint">保存のあと「請求書を作り直す」と最終形に反映されます。</span></div>';
    }
    h += '</div>';
    return h;
  }

  function saveBusySeason_() {
    if (S.busy) return;
    var checks = S.panelEl.querySelectorAll('.busy-chk');
    var partners = [];
    Array.prototype.forEach.call(checks, function(c) {
      partners.push({ partner: c.getAttribute('data-partner'), apply: !!c.checked });
    });
    if (!partners.length) { S.msg = { kind: 'warn', text: '請求先がありません。' }; renderData_(); return; }
    S.busy = true;
    S.msg = { kind: 'ok', text: '保存中…' };
    renderData_();
    S.callApi({ action: 'saveBusySeasonApplies', partners: partners }).then(function(res) {
      if (res && res.ok) {
        S.msg = { kind: 'ok', text: '繁忙期料金の設定を保存しました。「請求書を作り直す」と最終形に反映されます。' };
        S.dirty = true;
        S.busySeason = null;   // 次の表示で読み直す（追加された行を反映）
      } else {
        S.msg = { kind: 'warn', text: errJa_(res) };
      }
    }).catch(function() {
      S.msg = { kind: 'warn', text: '通信に失敗しました。時間をおいて、もう一度お試しください。' };
    }).then(function() {
      S.busy = false;
      loadBusySeason_();
    });
  }

  /** 「請求書を作り直す」バー（最終形ビュー）。作成待ち・反映案内もここに出す。 */
  function renderRebuildBar_() {
    var h = '<div class="bil-rebuild">';
    h += '<button class="bil-btn" data-act="rebuild"' + ((S.busy || S.rebuilding) ? ' disabled' : '') + '>請求書を作り直す</button>';
    if (S.rebuilding) {
      h += '<span class="bil-hint">作成待ち…（本体が最終形を作成しています。しばらくお待ちください）</span>';
    } else if (S.dirty) {
      h += '<span class="bil-hint" style="color:var(--s-prob-fg)">明細の修正・追加はすぐ画面に反映されます。「請求書を作り直す」は元データ（追加対応など）を本体で取り込み直すときに使います。</span>';
    } else {
      h += '<span class="bil-hint">追加対応など元データを変えたら、作り直すと最終形に取り込めます。</span>';
    }
    h += '</div>';
    return h;
  }

  function renderInvoiceList_(partners, attentionNames) {
    var shown = filterPartners_(partners, S.listFilter, attentionNames);
    var h = '<table class="bil-table"><thead><tr>' +
      '<th>請求先</th><th>件名</th><th>明細</th><th>合計(税込)</th><th>状態</th>' +
      '</tr></thead><tbody>';
    if (!shown.length) h += '<tr><td colspan="5" class="bil-empty">（絞り込みに合う請求先がありません）</td></tr>';
    shown.forEach(function(p) {
      if (S.filter && p.billingName !== S.filter) return;
      var sel = (p.billingName === S.selected) ? ' sel' : '';
      var b = partnerBadge_(p, attentionNames);
      var status = '<span class="bil-badge ' + b.cls + '">' + esc(b.label) + '</span>';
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

    // 確定／対象外は固定した内容。未確定（最終形ビュー）だけ明細を直せる。
    var editable = (S.view === 'invoice' && p.state !== '確定' && p.state !== '対象外');

    var h = '<div class="bil-prevwrap">';

    // 状態のバナー（あるときだけ紙の上に薄く）
    var banner = '';
    if (p.state === '確定') {
      banner += '<div class="bil-banner info">✓ チェック済み' +
        (p.confirmedBy ? '（' + esc(p.confirmedBy) + (p.confirmedAt ? ' ' + esc(p.confirmedAt) : '') + '）' : '') +
        '。内容は固定されています。' + (p.fromFrozen ? '（今の請求書からは消えています）' : '') + '</div>';
      if (p.changedAfterFinalize) banner += renderChangeBox_(p);
    } else if (p.state === '対象外') {
      banner += '<div class="bil-banner warn">送付なし。CSV には含めません。</div>';
    } else if (p.hasUnmatched) {
      banner += renderUnmatched_(p);
    }
    if (p.over500) banner += '<div class="bil-warns">⚠ 明細が freee の上限（500行）に近づいています。請求書を分けることを検討してください。</div>';
    if (banner) h += '<div class="bil-pv-banner">' + banner + '</div>';

    // ── 紙（A4 794×1123。残りの高さに合わせて縮小・中央）＋ 右横にボタンを縦並び（説明は title へ）──
    h += '<div class="bil-pv-main">';
    h += '<div class="bil-paper-area"><div class="bil-paper-fit"><div class="bil-pages">';
    h += renderAllPages_(p, editable);
    h += '</div></div></div>';
    h += '<div class="bil-actions bil-pv-side">';
    if (p.state === '確定') {
      h += '<button class="bil-btn ghost" data-act="unlock"' + (S.busy ? ' disabled' : '') + '>チェックを外す</button>';
    } else if (p.state === '対象外') {
      h += '<button class="bil-btn ghost" data-act="unlock"' + (S.busy ? ' disabled' : '') + '>送付なしを解除</button>';
    } else {
      if (p.hasUnmatched) {
        h += '<button class="bil-btn" disabled>当たらない修正を直すとチェックできます</button>';
      } else {
        h += '<button class="bil-btn" data-act="finalize"' + (S.busy ? ' disabled' : '') + '>チェック済みにする</button>';
      }
      h += '<button class="bil-btn ghost" data-act="exclude"' + (S.busy ? ' disabled' : '') + '>送付なしにする</button>';
      h += '<button class="bil-btn ghost" data-act="toggle-add-line"' + (S.busy ? ' disabled' : '') +
        ' title="この請求書に明細を1行足します（元データは書き換えません）。">＋ 行を追加</button>';
    }
    var zoomTitle = 'freee の請求書 PDF と同じ見た目のプレビューです。' + (editable ? '明細の行をクリックすると直せます。' : '');
    h += '<button class="bil-btn ghost" data-act="zoom" title="' + esc(zoomTitle) + '">拡大</button>';
    h += '</div>'; // pv-side
    h += '</div>'; // pv-main

    h += '</div>'; // prevwrap
    return h;
  }

  /** 選択中の請求先の全通ぶんの A4 ページ HTML（通ごとに別のページ）。 */
  function renderAllPages_(p, editable) {
    var groups = (p.invoiceGroups && p.invoiceGroups.length) ? p.invoiceGroups
      : [{ subject: p.subject, issueDate: p.issueDate, dueDate: p.dueDate, note: p.note, sections: p.sections || [], total: p.total }];
    var h = '';
    groups.forEach(function(g, gi) { h += renderInvoicePages_(p, g, editable, gi + 1, groups.length); });
    return h;
  }

  /** 1通ぶんの請求書を A4 ページ（長ければ複数）に分けて返す。freee の PDF と同じ配置。 */
  function renderInvoicePages_(p, g, editable, invIdx, invCount) {
    var t = invoiceTotals_(g.sections);
    // 明細を「見出し行＋明細行」の並びにして、ページ容量で分ける。
    var items = [];
    (g.sections || []).forEach(function(sec) {
      items.push({ kind: 'heading', heading: sec.heading });
      (sec.lines || []).forEach(function(ln) { items.push({ kind: 'line', ln: ln, heading: sec.heading }); });
    });
    var ROWS_PER_PAGE = 16;   // freee の PDF のように1ページ16行（少なければ空行で埋める）
    var pages = paginateItems_(items, ROWS_PER_PAGE, ROWS_PER_PAGE);
    var n = pages.length;
    var out = '';
    pages.forEach(function(pageItems, pi) {
      var isFirst = (pi === 0), isLast = (pi === n - 1);
      out += '<div class="bil-page"><div class="fv-doc">';
      if (isFirst) out += renderInvoiceHead_(p, g, t, invIdx, invCount);
      // 明細表（2ページ目以降も見出し＝列ヘッダーを付ける）
      out += '<table class="fv-table"><thead><tr>' +
        '<th class="fv-c-name">摘要</th><th class="fv-c-qty">数量</th><th class="fv-c-unit">単価</th><th class="fv-c-amt">明細金額</th>' +
        '</tr></thead><tbody>';
      var rowsUsed = 0;
      if (!isFirst && pageItems.length && pageItems[0].kind === 'line') {
        out += fvHeadingRow_(pageItems[0].heading, true);   // ページをまたいだ区分の続き
        rowsUsed++;
      }
      pageItems.forEach(function(it) {
        out += (it.kind === 'heading') ? fvHeadingRow_(it.heading, false) : fvLineRow_(it.ln, editable);
        rowsUsed++;
      });
      // 空行で 16 行まで埋める（freee の PDF の見た目）
      for (var e = rowsUsed; e < ROWS_PER_PAGE; e++) {
        out += '<tr class="fv-empty"><td>&nbsp;</td><td></td><td></td><td></td></tr>';
      }
      out += '</tbody></table>';
      if (isLast) out += renderInvoiceFoot_(g, t);
      out += '<div class="fv-pageno">' + (invCount > 1 ? (invIdx + '通目　') : '') + (pi + 1) + ' / ' + n + ' ページ</div>';
      out += '</div></div>';
    });
    return out;
  }

  /** 紙の上部（中央タイトル／左上 宛名御中／右上 請求日／発行元枠／件名／金額枠／入金期日枠）。 */
  function renderInvoiceHead_(p, g, t, invIdx, invCount) {
    var h = '<div class="fv-title">請 求 書</div>';
    h += '<div class="fv-row1">';
    h += '<div class="fv-to"><div class="fv-to-name">' + esc(p.billingName) + '</div><div class="fv-to-hon">御中</div></div>';
    h += '<div class="fv-issue"><div>請求日：' + esc(formatDueDate_(g.issueDate) || '—') + '</div>' +
      (invCount > 1 ? '<div>（' + invIdx + ' / ' + invCount + ' 通目）</div>' : '') + '</div>';
    h += '</div>';
    h += '<div class="fv-row2">';
    h += '<div class="fv-lead"><div>下記の通りご請求申し上げます。</div>' +
      (g.subject ? '<div class="fv-subject">件名：' + esc(g.subject) + '</div>' : '') + '</div>';
    h += '<div class="fv-from">発行元・振込先は freee で記載</div>';
    h += '</div>';
    h += '<div class="fv-sum">' +
      '<div class="fv-sum-r"><span>小計</span><span>' + yen_(t.subtotal) + '</span></div>' +
      '<div class="fv-sum-r"><span>消費税</span><span>' + yen_(t.tax) + '</span></div>' +
      '<div class="fv-sum-r fv-sum-grand"><span>ご請求金額</span><span>' + yen_(t.total) + '</span></div>' +
      '</div>';
    h += '<div class="fv-pay">入金期日：' + esc(formatDueDate_(g.dueDate) || '—') + '　／　振込先：freee で記載</div>';
    return h;
  }

  /** 紙の下部（右下に内訳＝10%対象の税抜・消費税／備考）。 */
  function renderInvoiceFoot_(g, t) {
    var h = '<div class="fv-breakdown"><div class="fv-breakdown-h">内訳</div>' +
      '<div class="fv-sum-r"><span>10%対象（税抜）</span><span>' + yen_(t.net10) + '</span></div>' +
      '<div class="fv-sum-r"><span>消費税</span><span>' + yen_(t.tax) + '</span></div></div>';
    if (g.note) h += '<div class="fv-note">備考：' + esc(g.note) + '</div>';
    return h;
  }

  function fvHeadingRow_(heading, cont) {
    return '<tr class="fv-sec"><td colspan="4">' + esc(heading || '（明細）') + (cont ? '（続き）' : '') + '</td></tr>';
  }
  function fvLineRow_(ln, editable) {
    var name = esc(ln.name || '');
    var qty = (ln.qty == null) ? '' : esc(ln.qty) + (ln.unit ? ' ' + esc(ln.unit) : '');
    var attr = ' class="fv-line"';
    if (editable) {
      var ds = ln.addId != null ? ' data-line-add="' + esc(ln.addId) + '"'
        : ' data-line-ident="' + esc(JSON.stringify(ln.ident || {})) + '"';
      attr = ' class="fv-line fv-editable" title="クリックで直す" data-act="edit-line"' + ds;
      name += ' <span class="bil-edit-mark">✎</span>';
    }
    var h = '<tr' + attr + '>' +
      '<td>' + name + '</td>' +
      '<td class="num">' + qty + '</td>' +
      '<td class="num">' + yen_(ln.unitPrice) + '</td>' +
      '<td class="num">' + yen_(ln.amount) + '</td>' +
      '</tr>';
    // 行編集フォームは中央オーバーレイで出す（renderOverlays_）。紙の中には入れない。
    return h;
  }

  /** 明細の消費税など（税込金額から計算）。10%行の税込×10÷110（切り捨て）。0%行は消費税に入れない。 */
  function invoiceTotals_(sections) {
    var total = 0, tax10incl = 0;
    (sections || []).forEach(function(sec) {
      if (sec && sec.billable === false) return;   // 表示のみの区分は合計に入れない
      (sec.lines || []).forEach(function(ln) {
        var amt = toNum_(ln && ln.amount);
        total += amt;
        if (/10/.test(String((ln && ln.taxRate) || ''))) tax10incl += amt;
      });
    });
    var tax = Math.floor(tax10incl * 10 / 110);
    return { total: total, tax: tax, subtotal: total - tax, net10: tax10incl - tax };
  }

  /** 明細アイテム（見出し／行）を A4 ページ容量で分ける。先頭ページは c1 行、以降は cn 行。 */
  function paginateItems_(items, c1, cn) {
    var pages = [];
    var i = 0, first = true;
    while (i < items.length) {
      var cap = first ? c1 : cn;
      pages.push(items.slice(i, i + cap));
      i += cap; first = false;
    }
    return pages.length ? pages : [[]];
  }

  function dval_(obj, key) {
    return esc((obj && obj[key] != null) ? obj[key] : '');
  }

  /** 「確定後に変更あり」の中身（増えた／減った／変わった行）＋［このままでよい］［解除して直す］。 */
  function renderChangeBox_(p) {
    var t = changeDetailText_(p.changeDetail);
    var h = '<div class="bil-warns"><b>要確認：チェック後に変更あり</b>';
    h += '<div class="bil-hint">固定した内容と、今の請求書が違います。固定した内容で出すか、チェックを外して直してください。</div>';
    if (t.added.length)   { h += '<div class="bil-chg">増えた行：<ul>';   t.added.forEach(function(s) { h += '<li>' + esc(s) + '</li>'; });   h += '</ul></div>'; }
    if (t.removed.length) { h += '<div class="bil-chg">減った行：<ul>';   t.removed.forEach(function(s) { h += '<li>' + esc(s) + '</li>'; }); h += '</ul></div>'; }
    if (t.changed.length) { h += '<div class="bil-chg">変わった行：<ul>'; t.changed.forEach(function(s) { h += '<li>' + esc(s) + '</li>'; }); h += '</ul></div>'; }
    h += '<div class="bil-form-actions">';
    h += '<button class="bil-btn" data-act="acknowledge"' + (S.busy ? ' disabled' : '') + '>このままでよい</button>';
    h += '<button class="bil-btn ghost" data-act="unlock"' + (S.busy ? ' disabled' : '') + '>チェックを外して直す</button>';
    h += '</div></div>';
    return h;
  }

  /** 当たらなかった修正（元の行が変わった）の赤枠。取り消すと確定できるようになる。 */
  function renderUnmatched_(p) {
    var list = p.unmatched || [];
    var h = '<div class="bil-warns"><b>当たらなかった修正（チェックできません）</b>';
    h += '<div class="bil-hint">元の行が変わったため当てられませんでした。取り消すか、直し直してください。</div><ul>';
    list.forEach(function(u, i) {
      h += '<li>' + esc(u.kind || '') + '：' + esc(u.name || '') +
        '（単価' + yen_(u.unitPrice) + '・数量' + (u.qty == null ? '—' : esc(u.qty)) + '）' +
        ' <button class="bil-btn ghost" data-act="undo-unmatched" data-um="' + i + '"' + (S.busy ? ' disabled' : '') + '>取り消す</button></li>';
    });
    h += '</ul></div>';
    return h;
  }

  /** 行を追加フォーム（確定前）。どの見出しの下に足すかを選べる。 */
  function renderAddLineForm_(p) {
    var d = S.addLineDraft || {};
    var headings = {};
    (p.sections || []).forEach(function(s) { if (s.heading) headings[s.heading] = true; });
    var hlist = Object.keys(headings);
    var groups = (p.invoiceGroups && p.invoiceGroups.length > 1) ? p.invoiceGroups : null;
    var h = '<div class="bil-form" id="bil-addline-form">';
    h += '<h4>行を追加</h4>';
    h += '<div class="bil-hint">この請求書に明細を1行足します（元データは書き換えません）。</div>';
    h += '<div class="bil-form-row">';
    // 複数通あるときは、どの通（件名）に足すかを選ぶ
    if (groups) {
      h += '<div><label>どの請求書（件名）</label><select id="al-subject">';
      groups.forEach(function(g, gi) {
        h += '<option value="' + esc(g.subject || '') + '"' + ((g.subject === d.subject) || (gi === 0 && d.subject == null) ? ' selected' : '') + '>' + esc(g.subject || ('請求書' + (gi + 1))) + '</option>';
      });
      h += '</select></div>';
    }
    h += '<div><label>見出し</label><select id="al-heading"><option value="">（見出しなし）</option>';
    hlist.forEach(function(hd) { h += '<option value="' + esc(hd) + '"' + (hd === d.heading ? ' selected' : '') + '>' + esc(hd) + '</option>'; });
    h += '</select></div>';
    h += '<div><label>摘要 <span class="req">*</span></label><input id="al-name" value="' + dval_(d, 'name') + '"></div>';
    h += '</div>';
    h += '<div class="bil-form-row">';
    h += '<div><label>数量</label><input id="al-qty" value="' + dval_(d, 'qty') + '" placeholder="既定 1"></div>';
    h += '<div><label>単位</label><input id="al-unit" value="' + dval_(d, 'unit') + '" placeholder="式"></div>';
    h += '<div><label>単価</label><input id="al-unit-price" value="' + dval_(d, 'unitPrice') + '" placeholder="数字"></div>';
    h += '<div><label>税率</label><input id="al-tax" value="' + dval_(d, 'taxRate') + '" placeholder="例 10%"></div>';
    h += '</div>';
    h += '<div class="bil-form-actions">';
    h += '<button class="bil-btn" data-act="submit-add-line"' + (S.busy ? ' disabled' : '') + '>追加する</button>';
    h += '<button class="bil-btn ghost" data-act="toggle-add-line">閉じる</button>';
    h += '</div></div>';
    return h;
  }

  /** 明細行の編集フォーム（清掃形は 名前・日付・単価・税率／それ以外は 摘要・数量・単価・税率）。中央オーバーレイに出す。 */
  function renderLineEditForm_(ln) {
    var f = lineFormModel_(ln);
    var h = '<div class="bil-form" id="bil-lineedit-form"><h4>明細の行を直す</h4>';
    if (f.mode === 'cleaning') {
      var hint = f.suffix
        ? '繁忙期料金の清掃の行です。日付を直すと回数（数量）は日付の数から入ります。' + esc(f.suffix) + ' は残ります。'
        : '清掃の行です。日付を直すと回数（数量）は日付の数から入ります。';
      h += '<div class="bil-hint">' + hint + '</div>';
      h += '<div class="bil-form-row">';
      h += '<div><label>名前</label><input id="le-base" value="' + esc(f.base) + '"></div>';
      h += '<div><label>日付（例 12/5,8）</label><input id="le-date" value="' + esc(f.datePart) + '"></div>';
      h += '<div><label>単価</label><input id="le-unit-price" value="' + esc(f.unitPrice) + '"></div>';
      h += '<div><label>税率</label><input id="le-tax" value="' + esc(f.taxRate) + '"></div>';
      h += '</div>';
      h += '<input type="hidden" id="le-suffix" value="' + esc(f.suffix || '') + '">';
    } else {
      h += '<div class="bil-form-row">';
      h += '<div><label>摘要</label><input id="le-name" value="' + esc(f.name) + '"></div>';
      h += '<div><label>数量</label><input id="le-qty" value="' + esc(f.qty) + '"></div>';
      h += '<div><label>単価</label><input id="le-unit-price" value="' + esc(f.unitPrice) + '"></div>';
      h += '<div><label>税率</label><input id="le-tax" value="' + esc(f.taxRate) + '"></div>';
      h += '</div>';
    }
    h += '<input type="hidden" id="le-mode" value="' + esc(f.mode) + '">';
    h += '<div class="bil-form-actions">';
    h += '<button class="bil-btn" data-act="submit-line-edit"' + (S.busy ? ' disabled' : '') + '>直す</button>';
    h += '<button class="bil-btn ghost" data-act="submit-line-delete"' + (S.busy ? ' disabled' : '') + '>行を削除</button>';
    if (ln.flag === 'edited' || ln.flag === 'added') {
      h += '<button class="bil-btn ghost" data-act="submit-line-undo"' + (S.busy ? ' disabled' : '') + '>元に戻す</button>';
    }
    h += '<button class="bil-btn ghost" data-act="close-edit">閉じる</button>';
    h += '</div></div>';
    return h;
  }

  /** 編集中の行か判定（ident か addId で照合）。 */
  function isEditingLine_(ln) {
    if (!S.editLine) return false;
    if (S.editLine.addId != null && ln.addId != null) return String(S.editLine.addId) === String(ln.addId);
    if (S.editLine.ident && ln.ident) return JSON.stringify(S.editLine.ident) === JSON.stringify(ln.ident);
    return false;
  }

  /**
   * 明細を追加するフォーム（追加対応請求 へ1行 append）。
   * - 請求項目は「追加対応マスタ」（masterSheetGet）から選ぶ＝文字を打たない（§8）。
   * - 請求先を選ぶと物件を絞れる。清掃の無い請求先にも明細を足せる（§8・入口）。
   * 請求先に依らず PropertyName で入り、金額の計算は本体がまとめて行う。
   */
  function renderAddFormBody_() {
    var h = '';
    if (!S.masters) {
      return '<div class="bil-form"><div class="bil-empty">請求項目・物件の一覧を読み込み中…</div></div>';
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

  /** 紙の中の明細表（品目・数量・単価・金額・税率）。直せるときは行クリックで編集（直す列は無し）。 */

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


  function render_(html) {
    // 全体を bil-root で包み、請求タブの文字を一段小さくする（横はみ出しを抑える）。
    if (S.panelEl) S.panelEl.innerHTML = '<div class="bil-root">' + html + '</div>';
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
        S.selected     = tr.getAttribute('data-partner');
        S.editLine     = null;      // 請求先ごとに閉じる
        S.showAddLine  = false;
        S.addLineDraft = {};
        S.msg          = null;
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
      b.addEventListener('click', function(ev) {
        ev.stopPropagation();
        handleAct_(b.getAttribute('data-act'), b);
      });
    });

    layoutScreen_();   // 1画面に収める（高さ計算・紙の縮小）＝描画のたび
    // 一覧の内側スクロール位置を復元（行選択・保存などで再描画しても保つ）。
    var ls = S.panelEl.querySelector('.bil-list-scroll');
    if (ls && S.listScroll) ls.scrollTop = S.listScroll;
  }

  /** 今選ばれている請求先オブジェクトを返す。 */
  function selectedPartner_() {
    var ps = (S.data && S.data.partners) || [];
    for (var i = 0; i < ps.length; i++) if (ps[i].billingName === S.selected) return ps[i];
    return null;
  }

  /** ブラウザの確認ダイアログ（テストでは window.confirm をモックできる）。 */
  function confirm_(msg) {
    return (typeof window !== 'undefined' && window.confirm) ? window.confirm(msg) : true;
  }

  function handleAct_(act, btnEl) {
    if (S.busy && act !== 'overlay-close' && act !== 'attn-toggle' && act !== 'busy-close' &&
        act.indexOf('toggle') !== 0 && act.indexOf('view-') !== 0 && act.indexOf('lf-') !== 0) return;
    // 最終形が空（no_freee_csv）のときは S.data.yearMonth が無いので、チェック状態の月で補う
    var ym = resolveYearMonth_(S.data, S.status) || '';

    // 中央オーバーレイを閉じる（背景クリック・閉じる）
    if (act === 'overlay-close') { closeOverlays_(); renderData_(); return; }
    // 注意の1行要約 → 詳細をオーバーレイで開閉
    if (act === 'attn-toggle') { var ao = !S.attnOpen; closeOverlays_(); S.attnOpen = ao; S.msg = null; renderData_(); return; }

    if (act === 'view-invoice' || act === 'view-source') {
      var v = (act === 'view-source') ? 'source' : 'invoice';
      if (v === S.view) return;
      S.view = v;
      S.msg = null; S.editLine = null; S.showAddLine = false;
      render_('<div class="bil-empty">読み込み中…</div>');
      load_();
      return;
    }

    if (act === 'lf-all')          { S.listFilter = '';            renderData_(); return; }
    if (act === 'lf-unconfirmed')  { S.listFilter = 'unconfirmed'; renderData_(); return; }
    if (act === 'lf-attention')    { S.listFilter = 'attention';   renderData_(); return; }

    // 繁忙期料金の設定（オーバーレイ）
    if (act === 'busy-toggle') {
      var bOpen = !S.busySeasonOpen; closeOverlays_(); S.busySeasonOpen = bOpen; S.msg = null;
      if (S.busySeasonOpen && !S.busySeason) loadBusySeason_(); else renderData_();
      return;
    }
    if (act === 'busy-close') { S.busySeasonOpen = false; renderData_(); return; }
    if (act === 'busy-all' || act === 'busy-none') {
      var on = (act === 'busy-all');
      Array.prototype.forEach.call(S.panelEl.querySelectorAll('.busy-chk'), function(c) { c.checked = on; });
      return;
    }
    if (act === 'busy-save') { saveBusySeason_(); return; }

    // 赤枠の「登録・修正」→「顧客・物件」タブで対象を開く
    if (act === 'goto-custprop') {
      gotoCustProp_(btnEl.getAttribute('data-goto-kind'), btnEl.getAttribute('data-goto-key'));
      return;
    }

    // 紙プレビューの拡大（原寸を中央に重ねる）
    if (act === 'zoom')       { closeOverlays_(); S.paperZoom = true; renderData_(); return; }
    if (act === 'zoom-close') { closeOverlays_(); renderData_(); return; }

    if (act === 'rebuild')      { requestRebuild_(ym); return; }
    if (act === 'download-csv') {
      // 確定後に変更ありが残るなら、固定した内容で出すことを確認する
      if (S.status && S.status.hasChangedAfterFinalize) {
        var n = (S.status.partners || []).filter(function(p) { return p.changedAfterFinalize; }).length;
        if (!confirm_(n + ' 社にチェック後の変更があります。固定した内容で出しますか？')) return;
      }
      downloadCsv_(ym);
      return;
    }

    // 明細を追加（追加対応・元データ側）＝オーバーレイ
    if (act === 'toggle-add') { var aOpen = !S.showAdd; closeOverlays_(); S.showAdd = aOpen; S.addDraft = {}; S.msg = null; if (S.showAdd) loadMasters_(); renderData_(); return; }

    // 行を追加（確定前の明細行追加・最終形の重ね合わせ）＝オーバーレイ
    if (act === 'toggle-add-line') { var alOpen = !S.showAddLine; closeOverlays_(); S.showAddLine = alOpen; S.addLineDraft = {}; S.msg = null; renderData_(); return; }
    if (act === 'close-edit')      { S.editLine = null; S.msg = null; renderData_(); return; }

    // 確定・対象外・解除・このままでよい
    if (act === 'finalize') {
      if (!confirm_('この請求書を「チェック済み」にしますか？（チェックすると内容が固定されます）')) return;
      doWrite_({ action: 'finalizeBillingInvoice', yearMonth: ym, partner: S.selected }, 'チェック済みにしました。');
      return;
    }
    if (act === 'exclude') {
      if (!confirm_('この請求先を「送付なし」にしますか？')) return;
      doWrite_({ action: 'excludeBillingInvoice', yearMonth: ym, partner: S.selected }, '送付なしにしました。');
      return;
    }
    if (act === 'unlock') {
      if (!confirm_('チェック済み（または送付なし）を解除しますか？')) return;
      doWrite_({ action: 'unlockBillingInvoice', yearMonth: ym, partner: S.selected }, '解除しました。直せます。');
      return;
    }
    if (act === 'acknowledge') {
      doWrite_({ action: 'acknowledgeBillingChange', yearMonth: ym, partner: S.selected }, 'チェック後の変更を確認済みにしました。');
      return;
    }

    // 行をクリック → 編集フォームをオーバーレイで開く
    if (act === 'edit-line') {
      var idAttr = btnEl && btnEl.getAttribute('data-line-ident');
      var addAttr = btnEl && btnEl.getAttribute('data-line-add');
      var el = addAttr != null ? { addId: addAttr } : { ident: idAttr ? JSON.parse(idAttr) : null };
      closeOverlays_(); S.editLine = el; S.msg = null;
      renderData_();
      return;
    }

    // 行の編集の送信（直す・削除・元に戻す）
    if (act === 'submit-line-edit' || act === 'submit-line-delete' || act === 'submit-line-undo') {
      submitLineEdit_(act, ym);
      return;
    }

    // 当たらない修正を取り消す
    if (act === 'undo-unmatched') {
      var p = selectedPartner_();
      var ui = btnEl ? Number(btnEl.getAttribute('data-um')) : -1;
      var u = p && p.unmatched && p.unmatched[ui];
      if (!u) return;
      var ident = { subject: p.subject, name: u.name, unitPrice: u.unitPrice, qty: u.qty, occ: u.occ };
      doWrite_(lineAdjustRequest_({ kind: '行取消', yearMonth: ym, partner: S.selected, ident: ident }),
        '修正を取り消しました。', { dirty: true });
      return;
    }

    // 行を追加の送信
    if (act === 'submit-add-line') {
      var subjEl = document.getElementById('al-subject');
      var d = {
        subject:   subjEl ? subjEl.value : null,
        heading:   val_('al-heading'),
        name:      val_('al-name'),
        qty:       val_('al-qty'),
        unit:      val_('al-unit'),
        unitPrice: val_('al-unit-price'),
        taxRate:   val_('al-tax')
      };
      S.addLineDraft = d;
      if (!d.name) { S.msg = { kind: 'warn', text: '摘要を入力してください。' }; renderData_(); return; }
      var addId = 'add' + (new Date().getTime());
      var newValue = { heading: d.heading, name: d.name,
        qty: d.qty === '' ? 1 : toNum_(d.qty), unit: d.unit,
        unitPrice: d.unitPrice === '' ? null : toNum_(d.unitPrice), taxRate: d.taxRate };
      // 複数通あるときは、どの通（件名）に足すかを記録する（buildFreeeInvoices_ が subject で当てる）
      if (d.subject != null && d.subject !== '') newValue.subject = d.subject;
      doWrite_(lineAdjustRequest_({ kind: '行追加', yearMonth: ym, partner: S.selected,
        ident: { addId: addId }, newValue: newValue }), '行を追加しました。', { dirty: true });
      return;
    }

    // 明細を追加（追加対応）の送信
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

  /** 編集フォームの送信（行修正／行削除／行取消）。対象の ident・addId は S.editLine から。 */
  function submitLineEdit_(act, ym) {
    var p = selectedPartner_();
    if (!p || !S.editLine) return;
    // 対象の行（ident / addId）を特定
    var target = null;
    (p.sections || []).forEach(function(sec) {
      (sec.lines || []).forEach(function(ln) {
        if (S.editLine.addId != null && ln.addId != null && String(ln.addId) === String(S.editLine.addId)) target = ln;
        else if (S.editLine.ident && ln.ident && JSON.stringify(ln.ident) === JSON.stringify(S.editLine.ident)) target = ln;
      });
    });
    if (!target) { S.msg = { kind: 'warn', text: ERR_JA.invalid_target }; S.editLine = null; renderData_(); return; }

    var identForReq = target.addId != null ? { addId: target.addId } : (target.ident || {});

    if (act === 'submit-line-delete') {
      // 追加した行の削除は「行取消」（追加を取り消す）、元の行は「行削除」
      var delKind = (target.addId != null) ? '行取消' : '行削除';
      doWrite_(lineAdjustRequest_({ kind: delKind, yearMonth: ym, partner: S.selected, ident: identForReq }),
        '行を削除しました。', { dirty: true });
      return;
    }
    if (act === 'submit-line-undo') {
      doWrite_(lineAdjustRequest_({ kind: '行取消', yearMonth: ym, partner: S.selected, ident: identForReq }),
        '元に戻しました。', { dirty: true });
      return;
    }
    // submit-line-edit
    var mode = val_('le-mode');
    var form = (mode === 'cleaning')
      ? { mode: 'cleaning', base: val_('le-base'), datePart: val_('le-date'), suffix: val_('le-suffix'), unitPrice: val_('le-unit-price'), taxRate: val_('le-tax') }
      : { mode: 'plain', name: val_('le-name'), qty: val_('le-qty'), unitPrice: val_('le-unit-price'), taxRate: val_('le-tax') };
    var newValue = buildLineEditNewValue_(form);
    if (!newValue.name) { S.msg = { kind: 'warn', text: '摘要（名前）を入力してください。' }; renderData_(); return; }
    // 追加した行を直す場合は、行追加として内容を更新（同じ addId・新しいものが勝つ）
    if (target.addId != null) {
      var nv = { heading: target.heading || '', name: newValue.name, qty: newValue.qty,
        unit: target.unit || '', unitPrice: newValue.unitPrice, taxRate: newValue.taxRate };
      doWrite_(lineAdjustRequest_({ kind: '行追加', yearMonth: ym, partner: S.selected,
        ident: { addId: target.addId }, newValue: nv }), '行を直しました。', { dirty: true });
      return;
    }
    doWrite_(lineAdjustRequest_({ kind: '行修正', yearMonth: ym, partner: S.selected,
      ident: identForReq, newValue: newValue }), '行を直しました。', { dirty: true });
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
    _confirmedCounts:        confirmedCounts_,
    _filterPartners:         filterPartners_,
    _partnerBadge:           partnerBadge_,
    _parseCleaningName:      parseCleaningName_,
    _countDays:              countDays_,
    _buildCleaningName:      buildCleaningName_,
    _lineFormModel:          lineFormModel_,
    _buildLineEditNewValue:  buildLineEditNewValue_,
    _lineAdjustRequest:      lineAdjustRequest_,
    _changeDetailText:       changeDetailText_,
    _csvGateReason:          csvGateReason_,
    _errJa:                  errJa_,
    _buildMasters:           buildMasters_,
    _csvDownloadReason:      csvDownloadReason_
  };

})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : {}));
