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

  /**
   * buildSuggestionMap_: getAutoAssignSuggestion の suggestions を物件名キーのマップにする。
   * v3-3：次点2人（runnerUps）・自信（confidence）・迷う印（lowConfidence）も持つ。
   * 古い API（runnerUps 等が無い）でも壊れない＝無い項目は空/既定にする。
   * @returns { [pn]: {staff, reason, runnerUps:string[], confidence:number|null, lowConfidence:boolean} }
   */
  function buildSuggestionMap_(suggestions) {
    var map = {};
    (suggestions || []).forEach(function(s) {
      if (s && s.propertyName) {
        map[s.propertyName] = {
          staff:         s.suggestedStaff || '',
          reason:        s.reason || '',
          runnerUps:     Array.isArray(s.runnerUps) ? s.runnerUps.filter(function(x) { return x; }) : [],
          confidence:    (typeof s.confidence === 'number') ? s.confidence : null,
          lowConfidence: !!s.lowConfidence
        };
      }
    });
    return map;
  }

  /**
   * defaultAttendance_: 出勤者の既定の集合 = 清掃員のうち休み（absentSet）でない全員。
   * v3-3：画面の出勤者チェックの初期値。チェックを外しても StaffAbsence には書かない（計算だけ）。
   */
  function defaultAttendance_(cleaners, absentSet) {
    var set = {};
    (cleaners || []).forEach(function(c) { if (c && !(absentSet && absentSet[c])) set[c] = true; });
    return set;
  }

  /**
   * attendBarFromSuggestion_: 自動提案の返事から、出勤者バーの候補と初期チェックを決める（計画 2026-12-14）。
   * - r.roster（候補の現役・休みの人も含む）があれば、それを候補として並べ、出勤者（r.attendees）だけチェックを入れる。
   *   roster にいて attendees にいない人（＝休み）は、候補に出すがチェックなし。
   * - roster が無い古い返事のときは今までどおり：attendees があればそれ、無ければ cleaners−休み を候補にして全員チェック。
   * @param {Object} r getAutoAssignSuggestion の返事（roster?/attendees? を見る）
   * @param {string[]} cleaners 清掃員の名簿（roster が無い古い返事のときのフォールバック）
   * @param {Object} absentSet { [name]: true } 休みの人（フォールバックの絞り込み・attendees 省略時の判定に使う）
   * @returns {{candidates:string[], attendanceSet:Object}}
   */
  function attendBarFromSuggestion_(r, cleaners, absentSet) {
    r = r || {};
    absentSet = absentSet || {};
    var candidates, onList;
    if (Array.isArray(r.roster) && r.roster.length) {
      candidates = r.roster.slice();
      onList = Array.isArray(r.attendees)
        ? r.attendees
        : r.roster.filter(function(n) { return !absentSet[n]; });
    } else {
      // roster が無い古い返事＝今までどおり（attendees＞cleaners−休み。全員チェック）。
      candidates = (Array.isArray(r.attendees) && r.attendees.length)
        ? r.attendees.slice()
        : (cleaners || []).filter(function(c) { return !absentSet[c]; });
      onList = candidates;
    }
    var on = {};
    (onList || []).forEach(function(n) { on[n] = true; });
    var attendanceSet = {};
    candidates.forEach(function(n) { if (on[n]) attendanceSet[n] = true; });
    return { candidates: candidates, attendanceSet: attendanceSet };
  }

  /**
   * lowConfidenceProps_: 空欄（未選択）かつ提案が「迷う（lowConfidence）」物件名の配列。
   * 「迷う物件だけ」表示・上の案内文の判定に使う純関数。
   * @param {Array} items getScheduleRange の items（{propertyName, staff}）
   * @param {Object} suggestionMap buildSuggestionMap_ の戻り
   * @param {Object} selections 画面の未保存選択（{pn:staff}）。省略可。
   */
  function lowConfidenceProps_(items, suggestionMap, selections) {
    var out = [];
    (items || []).forEach(function(it) {
      if (!it) return;
      var pn = it.propertyName;
      var cur = (selections && Object.prototype.hasOwnProperty.call(selections, pn))
        ? selections[pn] : (it.staff || '');
      if (cur) return;                                  // すでに担当あり＝対象外
      var s = suggestionMap && suggestionMap[pn];
      if (s && s.staff && s.lowConfidence) out.push(pn);
    });
    return out;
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

  /**
   * splitNameTail_: 物件名を「頭（省略してよい部分）」と「末尾（必ず見せる部屋番号）」に分ける。
   * 末尾は、名前の末尾にある数字を含むまとまり（例 "501"、"B1-203"、"101号"）。
   * 画面では頭を … で省略し、末尾（部屋番号）は必ず出す。全文は title で見せる。
   * @param {string} name
   * @returns {{head:string, tail:string}}
   */
  function splitNameTail_(name) {
    var s = String(name == null ? '' : name).trim();
    // 末尾がスペース区切りで「数字を含むトークン」なら、それを tail に
    var m = s.match(/^(.*\S)\s+([^\s]*\d[^\s]*)$/);
    if (m) return { head: m[1], tail: m[2] };
    // くっついた末尾の部屋番号（例 浅草501 → head 浅草, tail 501。号/室/数字/ハイフン）
    var m2 = s.match(/^(.*?[^\s\d])(\d[\d\-－ー]*(?:号|室|F|f)?)$/);
    if (m2 && m2[1]) return { head: m2[1], tail: m2[2] };
    return { head: s, tail: '' };
  }

  /**
   * cleanerNamesFromList_: getCleanerList の cleaners から、列に出す清掃員名の配列を作る。
   *  - active が false の人だけ外す（Active=FALSE の除外）。
   *  - active が無い（undefined）／true はそのまま残す。これにより GAS 側が未反映で
   *    active を返さない場合でも従来どおり全員出る（画面が壊れない・後方互換）。
   *  - 文字列だけの要素（古い形）も名前として扱う。
   *  - 空名は除き、重複名はまとめる（出現順を保つ）。
   * @param {Array} list - getCleanerList の cleaners（[{name, canReport?, active?}] または [string]）
   * @returns {string[]}
   */
  function cleanerNamesFromList_(list) {
    var seen = {}, out = [];
    (list || []).forEach(function(c) {
      // active === false のときだけ外す（undefined/true は残す＝後方互換）
      if (c && typeof c === 'object' && c.active === false) return;
      var name = (c && typeof c === 'object') ? (c.name || '') : String(c == null ? '' : c);
      if (name && !seen[name]) { seen[name] = true; out.push(name); }
    });
    return out;
  }

  // ── 「今日は休み」（欠勤）の扱い ─────────────────────────────────────────────
  // 休みの状態は日付ごとに localStorage に保存する。保存できない環境でも画面は動く
  // （読み書きは必ず try/catch で包み、失敗しても空の集合として扱う）。

  /** absentStorageKey_: 日付ごとの保存キー。日付が違えば別のキーになる（その日の分だけ読む）。 */
  function absentStorageKey_(date) {
    return 'pcAssign.absent.' + (date == null ? '' : String(date));
  }

  /** parseAbsentArray_: 保存された JSON 文字列を名前の配列に戻す。壊れていても [] を返す。 */
  function parseAbsentArray_(raw) {
    if (!raw) return [];
    try {
      var arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return [];
      return arr.filter(function(n) { return typeof n === 'string' && n; });
    } catch (e) {
      return [];
    }
  }

  /** absentArrayFromSet_: { [name]: true } を名前の配列にする（excludeStaff・保存で使う）。 */
  function absentArrayFromSet_(set) {
    var out = [];
    for (var k in set) {
      if (Object.prototype.hasOwnProperty.call(set, k) && set[k]) out.push(k);
    }
    return out;
  }

  /**
   * readAbsentFromStorage_: storage（localStorage 互換）から、その日の休みの名前配列を読む。
   * storage が無い・getItem が投げる環境でも必ず [] を返す（画面を止めない）。
   */
  function readAbsentFromStorage_(storage, date) {
    try {
      if (!storage || typeof storage.getItem !== 'function') return [];
      return parseAbsentArray_(storage.getItem(absentStorageKey_(date)));
    } catch (e) {
      return [];
    }
  }

  /**
   * writeAbsentToStorage_: その日の休みの集合を storage に保存する。
   * 保存できた場合 true、storage が無い・setItem が投げる場合は false（でも投げない）。
   */
  function writeAbsentToStorage_(storage, date, set) {
    try {
      if (!storage || typeof storage.setItem !== 'function') return false;
      storage.setItem(absentStorageKey_(date), JSON.stringify(absentArrayFromSet_(set)));
      return true;
    } catch (e) {
      return false;
    }
  }

  /**
   * filterSuggestionsByAbsent_: 自動提案マップから「休みの人を割り当てている提案」を捨てる。
   * バックエンドが excludeStaff を無視しても、休みの人が提案に残らないようにする最後の防波堤。
   * @param {Object} suggestionMap - buildSuggestionMap_ の戻り値 { [pn]: {staff, reason} }
   * @param {Object} absentSet     - { [name]: true } 休みの人
   * @returns {Object} 新しいマップ（休みの人の提案は含まない）
   */
  function filterSuggestionsByAbsent_(suggestionMap, absentSet) {
    var out = {};
    for (var pn in suggestionMap) {
      if (!Object.prototype.hasOwnProperty.call(suggestionMap, pn)) continue;
      var s = suggestionMap[pn];
      if (s && s.staff && absentSet && absentSet[s.staff]) continue; // 休みの人の提案は捨てる
      // 次点（runnerUps）からも休みの人を外す（v3-3。古い形で runnerUps が無ければそのまま）。
      if (s && Array.isArray(s.runnerUps) && absentSet) {
        var kept = s.runnerUps.filter(function(n) { return !absentSet[n]; });
        if (kept.length !== s.runnerUps.length) {
          var copy = {}; for (var k in s) { if (Object.prototype.hasOwnProperty.call(s, k)) copy[k] = s[k]; }
          copy.runnerUps = kept; s = copy;
        }
      }
      out[pn] = s;
    }
    return out;
  }

  // ── サーバー（StaffAbsence シート）との同期 ───────────────────────────────────
  // 休みの状態はシートで全員共有する。localStorage は「サーバーに届かないときの控え」。

  /**
   * absenceListToSet_: getAbsence の戻り（absences 配列）を、その日の休み集合に変換する。
   * @param {Array<{date:string, staffName:string}>} absences サーバーの休み一覧
   * @param {string} date その日（指定すると日付が一致する分だけ採用。null なら全部）
   * @returns {Object} { [name]: true }
   */
  function absenceListToSet_(absences, date) {
    var set = {};
    (absences || []).forEach(function(a) {
      if (!a) return;
      if (date != null && a.date !== date) return;
      var n = a.staffName;
      if (typeof n === 'string' && n) set[n] = true;
    });
    return set;
  }

  /**
   * applyAbsenceToSet_: 休み集合に1人分の変更を当てた「新しい集合」を返す（元は変えない）。
   * トグルの楽観更新にも、失敗時の巻き戻しにも同じ関数を使う（absent を反転させるだけ）。
   * @param {Object} set    元の集合 { [name]: true }
   * @param {string} name   対象の清掃員名
   * @param {boolean} absent true=休みにする / false=解除する
   * @returns {Object} 新しい集合
   */
  function applyAbsenceToSet_(set, name, absent) {
    var out = {};
    for (var k in set) {
      if (Object.prototype.hasOwnProperty.call(set, k) && set[k]) out[k] = true;
    }
    if (absent) out[name] = true;
    else        delete out[name];
    return out;
  }

  // ── Node.js テスト用エクスポート ─────────────────────────────────────────────
  if (typeof module !== 'undefined') {
    module.exports = {
      buildAssignRows_:              buildAssignRows_,
      buildSuggestionMap_:           buildSuggestionMap_,
      applySuggestionsToSelections_: applySuggestionsToSelections_,
      buildPrevStaffMap_:            buildPrevStaffMap_,
      groupItemsByArea_:             groupItemsByArea_,
      shortName_:                    shortName_,
      splitNameTail_:                splitNameTail_,
      cleanerNamesFromList_:         cleanerNamesFromList_,
      absentStorageKey_:             absentStorageKey_,
      parseAbsentArray_:             parseAbsentArray_,
      absentArrayFromSet_:           absentArrayFromSet_,
      readAbsentFromStorage_:        readAbsentFromStorage_,
      writeAbsentToStorage_:         writeAbsentToStorage_,
      filterSuggestionsByAbsent_:    filterSuggestionsByAbsent_,
      absenceListToSet_:             absenceListToSet_,
      applyAbsenceToSet_:            applyAbsenceToSet_,
      defaultAttendance_:            defaultAttendance_,
      attendBarFromSuggestion_:      attendBarFromSuggestion_,
      lowConfidenceProps_:           lowConfidenceProps_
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
  var ROW_H     = 19;    // 行の高さ(px)。1440×900 で物件が30行以上見えることを狙う
  var PROP_W    = 220;   // 物件名の列（左・固定）
  var UNASSN_W  = 46;    // 未割当の列
  var CLEANER_W = 56;    // 清掃員の列
  var CAR_W     = 168;   // 車・順番の列（右・固定）

  // ── CSS ─────────────────────────────────────────────────────────────────────

  var CSS = [
    /* 画面の高さに収める：#panel-assign（flex 列）の中で縦に伸び、はみ出しは内側の枠で吸収する */
    '.pa-wrap { font-size: 13px; display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; }',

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

    /* 一覧の枠：ここが唯一のスクロール領域。高さは flex で親（.pa-wrap）いっぱいに広がり、
       min-height:0 で親より大きくなれない＝ページ/パネルをあふれさせない（＝全体スクロールしない）。 */
    '.pa-tbl-wrap {',
    '  overflow: auto; border: 1px solid #e0e0e0; border-radius: 8px;',
    '  background: #fff; flex: 1 1 auto; min-height: 0; }',

    /* overflow:visible は必須。pc-admin.html のグローバル table{overflow:hidden} を打ち消す。
       これが効いていると表自身が sticky のスクロール親になり、見出し行・固定列が
       スクロールで一緒に流れて消える（実機で発生していた不具合の主因）。 */
    '.pa-tbl {',
    '  border-collapse: separate; border-spacing: 0; table-layout: fixed;',
    '  width: max-content; background: #fff; font-size: 0.75rem; overflow: visible; }',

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

    /* エリア見出し行（区切り）。縦は見出し行の下に固定。 */
    /* 横：全幅の colspan セルを left:0 sticky にしても「右へずらす余地」が無く効かないため、 */
    /* 見出しの文字は幅の狭いセル（colspan 2＝物件＋未割当ぶん）に入れて left:0 で左端に貼り、 */
    /* 残りは非固定の帯（pa-grp-fill）で埋める。 */
    '.pa-grp-cell {',
    '  position: sticky; left: 0; top: var(--pa-hdr-h, ' + ROW_H + 'px); z-index: 4;',
    '  background: #eef3f8; color: #37506b; font-weight: bold; text-align: left;',
    '  font-size: 0.78rem; }',
    '.pa-grp-fill {',
    '  position: sticky; top: var(--pa-hdr-h, ' + ROW_H + 'px); z-index: 3; background: #eef3f8; }',
    '.pa-grp-cell .pa-area-cnt { color: #8aa0b6; font-weight: normal; font-size: 0.72rem; margin-left: 0.4rem; }',

    /* 物件名セルの中身（名前＝省略、印＝右に小さく） */
    '.pa-prop-inner { display: flex; align-items: center; gap: 0.25rem; }',
    /* 名前は「頭（…で省略）＋末尾の部屋番号（必ず表示）」。途中を省略して部屋番号を残す */
    '.pa-prop-name { flex: 1 1 auto; min-width: 0; display: flex; align-items: baseline; }',
    '.pa-pn-head { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }',
    '.pa-pn-tail { flex: 0 0 auto; white-space: nowrap; }',
    /* 印の領域は上限を決めて縮む（はみ出しは左から隠す）。物件名の幅を守るため。 */
    '.pa-prop-marks {',
    '  flex: 0 1 auto; min-width: 0; max-width: 92px; overflow: hidden;',
    '  display: inline-flex; align-items: center; gap: 0.2rem; justify-content: flex-end; }',
    '.pa-m-sdi { flex: 0 0 auto; color: #1565c0; font-size: 0.64rem; background: #e3f2fd; border-radius: 3px; padding: 0 0.2rem; }',
    '.pa-m-prev { flex: 0 1 auto; min-width: 0; color: #aaa; font-size: 0.66rem; max-width: 56px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
    /* 提案スロットは常に同じ幅を占める（提案の有無で物件名の幅が変わらないように） */
    '.pa-m-sug { flex: 0 0 auto; display: inline-block; width: 15px; min-width: 15px; text-align: center; color: #00897b; font-size: 0.7rem; cursor: help; }',
    '.pa-unsaved-badge { color: #e65100; font-size: 0.64rem; background: #fff3e0; border: 1px solid #ffcc80; border-radius: 3px; padding: 0 0.2rem; }',

    /* 清掃員セル（ラジオ） */
    '.pa-cell { text-align: center; cursor: pointer; user-select: none; }',
    '.pa-dot {',
    '  display: inline-block; width: 12px; height: 12px; border-radius: 50%;',
    '  border: 2px solid #ccc; background: transparent; vertical-align: middle; }',
    '.pa-dot.selected { background: #00a84f; border-color: #00a84f; }',
    '.pa-dot.conflict { background: #ff6d00; border-color: #ff6d00; }',
    '.pa-dot.suggested { background: #b2dfdb; border-color: #00897b; border-style: dashed; }',

    /* v3-3：提案＋次点2人を「押せる順位バッジ」で出す（押すとその人で確定＝セルのクリックと同じ）。 */
    /*   ①＝本命（提案）・②③＝次点。空欄の行にだけ出す。既に担当のある行は従来どおりドット。 */
    '.pa-rank {',
    '  display: inline-flex; align-items: center; justify-content: center;',
    '  width: 17px; height: 17px; border-radius: 50%; font-size: 0.66rem; font-weight: bold;',
    '  vertical-align: middle; cursor: pointer; line-height: 1; }',
    '.pa-rank-1 { background: #00897b; color: #fff; border: 1px solid #00897b; }',
    '.pa-rank-2, .pa-rank-3 { background: #e0f2f1; color: #00695c; border: 1px dashed #4db6ac; }',

    /* 迷う物件（lowConfidence）の印。物件名の横に小さく。 */
    '.pa-m-low { flex: 0 0 auto; color: #b26a00; font-size: 0.64rem; background: #fff3e0; border: 1px solid #ffb74d; border-radius: 3px; padding: 0 0.2rem; }',

    /* 上の案内（迷う物件から決めると精度が上がる） */
    '.pa-lowconf-note {',
    '  font-size: 0.8rem; background: #fff8e1; border: 1px solid #ffe082;',
    '  border-radius: 6px; padding: 0.35rem 0.6rem; margin-bottom: 0.4rem; color: #8a6d00; flex: 0 0 auto;',
    '  display: flex; align-items: center; gap: 0.6rem; flex-wrap: wrap; }',
    '.pa-lowconf-note .pa-lowconf-toggle { font-weight: bold; color: #00695c; cursor: pointer; white-space: nowrap; }',

    /* 出勤者バー：人ごとの見込み件数とチェック（計算だけ・休み登録はしない） */
    '.pa-attend-bar {',
    '  flex: 0 0 auto; display: flex; flex-wrap: wrap; gap: 0.35rem; align-items: center;',
    '  margin-bottom: 0.4rem; padding: 0.3rem 0.4rem; background: #f3f8fb; border: 1px solid #d6e3ee; border-radius: 6px; }',
    '.pa-attend-bar .pa-attend-title { font-size: 0.74rem; color: #5a7085; white-space: nowrap; margin-right: 0.2rem; }',
    '.pa-attend-chip {',
    '  display: inline-flex; align-items: center; gap: 0.25rem; cursor: pointer;',
    '  font-size: 0.76rem; color: #334; background: #fff; border: 1px solid #cdd8e3;',
    '  border-radius: 999px; padding: 0.1rem 0.5rem; user-select: none; }',
    '.pa-attend-chip input { margin: 0; cursor: pointer; }',
    '.pa-attend-chip.off { opacity: 0.5; text-decoration: line-through; }',
    '.pa-attend-chip .pa-attend-cnt { color: #00796b; font-weight: bold; font-size: 0.72rem; }',

    /* 行の状態（固定セルにも背景を効かせる） */
    '.pa-tbl tbody tr:hover td { background: #fafbfc; }',
    '.pa-row-unsaved td { background: #fff8ef; }',
    '.pa-row-conflict td { background: #fff8e1; }',

    '.pa-area-empty { color: #888; padding: 1.5rem 0; text-align: center; }',

    /* ── 表示切替トグル ── */
    '.pa-viewtoggle { display: inline-flex; gap: 0.6rem; align-items: center; margin-left: 0.25rem; }',
    '.pa-viewtoggle label { display: inline-flex; align-items: center; gap: 0.25rem; cursor: pointer; color: #555; font-size: 0.8rem; white-space: nowrap; }',
    '.pa-viewtoggle input { margin: 0; cursor: pointer; }',
    '.pa-today-lbl { display: inline-flex; align-items: center; gap: 0.2rem; font-size: 0.8rem; color: #555; white-space: nowrap; cursor: pointer; }',

    /* 清掃員の見出し：名前を切らずに全部出す（折り返し可）。①②の区別がつくように */
    /* 1行目＝チェック＋件数、2行目＝名前。高さを抑えるため名前は 0.68rem */
    '.pa-tbl thead th.pa-cl-col {',
    '  height: auto; white-space: normal; overflow: visible;',
    '  padding: 1px 2px 2px; vertical-align: top; }',
    '.pa-cl-top { display: flex; align-items: center; justify-content: center; gap: 0.1rem; line-height: 1; }',
    '.pa-cl-pick { margin: 0; cursor: pointer; width: 11px; height: 11px; }',
    '.pa-tbl thead th.pa-cl-col .pa-cl-name {',
    '  display: block; white-space: normal; word-break: break-all;',
    '  line-height: 1.02; font-size: 0.68rem; margin-top: 1px; }',

    /* 「今日は休み」トグル（見出しの ①②件数の右の小さな「休」） */
    '.pa-cl-absent-tgl {',
    '  flex: 0 0 auto; cursor: pointer; user-select: none; font-size: 0.6rem;',
    '  color: #bbb; border: 1px solid #ddd; border-radius: 3px;',
    '  padding: 0 2px; margin-left: 1px; line-height: 1.3; }',
    '.pa-cl-absent-tgl.on {',
    '  color: #c62828; border-color: #ef9a9a; background: #ffebee; font-weight: bold; }',
    /* 休みの人の列は薄く見せる（手動では選べるが、自動提案の候補からは外れる） */
    '.pa-tbl thead th.pa-cl-col.pa-cl-absent .pa-cl-name {',
    '  opacity: 0.45; text-decoration: line-through; }',
    '.pa-tbl td.pa-cl-col.pa-cl-absent .pa-dot { opacity: 0.3; }',

    /* 車ごとのドライバー・バー（表の上） */
    '.pa-driverbar { flex: 0 0 auto; }',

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
    cleaners:        [],    // 清掃員の名簿（重複名はまとめる）
    viewCleaners:    [],    // 実際に列に出す清掃員（「今日入れる人だけ」フィルタ後）
    todayOnly:       false, // 今日入れる人だけ表示
    todaySet:        {},    // { [name]: true } 今日入れる人（localStorage 保存）
    absentSet:       {},    // { [name]: true } 今日は休みの人（日付ごとに localStorage 保存）
    latestUpdatedAt: null,
    selections:      {},
    conflictProps:   {},
    suggestions:     {},
    suggestLoad:     {},    // v3-3：人ごとの提案件数（見込み）＝GAS の staffLoad
    attendanceSet:   null,  // v3-3：出勤者（計算だけ。null＝まだ提案していない＝既定の全員）
    attendCandidates: [],   // v3-3：出勤者バーに出す候補（初回提案時に GAS の attendees で固定）
    lowConfOnly:     false, // v3-3：迷う物件だけ表示
    suggesting:      false,
    prevByProp:      {},
    saving:          false
  };

  var _callApi = null;
  var _root    = null;
  var _resizeBound = false;

  var LS_TODAY_ONLY = 'pcAssign.todayOnly';
  var LS_TODAY_SET  = 'pcAssign.todaySet';

  function $(id) { return _root.querySelector('#' + id); }

  function lsGet_(k, def) {
    try { var v = window.localStorage.getItem(k); return v == null ? def : v; } catch (e) { return def; }
  }
  function lsSet_(k, v) { try { window.localStorage.setItem(k, v); } catch (e) {} }

  // window.localStorage の「プロパティ参照そのもの」が投げる環境がある
  // （opaque origin の document では "Access is denied" になる）。
  // 参照を必ず try/catch で包み、取れなければ null を返す（lsGet_/lsSet_ と同じ方針）。
  function safeLocalStorage_() {
    try { return (typeof window !== 'undefined') ? window.localStorage : null; }
    catch (e) { return null; }
  }

  // その日の「休み」集合を localStorage から読む（読めない環境でも空集合で動く）
  function loadAbsentSet_(date) {
    var set = {};
    var names = readAbsentFromStorage_(safeLocalStorage_(), date);
    names.forEach(function(n) { set[n] = true; });
    return set;
  }
  // 現在の日付の「休み」集合を保存する（保存できなくても例外を投げない）
  function persistAbsent_() {
    writeAbsentToStorage_(safeLocalStorage_(), state.date, state.absentSet);
  }

  // エラートースト（pc-admin.html の showToast を使う。無ければ画面のエラー欄に出す）
  function showAbsenceToast_(msg) {
    try {
      if (typeof window !== 'undefined' && typeof window.showToast === 'function') {
        window.showToast(msg);
        return;
      }
    } catch (e) {}
    var el = (_root && _root.querySelector) ? _root.querySelector('#pa-err') : null;
    if (el) { el.textContent = msg; el.hidden = false; }
  }

  // 実際に列に出す清掃員。「今日入れる人だけ」が ON かつ誰か選ばれていれば、その人だけ。
  function effectiveCleaners_() {
    if (!state.todayOnly) return state.cleaners;
    var picked = state.cleaners.filter(function(c) { return state.todaySet[c]; });
    return picked.length ? picked : state.cleaners;  // 未選択なら全員（空表示を避ける）
  }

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
    state.viewCleaners.forEach(function(c) { counts[c] = 0; });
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
    var hasSug   = !!(sug && sug.staff && !current);          // 空欄の行にだけ提案を出す
    var sugStaff = hasSug ? sug.staff : '';
    var runnerUps = (hasSug && Array.isArray(sug.runnerUps)) ? sug.runnerUps : [];
    var isLow    = hasSug && !!sug.lowConfidence;             // 迷う物件
    var prev     = state.prevByProp[pn] || '';

    // この行で候補の順位（1=提案・2/3=次点）。押すとその人で確定（セルのクリックと同じ）。
    function rankOf_(cname) {
      if (!hasSug) return 0;
      if (cname === sugStaff) return 1;
      var idx = runnerUps.indexOf(cname);
      return (idx === 0) ? 2 : (idx === 1) ? 3 : 0;
    }

    // 物件名セル（左・固定）：短縮名＋印。全文・前回・提案理由は title に。
    var titleParts = [pn];
    if (prev)     titleParts.push('前回: ' + prev);
    if (sugStaff) titleParts.push('提案: ' + sugStaff + (sug.reason ? '（' + sug.reason + '）' : '') +
                                  (runnerUps.length ? '／次点: ' + runnerUps.join('・') : '') +
                                  (isLow ? '（迷う物件）' : ''));
    var cellTitle = titleParts.join(' / ');

    var marks = '';
    if (item.isSameDayIn) marks += '<span class="pa-m-sdi">同</span>';
    if (isLow)    marks += '<span class="pa-m-low" title="迷う物件（自信が低い）。先に決めると精度が上がります">迷</span>';
    if (prev)     marks += '<span class="pa-m-prev">前:' + esc(prev) + '</span>';
    // 提案の 💡 スロットは「常に」確保する（提案の有無で物件名の幅が変わらないようにする）。
    // これをしないと、提案を表示したときだけ 💡 のぶん物件名が削られて左が切れて見える。
    marks += '<span class="pa-m-sug"' +
             (sugStaff ? ' title="提案: ' + esc(sugStaff) + (sug.reason ? '（' + esc(sug.reason) + '）' : '') + '"' : '') +
             '>' + (sugStaff ? '💡' : '') + '</span>';
    if (isUnsvd)  marks += '<span class="pa-unsaved-badge">未</span>';

    var rowCls = isConf ? 'pa-row-conflict' : (isUnsvd ? 'pa-row-unsaved' : '');
    var h = '<tr' + (rowCls ? ' class="' + rowCls + '"' : '') + ' data-uid="' + esc(item.uid || '') + '">';

    var nt = splitNameTail_(shortName_(pn));
    var nameHtml = '<span class="pa-pn-head">' + esc(nt.head) + '</span>' +
                   (nt.tail ? '<span class="pa-pn-tail">' + esc(nt.tail) + '</span>' : '');
    h += '<td class="pa-prop-cell" title="' + esc(cellTitle) + '">' +
         '<div class="pa-prop-inner"><span class="pa-prop-name">' + nameHtml + '</span>' +
         '<span class="pa-prop-marks">' + marks + '</span></div></td>';

    // 未割当の列
    var uDot = !current ? (isConf ? 'pa-dot conflict' : 'pa-dot selected') : 'pa-dot';
    h += '<td class="pa-un-col pa-cell" data-prop="' + esc(pn) + '" data-staff="">' +
         '<span class="' + uDot + '"></span></td>';

    // 清掃員の列。提案＝①、次点＝②③を「押せる順位バッジ」で出す（押すと確定＝セルのクリック）。
    var GLYPH = ['', '①', '②', '③'];
    for (var ci = 0; ci < state.viewCleaners.length; ci++) {
      var cname = state.viewCleaners[ci];
      var cellAbsent = state.absentSet[cname] ? ' pa-cl-absent' : '';
      var inner;
      if (current === cname) {
        inner = '<span class="pa-dot ' + (isConf ? 'conflict' : 'selected') + '"></span>';
      } else {
        var rank = rankOf_(cname);
        if (rank) {
          inner = '<span class="pa-rank pa-rank-' + rank + '" title="' +
                  (rank === 1 ? '提案' : '次点' + rank) + '：' + esc(cname) +
                  (sug.reason ? '（' + esc(sug.reason) + '）' : '') + '（押すと確定）">' + GLYPH[rank] + '</span>';
        } else {
          inner = '<span class="pa-dot"></span>';
        }
      }
      h += '<td class="pa-cl-col pa-cell' + cellAbsent + '" data-prop="' + esc(pn) + '" data-staff="' + esc(cname) + '">' +
           inner + '</td>';
    }

    // 車・順番の列は非表示（配車の編集はオペレーター②へ一本化。2026-12-10 決定）。

    h += '</tr>';
    return h;
  }

  // 出勤者（計算に使う人）の名前配列。チェックの入っている人だけ。
  function attendeeList_() {
    var o = [];
    if (!state.attendanceSet) return o;
    for (var k in state.attendanceSet) { if (state.attendanceSet[k]) o.push(k); }
    return o;
  }

  // 自動提案まわりの上部 UI（出勤者バー・迷う物件の案内）。提案を出すまでは隠す。
  function renderSuggestExtras_() {
    // 出勤者バー：人ごとの見込み件数とチェック（外すと再提案・休み登録はしない）
    var bar = $('pa-attend-bar');
    if (bar) {
      if (!state.attendanceSet || !state.attendCandidates.length) {
        bar.hidden = true; bar.innerHTML = '';
      } else {
        var html = '<span class="pa-attend-title">明日出る人（外すと再提案します。休みの登録はしません）</span>';
        state.attendCandidates.forEach(function(n) {
          var on  = !!state.attendanceSet[n];
          var cnt = state.suggestLoad[n] || 0;
          html += '<label class="pa-attend-chip' + (on ? '' : ' off') + '" title="' + esc(n) + '">' +
                  '<input type="checkbox" class="pa-attend-pick" data-attend="' + esc(n) + '"' + (on ? ' checked' : '') + '>' +
                  esc(n) + '<span class="pa-attend-cnt">見込み' + cnt + '</span></label>';
        });
        bar.innerHTML = html; bar.hidden = false;
      }
    }
    // 迷う物件の案内＋「迷う物件だけ」トグル
    var note = $('pa-lowconf-note');
    if (note) {
      var lows = lowConfidenceProps_(state.items, state.suggestions, state.selections);
      if (!lows.length && !state.lowConfOnly) {
        note.hidden = true; note.innerHTML = '';
      } else {
        note.hidden = false;
        note.innerHTML = '<span>迷う物件から決めると精度が上がります（残り ' + lows.length + ' 件）。</span>' +
          '<span class="pa-lowconf-toggle" id="pa-lowconf-toggle">' +
          (state.lowConfOnly ? '◀ すべての物件を表示' : '迷う物件だけ表示 ▶') + '</span>';
      }
    }
  }

  // 「迷う物件だけ」表示のときに描く物件（空欄＆lowConfidence）。それ以外は全物件。
  function displayItems_() {
    if (!state.lowConfOnly) return state.items;
    var lowSet = {};
    lowConfidenceProps_(state.items, state.suggestions, state.selections).forEach(function(pn) { lowSet[pn] = true; });
    return state.items.filter(function(it) { return lowSet[it.propertyName]; });
  }

  function render() {
    var wrap = $('pa-tbl-wrap');
    if (!wrap) return;

    renderSuggestExtras_();

    if (!state.items.length) {
      wrap.innerHTML = '<div class="pa-area-empty">この日の清掃物件はありません</div>';
      updateSaveButtons_();
      return;
    }

    state.viewCleaners = effectiveCleaners_();
    var cc = computeCounts_();
    var ncols = 1 /*prop*/ + 1 /*unassigned*/ + state.viewCleaners.length;
    var rows2 = displayItems_();
    if (state.lowConfOnly && !rows2.length) {
      wrap.innerHTML = '<div class="pa-area-empty">迷う物件はありません（すべて自信のある提案です）</div>';
      updateSaveButtons_();
      return;
    }

    // 見出し行。清掃員名は切れないよう全表示（折り返し可）。各列にチェック＝今日入れる人。
    var hd = '<tr>';
    hd += '<th class="pa-prop-col">物件 ' + state.items.length + '</th>';
    hd += '<th class="pa-un-col" title="未割当">未<span class="pa-cnt">' + cc.unassigned + '</span></th>';
    for (var ci = 0; ci < state.viewCleaners.length; ci++) {
      var cn = state.viewCleaners[ci];
      var picked = state.todaySet[cn] ? ' checked' : '';
      var isAbsent = !!state.absentSet[cn];
      hd += '<th class="pa-cl-col' + (isAbsent ? ' pa-cl-absent' : '') + '" title="' + esc(cn) + (isAbsent ? '（今日は休み）' : '') + '">' +
            '<span class="pa-cl-top"><input type="checkbox" class="pa-cl-pick" data-cleaner="' + esc(cn) + '"' + picked + ' title="今日入れる人に入れる">' +
            '<span class="pa-cnt">' + (cc.counts[cn] || 0) + '</span>' +
            '<span class="pa-cl-absent-tgl' + (isAbsent ? ' on' : '') + '" data-absent-cleaner="' + esc(cn) + '" title="今日は休み（自動提案の候補から外す）">休</span></span>' +
            '<span class="pa-cl-name">' + esc(cn) + '</span></th>';
    }
    hd += '</tr>';

    // 本体（「迷う物件だけ」のときは絞り込んだ rows2 を描く）
    var body = '';
    if (state.viewMode === 'table') {
      for (var i = 0; i < rows2.length; i++) body += rowHtml_(rows2[i]);
    } else {
      var groups = groupItemsByArea_(rows2, state.areas);
      for (var g = 0; g < groups.length; g++) {
        var grp = groups[g];
        body += '<tr class="pa-grp-row"><td class="pa-grp-cell" colspan="2">' +
                esc(grp.displayName) + '<span class="pa-area-cnt">' + grp.items.length + '件</span></td>' +
                '<td class="pa-grp-fill" colspan="' + (ncols - 2) + '"></td></tr>';
        for (var j = 0; j < grp.items.length; j++) body += rowHtml_(grp.items[j]);
      }
    }

    wrap.innerHTML = '<table class="pa-tbl"><thead>' + hd + '</thead><tbody>' + body + '</tbody></table>';

    renderDriverBar_();
    adjustLayout_();
    updateSaveButtons_();
    // 車・順番の列は非表示にしたため renderCarCells_() は呼ばない（配車はオペレーター②へ）。
  }

  // 枠の高さは CSS（flex）で画面に収める。JS は補助として、見出し行の高さを計って
  // エリア見出しの sticky top（--pa-hdr-h）に渡すだけにする（見出しが折り返して高さが
  // 変わっても、エリア見出しが見出し行の真下に固定されるように）。
  function adjustLayout_() {
    var wrap = $('pa-tbl-wrap');
    if (!wrap) return;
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

  // 車ごとのドライバー（VehicleAssignments）を読む（getVehicleBoard 経由・既存 API）
  function callCarLoadVehicles_() {
    if (typeof window === 'undefined' || !window.PcAssignCar ||
        typeof window.PcAssignCar.loadVehicles !== 'function') return Promise.resolve();
    try { return Promise.resolve(window.PcAssignCar.loadVehicles(state.date)).catch(function() {}); }
    catch (e) { return Promise.resolve(); }
  }

  // 表の上の「車ごとのドライバー」バーを描く（PcAssignCar が担当。無ければ空のまま）
  function renderDriverBar_() {
    var el = $('pa-driverbar');
    if (!el) return;
    if (typeof window === 'undefined' || !window.PcAssignCar ||
        typeof window.PcAssignCar.renderDriverBar !== 'function') { el.innerHTML = ''; return; }
    try { window.PcAssignCar.renderDriverBar(el, { cleaners: state.cleaners, date: state.date }); }
    catch (e) { /* 差し込み口の失敗は本画面に影響させない */ }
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

  // 見出しの「休」をクリック＝その清掃員の「今日は休み」を切り替える。
  // サーバー（StaffAbsence シート）に保存して全員で共有する。localStorage は控え。
  // 通信に失敗したらトグルを元に戻し、エラートーストを出す。
  function onAbsentToggleClick(e) {
    var el = (e.target && e.target.closest) ? e.target.closest('[data-absent-cleaner]') : null;
    if (!el) return;
    var name = el.getAttribute('data-absent-cleaner');
    if (!name) return;

    var date      = state.date;
    var nowAbsent = !state.absentSet[name];   // トグル後に「休み」かどうか

    // 楽観更新：先に画面と控え（localStorage）を更新する
    state.absentSet = applyAbsenceToSet_(state.absentSet, name, nowAbsent);
    persistAbsent_();
    render();

    if (typeof _callApi !== 'function') return;
    _callApi({ action: 'setAbsence', date: date, staffName: name, absent: nowAbsent })
      .then(function(r) {
        if (!r || !r.ok) throw new Error((r && r.error) ? r.error : 'unknown');
      })
      .catch(function() {
        // 失敗：日付が変わっていなければ元に戻す（別の日に切り替わっていたら触らない）
        if (state.date === date) {
          state.absentSet = applyAbsenceToSet_(state.absentSet, name, !nowAbsent);
          persistAbsent_();
          render();
        }
        showAbsenceToast_('休みの変更を保存できませんでした。元に戻しました');
      });
  }

  // 出勤者チェックの切り替え（計算だけ・StaffAbsence には書かない）→ その場で再提案。
  function onAttendToggleChange(e) {
    var el = e.target;
    if (!el || !el.getAttribute) return;
    var name = el.getAttribute('data-attend');
    if (name === null) return;
    if (!state.attendanceSet) state.attendanceSet = {};
    if (el.checked) state.attendanceSet[name] = true; else delete state.attendanceSet[name];
    render();  // チップの見た目を即反映
    runSuggest_({ attendees: attendeeList_(), useConfirmed: true });
  }

  // 「迷う物件だけ表示 / すべて表示」トグル（案内の中のリンク）。
  function onLowConfToggleClick(e) {
    var el = (e.target && e.target.closest) ? e.target.closest('#pa-lowconf-toggle') : null;
    if (!el) return;
    state.lowConfOnly = !state.lowConfOnly;
    render();
  }

  // ── データ取得 ────────────────────────────────────────────────────────────────

  function loadData(preserveSelections) {
    if (!preserveSelections) {
      state.selections    = {};
      state.conflictProps = {};
    }
    // その日の「休み」はサーバー（StaffAbsence シート）が正。
    // まず localStorage の控えで即表示し、下の getAbsence が返ったらサーバーの値で上書きする。
    state.absentSet = loadAbsentSet_(state.date);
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
      _callApi({ action: 'getAreaSettings' }).catch(function() { return { ok: false }; }),
      _callApi({ action: 'getAbsence', fromDate: date, toDate: date }).catch(function() { return { ok: false }; })
    ]).then(function(results) {
      $('pa-loading').hidden = true;
      var sr = results[0], cr = results[1], gs = results[2], as = results[3], ab = results[4];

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
      // 名簿。Active=FALSE の人は外し、重複名はまとめる（同じ名前の列は1つに）。
      // getCleanerList が active を返さない（旧 GAS）場合は全員 true 扱い＝従来どおり全員出る。
      state.cleaners = cleanerNamesFromList_(cr.cleaners);
      state.prevByProp = (gs && gs.ok) ? buildPrevStaffMap_(gs.rows || []) : {};
      state.areas = (as && as.ok && Array.isArray(as.areas)) ? as.areas : [];
      // 休みはサーバーが正。取得できたらサーバーの値で上書きし、控え（localStorage）も更新する。
      // 取得に失敗したときは、上で読んだ localStorage の控えをそのまま使う。
      if (ab && ab.ok && Array.isArray(ab.absences)) {
        state.absentSet = absenceListToSet_(ab.absences, date);
        persistAbsent_();
      }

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
      return Promise.all([callCarLoad_(), callCarLoadVehicles_()]).then(function() { render(); });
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
        // 清掃員アサイン（saveAssignments）のみ保存。配車（saveTaskLink）はこの画面から呼ばない。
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
    state.suggestions     = {};
    state.suggestLoad     = {};
    state.attendanceSet   = null;
    state.attendCandidates = [];
    state.lowConfOnly     = false;
    var info = $('pa-suggest-info');       if (info) info.hidden = true;
    var ab   = $('pa-apply-suggest-btn');  if (ab)   ab.hidden   = true;
    var cb   = $('pa-clear-suggest-btn');  if (cb)   cb.hidden   = true;
    var re   = $('pa-resuggest-btn');      if (re)   re.hidden   = true;
    var bar  = $('pa-attend-bar');         if (bar)  { bar.hidden = true;  bar.innerHTML = ''; }
    var note = $('pa-lowconf-note');       if (note) { note.hidden = true; note.innerHTML = ''; }
  }

  // いま画面で担当がある（未保存の選択）行を confirmed として送る＝残りだけ再提案するための入力。
  function currentRowsForSuggest_() {
    var out = [];
    state.items.forEach(function(it) {
      var pn = it.propertyName;
      if (!Object.prototype.hasOwnProperty.call(state.selections, pn)) return;  // 未保存で選んだ行だけ
      var staff = state.selections[pn];
      if (staff) out.push({ uid: it.uid || '', staff: staff });
    });
    return out;
  }

  /**
   * 自動提案を取り直す共通処理。
   * @param {{attendees?:string[], useConfirmed?:boolean}} opts
   *   attendees：出勤者（計算だけ。初回は省略＝GAS 既定＝休み以外の現役7人）。
   *   useConfirmed：いま画面で確定している担当を送り、残りだけ提案し直す。
   */
  function runSuggest_(opts) {
    opts = opts || {};
    if (!state.items.length || state.suggesting) return;
    state.suggesting = true;
    var btn = $('pa-suggest-btn');   if (btn) btn.disabled = true;
    var reBtn = $('pa-resuggest-btn'); if (reBtn) reBtn.disabled = true;
    $('pa-err').hidden = true;

    // 休みの人は候補から外す（従来どおり excludeStaff も送る＝古い GAS でも効く）。
    var body = {
      action: 'getAutoAssignSuggestion',
      date: state.date,
      excludeStaff: absentArrayFromSet_(state.absentSet)
    };
    if (opts.attendees && opts.attendees.length) body.attendees = opts.attendees;
    if (opts.useConfirmed) { var cr = currentRowsForSuggest_(); if (cr.length) body.currentRows = cr; }

    var reqDate = state.date;
    _callApi(body).then(function(r) {
      state.suggesting = false;
      if (btn) btn.disabled = false; if (reBtn) reBtn.disabled = false;
      if (reqDate !== state.date) return;  // 日付が変わっていたら捨てる
      if (!r || !r.ok) {
        $('pa-err').textContent = '自動提案エラー: ' + ((r && (r.reason || r.error)) || '不明');
        $('pa-err').hidden = false; return;
      }
      // バックエンドが excludeStaff を無視しても、休みの人の提案・次点は画面側で捨てる。
      state.suggestions = filterSuggestionsByAbsent_(
        buildSuggestionMap_(r.suggestions || []), state.absentSet);
      // 人ごとの見込み件数（古い GAS で staffLoad が無ければ空）。
      state.suggestLoad = (r.staffLoad && typeof r.staffLoad === 'object') ? r.staffLoad : {};
      // 出勤者：初回（attendanceSet 未設定）だけ GAS の返事で初期化。以降はユーザーの選択を保つ。
      // 出勤者バーは候補の roster（現役・休みの人も含む）を並べ、出勤者（attendees）だけチェック。
      // roster が無い古い返事のときは今までどおり（計画 2026-12-14）。
      if (!state.attendanceSet) {
        var ab = attendBarFromSuggestion_(r, state.cleaners, state.absentSet);
        state.attendCandidates = ab.candidates;
        state.attendanceSet = ab.attendanceSet;
      }
      var cnt = 0;
      for (var k in state.suggestions) {
        if (Object.prototype.hasOwnProperty.call(state.suggestions, k) && state.suggestions[k].staff) cnt++;
      }
      var info = $('pa-suggest-info');
      if (info) {
        info.hidden = false;
        info.textContent = cnt > 0
          ? ('提案 ' + cnt + ' 件。各行の①が提案・②③が次点（押すとその人で確定）。「迷」は自信が低い物件。保存は「一括保存」。')
          : '提案できる空欄はありませんでした。';
      }
      var ab = $('pa-apply-suggest-btn'); if (ab) ab.hidden = (cnt === 0);
      var cb = $('pa-clear-suggest-btn'); if (cb) cb.hidden = false;
      var re = $('pa-resuggest-btn');     if (re) re.hidden = false;
      render();
    }).catch(function(e) {
      state.suggesting = false;
      if (btn) btn.disabled = false; if (reBtn) reBtn.disabled = false;
      $('pa-err').textContent = '通信エラー: ' + (e.message || '不明');
      $('pa-err').hidden = false;
    });
  }

  // 「自動提案」ボタン：まっさらに取り直す（出勤者・絞り込みをリセットして既定の全員で）。
  function loadSuggestions() {
    state.attendanceSet = null;
    state.attendCandidates = [];
    state.lowConfOnly = false;
    runSuggest_({});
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
    state.viewCleaners = [];
    state.selections  = {};
    state.conflictProps = {};
    state.saving      = false;
    state.absentSet   = {};  // その日の分は loadData で読み込む
    // 「今日入れる人だけ表示」の状態を localStorage から復元
    state.todayOnly = lsGet_(LS_TODAY_ONLY, '0') === '1';
    state.todaySet  = {};
    try {
      var raw = lsGet_(LS_TODAY_SET, '');
      if (raw) { var arr = JSON.parse(raw); if (Array.isArray(arr)) arr.forEach(function(n) { state.todaySet[n] = true; }); }
    } catch (e) {}

    container.innerHTML = [
      '<div class="pa-wrap">',
      '  <div class="pa-toolbar">',
      '    <span class="pa-viewtoggle">',
      '      <label><input type="radio" name="pa-view" value="area" checked>エリア別</label>',
      '      <label><input type="radio" name="pa-view" value="table">表形式</label>',
      '    </span>',
      '    <label class="pa-today-lbl"><input type="checkbox" id="pa-today-only"' + (state.todayOnly ? ' checked' : '') + '>今日入れる人だけ</label>',
      '    <label>日付</label>',
      '    <input type="date" id="pa-date" value="' + esc(tomorrow) + '">',
      '    <button class="pa-btn" id="pa-reload-btn">更新</button>',
      '    <button class="pa-btn pa-btn-suggest" id="pa-suggest-btn">自動提案</button>',
      '    <button class="pa-btn pa-btn-suggest" id="pa-resuggest-btn" hidden>確定を踏まえて再提案</button>',
      '    <button class="pa-btn pa-btn-primary" id="pa-apply-suggest-btn" hidden>提案を反映</button>',
      '    <button class="pa-btn pa-btn-discard" id="pa-clear-suggest-btn" hidden>提案を破棄</button>',
      '    <button class="pa-btn pa-btn-primary" id="pa-save-btn" disabled>一括保存</button>',
      '    <button class="pa-btn pa-btn-discard" id="pa-discard-btn" disabled>変更を破棄</button>',
      '  </div>',
      '  <div id="pa-conflict-banner" class="pa-warn" hidden></div>',
      '  <div id="pa-attend-bar" class="pa-attend-bar" hidden></div>',
      '  <div id="pa-lowconf-note" class="pa-lowconf-note" hidden></div>',
      '  <div id="pa-suggest-info" class="pa-info" hidden></div>',
      '  <div id="pa-save-info" class="pa-info" hidden>保存しました。反映まで最大5分かかります。</div>',
      '  <div id="pa-err" class="pa-err" hidden></div>',
      '  <div id="pa-driverbar" class="pa-driverbar"></div>',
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
    $('pa-resuggest-btn').addEventListener('click', function() {
      runSuggest_({ attendees: attendeeList_(), useConfirmed: true });
    });
    $('pa-apply-suggest-btn').addEventListener('click', applySuggestions);
    $('pa-clear-suggest-btn').addEventListener('click', clearSuggestions);
    container.addEventListener('click', onCellClick);
    container.addEventListener('click', onAbsentToggleClick);
    container.addEventListener('click', onLowConfToggleClick);
    container.addEventListener('change', onAttendToggleChange);

    // 「今日入れる人だけ表示」トグル
    $('pa-today-only').addEventListener('change', function() {
      state.todayOnly = this.checked;
      lsSet_(LS_TODAY_ONLY, this.checked ? '1' : '0');
      render();
    });
    // 見出しのチェック＝今日入れる人（localStorage に保存）
    container.addEventListener('change', function(e) {
      var el = e.target;
      if (!el || !el.getAttribute) return;
      var name = el.getAttribute('data-cleaner');
      if (name === null) return;
      if (el.checked) state.todaySet[name] = true; else delete state.todaySet[name];
      var arr = []; for (var k in state.todaySet) if (state.todaySet[k]) arr.push(k);
      lsSet_(LS_TODAY_SET, JSON.stringify(arr));
      render();
    });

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
    shortName_:                    shortName_,
    splitNameTail_:                splitNameTail_,
    cleanerNamesFromList_:         cleanerNamesFromList_,
    absentStorageKey_:             absentStorageKey_,
    parseAbsentArray_:             parseAbsentArray_,
    absentArrayFromSet_:           absentArrayFromSet_,
    readAbsentFromStorage_:        readAbsentFromStorage_,
    writeAbsentToStorage_:         writeAbsentToStorage_,
    filterSuggestionsByAbsent_:    filterSuggestionsByAbsent_,
    defaultAttendance_:            defaultAttendance_,
    attendBarFromSuggestion_:      attendBarFromSuggestion_,
    lowConfidenceProps_:           lowConfidenceProps_
  };

})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : {}));
