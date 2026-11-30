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
   * parseCheckinTime_: "10 - 16" のような時間帯文字列を { start, end } に変換する。
   * 全角数字・全角/長音ハイフン類を正規化してから解釈する。
   * "no in"・空欄・解釈できない文字列は null を返す。
   * @param {string} s
   * @returns {{ start: number, end: number }|null}
   */
  function parseCheckinTime_(s) {
    if (!s) return null;
    var n = String(s)
      .replace(/[０-９]/g, function(c) {
        return String.fromCharCode(c.charCodeAt(0) - 0xFF10 + 0x30);
      })
      .replace(/[－ー‐–—―−]/g, '-');
    var m = n.match(/^\s*(\d+)\s*-\s*(\d+)\s*$/);
    if (!m) return null;
    return { start: parseInt(m[1], 10), end: parseInt(m[2], 10) };
  }

  /**
   * sortRowsForView_: ビューに応じて行をソートする。
   * time ビュー:
   *   - checkinTime が全行で空なら order でフォールバック
   *   - "数字 - 数字" 形式: 開始の小さい順、同じなら終了の小さい順
   *   - "no in" / 空欄 / 解釈できない値: 最後にまとめて order 順
   * @param {Array} rows
   * @param {'staff'|'area'|'time'} view
   * @returns {Array} ソート済みの新配列
   */
  function sortRowsForView_(rows, view) {
    var sorted = rows.slice();
    if (view === 'time') {
      var allEmpty = !rows.some(function(r) { return !!r.checkinTime; });
      if (allEmpty) {
        sorted.sort(function(a, b) { return (a.order || 0) - (b.order || 0); });
      } else {
        sorted.sort(function(a, b) {
          var pa = parseCheckinTime_(a.checkinTime);
          var pb = parseCheckinTime_(b.checkinTime);
          if (!pa && !pb) return (a.order || 0) - (b.order || 0);
          if (!pa) return 1;
          if (!pb) return -1;
          if (pa.start !== pb.start) return pa.start - pb.start;
          return pa.end - pb.end;
        });
      }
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
      groupRowsForView_:    groupRowsForView_,
      parseCheckinTime_:    parseCheckinTime_
    };
    return;
  }

  global.PcAdminSummary = {
    applySummaryFilters_: applySummaryFilters_,
    sortRowsForView_:     sortRowsForView_,
    groupRowsForView_:    groupRowsForView_,
    parseCheckinTime_:    parseCheckinTime_
  };

})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : {}));
