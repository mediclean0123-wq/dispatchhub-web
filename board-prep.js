// board-prep.js — 管理ボードの「準備」①清掃員アサインで使う純関数の土台。
//
// 設計の正本：cleaninghub `docs/完成形.md` §6 #6（①の前日準備を管理ボードへ集約）／
//             `docs/画面仕様.md` §12-3（自動提案・休み入力を管理ボードへ）。
//
// 完成形 §1「1つのデータに保存の API は1つ・編集部品は1つ」に従い、保存は既存 API
//   （saveAssignments／getAutoAssignSuggestion／getAbsence／setAbsence）を再利用する。
//   このファイルは DOM も通信（callApi）も持たず、入力→出力の純関数だけを置く。
//
// 公開リポジトリのため、社内情報（物件名・住所・個人名）は入れない。例示も持たない。
// ブラウザでは window.BoardPrep、Node（テスト）では module.exports として同じ API を公開する。

(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BoardPrep = api;
})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : this), function () {
  'use strict';

  // 自動提案の suggestions[] → { [propertyName]: { staff, reason } } に畳む。
  function suggestionsToMap(suggestions) {
    var map = {};
    (suggestions || []).forEach(function (s) {
      if (!s || !s.propertyName) return;
      map[s.propertyName] = { staff: s.suggestedStaff || '', reason: s.reason || '' };
    });
    return map;
  }

  // 「空欄のみ・勝手に割り当てない」。担当が空の行にだけ、提案の清掃員を割り当てる候補を返す。
  // 既に担当がある行・提案が空の行は含めない。返り値は [{ propertyName, staff }]。
  function computeSuggestionFills(items, suggestionMap) {
    var fills = [];
    (items || []).forEach(function (i) {
      if (!i) return;
      if ((i.staff || '').trim()) return;                 // 既存は上書きしない
      var sug = suggestionMap && suggestionMap[i.propertyName];
      if (!sug || !sug.staff) return;                     // 提案がなければ入れない
      fills.push({ propertyName: i.propertyName, staff: sug.staff });
    });
    return fills;
  }

  // items → saveAssignments の rows（全行。変わらない行も含める）。
  function buildAssignRows(items) {
    return (items || []).map(function (i) {
      return {
        propertyName: i.propertyName,
        uid:   i.uid || '',
        staff: i.staff || '',
        order: i.order || 0
      };
    });
  }

  // getAbsence の absences[] → { [staffName]: true }（指定日だけに絞る）。
  function absencesToSet(absences, date) {
    var set = {};
    (absences || []).forEach(function (a) {
      if (!a || !a.staffName) return;
      if (date && a.date !== date) return;
      set[a.staffName] = true;
    });
    return set;
  }

  // 休みの集合 → excludeStaff 用の名前配列。
  function absentNames(set) {
    var out = [];
    for (var k in set) {
      if (Object.prototype.hasOwnProperty.call(set, k) && set[k]) out.push(k);
    }
    return out;
  }

  // 休みトグル（純粋）。元の集合は変えず、新しい集合を返す。
  function toggleAbsence(set, name, absent) {
    var next = {};
    for (var k in set) {
      if (Object.prototype.hasOwnProperty.call(set, k) && set[k]) next[k] = true;
    }
    if (absent) next[name] = true;
    else delete next[name];
    return next;
  }

  // 清掃員一覧 → 休みパネルに出す名前（active!==false・重複除去・順序維持）。
  // 文字列の素のリストでも { name, active } のオブジェクトでも受ける。
  function activeCleanerNames(cleaners) {
    var seen = {}, out = [];
    (cleaners || []).forEach(function (c) {
      var isObj = c && typeof c === 'object';
      var name  = isObj ? c.name : c;
      if (!name) return;
      if (isObj && c.active === false) return;
      if (seen[name]) return;
      seen[name] = true;
      out.push(name);
    });
    return out;
  }

  return {
    suggestionsToMap:       suggestionsToMap,
    computeSuggestionFills: computeSuggestionFills,
    buildAssignRows:        buildAssignRows,
    absencesToSet:          absencesToSet,
    absentNames:            absentNames,
    toggleAbsence:          toggleAbsence,
    activeCleanerNames:     activeCleanerNames
  };
});
