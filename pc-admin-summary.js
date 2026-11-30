/**
 * PC 管理画面 — 今日の一覧 ビューロジック（純粋関数）
 * pc-admin.html が読み込む。Node.js テスト用に module.exports でエクスポート。
 */
(function(global) {
  'use strict';

  /**
   * applySummaryFilters_: ステータスフィルタとチップフィルタを適用する。
   * @param {Array}  rows
   * @param {string} statusFilter  '' | 'DONE' | 'DOING' | 'TODO' | 'PROBLEM'
   * @param {{ incomplete: boolean, problem: boolean, unassigned: boolean }} chips
   * @returns {Array}
   */
  function applySummaryFilters_(rows, statusFilter, chips) {
    var out = rows;
    if (statusFilter) {
      out = out.filter(function(r) { return r.status === statusFilter; });
    }
    if (chips.incomplete) {
      out = out.filter(function(r) { return r.status !== 'DONE'; });
    }
    if (chips.problem) {
      out = out.filter(function(r) { return r.status === 'PROBLEM'; });
    }
    if (chips.unassigned) {
      out = out.filter(function(r) { return !r.assignedStaff; });
    }
    return out;
  }

  /**
   * sortRowsForView_: ビューに応じて行をソートする。
   * @param {Array} rows
   * @param {'staff'|'area'|'time'} view
   * @returns {Array} ソート済みの新配列
   */
  function sortRowsForView_(rows, view) {
    var sorted = rows.slice();
    if (view === 'time') {
      // TODO: replace order with checkinTime when getAdminSummary returns it
      sorted.sort(function(a, b) { return (a.order || 0) - (b.order || 0); });
    } else if (view === 'area') {
      sorted.sort(function(a, b) {
        var aA = a.area || '', bA = b.area || '';
        if (aA !== bA) return aA < bA ? -1 : 1;
        return (a.order || 0) - (b.order || 0);
      });
    } else {
      sorted.sort(function(a, b) {
        var aS = a.assignedStaff || '', bS = b.assignedStaff || '';
        if (aS !== bS) return aS < bS ? -1 : 1;
        return (a.order || 0) - (b.order || 0);
      });
    }
    return sorted;
  }

  /**
   * groupRowsForView_: ビューに応じて行をグループ化する。
   * @param {Array} rows  PROBLEM / 担当未定 を除いた行
   * @param {'staff'|'area'|'time'} view
   * @returns {Array<{key:string, label:string, rows:Array}>}
   */
  function groupRowsForView_(rows, view) {
    if (view === 'time') {
      return [{ key: '__time__', label: '', rows: rows }];
    }
    var groups = {};
    var order  = [];
    rows.forEach(function(r) {
      var key = view === 'area'
        ? (r.area || '__none__')
        : (r.assignedStaff || '__unassigned__');
      if (!groups[key]) { groups[key] = []; order.push(key); }
      groups[key].push(r);
    });
    return order.map(function(k) {
      var label = k === '__none__'       ? 'エリアなし'
                : k === '__unassigned__' ? '(未定)'
                : k;
      return { key: k, label: label, rows: groups[k] };
    });
  }

  if (typeof module !== 'undefined') {
    module.exports = {
      applySummaryFilters_: applySummaryFilters_,
      sortRowsForView_:     sortRowsForView_,
      groupRowsForView_:    groupRowsForView_
    };
    return;
  }

  global.PcAdminSummary = {
    applySummaryFilters_: applySummaryFilters_,
    sortRowsForView_:     sortRowsForView_,
    groupRowsForView_:    groupRowsForView_
  };

})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : {}));
