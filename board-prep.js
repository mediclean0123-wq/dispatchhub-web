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

  // 自動提案の suggestions[] → 候補つきマップ。suggestionsToMap に runnerUps と
  // 「①②③の候補（提案＋次点、重複除去・最大3人）」を足したもの。既存 suggestionsToMap は変えない。
  // 返り値 { [pn]: { staff, reason, runnerUps:string[], candidates:string[] } }。
  function suggestionsToMapFull(suggestions) {
    var map = {};
    (suggestions || []).forEach(function (s) {
      if (!s || !s.propertyName) return;
      var staff = s.suggestedStaff || '';
      var runnerUps = Array.isArray(s.runnerUps) ? s.runnerUps.filter(function (x) { return x; }) : [];
      var cand = [];
      [staff].concat(runnerUps).forEach(function (n) {
        if (n && cand.indexOf(n) < 0 && cand.length < 3) cand.push(n);
      });
      map[s.propertyName] = { staff: staff, reason: s.reason || '', runnerUps: runnerUps, candidates: cand };
    });
    return map;
  }

  // 候補が出た直後の初期選択＝各空欄行に①（提案の清掃員）を選んだ状態にする。
  // 既に担当がある行・提案（staff）が無い行は選択しない。返り値 { [pn]: staff }。
  function initPicks(items, suggestionMap) {
    var picks = {};
    (items || []).forEach(function (i) {
      if (!i) return;
      if ((i.staff || '').trim()) return;
      var sug = suggestionMap && suggestionMap[i.propertyName];
      if (!sug || !sug.staff) return;
      picks[i.propertyName] = sug.staff;
    });
    return picks;
  }

  // 候補チップの選択切り替え（純粋）。同じ人をもう一度押すと外す（空欄に戻す）。元の集合は変えない。
  function togglePick(picks, pn, staff) {
    var next = {};
    for (var k in picks) {
      if (Object.prototype.hasOwnProperty.call(picks, k) && picks[k]) next[k] = picks[k];
    }
    if (next[pn] === staff) delete next[pn];
    else next[pn] = staff;
    return next;
  }

  // 「決定」で保存する分＝空欄の行のうち選択されている候補だけを [{propertyName, staff}] で返す。
  // 既存担当は上書きしない（空欄のみ・勝手に割り当てない）。
  function pickFills(items, picks) {
    var fills = [];
    (items || []).forEach(function (i) {
      if (!i) return;
      if ((i.staff || '').trim()) return;                 // 既存は上書きしない
      var pick = picks && picks[i.propertyName];
      if (!pick) return;                                  // 外した行は保存しない
      fills.push({ propertyName: i.propertyName, staff: pick });
    });
    return fills;
  }

  // 再提案の入力＝すでに担当が入っている行を currentRows（確定扱い）として送る形 [{uid, staff}]。
  // これを渡すと、残りの空欄だけ提案し直される。
  function currentAssignedRows(items) {
    var out = [];
    (items || []).forEach(function (i) {
      if (!i) return;
      if (!(i.staff || '').trim()) return;
      out.push({ uid: i.uid || '', staff: i.staff });
    });
    return out;
  }

  // ── 車割り（VehicleAssignments）：準備①「車ごと」入力の純関数 ────────────────
  var VEH_LOC_LABELS = { GARAGE: '倉庫', PARKING_METER: 'P メーター', NEARBY_PARKING: '近隣駐車場', IN_SERVICE: '稼働中' };
  function vehicleLocationLabel(loc) { return VEH_LOC_LABELS[loc] || loc || ''; }
  function vehicleSlotLabel(slot) {
    return slot === 'AM' ? '午前' : slot === 'PM' ? '午後' : slot === 'ALL' ? '終日' : (slot || '');
  }
  // 車割りカードに出す「コマ」ラベル。車割りは基本すべて終日なので ALL のときは表示しない（空）。
  // 午前・午後のコマがあるときだけ 午前/午後 を出す。保存の中身（slot=ALL）は変えない。
  function vehicleSlotBadge(slot) {
    return (slot === 'AM' || slot === 'PM') ? vehicleSlotLabel(slot) : '';
  }
  function vehicleSlotKey(vehicleId, carshareLabel, slot) {
    return vehicleId + '|' + (carshareLabel || '') + '|' + slot;
  }
  // P メーターのときだけ次の移動時刻が必要（pc-vehicle.js と同じ）。
  function vehicleNextMoveRequired(location) { return location === 'PARKING_METER'; }

  // getVehicleBoard の vehicles[] → 画面で編集する「1車×1コマ」の行の配列。
  // 所有車：割り当て済みのコマ（ALL/AM/PM）があればそれ、無ければ既定の ALL を1行。
  // カーシェア：allSlot（無ければ既定 ALL）。
  function vehicleEditRows(vb) {
    var rows = [];
    var vehicles = (vb && vb.vehicles) || [];
    vehicles.forEach(function (v) {
      if (!v) return;
      var isCs = v.vehicleId === 'CARSHARE';
      var slots = [];
      [['ALL', v.allSlot], ['AM', v.amSlot], ['PM', v.pmSlot]].forEach(function (p) {
        if (p[1]) slots.push({ slot: p[0], data: p[1] });
      });
      if (!slots.length) slots.push({ slot: 'ALL', data: null });
      slots.forEach(function (s) {
        var d = s.data || {};
        rows.push({
          vehicleId: v.vehicleId, carshareLabel: v.carshareLabel || '',
          name: v.name || (isCs ? (v.carshareLabel || 'カーシェア') : v.vehicleId),
          type: v.type || '', isCarshare: isCs, slot: s.slot,
          rowId: d.rowId || '',
          driver: d.driver || '', driverType: d.driverType || '',
          passengers: Array.isArray(d.passengers) ? d.passengers.slice() : [],
          areaCode: d.areaCode || '', location: d.location || '',
          nextMoveAt: d.nextMoveAt || '', notes: d.notes || ''
        });
      });
    });
    return rows;
  }

  // 編集中の値（dirty）を、ボード由来の行に重ねた実効値。dirty は元を変えない。
  function vehicleEffectiveValues(row, dirtyEntry) {
    var base = {
      driver: row.driver || '', driverType: row.driverType || '',
      passengers: (row.passengers || []).slice(), areaCode: row.areaCode || '',
      location: row.location || '', nextMoveAt: row.nextMoveAt || '', notes: row.notes || ''
    };
    if (!dirtyEntry) return base;
    var out = {};
    for (var k in base) out[k] = base[k];
    for (var k2 in dirtyEntry) {
      if (!Object.prototype.hasOwnProperty.call(dirtyEntry, k2)) continue;
      if (dirtyEntry[k2] === undefined) continue;
      out[k2] = (k2 === 'passengers' && Array.isArray(dirtyEntry[k2])) ? dirtyEntry[k2].slice() : dirtyEntry[k2];
    }
    return out;
  }

  // 乗せる人チップの選択切り替え（純粋）。いれば外す・いなければ足す。元の配列は変えない。
  function togglePassenger(passengers, name) {
    var out = (passengers || []).slice();
    var i = out.indexOf(name);
    if (i >= 0) out.splice(i, 1);
    else out.push(name);
    return out;
  }

  // saveVehicleSlot のリクエスト（pc-vehicle.js と同じ形）。1車×1コマを丸ごと upsert。
  function buildSaveVehicleSlotReq(date, row, vals, knownRowId) {
    var loc = vals.location || '';
    return {
      action: 'saveVehicleSlot', date: date,
      vehicleId: row.vehicleId, carshareLabel: row.carshareLabel || '', slot: row.slot,
      driver: vals.driver || '', driverType: vals.driverType || 'DUAL',
      passengers: vals.passengers || [], areaCode: vals.areaCode || '',
      location: loc, nextMoveAt: loc === 'PARKING_METER' ? (vals.nextMoveAt || '') : '',
      notes: vals.notes || '', knownRowId: knownRowId || ''
    };
  }

  // 保存前チェック：P メーターのときは次の移動時刻 HH:mm 必須。
  function validateVehicleSlot(vals) {
    if ((vals.location || '') === 'PARKING_METER') {
      if (!/^\d{2}:\d{2}$/.test(vals.nextMoveAt || '')) {
        return { ok: false, error: 'P メーターのときは次の移動時刻（HH:mm）を入れてください' };
      }
    }
    return { ok: true };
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
    suggestionsToMapFull:   suggestionsToMapFull,
    initPicks:              initPicks,
    togglePick:             togglePick,
    pickFills:              pickFills,
    currentAssignedRows:    currentAssignedRows,
    vehicleLocationLabel:   vehicleLocationLabel,
    vehicleSlotLabel:       vehicleSlotLabel,
    vehicleSlotBadge:       vehicleSlotBadge,
    vehicleSlotKey:         vehicleSlotKey,
    vehicleNextMoveRequired: vehicleNextMoveRequired,
    vehicleEditRows:        vehicleEditRows,
    vehicleEffectiveValues: vehicleEffectiveValues,
    togglePassenger:        togglePassenger,
    buildSaveVehicleSlotReq: buildSaveVehicleSlotReq,
    validateVehicleSlot:    validateVehicleSlot,
    buildAssignRows:        buildAssignRows,
    absencesToSet:          absencesToSet,
    absentNames:            absentNames,
    toggleAbsence:          toggleAbsence,
    activeCleanerNames:     activeCleanerNames
  };
});
