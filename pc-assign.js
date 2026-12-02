/**
 * PC 管理画面 — 翌日アサイン決めタブ
 * window.PcAssign.mount(container, callApi) で使う。
 * pc-admin.html が「アサイン」タブとして読み込む（pc-master.js と同じ構成）。
 *
 * callApi(body): Promise<object>  ← pc-admin.html の callApi と同じシグネチャ
 *
 * レイアウト（feat/assign-compact-ui）：
 *   - エリア別・表形式のどちらも「1物件＝1行（約30px）」の 1 枚の表で描く。
 *     エリア別はエリアごとの見出し行で区切るだけ（清掃員の列の並びは両方同じ）。
 *   - 見出し行（上）・物件名の列（左）・車/順番の列（右）は position:sticky で常に見える。
 *     真ん中の清掃員の列だけが横スクロールする。
 *   - 一覧の枠（.pa-tbl-wrap）は画面の下端まで高さを使い、ここがスクロール親になる
 *     （pc-admin.html の .main-content が overflow:auto なので、枠の高さを実測で固定して
 *      スクロールを枠の内側に閉じ込め、sticky を効かせる）。
 */
(function(global) {
  'use strict';

  // ── テスト可能な純粋関数 ──────────────────────────────────────────────────────

  /**
   * buildAssignRows_: getScheduleRange の items と未保存選択から saveAssignments 用の行配列を作る。
   * saveAssignments はその日の全行を丸ごと置き換えるため、変更なしの物件も全件から生成して返す。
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

  /** buildSuggestionMap_: getAutoAssignSuggestion の suggestions を { [pn]: {staff, reason} } に。 */
  function buildSuggestionMap_(suggestions) {
    var map = {};
    (suggestions || []).forEach(function(s) {
      if (s && s.propertyName) {
        map[s.propertyName] = { staff: s.suggestedStaff || '', reason: s.reason || '' };
      }
    });
    return map;
  }

  /** applySuggestionsToSelections_: 提案を「空欄の行だけ」に反映した新しい selections を返す。 */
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

  /** buildPrevStaffMap_: getAdminSummary の rows から「前回の担当」を物件ごとに引く。 */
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
   * エリア未設定の物件は「（エリアなし）」として末尾にまとめる。items 内の順は保持（安定）。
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

    var groups = {};
    var keys   = [];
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

  // ── 物件名の短縮（pc-admin.html の shortName と同期。tests/test-short-name.js と同じ）──

  function isAddressContent_(c) {
    c = (c || '').trim();
    if (c.indexOf(',') >= 0) return true;
    if (/\d+-\d+/.test(c) || /\d+ー\d+/.test(c)) return true;
    return false;
  }

  function findUniqueSuffix_(base, content) {
    var baseWords    = base.split(/\s+/).filter(Boolean);
    var contentWords = content.split(/\s+/).filter(Boolean);
    var maxMatch = 0;
    for (var len = Math.min(contentWords.length - 1, baseWords.length); len > 0; len--) {
      var cp = contentWords.slice(0, len).join(' ');
      var bs = baseWords.slice(-len).join(' ');
      if (cp.toLowerCase() === bs.toLowerCase()) { maxMatch = len; break; }
    }
    return contentWords.slice(maxMatch).join(' ');
  }

  function shortName_(raw) {
    var s = (raw || '').trim();
    if (s.indexOf('(') < 0) return s;

    s = s.replace(/[（(]([^）)]*)[）)]/g, function(match, content) {
      return isAddressContent_(content) ? '' : match;
    });
    s = s.replace(/\s+/g, ' ').trim();

    var firstBracket = s.search(/[（(]/);
    if (firstBracket < 0) return s;

    var base = s.slice(0, firstBracket).trim();
    var rest = s.slice(firstBracket);

    var bracketRe = /[（(]([^）)]*)[）)]/g;
    var m;
    var result = base;
    while ((m = bracketRe.exec(rest)) !== null) {
      var content = m[1];
      var pipeIdx = content.indexOf(' | ');
      if (pipeIdx >= 0) content = content.slice(0, pipeIdx);
      content = content.trim();
      var slashIdx = content.indexOf(' / ');
      if (slashIdx >= 0) {
        var left  = content.slice(0, slashIdx).trim();
        var right = content.slice(slashIdx + 3).trim();
        if (left === right) content = left;
      }
      if (!content) continue;
      var suffix = findUniqueSuffix_(result, content);
      if (suffix) result = result + ' ' + suffix;
    }
    return result.replace(/\s+/g, ' ').trim();
  }

  // ── Node.js テスト用エクスポート ─────────────────────────────────────────────
  if (typeof module !== 'undefined') {
    module.exports = {
      buildAssignRows_:              buildAssignRows_,
      buildSuggestionMap_:           buildSuggestionMap_,
      applySuggestionsToSelections_: applySuggestionsToSelections_,
      buildPrevStaffMap_:            buildPrevStaffMap_,
      groupItemsByArea_:             groupItemsByArea_,
      shortName_:                    shortName_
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

  // ── サイズ感（1物件＝1行 約30px、清掃員の列 56px、固定2列は常に表示）──────────────
  var ROW_H     = 21;    // 行の高さ(px)。1440×900 で物件が30行以上見えることを狙う
  var PROP_W    = 220;   // 物件名の列（左・固定）
  var UNASSN_W  = 46;    // 未割当の列
  var CLEANER_W = 56;    // 清掃員の列
  var CAR_W     = 168;   // 車・順番の列（右・固定）

  // ── CSS ─────────────────────────────────────────────────────────────────────

  var CSS = [
    '.pa-wrap { font-size: 13px; display: flex; flex-direction: column; }',

    '.pa-toolbar {',
    '  display: flex; gap: 0.4rem; margin-bottom: 0.4rem;',
    '  flex-wrap: wrap; align-items: center; flex: 0 0 auto; }',
    '.pa-toolbar label { font-size: 0.8rem; color: #888; white-space: nowrap; }',
    '.pa-toolbar input[type=date] {',
    '  padding: 0.3rem 0.45rem; border: 1px solid #e0e0e0; border-radius: 6px;',
    '  font-size: 0.85rem; font-family: inherit; }',

    '.pa-btn {',
    '  padding: 0.35rem 0.8rem; border: 1px solid #00a84f; border-radius: 6px;',
    '  background: #fff; color: #00a84f; cursor: pointer;',
    '  font-size: 0.82rem; font-family: inherit; font-weight: bold; }',
    '.pa-btn:disabled { opacity: 0.4; cursor: not-allowed; }',
    '.pa-btn-primary { background: #00a84f; color: #fff; border-color: #00a84f; }',
    '.pa-btn-primary:hover:not(:disabled) { background: #008a3f; }',
    '.pa-btn-discard { color: #c00; border-color: #c00; }',
    '.pa-btn-discard:hover:not(:disabled) { background: #fff0f0; }',
    '.pa-btn-suggest { border-color: #00897b; color: #00897b; }',
    '.pa-btn-suggest:hover:not(:disabled) { background: #e0f2f1; }',

    '.pa-err { color: #c00; font-size: 0.85rem; padding: 0.3rem 0; flex: 0 0 auto; }',
    '.pa-loading { color: #888; padding: 1.2rem 0; text-align: center; }',
    '.pa-info {',
    '  font-size: 0.8rem; background: #e8f5e9; border: 1px solid #a5d6a7;',
    '  border-radius: 6px; padding: 0.35rem 0.6rem; margin-bottom: 0.4rem; color: #2e7d32; flex: 0 0 auto; }',
    '.pa-warn {',
    '  font-size: 0.8rem; background: #fff3cd; border: 1px solid #ffc107;',
    '  border-radius: 6px; padding: 0.35rem 0.6rem; margin-bottom: 0.4rem; color: #856404; flex: 0 0 auto; }',

    /* 一覧の枠：ここがスクロール親（高さは JS で画面下端まで広げる） */
    '.pa-tbl-wrap {',
    '  overflow: auto; border: 1px solid #e0e0e0; border-radius: 8px;',
    '  background: #fff; flex: 1 1 auto; min-height: 160px; }',

    '.pa-tbl {',
    '  border-collapse: separate; border-spacing: 0; table-layout: fixed;',
    '  width: max-content; background: #fff; font-size: 0.75rem; }',

    /* セル共通：高さ約30px・1行・はみ出しは省略 */
    '.pa-tbl th, .pa-tbl td {',
    '  box-sizing: border-box; height: ' + ROW_H + 'px; padding: 1px 5px;',
    '  border-bottom: 1px solid #eee; border-right: 1px solid #f1f1f1;',
    '  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;',
    '  vertical-align: middle; }',

    /* 見出し行（上）を固定 */
    '.pa-tbl thead th {',
    '  position: sticky; top: 0; z-index: 2;',
    '  background: #f1f5f9; color: #667; font-size: 0.72rem; text-align: center; }',

    /* 清掃員・未割当の列（真ん中・横スクロールする） */
    '.pa-cl-col  { width: ' + CLEANER_W + 'px; min-width: ' + CLEANER_W + 'px; max-width: ' + CLEANER_W + 'px; }',
    '.pa-un-col  { width: ' + UNASSN_W + 'px;  min-width: ' + UNASSN_W + 'px;  max-width: ' + UNASSN_W + 'px; }',
    '.pa-cl-name { display: inline; overflow: hidden; text-overflow: ellipsis; }',
    '.pa-cnt { font-size: 0.64rem; color: #99a; margin-left: 0.15rem; }',

    /* 物件名の列（左・固定） */
    '.pa-prop-col, .pa-prop-cell {',
    '  position: sticky; left: 0; z-index: 3; background: #fff;',
    '  width: ' + PROP_W + 'px; min-width: ' + PROP_W + 'px; max-width: ' + PROP_W + 'px;',
    '  text-align: left; }',
    '.pa-tbl thead th.pa-prop-col { z-index: 5; background: #e9eef5; }',

    /* 車・順番の列（右・固定） */
    '.pa-car-col, .pa-car-cell {',
    '  position: sticky; right: 0; z-index: 3; background: #fff;',
    '  width: ' + CAR_W + 'px; min-width: ' + CAR_W + 'px; max-width: ' + CAR_W + 'px;',
    '  border-left: 1px solid #e0e0e0; }',
    '.pa-tbl thead th.pa-car-col { z-index: 5; background: #e9eef5; }',

    /* エリア見出し行（区切り）。上は見出し行の下に、左端に固定 */
    '.pa-grp-cell {',
    '  position: sticky; left: 0; top: var(--pa-hdr-h, ' + ROW_H + 'px); z-index: 4;',
    '  background: #eef3f8; color: #37506b; font-weight: bold; text-align: left;',
    '  font-size: 0.78rem; }',
    '.pa-grp-cell .pa-area-cnt { color: #8aa0b6; font-weight: normal; font-size: 0.72rem; margin-left: 0.4rem; }',

    /* 物件名セルの中身（名前＝省略、印＝右に小さく） */
    '.pa-prop-inner { display: flex; align-items: center; gap: 0.25rem; }',
    '.pa-prop-name { flex: 1 1 auto; overflow: hidden; text-overflow: ellipsis; }',
    '.pa-prop-marks { flex: 0 0 auto; display: inline-flex; align-items: center; gap: 0.2rem; }',
    '.pa-m-sdi { color: #1565c0; font-size: 0.64rem; background: #e3f2fd; border-radius: 3px; padding: 0 0.2rem; }',
    '.pa-m-prev { color: #aaa; font-size: 0.66rem; max-width: 56px; overflow: hidden; text-overflow: ellipsis; }',
    '.pa-m-sug { color: #00897b; font-size: 0.7rem; cursor: help; }',
    '.pa-unsaved-badge { color: #e65100; font-size: 0.64rem; background: #fff3e0; border: 1px solid #ffcc80; border-radius: 3px; padding: 0 0.2rem; }',

    /* 清掃員セル（ラジオ） */
    '.pa-cell { text-align: center; cursor: pointer; user-select: none; }',
    '.pa-dot {',
    '  display: inline-block; width: 12px; height: 12px; border-radius: 50%;',
    '  border: 2px solid #ccc; background: transparent; vertical-align: middle; }',
    '.pa-dot.selected { background: #00a84f; border-color: #00a84f; }',
    '.pa-dot.conflict { background: #ff6d00; border-color: #ff6d00; }',
    '.pa-dot.suggested { background: #b2dfdb; border-color: #00897b; border-style: dashed; }',

    /* 行の状態（固定セルにも背景を効かせる） */
    '.pa-tbl tbody tr:hover td { background: #fafbfc; }',
    '.pa-row-unsaved td { background: #fff8ef; }',
    '.pa-row-conflict td { background: #fff8e1; }',

    '.pa-area-empty { color: #888; padding: 1.5rem 0; text-align: center; }',

    /* ── 表示切替トグル ── */
    '.pa-viewtoggle { display: inline-flex; gap: 0.6rem; align-items: center; margin-left: 0.25rem; }',
    '.pa-viewtoggle label { display: inline-flex; align-items: center; gap: 0.25rem; cursor: pointer; color: #555; font-size: 0.8rem; white-space: nowrap; }',
    '.pa-viewtoggle input { margin: 0; cursor: pointer; }',

    /* 車連携の差し込み口（PcAssignCar が描く。はみ出しは省略） */
    '.pa-car { display: flex; align-items: center; gap: 0.2rem; overflow: hidden; }'
  ].join('\n');

  // ── 状態 ────────────────────────────────────────────────────────────────────

  var state = {
    date:            null,
    viewMode:        'area', // 'area'（エリア別・既定）/ 'table'（表形式）
    areas:           [],
    allItems:        [],
    items:           [],
    cleaners:        [],
    latestUpdatedAt: null,
    selections:      {},
    conflictProps:   {},
    suggestions:     {},
    prevByProp:      {},
    saving:          false
  };

  var _callApi = null;
  var _root    = null;
  var _resizeBound = false;

  function $(id) { return _root.querySelector('#' + id); }

  // 保存済み or 未保存選択を解決した現在の担当を返す
  function resolveStaff_(item) {
    var pn = item.propertyName;
    return Object.prototype.hasOwnProperty.call(state.selections, pn)
      ? state.selections[pn] : (item.staff || '');
  }

  function savedStaffForProp_(pn) {
    for (var i = 0; i < state.items.length; i++) {
      if (state.items[i].propertyName === pn) return state.items[i].staff || '';
    }
    return '';
  }

  // ── レンダリング（エリア別・表形式 共通の 1 枚の表）────────────────────────────

  // 清掃員ごとの件数（選択を反映）。未割当件数も返す。
  function computeCounts_() {
    var counts = {};
    var unassigned = 0;
    state.cleaners.forEach(function(c) { counts[c] = 0; });
    for (var i = 0; i < state.items.length; i++) {
      var s = resolveStaff_(state.items[i]);
      if (!s) { unassigned++; continue; }
      if (Object.prototype.hasOwnProperty.call(counts, s)) counts[s]++;
    }
    return { counts: counts, unassigned: unassigned };
  }

  // 1 物件ぶんの行 HTML
  function rowHtml_(item) {
    var pn       = item.propertyName;
    var current  = resolveStaff_(item);
    var isConf   = !!state.conflictProps[pn];
    var isUnsvd  = Object.prototype.hasOwnProperty.call(state.selections, pn) &&
                   state.selections[pn] !== (item.staff || '');
    var sug      = state.suggestions[pn];
    var sugStaff = (sug && sug.staff && !current) ? sug.staff : '';
    var prev     = state.prevByProp[pn] || '';

    // 物件名セル（左・固定）：短縮名＋印。全文・前回・提案理由は title に。
    var titleParts = [pn];
    if (prev)     titleParts.push('前回: ' + prev);
    if (sugStaff) titleParts.push('提案: ' + sugStaff + (sug.reason ? '（' + sug.reason + '）' : ''));
    var cellTitle = titleParts.join(' / ');

    var marks = '';
    if (item.isSameDayIn) marks += '<span class="pa-m-sdi">同</span>';
    if (prev)     marks += '<span class="pa-m-prev">前:' + esc(prev) + '</span>';
    if (sugStaff) marks += '<span class="pa-m-sug" title="提案: ' + esc(sugStaff) +
                           (sug.reason ? '（' + esc(sug.reason) + '）' : '') + '">💡</span>';
    if (isUnsvd)  marks += '<span class="pa-unsaved-badge">未</span>';

    var rowCls = isConf ? 'pa-row-conflict' : (isUnsvd ? 'pa-row-unsaved' : '');
    var h = '<tr' + (rowCls ? ' class="' + rowCls + '"' : '') + ' data-uid="' + esc(item.uid || '') + '">';

    h += '<td class="pa-prop-cell" title="' + esc(cellTitle) + '">' +
         '<div class="pa-prop-inner"><span class="pa-prop-name">' + esc(shortName_(pn)) + '</span>' +
         '<span class="pa-prop-marks">' + marks + '</span></div></td>';

    // 未割当の列
    var uDot = !current ? (isConf ? 'pa-dot conflict' : 'pa-dot selected') : 'pa-dot';
    h += '<td class="pa-un-col pa-cell" data-prop="' + esc(pn) + '" data-staff="">' +
         '<span class="' + uDot + '"></span></td>';

    // 清掃員の列
    for (var ci = 0; ci < state.cleaners.length; ci++) {
      var cname = state.cleaners[ci];
      var dot = current === cname
        ? (isConf ? 'pa-dot conflict' : 'pa-dot selected')
        : (sugStaff === cname ? 'pa-dot suggested' : 'pa-dot');
      h += '<td class="pa-cl-col pa-cell" data-prop="' + esc(pn) + '" data-staff="' + esc(cname) + '">' +
           '<span class="' + dot + '"></span></td>';
    }

    // 車・順番（右・固定）＝ PcAssignCar の差し込み口
    h += '<td class="pa-car-cell"><div class="pa-car" data-uid="' + esc(item.uid || '') + '"></div></td>';

    h += '</tr>';
    return h;
  }

  function render() {
    var wrap = $('pa-tbl-wrap');
    if (!wrap) return;

    if (!state.items.length) {
      wrap.innerHTML = '<div class="pa-area-empty">この日の清掃物件はありません</div>';
      updateSaveButtons_();
      return;
    }

    var cc = computeCounts_();
    var ncols = 1 /*prop*/ + 1 /*unassigned*/ + state.cleaners.length + 1 /*car*/;

    // 見出し行
    var hd = '<tr>';
    hd += '<th class="pa-prop-col">物件 ' + state.items.length + '</th>';
    hd += '<th class="pa-un-col" title="未割当">未<span class="pa-cnt">' + cc.unassigned + '</span></th>';
    for (var ci = 0; ci < state.cleaners.length; ci++) {
      var cn = state.cleaners[ci];
      hd += '<th class="pa-cl-col" title="' + esc(cn) + '">' +
            '<span class="pa-cl-name">' + esc(cn) + '</span>' +
            '<span class="pa-cnt">' + (cc.counts[cn] || 0) + '</span></th>';
    }
    hd += '<th class="pa-car-col">車・順番</th>';
    hd += '</tr>';

    // 本体
    var body = '';
    if (state.viewMode === 'table') {
      for (var i = 0; i < state.items.length; i++) body += rowHtml_(state.items[i]);
    } else {
      var groups = groupItemsByArea_(state.items, state.areas);
      for (var g = 0; g < groups.length; g++) {
        var grp = groups[g];
        body += '<tr class="pa-grp-row"><td class="pa-grp-cell" colspan="' + ncols + '">' +
                esc(grp.displayName) + '<span class="pa-area-cnt">' + grp.items.length + '件</span></td></tr>';
        for (var j = 0; j < grp.items.length; j++) body += rowHtml_(grp.items[j]);
      }
    }

    wrap.innerHTML = '<table class="pa-tbl"><thead>' + hd + '</thead><tbody>' + body + '</tbody></table>';

    adjustLayout_();
    updateSaveButtons_();
    renderCarCells_();
  }

  // 一覧の枠を画面下端まで広げ（＝ここをスクロール親にして sticky を効かせる）、
  // 見出し行の高さを計ってエリア見出しの top に渡す。
  function adjustLayout_() {
    var wrap = $('pa-tbl-wrap');
    if (!wrap) return;
    var rect = wrap.getBoundingClientRect();
    var h = (window.innerHeight || 900) - rect.top - 6;
    if (h < 160) h = 160;
    wrap.style.height = h + 'px';
    var thead = wrap.querySelector('thead');
    if (thead) wrap.style.setProperty('--pa-hdr-h', thead.offsetHeight + 'px');
  }

  // ── 車連携の差し込み口（tab6 の window.PcAssignCar）─────────────────────────────

  function findItemByUid_(uid) {
    if (!uid) return null;
    for (var i = 0; i < state.items.length; i++) {
      if ((state.items[i].uid || '') === uid) return state.items[i];
    }
    return null;
  }

  function callCarLoad_() {
    if (typeof window === 'undefined' || !window.PcAssignCar ||
        typeof window.PcAssignCar.load !== 'function') return Promise.resolve();
    try { return Promise.resolve(window.PcAssignCar.load(state.date)).catch(function() {}); }
    catch (e) { return Promise.resolve(); }
  }

  // 車列の「代表（担当）」を変えたとき PcAssignCar から呼ばれる（担当割りにも反映）
  function onLeadFromCar_(uid, propertyName, newStaff) {
    var pn = propertyName;
    if (!pn) { var it = findItemByUid_(uid); pn = it ? it.propertyName : ''; }
    if (!pn) return;
    if (newStaff === savedStaffForProp_(pn)) delete state.selections[pn];
    else                                     state.selections[pn] = newStaff;
    delete state.conflictProps[pn];
    render();
  }

  function renderCarCells_() {
    if (typeof window === 'undefined' || !window.PcAssignCar ||
        typeof window.PcAssignCar.renderRow !== 'function' || !_root) return;
    var cells = _root.querySelectorAll('.pa-car');
    var ctx = {
      viewMode: state.viewMode,
      cleaners: state.cleaners,
      date:     state.date,
      onLeadChange: onLeadFromCar_   // 車列の代表(担当)変更を担当割りへ反映する
    };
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

  function notifyCarStaffChange_(uid, newStaff) {
    if (typeof window === 'undefined' || !window.PcAssignCar ||
        typeof window.PcAssignCar.onStaffChange !== 'function' || !uid) return;
    try { window.PcAssignCar.onStaffChange(uid, newStaff); } catch (e) {}
  }

  function callCarSave_() {
    if (typeof window === 'undefined' || !window.PcAssignCar ||
        typeof window.PcAssignCar.save !== 'function') return Promise.resolve();
    try { return Promise.resolve(window.PcAssignCar.save(state.date)).catch(function() {}); }
    catch (e) { return Promise.resolve(); }
  }

  // ── 保存ボタン表示・競合バナー ────────────────────────────────────────────────

  function countUnsaved_() {
    var n = 0;
    for (var pn in state.selections) {
      if (!Object.prototype.hasOwnProperty.call(state.selections, pn)) continue;
      if (state.selections[pn] !== savedStaffForProp_(pn)) n++;
    }
    return n;
  }

  function updateSaveButtons_() {
    var n = countUnsaved_();
    var saveBtn = $('pa-save-btn');
    if (saveBtn) saveBtn.textContent = n > 0 ? ('一括保存（' + n + '件変更）') : '一括保存';
    var discardBtn = $('pa-discard-btn');
    if (discardBtn) discardBtn.disabled = n === 0;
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

  // ── セルクリック（清掃員・未割当のラジオ）────────────────────────────────────

  function onCellClick(e) {
    var el = e.target.closest ? e.target.closest('td.pa-cell') : null;
    if (!el) return;
    var pn    = el.getAttribute('data-prop');
    var staff = el.getAttribute('data-staff');
    if (pn === null || staff === null) return;

    var current = Object.prototype.hasOwnProperty.call(state.selections, pn)
      ? state.selections[pn] : null;
    if (current !== null && current === staff) delete state.selections[pn];
    else                                       state.selections[pn] = staff;
    delete state.conflictProps[pn];

    var item = null;
    for (var i = 0; i < state.items.length; i++) {
      if (state.items[i].propertyName === pn) { item = state.items[i]; break; }
    }
    var resolved = Object.prototype.hasOwnProperty.call(state.selections, pn)
      ? state.selections[pn] : (item ? (item.staff || '') : '');
    notifyCarStaffChange_(item ? (item.uid || '') : '', resolved);

    render();
  }

  // ── データ取得 ────────────────────────────────────────────────────────────────

  function loadData(preserveSelections) {
    if (!preserveSelections) {
      state.selections    = {};
      state.conflictProps = {};
    }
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
      _callApi({ action: 'getAdminSummary', date: date }).catch(function() { return { ok: false }; }),
      _callApi({ action: 'getAreaSettings' }).catch(function() { return { ok: false }; })
    ]).then(function(results) {
      $('pa-loading').hidden = true;
      var sr = results[0], cr = results[1], gs = results[2], as = results[3];

      if (!sr.ok) {
        $('pa-err').textContent = 'スケジュール取得エラー: ' + (sr.error || '不明');
        $('pa-err').hidden = false; return;
      }
      if (!cr.ok) {
        $('pa-err').textContent = '清掃員リスト取得エラー: ' + (cr.error || '不明');
        $('pa-err').hidden = false; return;
      }

      var dateData = (sr.byDate || {})[date] || { items: [], latestUpdatedAt: null };
      state.allItems = dateData.items || [];
      state.items = state.allItems.filter(function(i) { return !i.cancelled; });
      state.latestUpdatedAt = dateData.latestUpdatedAt || null;
      state.cleaners = (cr.cleaners || []).map(function(c) {
        return typeof c === 'object' ? (c.name || '') : String(c || '');
      }).filter(function(n) { return n; });
      state.prevByProp = (gs && gs.ok) ? buildPrevStaffMap_(gs.rows || []) : {};
      state.areas = (as && as.ok && Array.isArray(as.areas)) ? as.areas : [];

      if (preserveSelections) {
        var newConflicts = {};
        for (var pn in state.selections) {
          if (!Object.prototype.hasOwnProperty.call(state.selections, pn)) continue;
          if (state.selections[pn] !== savedStaffForProp_(pn)) newConflicts[pn] = true;
        }
        state.conflictProps = newConflicts;
        renderConflictBanner();
      }

      var saveBtn2 = $('pa-save-btn');
      if (saveBtn2) saveBtn2.disabled = false;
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

    var rows          = buildAssignRows_(state.allItems, state.selections);
    var oldUpdatedAt  = state.latestUpdatedAt;
    var oldSelections = JSON.parse(JSON.stringify(state.selections));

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
        state.selections    = {};
        state.conflictProps = {};
        for (var ri = 0; ri < rows.length; ri++) {
          for (var ii = 0; ii < state.allItems.length; ii++) {
            if (state.allItems[ii].propertyName === rows[ri].propertyName) {
              state.allItems[ii].staff = rows[ri].staff; break;
            }
          }
        }
        clearSuggestionsUi_();
        $('pa-save-info').hidden = false;
        renderConflictBanner();
        render();
        callCarSave_().then(function() { renderCarCells_(); });
        return;
      }

      if (r.error === 'conflict') {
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

  function clearSuggestionsUi_() {
    state.suggestions = {};
    var info = $('pa-suggest-info');       if (info) info.hidden = true;
    var ab   = $('pa-apply-suggest-btn');  if (ab)   ab.hidden   = true;
    var cb   = $('pa-clear-suggest-btn');  if (cb)   cb.hidden   = true;
  }

  function loadSuggestions() {
    if (!state.items.length) return;
    var btn = $('pa-suggest-btn'); if (btn) btn.disabled = true;
    $('pa-err').hidden = true;
    _callApi({ action: 'getAutoAssignSuggestion', date: state.date }).then(function(r) {
      if (btn) btn.disabled = false;
      if (!r || !r.ok) {
        $('pa-err').textContent = '自動提案エラー: ' + ((r && (r.reason || r.error)) || '不明');
        $('pa-err').hidden = false; return;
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

  function applySuggestions() {
    state.selections = applySuggestionsToSelections_(state.selections, state.suggestions, state.items);
    clearSuggestionsUi_();
    render();
  }

  function clearSuggestions() {
    clearSuggestionsUi_();
    render();
  }

  // ── mount ─────────────────────────────────────────────────────────────────────

  function mount(container, callApi) {
    _callApi = callApi;
    _root    = container;

    if (!document.getElementById('pa-style')) {
      var styleEl = document.createElement('style');
      styleEl.id  = 'pa-style';
      styleEl.textContent = CSS;
      document.head.appendChild(styleEl);
    }

    var tomorrow = tomorrowJst();
    state.date        = tomorrow;
    state.viewMode    = 'area';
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
      '  <div id="pa-save-info" class="pa-info" hidden>保存しました。反映まで最大5分かかります。</div>',
      '  <div id="pa-err" class="pa-err" hidden></div>',
      '  <div id="pa-loading" class="pa-loading">読み込み中...</div>',
      '  <div id="pa-tbl-wrap" class="pa-tbl-wrap"></div>',
      '</div>'
    ].join('\n');

    $('pa-date').addEventListener('change', function() {
      state.date = this.value;
      state.selections = {}; state.conflictProps = {};
      $('pa-save-info').hidden = true;
      loadData(false);
    });
    $('pa-reload-btn').addEventListener('click', function() {
      state.selections = {}; state.conflictProps = {};
      $('pa-save-info').hidden = true;
      loadData(false);
    });
    $('pa-save-btn').addEventListener('click', save);
    $('pa-discard-btn').addEventListener('click', function() {
      state.selections = {}; state.conflictProps = {};
      clearSuggestionsUi_();
      render();
    });
    $('pa-suggest-btn').addEventListener('click', loadSuggestions);
    $('pa-apply-suggest-btn').addEventListener('click', applySuggestions);
    $('pa-clear-suggest-btn').addEventListener('click', clearSuggestions);
    container.addEventListener('click', onCellClick);

    var viewRadios = container.querySelectorAll('input[name="pa-view"]');
    for (var vi = 0; vi < viewRadios.length; vi++) {
      viewRadios[vi].addEventListener('change', function() {
        if (this.checked) { state.viewMode = this.value; render(); }
      });
    }

    if (!_resizeBound) {
      _resizeBound = true;
      window.addEventListener('resize', function() { adjustLayout_(); });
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
    groupItemsByArea_:             groupItemsByArea_,
    shortName_:                    shortName_
  };

})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : {}));
