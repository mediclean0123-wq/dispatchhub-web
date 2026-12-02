/**
 * PC 管理画面 — 翌日アサイン決めタブ
 * window.PcAssign.mount(container, callApi) で使う。
 * pc-admin.html が「アサイン」タブとして読み込む（pc-master.js と同じ構成）。
 *
 * callApi(body): Promise<object>  ← pc-admin.html の callApi と同じシグネチャ
 */
(function(global) {
  'use strict';

  // ── テスト可能な純粋関数 ──────────────────────────────────────────────────────

  /**
   * buildAssignRows_: getScheduleRange の items と未保存選択から saveAssignments 用の行配列を作る。
   *
   * saveAssignments はその日の全行を送った内容で丸ごと置き換えるため、
   * selections に含まれない物件（変更なし）も items の全件から生成して返す。
   * board.html の changeScheduleStaff が dateData.items の全件を rows にするのと同じ作り。
   *
   * @param {Array}  items      - dateData.items の全件 [{ propertyName, uid, staff, order }]
   * @param {Object} selections - 画面での未保存選択 { [propertyName]: staff }
   * @returns {Array} - rows [{ propertyName, uid, staff, order }]
   */
  function buildAssignRows_(items, selections) {
    return items.map(function(item) {
      var staff = Object.prototype.hasOwnProperty.call(selections, item.propertyName)
        ? selections[item.propertyName]
        : (item.staff || '');
      return {
        propertyName: item.propertyName,
        uid:          item.uid   || '',
        staff:        staff,
        order:        item.order || 0
      };
    });
  }

  /**
   * buildSuggestionMap_: getAutoAssignSuggestion の suggestions 配列を
   * { [propertyName]: { staff, reason } } に変換する（プレビュー用）。
   * @param {Array} suggestions - [{ uid, propertyName, area, suggestedStaff, reason }]
   * @returns {Object} { [propertyName]: { staff, reason } }
   */
  function buildSuggestionMap_(suggestions) {
    var map = {};
    (suggestions || []).forEach(function(s) {
      if (s && s.propertyName) {
        map[s.propertyName] = { staff: s.suggestedStaff || '', reason: s.reason || '' };
      }
    });
    return map;
  }

  /**
   * applySuggestionsToSelections_: 提案を「空欄の行だけ」に反映した新しい selections を返す。
   * 既に担当が入っている行（保存済み staff か、画面での選択 selections）は触らない。
   * 担当が決められなかった提案（staff 空）は無視する。
   * @param {Object} selections    - 現在の未保存選択 { [propertyName]: staff }
   * @param {Object} suggestionMap - buildSuggestionMap_ の結果
   * @param {Array}  items         - 表示中の items [{ propertyName, staff }]
   * @returns {Object} 新しい selections
   */
  function applySuggestionsToSelections_(selections, suggestionMap, items) {
    var out = {};
    for (var k in selections) {
      if (Object.prototype.hasOwnProperty.call(selections, k)) out[k] = selections[k];
    }
    (items || []).forEach(function(item) {
      var pn  = item.propertyName;
      var sug = suggestionMap && suggestionMap[pn];
      if (!sug || !sug.staff) return;
      var current = Object.prototype.hasOwnProperty.call(out, pn) ? out[pn] : (item.staff || '');
      if (!current) out[pn] = sug.staff;   // 空欄の行だけ反映する
    });
    return out;
  }

  /**
   * buildPrevStaffMap_: getAdminSummary の rows から「前回の担当」を物件ごとに引く。
   * 定義は getAdminSummary_（ボードの prevStaff）と同じ（過去14日の直近 Assignment）。
   * @param {Array} summaryRows - [{ propertyName, prevStaff, ... }]
   * @returns {Object} { [propertyName]: prevStaff }
   */
  function buildPrevStaffMap_(summaryRows) {
    var map = {};
    (summaryRows || []).forEach(function(r) {
      if (r && r.propertyName && r.prevStaff) map[r.propertyName] = r.prevStaff;
    });
    return map;
  }

  /**
   * groupItemsByArea_: items を「エリア別表示」用にエリアごとにまとめる。
   * エリアの並び・見出し名は getAreaSettings の areas（DisplayName/SortOrder）に従う。
   * エリア未設定の物件は「（エリアなし）」として末尾にまとめる。
   * items 内の並び順はそのまま保持する（安定）。
   * @param {Array} items - [{ propertyName, area, uid, staff, ... }]
   * @param {Array} areas - getAreaSettings の areas [{ area, displayName, sortOrder }]
   * @returns {Array} [{ area, displayName, items:[...] }]（areas の順→エリアなしは最後）
   */
  function groupItemsByArea_(items, areas) {
    var NONE = ' none';
    var order = {};
    var names = {};
    (areas || []).forEach(function(a, i) {
      if (!a || !a.area) return;
      order[a.area] = (typeof a.sortOrder === 'number' && !isNaN(a.sortOrder)) ? a.sortOrder : i;
      names[a.area] = a.displayName || a.area;
    });

    var groups = {};   // key -> { area, displayName, items }
    var keys   = [];   // 出現順（安定ソートの第2キー用）
    (items || []).forEach(function(it) {
      var area = (it && it.area) ? String(it.area) : '';
      var key  = area || NONE;
      if (!Object.prototype.hasOwnProperty.call(groups, key)) {
        groups[key] = {
          area:        (key === NONE) ? '' : area,
          displayName: (key === NONE) ? '（エリアなし）' : (names[area] || area),
          items:       []
        };
        keys.push(key);
      }
      groups[key].items.push(it);
    });

    keys.sort(function(a, b) {
      if (a === NONE) return 1;
      if (b === NONE) return -1;
      var oa = Object.prototype.hasOwnProperty.call(order, a) ? order[a] : 999;
      var ob = Object.prototype.hasOwnProperty.call(order, b) ? order[b] : 999;
      if (oa !== ob) return oa - ob;
      return a < b ? -1 : a > b ? 1 : 0;
    });

    return keys.map(function(k) { return groups[k]; });
  }

  // ── Node.js テスト用エクスポート ─────────────────────────────────────────────
  if (typeof module !== 'undefined') {
    module.exports = {
      buildAssignRows_:              buildAssignRows_,
      buildSuggestionMap_:           buildSuggestionMap_,
      applySuggestionsToSelections_: applySuggestionsToSelections_,
      buildPrevStaffMap_:            buildPrevStaffMap_,
      groupItemsByArea_:             groupItemsByArea_
    };
    return;
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // 以下はブラウザ専用コード
  // ─────────────────────────────────────────────────────────────────────────────

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function tomorrowJst() {
    var d   = new Date();
    var jst = new Date(d.getTime() + 9 * 60 * 60 * 1000 + 24 * 60 * 60 * 1000);
    return jst.toISOString().slice(0, 10);
  }

  // ── CSS ─────────────────────────────────────────────────────────────────────

  var CSS = [
    '.pa-wrap { font-size: 14px; }',

    '.pa-toolbar {',
    '  display: flex; gap: 0.5rem; margin-bottom: 0.75rem;',
    '  flex-wrap: wrap; align-items: center; }',
    '.pa-toolbar label { font-size: 0.82rem; color: #888; white-space: nowrap; }',
    '.pa-toolbar input[type=date] {',
    '  padding: 0.35rem 0.5rem; border: 1px solid #e0e0e0; border-radius: 6px;',
    '  font-size: 0.88rem; font-family: inherit; }',

    '.pa-btn {',
    '  padding: 0.4rem 0.9rem; border: 1px solid #00a84f; border-radius: 6px;',
    '  background: #fff; color: #00a84f; cursor: pointer;',
    '  font-size: 0.85rem; font-family: inherit; font-weight: bold; }',
    '.pa-btn:disabled { opacity: 0.4; cursor: not-allowed; }',
    '.pa-btn-primary { background: #00a84f; color: #fff; border-color: #00a84f; }',
    '.pa-btn-primary:hover:not(:disabled) { background: #008a3f; }',
    '.pa-btn-discard { color: #c00; border-color: #c00; }',
    '.pa-btn-discard:hover:not(:disabled) { background: #fff0f0; }',

    '.pa-err { color: #c00; font-size: 0.88rem; padding: 0.4rem 0; }',
    '.pa-loading { color: #888; padding: 1.5rem 0; text-align: center; }',
    '.pa-info {',
    '  font-size: 0.82rem; background: #e8f5e9; border: 1px solid #a5d6a7;',
    '  border-radius: 6px; padding: 0.4rem 0.75rem; margin-bottom: 0.6rem; color: #2e7d32; }',
    '.pa-warn {',
    '  font-size: 0.82rem; background: #fff3cd; border: 1px solid #ffc107;',
    '  border-radius: 6px; padding: 0.4rem 0.75rem; margin-bottom: 0.6rem; color: #856404; }',

    /* overflow: hidden を除去して sticky が動作するよう、shadow/radius を wrap 側へ移動 */
    '.pa-tbl-wrap {',
    '  overflow: auto; max-height: calc(100vh - 220px);',
    '  border-radius: 8px; box-shadow: 0 1px 3px rgba(0,0,0,0.08); }',
    '.pa-tbl {',
    '  border-collapse: collapse; background: #fff; font-size: 0.85rem; }',

    /* 見出し行を sticky で固定（全 th が top: 0 に張り付く） */
    '.pa-tbl th {',
    '  background: #f5f7fa; padding: 0.5rem 0.6rem; text-align: center;',
    '  white-space: nowrap; font-size: 0.78rem; color: #888;',
    '  border-bottom: 1px solid #e0e0e0; border-right: 1px solid #e0e0e0;',
    '  min-width: 72px;',
    '  position: sticky; top: 0; z-index: 2; }',

    /* 物件名の見出しは左にも固定（左上の角 → z-index 最高） */
    '.pa-tbl th.pa-prop-col {',
    '  text-align: left; min-width: 180px;',
    '  position: sticky; left: 0; z-index: 3; }',

    /* 未割当の見出し（left は JS で動的に設定） */
    '.pa-tbl th.pa-unassigned-col {',
    '  position: sticky; z-index: 2; background: #f5f7fa;',
    '  border-right: 2px solid #bdbdbd; }',

    '.pa-tbl td {',
    '  padding: 0.4rem 0.6rem; border-bottom: 1px solid #f0f0f0;',
    '  border-right: 1px solid #f0f0f0; vertical-align: middle; }',
    '.pa-tbl tr:last-child td { border-bottom: none; }',

    /* 物件名のセルを左に固定、最大幅を 320px に拡大 */
    '.pa-tbl td.pa-prop-cell {',
    '  font-size: 0.88rem; white-space: nowrap;',
    '  max-width: 320px; overflow: hidden; text-overflow: ellipsis;',
    '  position: sticky; left: 0; z-index: 1; background: #fff; }',

    /* 未割当のセル（left は JS で動的に設定） */
    '.pa-tbl td.pa-unassigned-cell {',
    '  position: sticky; z-index: 1; background: #fff;',
    '  border-right: 2px solid #bdbdbd; }',

    /* 行ホバー — sticky セルにも明示的に背景を上書きして透過を防ぐ */
    '.pa-tbl tr:hover td { background: #fafafa; }',
    '.pa-tbl tr:hover td.pa-prop-cell { background: #fafafa; }',
    '.pa-tbl tr:hover td.pa-unassigned-cell { background: #fafafa; }',

    '.pa-cell { text-align: center; cursor: pointer; user-select: none; }',

    '.pa-dot {',
    '  display: inline-block; width: 18px; height: 18px; border-radius: 50%;',
    '  border: 2px solid #ccc; background: transparent; vertical-align: middle;',
    '  transition: background 0.1s; }',
    '.pa-dot.selected { background: #00a84f; border-color: #00a84f; }',
    '.pa-dot.conflict { background: #ff6d00; border-color: #ff6d00; }',
    /* 自動提案のプレビュー（まだ未反映）— 破線の緑で示す */
    '.pa-dot.suggested { background: #b2dfdb; border-color: #00897b; border-style: dashed; }',

    '.pa-btn-suggest { border-color: #00897b; color: #00897b; }',
    '.pa-btn-suggest:hover:not(:disabled) { background: #e0f2f1; }',

    /* 物件セルの補助表示（薄い文字） */
    '.pa-prev-hint { color: #aaa; font-size: 0.72rem; white-space: nowrap; font-weight: normal; }',
    '.pa-suggest-hint { color: #00897b; font-size: 0.72rem; white-space: nowrap; font-weight: normal; }',

    /* 競合行の !important が sticky セルの background を上書きする */
    '.pa-conflict-row td { background: #fff8e1 !important; }',

    '.pa-unsaved-badge {',
    '  display: inline-block; font-size: 0.7rem; background: #fff3e0;',
    '  color: #e65100; border: 1px solid #ffcc80; border-radius: 4px;',
    '  padding: 0.1rem 0.3rem; margin-left: 0.3rem; vertical-align: middle; }',

    '.pa-area-tag {',
    '  color: #888; font-size: 0.72rem; margin-left: 0.3rem; vertical-align: middle; }',
    '.pa-sdi-tag {',
    '  color: #1565c0; font-size: 0.7rem; background: #e3f2fd;',
    '  border-radius: 3px; padding: 0.05rem 0.25rem; margin-left: 0.25rem;',
    '  vertical-align: middle; }',

    '.pa-cnt { font-size: 0.72rem; color: #aaa; margin-top: 0.1rem; }',

    /* ── 表示切替トグル ── */
    '.pa-viewtoggle { display: inline-flex; gap: 0.6rem; align-items: center; margin-left: 0.25rem; }',
    '.pa-viewtoggle label {',
    '  display: inline-flex; align-items: center; gap: 0.25rem;',
    '  cursor: pointer; color: #555; font-size: 0.82rem; white-space: nowrap; }',
    '.pa-viewtoggle input { margin: 0; cursor: pointer; }',

    /* ── エリア別表示 ── */
    '.pa-area-wrap {',
    '  overflow: auto; max-height: calc(100vh - 220px);',
    '  border-radius: 8px; box-shadow: 0 1px 3px rgba(0,0,0,0.08); background: #fff; }',
    '.pa-area-grp { border-bottom: 1px solid #e0e0e0; }',
    '.pa-area-grp:last-child { border-bottom: none; }',
    '.pa-area-hd {',
    '  position: sticky; top: 0; z-index: 2;',
    '  background: #eef3f8; color: #37506b; font-weight: bold;',
    '  font-size: 0.85rem; padding: 0.45rem 0.7rem;',
    '  border-bottom: 1px solid #d7e2ee; }',
    '.pa-area-cnt { color: #8aa0b6; font-weight: normal; font-size: 0.75rem; margin-left: 0.4rem; }',

    '.pa-area-row {',
    '  display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap;',
    '  padding: 0.45rem 0.7rem; border-bottom: 1px solid #f2f2f2; }',
    '.pa-area-row:last-child { border-bottom: none; }',
    '.pa-area-row:hover { background: #fafafa; }',
    '.pa-area-row.pa-area-unsaved { background: #fff8ef; }',
    '.pa-area-row.pa-conflict-row { background: #fff8e1; }',

    '.pa-area-prop {',
    '  flex: 1 1 220px; min-width: 160px; font-size: 0.88rem;',
    '  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
    '.pa-area-sel {',
    '  flex: 0 0 auto; padding: 0.3rem 0.5rem; border: 1px solid #ccc;',
    '  border-radius: 6px; font-size: 0.85rem; font-family: inherit;',
    '  background: #fff; min-width: 130px; cursor: pointer; }',
    '.pa-area-sel.pa-sel-unassigned { border-color: #e0a800; background: #fffdf5; }',
    '.pa-area-empty { color: #888; padding: 1.5rem 0; text-align: center; }',

    /* 車連携の差し込み口（中身は tab6 の PcAssignCar が描く。空のときは幅を取らない） */
    '.pa-area-row .pa-car:empty { display: none; }',
    '.pa-area-row .pa-car { display: inline-flex; align-items: center; gap: 0.4rem; flex-wrap: wrap; }',
    '.pa-tbl td.pa-car-cell { white-space: nowrap; }',
    '.pa-tbl th.pa-car-col { min-width: 80px; }'
  ].join('\n');

  // ── 状態 ────────────────────────────────────────────────────────────────────

  var state = {
    date:            null,
    viewMode:        'area', // 'area'（エリア別・既定）/ 'table'（表形式）
    areas:           [],    // getAreaSettings の areas [{ area, displayName, sortOrder }]
    allItems:        [],    // dateData.items の全件（cancelled 含む）— buildAssignRows_ に渡す
    items:           [],    // 表示用（cancelled 除外済み）
    cleaners:        [],    // cleaner name の配列
    latestUpdatedAt: null,
    selections:      {},    // { [propertyName]: staff } — 未保存の選択（競合後も保持）
    conflictProps:   {},    // { [propertyName]: true } — 競合した物件
    suggestions:     {},    // { [propertyName]: { staff, reason } } — 自動提案のプレビュー（未反映）
    prevByProp:      {},    // { [propertyName]: 前回の担当 }（getAdminSummary 由来）
    saving:          false
  };

  var _callApi = null;
  var _root    = null;

  // ── DOM ヘルパー ─────────────────────────────────────────────────────────────

  function $(id) { return _root.querySelector('#' + id); }

  // ── レンダリング ──────────────────────────────────────────────────────────────

  function renderTable() {
    var items     = state.items;
    var cleaners  = state.cleaners;
    var sels      = state.selections;
    var conflicts = state.conflictProps;

    if (!items.length) {
      $('pa-tbl-wrap').innerHTML =
        '<div class="pa-loading">この日の清掃物件はありません</div>';
      return;
    }

    // 未保存件数を計算
    var unsavedCnt = 0;
    for (var pn in sels) {
      if (!Object.prototype.hasOwnProperty.call(sels, pn)) continue;
      var matched = null;
      for (var ii = 0; ii < items.length; ii++) {
        if (items[ii].propertyName === pn) { matched = items[ii]; break; }
      }
      if (!matched || sels[pn] !== (matched.staff || '')) unsavedCnt++;
    }

    // 未割当カウント（ヘッダーに先に必要）
    var unassignedCnt = 0;
    for (var i = 0; i < items.length; i++) {
      var s = Object.prototype.hasOwnProperty.call(sels, items[i].propertyName)
        ? sels[items[i].propertyName] : (items[i].staff || '');
      if (!s) unassignedCnt++;
    }

    // ヘッダー：物件 → 未割当 → 清掃員
    var hdrs = '<th class="pa-prop-col">物件（' + items.length + '件）</th>';
    hdrs += '<th class="pa-unassigned-col">未割当<div class="pa-cnt">' + unassignedCnt + '件</div></th>';
    for (var ci = 0; ci < cleaners.length; ci++) {
      var cname = cleaners[ci];
      var cnt = 0;
      for (var i = 0; i < items.length; i++) {
        var s = Object.prototype.hasOwnProperty.call(sels, items[i].propertyName)
          ? sels[items[i].propertyName] : (items[i].staff || '');
        if (s === cname) cnt++;
      }
      hdrs += '<th>' + esc(cname) + '<div class="pa-cnt">' + cnt + '件</div></th>';
    }
    // 車連携の差し込み口の見出し（PcAssignCar が無ければ中身は空）
    hdrs += '<th class="pa-car-col">車・順番</th>';

    // データ行：物件 → 未割当 → 清掃員
    var rows = '';
    for (var i = 0; i < items.length; i++) {
      var item    = items[i];
      var pn      = item.propertyName;
      var current = Object.prototype.hasOwnProperty.call(sels, pn) ? sels[pn] : (item.staff || '');
      var isConflict = !!conflicts[pn];
      var isUnsaved  = Object.prototype.hasOwnProperty.call(sels, pn) && sels[pn] !== (item.staff || '');

      var rowCls = isConflict ? ' class="pa-conflict-row"' : '';
      var badge  = isUnsaved ? '<span class="pa-unsaved-badge">未保存</span>' : '';
      var areaTg = item.area
        ? '<span class="pa-area-tag">' + esc(item.area) + '</span>' : '';
      var sdiTg  = item.isSameDayIn
        ? '<span class="pa-sdi-tag">同日</span>' : '';

      // 前回の担当（薄い補助表示）
      var prev     = state.prevByProp[pn];
      var prevHint = prev ? '<div class="pa-prev-hint">前回: ' + esc(prev) + '</div>' : '';
      // 自動提案のプレビュー（空欄の行だけ・未反映のあいだ表示）
      var sug          = state.suggestions[pn];
      var suggestStaff = (sug && sug.staff && !current) ? sug.staff : '';
      var sugHint = suggestStaff
        ? '<div class="pa-suggest-hint">提案: ' + esc(suggestStaff) +
          (sug.reason ? '（' + esc(sug.reason) + '）' : '') + '</div>'
        : '';

      rows += '<tr' + rowCls + '>';
      // title 属性で全文を表示（省略表示でもマウスオーバーで確認できる）
      rows += '<td class="pa-prop-cell" title="' + esc(pn) + '">' + esc(pn) + areaTg + sdiTg + badge + prevHint + sugHint + '</td>';

      // 未割当列（物件名の直後）
      var uDotCls = !current
        ? (isConflict ? 'pa-dot conflict' : 'pa-dot selected')
        : 'pa-dot';
      rows += '<td class="pa-cell pa-unassigned-cell" data-prop="' + esc(pn) + '" data-staff="">'
        + '<span class="' + uDotCls + '"></span></td>';

      for (var ci = 0; ci < cleaners.length; ci++) {
        var cname = cleaners[ci];
        var dotCls = current === cname
          ? (isConflict ? 'pa-dot conflict' : 'pa-dot selected')
          : (suggestStaff === cname ? 'pa-dot suggested' : 'pa-dot');
        rows += '<td class="pa-cell" data-prop="' + esc(pn) + '" data-staff="' + esc(cname) + '">'
          + '<span class="' + dotCls + '"></span></td>';
      }
      // 車連携の差し込み口（PcAssignCar が描く。無ければ空セル）
      rows += '<td class="pa-car-cell"><div class="pa-car" data-uid="' + esc(item.uid || '') + '"></div></td>';
      rows += '</tr>';
    }

    $('pa-tbl-wrap').innerHTML =
      '<div class="pa-tbl-wrap">' +
      '<table class="pa-tbl"><thead><tr>' + hdrs + '</tr></thead>' +
      '<tbody>' + rows + '</tbody></table></div>';

    // 未割当列の left を物件名列の実幅に合わせて動的に設定
    fixStickyOffsets_();

    // 保存・破棄ボタンの表示
    var saveBtn = $('pa-save-btn');
    if (saveBtn) {
      saveBtn.textContent = unsavedCnt > 0
        ? '一括保存（' + unsavedCnt + '件変更）'
        : '一括保存';
    }
    var discardBtn = $('pa-discard-btn');
    if (discardBtn) discardBtn.disabled = unsavedCnt === 0;
  }

  // 未割当列の sticky left を物件名列の実幅から計算して設定する
  function fixStickyOffsets_() {
    var propTh = _root.querySelector('.pa-prop-col');
    if (!propTh) return;
    var w = propTh.offsetWidth;
    var els = _root.querySelectorAll('.pa-unassigned-col, .pa-unassigned-cell');
    for (var i = 0; i < els.length; i++) {
      els[i].style.left = w + 'px';
    }
  }

  // 現在の表示モードに応じて描画を振り分ける
  function render() {
    if (state.viewMode === 'table') renderTable();
    else                            renderAreaView();
    renderCarCells_();   // 車・担当追加・送り順の差し込み口（PcAssignCar）
  }

  // ── 車連携の差し込み口（tab6 の window.PcAssignCar）─────────────────────────────
  // PcAssignCar が無ければ何もしない（本画面は担当割りだけで完結する）。

  // 保存済み or 未保存選択を解決した現在の担当を返す
  function resolveStaff_(item) {
    var pn = item.propertyName;
    return Object.prototype.hasOwnProperty.call(state.selections, pn)
      ? state.selections[pn] : (item.staff || '');
  }

  // uid から表示中の item を引く（無ければ null）
  function findItemByUid_(uid) {
    if (!uid) return null;
    for (var i = 0; i < state.items.length; i++) {
      if ((state.items[i].uid || '') === uid) return state.items[i];
    }
    return null;
  }

  // 日付のデータを読むたびに PcAssignCar.load(date) を待つ（あれば）
  function callCarLoad_() {
    if (typeof window === 'undefined' || !window.PcAssignCar ||
        typeof window.PcAssignCar.load !== 'function') {
      return Promise.resolve();
    }
    try {
      return Promise.resolve(window.PcAssignCar.load(state.date)).catch(function() {});
    } catch (e) {
      return Promise.resolve();
    }
  }

  // 描画のたびに、各行の .pa-car へ PcAssignCar.renderRow を呼ぶ（あれば）
  function renderCarCells_() {
    if (typeof window === 'undefined' || !window.PcAssignCar ||
        typeof window.PcAssignCar.renderRow !== 'function' || !_root) {
      return;
    }
    var cells = _root.querySelectorAll('.pa-car');
    var ctx = { viewMode: state.viewMode, cleaners: state.cleaners, date: state.date };
    for (var i = 0; i < cells.length; i++) {
      var el   = cells[i];
      var uid  = el.getAttribute('data-uid') || '';
      var item = findItemByUid_(uid);
      try {
        window.PcAssignCar.renderRow(el, {
          uid:          uid,
          propertyName: item ? item.propertyName : '',
          date:         state.date,
          staff:        item ? resolveStaff_(item) : '',
          area:         item ? (item.area || '') : ''
        }, ctx);
      } catch (e) { /* 差し込み口の失敗は本画面に影響させない */ }
    }
  }

  // 担当が変わったことを PcAssignCar へ知らせる（あれば）
  function notifyCarStaffChange_(uid, newStaff) {
    if (typeof window === 'undefined' || !window.PcAssignCar ||
        typeof window.PcAssignCar.onStaffChange !== 'function' || !uid) {
      return;
    }
    try { window.PcAssignCar.onStaffChange(uid, newStaff); } catch (e) {}
  }

  // 一括保存（saveAssignments 成功）後に PcAssignCar.save(date) を待つ（あれば）
  function callCarSave_() {
    if (typeof window === 'undefined' || !window.PcAssignCar ||
        typeof window.PcAssignCar.save !== 'function') {
      return Promise.resolve();
    }
    try {
      return Promise.resolve(window.PcAssignCar.save(state.date)).catch(function() {});
    } catch (e) {
      return Promise.resolve();
    }
  }

  // 未保存（selections が保存済み staff と異なる）件数を数える
  function countUnsaved_() {
    var sels  = state.selections;
    var items = state.items;
    var n = 0;
    for (var pn in sels) {
      if (!Object.prototype.hasOwnProperty.call(sels, pn)) continue;
      var saved = '';
      for (var i = 0; i < items.length; i++) {
        if (items[i].propertyName === pn) { saved = items[i].staff || ''; break; }
      }
      if (sels[pn] !== saved) n++;
    }
    return n;
  }

  // 一括保存・変更を破棄ボタンの表示を更新する（両表示で共通）
  function updateSaveButtons_() {
    var n = countUnsaved_();
    var saveBtn = $('pa-save-btn');
    if (saveBtn) {
      saveBtn.textContent = n > 0 ? ('一括保存（' + n + '件変更）') : '一括保存';
    }
    var discardBtn = $('pa-discard-btn');
    if (discardBtn) discardBtn.disabled = n === 0;
  }

  // エリア別表示：エリア見出し＋各物件の担当プルダウン
  function renderAreaView() {
    var items     = state.items;
    var cleaners  = state.cleaners;
    var sels      = state.selections;
    var conflicts = state.conflictProps;
    var wrap      = $('pa-tbl-wrap');
    if (!wrap) return;

    if (!items.length) {
      wrap.innerHTML = '<div class="pa-area-empty">この日の清掃物件はありません</div>';
      updateSaveButtons_();
      return;
    }

    var groups = groupItemsByArea_(items, state.areas);
    var html = '<div class="pa-area-wrap">';

    for (var g = 0; g < groups.length; g++) {
      var grp = groups[g];
      html += '<div class="pa-area-grp">';
      html += '<div class="pa-area-hd">' + esc(grp.displayName) +
              '<span class="pa-area-cnt">' + grp.items.length + '件</span></div>';

      for (var i = 0; i < grp.items.length; i++) {
        var item    = grp.items[i];
        var pn      = item.propertyName;
        var current = Object.prototype.hasOwnProperty.call(sels, pn) ? sels[pn] : (item.staff || '');
        var isConflict = !!conflicts[pn];
        var isUnsaved  = Object.prototype.hasOwnProperty.call(sels, pn) && sels[pn] !== (item.staff || '');

        // 担当プルダウンの選択肢
        var opts = '<option value=""' + (current ? '' : ' selected') + '>（未割当）</option>';
        for (var ci = 0; ci < cleaners.length; ci++) {
          var cname = cleaners[ci];
          opts += '<option value="' + esc(cname) + '"' +
                  (current === cname ? ' selected' : '') + '>' + esc(cname) + '</option>';
        }

        var sdiTg = item.isSameDayIn ? '<span class="pa-sdi-tag">同日</span>' : '';
        var prev  = state.prevByProp[pn];
        var prevHint = prev ? '<span class="pa-prev-hint"> 前回: ' + esc(prev) + '</span>' : '';
        var sug          = state.suggestions[pn];
        var suggestStaff = (sug && sug.staff && !current) ? sug.staff : '';
        var sugHint = suggestStaff
          ? '<span class="pa-suggest-hint"> 提案: ' + esc(suggestStaff) +
            (sug.reason ? '（' + esc(sug.reason) + '）' : '') + '</span>'
          : '';
        var badge = isUnsaved ? '<span class="pa-unsaved-badge">未保存</span>' : '';

        var rowCls = 'pa-area-row' +
          (isConflict ? ' pa-conflict-row' : (isUnsaved ? ' pa-area-unsaved' : ''));
        var selCls = 'pa-area-sel' + (current ? '' : ' pa-sel-unassigned');

        html += '<div class="' + rowCls + '" data-uid="' + esc(item.uid || '') + '">';
        html += '<span class="pa-area-prop" title="' + esc(pn) + '">' + esc(pn) +
                sdiTg + prevHint + sugHint + '</span>';
        html += '<select class="' + selCls + '" data-prop="' + esc(pn) + '">' + opts + '</select>';
        html += badge;
        // 車・担当追加・送り順・リネン区切りの差し込み口（tab6 の PcAssignCar が描く）
        html += '<div class="pa-car" data-uid="' + esc(item.uid || '') + '"></div>';
        html += '</div>';
      }
      html += '</div>';
    }
    html += '</div>';

    wrap.innerHTML = html;
    updateSaveButtons_();
  }

  // エリア別表示の担当プルダウンが変わったとき
  function onAreaSelectChange(e) {
    var el = e.target;
    if (!el || !el.classList || !el.classList.contains('pa-area-sel')) return;
    var pn = el.getAttribute('data-prop');
    if (pn === null) return;
    var newStaff = el.value;

    // 保存済みの担当を引く
    var saved = '';
    for (var i = 0; i < state.items.length; i++) {
      if (state.items[i].propertyName === pn) { saved = state.items[i].staff || ''; break; }
    }
    if (newStaff === saved) delete state.selections[pn];   // 保存済みと同じ＝変更なし
    else                    state.selections[pn] = newStaff;
    delete state.conflictProps[pn];

    // 車連携へ担当変更を通知（行の data-uid から uid を得る）
    var row = el.closest ? el.closest('.pa-area-row') : null;
    var uid = row ? (row.getAttribute('data-uid') || '') : '';
    notifyCarStaffChange_(uid, newStaff);

    render();
  }

  function renderConflictBanner() {
    var banner = $('pa-conflict-banner');
    if (!banner) return;
    var conflictCnt = 0;
    for (var k in state.conflictProps) {
      if (Object.prototype.hasOwnProperty.call(state.conflictProps, k)) conflictCnt++;
    }
    if (conflictCnt) {
      banner.hidden = false;
      banner.textContent =
        '他の管理者が先に保存しました。競合した ' + conflictCnt +
        ' 件を橙色で表示しています。内容を確認し、再度「一括保存」してください。';
    } else {
      banner.hidden = true;
    }
  }

  // ── データ取得 ────────────────────────────────────────────────────────────────

  function loadData(preserveSelections) {
    if (!preserveSelections) {
      state.selections    = {};
      state.conflictProps = {};
    }
    // 新しいデータを読むので、自動提案のプレビューは破棄する
    clearSuggestionsUi_();

    $('pa-loading').hidden      = false;
    $('pa-tbl-wrap').innerHTML  = '';
    $('pa-err').hidden          = true;
    $('pa-save-info').hidden    = true;
    var saveBtn = $('pa-save-btn');
    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = '一括保存'; }

    var date = state.date;
    Promise.all([
      _callApi({ action: 'getScheduleRange', fromDate: date, toDate: date }),
      _callApi({ action: 'getCleanerList' }),
      // 前回の担当（prevStaff）用。失敗しても表に影響しないよう握りつぶす。
      _callApi({ action: 'getAdminSummary', date: date }).catch(function() { return { ok: false }; }),
      // エリア別表示の見出し順・表示名用。失敗してもエリアなしで描けるよう握りつぶす。
      _callApi({ action: 'getAreaSettings' }).catch(function() { return { ok: false }; })
    ]).then(function(results) {
      $('pa-loading').hidden = true;
      var sr = results[0];
      var cr = results[1];
      var gs = results[2];
      var as = results[3];

      if (!sr.ok) {
        $('pa-err').textContent = 'スケジュール取得エラー: ' + (sr.error || '不明');
        $('pa-err').hidden = false;
        return;
      }
      if (!cr.ok) {
        $('pa-err').textContent = '清掃員リスト取得エラー: ' + (cr.error || '不明');
        $('pa-err').hidden = false;
        return;
      }

      var dateData = (sr.byDate || {})[date] || { items: [], latestUpdatedAt: null };
      // allItems: cancelled を含む全件（saveAssignments の全行送信に使う）
      state.allItems = dateData.items || [];
      // items: 表示用（cancelled 除外）
      state.items = state.allItems.filter(function(i) { return !i.cancelled; });
      state.latestUpdatedAt = dateData.latestUpdatedAt || null;
      state.cleaners = (cr.cleaners || []).map(function(c) {
        return typeof c === 'object' ? (c.name || '') : String(c || '');
      }).filter(function(n) { return n; });
      // 前回の担当（getAdminSummary の prevStaff）。取得できなければ空。
      state.prevByProp = (gs && gs.ok) ? buildPrevStaffMap_(gs.rows || []) : {};
      // エリア設定（並び・表示名）。取得できなければ空＝全て「（エリアなし）」扱い。
      state.areas = (as && as.ok && Array.isArray(as.areas)) ? as.areas : [];

      // 競合後の再読込み: selections と items を照合して conflictProps を再計算
      if (preserveSelections) {
        var newConflicts = {};
        for (var pn in state.selections) {
          if (!Object.prototype.hasOwnProperty.call(state.selections, pn)) continue;
          var found = null;
          for (var ii = 0; ii < state.items.length; ii++) {
            if (state.items[ii].propertyName === pn) { found = state.items[ii]; break; }
          }
          var loadedStaff = found ? (found.staff || '') : '';
          if (state.selections[pn] !== loadedStaff) newConflicts[pn] = true;
        }
        state.conflictProps = newConflicts;
        renderConflictBanner();
      }

      var saveBtn2 = $('pa-save-btn');
      if (saveBtn2) saveBtn2.disabled = false;
      // 日付のデータを読んだら、車連携にも日付を読ませてから描画する
      return callCarLoad_().then(function() { render(); });
    }).catch(function(e) {
      $('pa-loading').hidden = true;
      $('pa-err').textContent = '通信エラー: ' + (e.message || '不明');
      $('pa-err').hidden = false;
    });
  }

  // ── 保存 ─────────────────────────────────────────────────────────────────────

  function save() {
    if (state.saving) return;
    state.saving = true;

    var saveBtn = $('pa-save-btn');
    if (saveBtn) saveBtn.disabled = true;
    $('pa-save-info').hidden = true;
    $('pa-err').hidden       = true;

    var rows            = buildAssignRows_(state.allItems, state.selections);
    var oldUpdatedAt    = state.latestUpdatedAt;
    var oldSelections   = JSON.parse(JSON.stringify(state.selections));

    _callApi({
      action:         'saveAssignments',
      date:           state.date,
      rows:           rows,
      knownUpdatedAt: oldUpdatedAt || ''
    }).then(function(r) {
      state.saving = false;
      var saveBtn2 = $('pa-save-btn');
      if (saveBtn2) saveBtn2.disabled = false;

      if (r.ok) {
        if (r.latestUpdatedAt) state.latestUpdatedAt = r.latestUpdatedAt;
        // 保存成功: selections をクリアして allItems の staff を更新
        state.selections    = {};
        state.conflictProps = {};
        for (var ri = 0; ri < rows.length; ri++) {
          for (var ii = 0; ii < state.allItems.length; ii++) {
            if (state.allItems[ii].propertyName === rows[ri].propertyName) {
              state.allItems[ii].staff = rows[ri].staff;
              break;
            }
          }
        }
        clearSuggestionsUi_();
        $('pa-save-info').hidden = false;
        renderConflictBanner();
        render();
        // 担当割りの保存が成功したら、車連携の保存も行う（あれば）
        callCarSave_().then(function() { renderCarCells_(); });
        return;
      }

      // エラー処理
      if (r.error === 'conflict') {
        // 未保存選択を保持したまま再読込み（競合プロパティを色で示す）
        state.selections = oldSelections;
        loadData(true);
      } else {
        $('pa-err').textContent = '保存エラー: ' + (r.error || '不明');
        $('pa-err').hidden = false;
      }
    }).catch(function(e) {
      state.saving = false;
      var saveBtn3 = $('pa-save-btn');
      if (saveBtn3) saveBtn3.disabled = false;
      $('pa-err').textContent = '通信エラー: ' + (e.message || '不明');
      $('pa-err').hidden = false;
    });
  }

  // ── 自動提案 ─────────────────────────────────────────────────────────────────

  // プレビュー（提案）を消して、提案関連のボタン・案内を隠す
  function clearSuggestionsUi_() {
    state.suggestions = {};
    var info = $('pa-suggest-info');       if (info) info.hidden = true;
    var ab   = $('pa-apply-suggest-btn');  if (ab)   ab.hidden   = true;
    var cb   = $('pa-clear-suggest-btn');  if (cb)   cb.hidden   = true;
  }

  // 「自動提案」: getAutoAssignSuggestion を呼び、空欄の行にプレビューを表示する（保存はしない）
  function loadSuggestions() {
    if (!state.items.length) return;
    var btn = $('pa-suggest-btn'); if (btn) btn.disabled = true;
    $('pa-err').hidden = true;
    _callApi({ action: 'getAutoAssignSuggestion', date: state.date }).then(function(r) {
      if (btn) btn.disabled = false;
      if (!r || !r.ok) {
        $('pa-err').textContent = '自動提案エラー: ' + ((r && (r.reason || r.error)) || '不明');
        $('pa-err').hidden = false;
        return;
      }
      state.suggestions = buildSuggestionMap_(r.suggestions || []);
      var cnt = 0;
      for (var k in state.suggestions) {
        if (Object.prototype.hasOwnProperty.call(state.suggestions, k) && state.suggestions[k].staff) cnt++;
      }
      var info = $('pa-suggest-info');
      if (info) {
        info.hidden = false;
        info.textContent = cnt > 0
          ? ('空欄 ' + cnt + ' 件に提案を表示しました。確認して「提案を反映」を押すと入力欄に入ります（保存は「一括保存」）。')
          : '提案できる空欄はありませんでした。';
      }
      var ab = $('pa-apply-suggest-btn'); if (ab) ab.hidden = (cnt === 0);
      var cb = $('pa-clear-suggest-btn'); if (cb) cb.hidden = false;
      render();
    }).catch(function(e) {
      if (btn) btn.disabled = false;
      $('pa-err').textContent = '通信エラー: ' + (e.message || '不明');
      $('pa-err').hidden = false;
    });
  }

  // 「提案を反映」: 空欄の行だけ提案を selections に入れる（自動保存はしない）
  function applySuggestions() {
    state.selections = applySuggestionsToSelections_(state.selections, state.suggestions, state.items);
    clearSuggestionsUi_();
    render();   // 反映ぶんの丸が点灯し、「一括保存」で保存できる
  }

  // 「提案を破棄」: プレビューを消す
  function clearSuggestions() {
    clearSuggestionsUi_();
    render();
  }

  // ── セルクリック ──────────────────────────────────────────────────────────────

  function onCellClick(e) {
    var el = e.target.closest('[data-prop]');
    if (!el) return;
    var pn    = el.getAttribute('data-prop');
    var staff = el.getAttribute('data-staff');
    if (pn === null || staff === null) return;

    // 現在の選択済みと同じ丸を再クリックした場合は保存済みの担当に戻す
    var current = Object.prototype.hasOwnProperty.call(state.selections, pn)
      ? state.selections[pn] : null;
    if (current !== null && current === staff) {
      // selections から削除して保存済み状態に戻す
      delete state.selections[pn];
    } else {
      state.selections[pn] = staff;
    }
    delete state.conflictProps[pn];

    // 車連携へ担当変更を通知（pn から uid・解決後の担当を得る）
    var item = null;
    for (var i = 0; i < state.items.length; i++) {
      if (state.items[i].propertyName === pn) { item = state.items[i]; break; }
    }
    var resolved = Object.prototype.hasOwnProperty.call(state.selections, pn)
      ? state.selections[pn] : (item ? (item.staff || '') : '');
    notifyCarStaffChange_(item ? (item.uid || '') : '', resolved);

    render();
  }

  // ── mount ─────────────────────────────────────────────────────────────────────

  function mount(container, callApi) {
    _callApi = callApi;
    _root    = container;

    // スタイル注入（1回だけ）
    if (!document.getElementById('pa-style')) {
      var styleEl = document.createElement('style');
      styleEl.id  = 'pa-style';
      styleEl.textContent = CSS;
      document.head.appendChild(styleEl);
    }

    var tomorrow = tomorrowJst();
    state.date        = tomorrow;
    state.viewMode    = 'area';   // 既定はエリア別
    state.areas       = [];
    state.allItems    = [];
    state.items       = [];
    state.cleaners    = [];
    state.selections  = {};
    state.conflictProps = {};
    state.saving      = false;

    container.innerHTML = [
      '<div class="pa-wrap">',
      '  <div class="pa-toolbar">',
      '    <span class="pa-viewtoggle">',
      '      <label><input type="radio" name="pa-view" value="area" checked>エリア別</label>',
      '      <label><input type="radio" name="pa-view" value="table">表形式</label>',
      '    </span>',
      '    <label>日付</label>',
      '    <input type="date" id="pa-date" value="' + esc(tomorrow) + '">',
      '    <button class="pa-btn" id="pa-reload-btn">更新</button>',
      '    <button class="pa-btn pa-btn-suggest" id="pa-suggest-btn">自動提案</button>',
      '    <button class="pa-btn pa-btn-primary" id="pa-apply-suggest-btn" hidden>提案を反映</button>',
      '    <button class="pa-btn pa-btn-discard" id="pa-clear-suggest-btn" hidden>提案を破棄</button>',
      '    <button class="pa-btn pa-btn-primary" id="pa-save-btn" disabled>一括保存</button>',
      '    <button class="pa-btn pa-btn-discard" id="pa-discard-btn" disabled>変更を破棄</button>',
      '  </div>',
      '  <div id="pa-conflict-banner" class="pa-warn" hidden></div>',
      '  <div id="pa-suggest-info" class="pa-info" hidden></div>',
      '  <div id="pa-save-info" class="pa-info" hidden>',
      '    保存しました。反映まで最大5分かかります。',
      '  </div>',
      '  <div id="pa-err" class="pa-err" hidden></div>',
      '  <div id="pa-loading" class="pa-loading">読み込み中...</div>',
      '  <div id="pa-tbl-wrap"></div>',
      '</div>'
    ].join('\n');

    $('pa-date').addEventListener('change', function() {
      state.date = this.value;
      state.selections    = {};
      state.conflictProps = {};
      $('pa-save-info').hidden = true;
      loadData(false);
    });
    $('pa-reload-btn').addEventListener('click', function() {
      state.selections    = {};
      state.conflictProps = {};
      $('pa-save-info').hidden = true;
      loadData(false);
    });
    $('pa-save-btn').addEventListener('click', save);
    $('pa-discard-btn').addEventListener('click', function() {
      state.selections    = {};
      state.conflictProps = {};
      clearSuggestionsUi_();
      render();
    });
    $('pa-suggest-btn').addEventListener('click', loadSuggestions);
    $('pa-apply-suggest-btn').addEventListener('click', applySuggestions);
    $('pa-clear-suggest-btn').addEventListener('click', clearSuggestions);
    container.addEventListener('click', onCellClick);          // 表形式の丸クリック
    container.addEventListener('change', onAreaSelectChange);  // エリア別のプルダウン

    // 表示切替トグル（エリア別 / 表形式）。切替は描画だけで selections は保持する。
    var viewRadios = container.querySelectorAll('input[name="pa-view"]');
    for (var vi = 0; vi < viewRadios.length; vi++) {
      viewRadios[vi].addEventListener('change', function() {
        if (this.checked) { state.viewMode = this.value; render(); }
      });
    }

    loadData(false);
  }

  // ── グローバルエクスポート ────────────────────────────────────────────────────
  global.PcAssign = {
    mount:                         mount,
    buildAssignRows_:              buildAssignRows_,
    buildSuggestionMap_:           buildSuggestionMap_,
    applySuggestionsToSelections_: applySuggestionsToSelections_,
    buildPrevStaffMap_:            buildPrevStaffMap_,
    groupItemsByArea_:             groupItemsByArea_
  };

})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : {}));
