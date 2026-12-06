/**
 * PC 管理画面 — 今日の一覧 ビューロジック（純粋関数）
 * pc-admin.html が読み込む。Node.js テスト用に module.exports でエクスポート。
 */
(function(global) {
  'use strict';

  // ── エリア名マップ ─────────────────────────────────────────────────────────
  // pc-admin.html が setAreaMap_() を通じて注入する。
  var _areaMap = [];

  /**
   * setAreaMap_: getAreaSettings が返す areas 配列を保存する。
   * @param {Array<{area:string, displayName:string}>} areas
   */
  function setAreaMap_(areas) {
    _areaMap = Array.isArray(areas) ? areas : [];
  }

  /**
   * getAreaDisplayName_: エリアコードを DisplayName に変換する。
   * マップにない場合は areaCode をそのまま返す。
   * @param {string} areaCode
   * @returns {string}
   */
  function getAreaDisplayName_(areaCode) {
    if (!areaCode) return '';
    for (var i = 0; i < _areaMap.length; i++) {
      if (_areaMap[i] && _areaMap[i].area === areaCode) return _areaMap[i].displayName || areaCode;
    }
    return areaCode;
  }

  /**
   * statusRowClass_: 行の状態に対応する CSS クラス名を返す。
   * 未着手も含め全状態にクラスを付け、完了と未着手を見分けられるようにする。
   * @param {string} status  'DONE' | 'DOING' | 'PROBLEM' | その他(=未着手)
   * @returns {'row-done'|'row-doing'|'row-problem'|'row-todo'}
   */
  function statusRowClass_(status) {
    if (status === 'DONE')    return 'row-done';
    if (status === 'DOING')   return 'row-doing';
    if (status === 'PROBLEM') return 'row-problem';
    return 'row-todo';
  }

  /**
   * sectionStats_: セクション見出しの「残り○件（完了○/○）」を計算する。
   * @param {Array} rows
   * @returns {{ total:number, done:number, remain:number }}
   */
  function sectionStats_(rows) {
    var total = rows.length;
    var done  = 0;
    for (var i = 0; i < rows.length; i++) {
      if (rows[i] && rows[i].status === 'DONE') done++;
    }
    return { total: total, done: done, remain: total - done };
  }

  /**
   * progressUpdatedAt_: 進捗更新（updateProgress）の競合検出トークンを返す。
   * 保存済み行があればその updatedAt、無ければ ''（＝新規行として作成）。
   * board.html の hasSavedRow ? pd.updatedAt : '' と同じ扱い。
   * @param {Object} progressData  { [property]: { status, updatedAt } }
   * @param {string} prop
   * @returns {string}
   */
  function progressUpdatedAt_(progressData, prop) {
    var pd = progressData && progressData[prop];
    return (pd && pd.updatedAt) ? pd.updatedAt : '';
  }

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
   * area ビュー: エリア名昇順、同エリア内は order 昇順
   * staff ビュー（既定）: 担当者名昇順、同担当内は order 昇順
   * @param {Array} rows
   * @param {'staff'|'area'} view
   * @returns {Array} ソート済みの新配列
   */
  function sortRowsForView_(rows, view) {
    var sorted = rows.slice();
    if (view === 'area') {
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
   * エリア別の場合は _areaMap の DisplayName を見出しに使う。
   * @param {Array} rows  PROBLEM / 担当未定 を除いた行
   * @param {'staff'|'area'} view
   * @returns {Array<{key:string, label:string, rows:Array}>}
   */
  function groupRowsForView_(rows, view) {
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
                : (view === 'area'       ? (getAreaDisplayName_(k) || k) : k);
      return { key: k, label: label, rows: groups[k] };
    });
  }

  /**
   * buildVehicleByStaff_: getVehicleBoard の vehicles から「担当者名 → 乗る車スロット一覧」を作る。
   * board.html の同名関数と同じロジック（名前は前後空白のみ取り除いた完全一致、
   * 運転者が同乗者欄に重複していても1件にまとめる）。車別ビューの振り分けに使う。
   * @param {Array} vbVehicles  getVehicleBoard().vehicles
   * @returns {Object}  { [staffName]: Array<{slot, vehicleName, isDriver, driver, members}> }
   */
  function buildVehicleByStaff_(vbVehicles) {
    var map = {};
    (vbVehicles || []).forEach(function(v) {
      ['amSlot', 'pmSlot', 'allSlot'].forEach(function(sk) {
        var s = v[sk];
        if (!s) return;
        var vname = v.vehicleId === 'CARSHARE'
          ? ('タイムズカーシェア' + (v.carshareLabel ? ' ' + v.carshareLabel : ''))
          : v.name;
        var driver = String(s.driver || '').trim();
        var seen = {}, everyone = [];
        [driver].concat(s.passengers || []).forEach(function(n) {
          var t = String(n || '').trim();
          if (t !== '' && !seen[t]) { seen[t] = true; everyone.push(t); }
        });
        everyone.forEach(function(person, idx) {
          var members = everyone.filter(function(_, j) { return j !== idx; });
          if (!map[person]) map[person] = [];
          map[person].push({
            slot:        s.slot,
            vehicleName: vname,
            isDriver:    person === driver,
            driver:      driver,
            members:     members
          });
        });
      });
    });
    return map;
  }

  /**
   * groupRowsByVehicle_: 行（物件）を「担当者が乗る車」でグループ化する（車別ビュー）。
   * 1人が午前・午後で別の車に乗る場合は、最初に見つかった車（primary）に振り分ける
   * （物件が複数グループに重複しないようにして件数を正しく数えられるようにする）。
   * 担当が車に乗っていない物件は「車未割当」にまとめる。
   * @param {Array}  rows        PROBLEM / 担当未定 を除いた行
   * @param {Object} vehByStaff  buildVehicleByStaff_ の戻り値
   * @returns {Array<{key:string, label:string, rows:Array}>}
   */
  function groupRowsByVehicle_(rows, vehByStaff) {
    var vbs    = vehByStaff || {};
    var groups = {};
    var order  = [];
    var meta   = {};
    rows.forEach(function(r) {
      var staff = r.assignedStaff || '';
      var rides = (staff && vbs[staff]) ? vbs[staff] : [];
      var key, vehicleName;
      if (rides.length) {
        vehicleName = rides[0].vehicleName;
        key = vehicleName;
      } else {
        vehicleName = '車未割当';
        key = '__novehicle__';
      }
      if (!groups[key]) {
        groups[key] = [];
        order.push(key);
        meta[key] = { vehicleName: vehicleName, drivers: [], driverSeen: {} };
      }
      groups[key].push(r);
      rides.forEach(function(rd) {
        if (rd.vehicleName === vehicleName && rd.driver && !meta[key].driverSeen[rd.driver]) {
          meta[key].driverSeen[rd.driver] = true;
          meta[key].drivers.push(rd.driver);
        }
      });
    });
    return order.map(function(k) {
      var m = meta[k];
      var label = k === '__novehicle__'
        ? '車未割当'
        : m.vehicleName + (m.drivers.length ? '（運転: ' + m.drivers.join('・') + '）' : '');
      return { key: k, label: label, rows: groups[k] };
    });
  }

  /**
   * buildTileMarks_: 今日の一覧タイル／ドロワーの「リネン(リ)の印」を作る（表示専用）。
   * 黒木の決定で、ゴミ(ゴ)・チェック(チ)の印は廃止。リネンだけを残す。
   * r.linen が 'DONE' なら「リ✓」、'NEED' なら「リ」。それ以外は ''（＝非表示）。
   * GAS 未反映で linen が無い場合も NEED/DONE 以外なので空になる。
   * @param {{linen?: string}} r
   * @returns {string} 印の HTML（無ければ ''）
   */
  function buildTileMarks_(r) {
    if (!r) return '';
    if (r.linen === 'DONE') return '<span class="prog-mark prog-mark-linen-done">リ✓</span>';
    if (r.linen === 'NEED') return '<span class="prog-mark prog-mark-linen">リ</span>';
    return '';
  }

  /**
   * buildTaskCntHtml_: リネンの件数バッジ（表示専用）。未処理(NEED)のリネンがある物件だけ
   * 「リネン1件」を出す。ゴミ・チェックや CleanTasks(taskCount) は数えない。
   * 黒木の決定で「リネンだけを数える」。DONE / 無しは '' （＝非表示）。
   * @param {{linen?: string}} r
   * @returns {string} 件数バッジの HTML（0 件なら ''）
   */
  function buildTaskCntHtml_(r) {
    var n = (r && r.linen === 'NEED') ? 1 : 0;
    return n > 0 ? '<span class="sum-task-cnt">リネン' + n + '件</span>' : '';
  }

  if (typeof module !== 'undefined') {
    module.exports = {
      applySummaryFilters_:  applySummaryFilters_,
      sortRowsForView_:      sortRowsForView_,
      groupRowsForView_:     groupRowsForView_,
      buildVehicleByStaff_:  buildVehicleByStaff_,
      groupRowsByVehicle_:   groupRowsByVehicle_,
      setAreaMap_:           setAreaMap_,
      getAreaDisplayName_:   getAreaDisplayName_,
      statusRowClass_:       statusRowClass_,
      sectionStats_:         sectionStats_,
      progressUpdatedAt_:    progressUpdatedAt_,
      buildTileMarks_:       buildTileMarks_,
      buildTaskCntHtml_:     buildTaskCntHtml_
    };
    return;
  }

  global.PcAdminSummary = {
    applySummaryFilters_:  applySummaryFilters_,
    sortRowsForView_:      sortRowsForView_,
    groupRowsForView_:     groupRowsForView_,
    buildVehicleByStaff_:  buildVehicleByStaff_,
    groupRowsByVehicle_:   groupRowsByVehicle_,
    setAreaMap_:           setAreaMap_,
    getAreaDisplayName_:   getAreaDisplayName_,
    statusRowClass_:       statusRowClass_,
    sectionStats_:         sectionStats_,
    progressUpdatedAt_:    progressUpdatedAt_,
    buildTileMarks_:       buildTileMarks_,
    buildTaskCntHtml_:     buildTaskCntHtml_
  };

})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : {}));
