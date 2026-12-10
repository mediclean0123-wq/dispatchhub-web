/**
 * PC 管理画面 — 配車タブ
 * window.PcVehicle.mount(container, callApi) で使う。
 * pc-admin.html が「配車」タブとして読み込む。
 *
 * callApi(body): Promise<object>  ← pc-admin.html の callApi と同じシグネチャ
 */
(function(global) {
  'use strict';

  // ── Pure functions (Node.js テスト用) ───────────────────────────────────────

  /**
   * nextMoveAt (HH:mm) が nowHhMm から15分以内なら true。
   * 1分でも過ぎていればアラートなし（移動済みとみなす）。
   */
  function isParkingAlert_(nextMoveAt, nowHhMm) {
    if (!nextMoveAt || !/^\d{2}:\d{2}$/.test(nextMoveAt)) return false;
    if (!nowHhMm   || !/^\d{2}:\d{2}$/.test(nowHhMm))   return false;
    var nm = nextMoveAt.split(':');
    var nw = nowHhMm.split(':');
    var nmMin = Number(nm[0]) * 60 + Number(nm[1]);
    var nwMin = Number(nw[0]) * 60 + Number(nw[1]);
    return nmMin >= nwMin && nmMin - nwMin <= 15;
  }

  function slotLabel_(slot) {
    if (slot === 'AM')  return '午前';
    if (slot === 'PM')  return '午後';
    if (slot === 'ALL') return '終日';
    return slot || '';
  }

  function locationLabel_(loc) {
    if (loc === 'GARAGE')         return '倉庫';
    if (loc === 'PARKING_METER')  return 'P メーター';
    if (loc === 'NEARBY_PARKING') return '近隣駐車場';
    if (loc === 'IN_SERVICE')     return '稼働中';
    return loc || '';
  }

  /** 1台のコマ（ALL / AM / PM）を順に並べる。値がある枠だけ返す。 */
  function slotsOf_(v) {
    v = v || {};
    var out = [];
    if (v.allSlot) out.push({ slot: 'ALL', data: v.allSlot });
    if (v.amSlot)  out.push({ slot: 'AM',  data: v.amSlot });
    if (v.pmSlot)  out.push({ slot: 'PM',  data: v.pmSlot });
    return out;
  }

  /**
   * 1台分を「1行」にまとめた読み取り専用の要約（純粋）。
   * 終日（ALL）も午前/午後（AM/PM）も、その車の内容として1つにまとめる。
   * - driver：運転手が1人だけならその名前。午前/午後で別の人なら「午前: X / 午後: Y」。無ければ ''。
   * - passengers：全コマの乗せる人を重複なしでまとめる。
   */
  function summarizeVehicle_(v) {
    v = v || {};
    var isCarshare = v.vehicleId === 'CARSHARE';
    var name = isCarshare ? String(v.carshareLabel || 'カーシェア')
                          : String(v.name || v.vehicleId || '');
    var slots = slotsOf_(v);
    var driverParts = [], seenDrv = {}, uniqueDrivers = [], passengers = [];
    slots.forEach(function(s) {
      var d = (s.data && s.data.driver) ? String(s.data.driver) : '';
      driverParts.push({ slot: s.slot, driver: d });
      if (d && !seenDrv[d]) { seenDrv[d] = true; uniqueDrivers.push(d); }
      var pax = (s.data && Array.isArray(s.data.passengers)) ? s.data.passengers : [];
      pax.forEach(function(p) {
        p = String(p == null ? '' : p);
        if (p && passengers.indexOf(p) < 0) passengers.push(p);
      });
    });
    var driver;
    if (uniqueDrivers.length === 0)      driver = '';
    else if (uniqueDrivers.length === 1) driver = uniqueDrivers[0];
    else driver = driverParts.filter(function(p) { return p.driver; })
                             .map(function(p) { return slotLabel_(p.slot) + ': ' + p.driver; })
                             .join(' / ');
    return { name: name, driver: driver, passengers: passengers, hasData: slots.length > 0 };
  }

  // ── Node.js テスト用エクスポート ─────────────────────────────────────────────
  if (typeof module !== 'undefined') {
    module.exports = {
      isParkingAlert_:   isParkingAlert_,
      slotLabel_:        slotLabel_,
      locationLabel_:    locationLabel_,
      slotsOf_:          slotsOf_,
      summarizeVehicle_: summarizeVehicle_
    };
    return;
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // 以下はブラウザ専用コード
  // ─────────────────────────────────────────────────────────────────────────────

  var V = {
    panelEl:      null,
    callApi:      null,
    date:         '',
    boardData:    null,
    dirty:        {},    // rowKey → { driver, driverType, passengers, areaCode, location, nextMoveAt, notes }
    saving:       {},    // rowKey → true
    refreshTimer: null,
    mounted:      false
  };

  // ── Utilities ────────────────────────────────────────────────────────────────

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function todayJst() {
    var d = new Date(Date.now() + 9 * 60 * 60 * 1000);
    return d.toISOString().slice(0, 10);
  }

  function nowHhMm() {
    var d = new Date(Date.now() + 9 * 60 * 60 * 1000);
    return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0');
  }

  function offsetDate(ymd, days) {
    var d = new Date(ymd + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  }

  function rowKey_(vehicleId, carshareLabel, slot) {
    return vehicleId + '|' + (carshareLabel || '') + '|' + slot;
  }

  function showToast_(msg) {
    var el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(showToast_._t);
    showToast_._t = setTimeout(function() { el.hidden = true; }, 2500);
  }

  // ── State helpers ────────────────────────────────────────────────────────────

  function getSlotData_(vehicleId, carshareLabel, slot) {
    if (!V.boardData) return null;
    var vehicles = V.boardData.vehicles || [];
    for (var i = 0; i < vehicles.length; i++) {
      var v = vehicles[i];
      if (v.vehicleId !== vehicleId || (v.carshareLabel || '') !== (carshareLabel || '')) continue;
      if (slot === 'AM')  return v.amSlot  || null;
      if (slot === 'PM')  return v.pmSlot  || null;
      if (slot === 'ALL') return v.allSlot || null;
    }
    return null;
  }

  function getEffectiveValues_(vehicleId, carshareLabel, slot) {
    var key = rowKey_(vehicleId, carshareLabel, slot);
    if (V.dirty[key]) return V.dirty[key];
    var sd = getSlotData_(vehicleId, carshareLabel, slot);
    if (!sd) {
      return { driver: '', driverType: '', passengers: [], areaCode: '', location: '', nextMoveAt: '', notes: '', rowId: '' };
    }
    return {
      driver:     sd.driver      || '',
      driverType: sd.driverType  || '',
      passengers: Array.isArray(sd.passengers) ? sd.passengers.slice() : [],
      areaCode:   sd.areaCode    || '',
      location:   sd.location    || '',
      nextMoveAt: sd.nextMoveAt  || '',
      notes:      sd.notes       || '',
      rowId:      sd.rowId       || ''
    };
  }

  // ── CSS ──────────────────────────────────────────────────────────────────────

  var CSS = [
    '.veh-ctrl{display:flex;align-items:center;gap:.5rem;flex-wrap:wrap;margin-bottom:.75rem}',
    '.veh-date-label{font-size:1.05rem;font-weight:bold;min-width:7rem}',
    '.veh-nav-btn{padding:.3rem .6rem;border:1px solid var(--border);border-radius:6px;background:var(--card);color:var(--fg);cursor:pointer;font-size:.88rem;font-family:inherit}',
    '.veh-nav-btn:hover{background:var(--th-bg)}',
    '.veh-add-cs{padding:.3rem .8rem;border:1px solid var(--accent);border-radius:6px;background:var(--card);color:var(--accent);cursor:pointer;font-size:.88rem;font-family:inherit;font-weight:bold;margin-left:auto}',
    '.veh-add-cs:hover{background:#e8f3fc}',
    '.veh-op-link{margin-left:auto;color:var(--accent);text-decoration:none;font-size:.88rem;font-weight:bold;white-space:nowrap}',
    '.veh-op-link:hover{text-decoration:underline}',
    '.veh-unset{color:var(--muted)}',
    '.veh-last-upd{font-size:.78rem;color:var(--muted)}',
    '.veh-tbl-wrap{overflow-x:auto}',
    '.veh-tbl{width:100%;border-collapse:collapse;min-width:860px;background:var(--card);border-radius:8px;overflow:hidden;box-shadow:0 2px 6px rgba(30,60,100,.1)}',
    '.veh-tbl--ro{min-width:420px}',
    '.veh-tbl th{background:var(--th-bg);padding:.4rem .5rem;text-align:left;font-size:.78rem;color:var(--muted);border-bottom:1px solid var(--border);white-space:nowrap}',
    '.veh-tbl td{padding:.3rem .5rem;border-bottom:1px solid var(--border);font-size:.84rem;vertical-align:middle}',
    '.veh-tbl tr:last-child td{border-bottom:none}',
    '.veh-vname{font-weight:bold;white-space:nowrap;border-right:2px solid var(--border)}',
    '.veh-row--sep td{border-top:2px solid var(--border)}',
    '.veh-row--alert td{background:#fff3e0!important}',
    '.veh-slot{font-size:.8rem;color:var(--muted);white-space:nowrap}',
    '.veh-sel{font-size:.84rem;font-family:inherit;border:1px solid var(--border);border-radius:4px;padding:.15rem .3rem;background:var(--card);min-width:80px}',
    '.veh-sel:focus{border-color:var(--accent);outline:none}',
    '.veh-inp{font-size:.84rem;font-family:inherit;border:1px solid var(--border);border-radius:4px;padding:.15rem .3rem;background:var(--card)}',
    '.veh-inp:focus{border-color:var(--accent);outline:none}',
    '.veh-chips{display:flex;flex-wrap:wrap;gap:.3rem;align-items:center}',
    '.veh-chip{display:inline-flex;align-items:center;gap:.2rem;background:#e8f3fc;border:1px solid var(--accent);border-radius:12px;padding:.1rem .4rem;font-size:.8rem;white-space:nowrap}',
    '.veh-chip-rm{background:none;border:none;cursor:pointer;color:var(--muted);font-size:.9rem;padding:0 .1rem;line-height:1}',
    '.veh-chip-rm:hover{color:#c00}',
    '.veh-add-pass{font-size:.8rem;font-family:inherit;border:1px dashed var(--border);border-radius:4px;padding:.1rem .3rem;background:var(--card);color:var(--muted);min-width:60px}',
    '.veh-save-btn{padding:.25rem .65rem;border:1px solid var(--accent);border-radius:5px;background:var(--card);color:var(--accent);cursor:pointer;font-size:.82rem;font-family:inherit;white-space:nowrap}',
    '.veh-save-btn:hover{background:var(--accent);color:#fff}',
    '.veh-save-btn:disabled{opacity:.4;cursor:not-allowed}',
    '.veh-del-btn{padding:.25rem .65rem;border:1px solid #c66;border-radius:5px;background:var(--card);color:#c00;cursor:pointer;font-size:.82rem;font-family:inherit;white-space:nowrap;margin-left:.3rem}',
    '.veh-del-btn:hover{background:#fde8e8}',
    '.veh-del-btn:disabled{opacity:.4;cursor:not-allowed}',
    '.veh-err{color:#c00;padding:.75rem;font-size:.88rem}',
    '.veh-loading{text-align:center;padding:2rem;color:var(--muted);font-size:.9rem}'
  ].join('');

  function injectCss_() {
    if (document.getElementById('pc-vehicle-css')) return;
    var el = document.createElement('style');
    el.id  = 'pc-vehicle-css';
    el.textContent = CSS;
    document.head.appendChild(el);
  }

  // ── Rendering helpers ────────────────────────────────────────────────────────

  function buildDriverOpts_(current) {
    var cleaners = (V.boardData && V.boardData.cleaners) || [];
    var html = '<option value="">（未定）</option>';
    var found = false;
    cleaners.forEach(function(c) {
      var sel = c === current ? ' selected' : '';
      html += '<option value="' + esc(c) + '"' + sel + '>' + esc(c) + '</option>';
      if (c === current) found = true;
    });
    if (current && !found) {
      html = '<option value="">（未定）</option><option value="' + esc(current) + '" selected>' + esc(current) + '</option>' +
        cleaners.map(function(c) { return '<option value="' + esc(c) + '">' + esc(c) + '</option>'; }).join('');
    }
    return html;
  }

  function buildAreaOpts_(current) {
    var areas = (V.boardData && V.boardData.areas) || [];
    var html = '<option value="">（未設定）</option>';
    areas.forEach(function(a) {
      html += '<option value="' + esc(a) + '"' + (a === current ? ' selected' : '') + '>' + esc(a) + '</option>';
    });
    return html;
  }

  function buildLocationOpts_(current) {
    var locs = (V.boardData && V.boardData.locations) || [];
    var html = '<option value="">（未設定）</option>';
    locs.forEach(function(l) {
      html += '<option value="' + esc(l) + '"' + (l === current ? ' selected' : '') + '>' + esc(locationLabel_(l)) + '</option>';
    });
    return html;
  }

  function buildPassengerInner_(passengers, cleaners, key) {
    var html = '';
    (passengers || []).forEach(function(p, idx) {
      html += '<span class="veh-chip">' + esc(p) +
        '<button class="veh-chip-rm" data-key="' + esc(key) + '" data-idx="' + idx +
        '" onclick="PcVehicle._removePassenger(this)">×</button></span>';
    });
    var opts = '<option value="">+ 追加</option>';
    (cleaners || []).forEach(function(c) {
      if ((passengers || []).indexOf(c) >= 0) return;
      opts += '<option value="' + esc(c) + '">' + esc(c) + '</option>';
    });
    html += '<select class="veh-add-pass" data-key="' + esc(key) + '" onchange="PcVehicle._addPassenger(this)">' + opts + '</select>';
    return html;
  }

  /**
   * 1コマ分の <td> セルを返す（<tr> なし）。
   * 車名セルは buildVehicleBlock_ 側で追加する。
   */
  function buildRowCells_(v, slot) {
    var vehicleId     = v.vehicleId;
    var carshareLabel = v.carshareLabel || '';
    var isCarshare    = vehicleId === 'CARSHARE';
    var key           = rowKey_(vehicleId, carshareLabel, slot);
    var vals          = getEffectiveValues_(vehicleId, carshareLabel, slot);
    var isSaving      = !!V.saving[key];
    var isDirty       = !!V.dirty[key];
    var cleaners      = (V.boardData && V.boardData.cleaners) || [];

    var nmStyle   = vals.location === 'PARKING_METER' ? '' : 'display:none';
    var dashStyle = vals.location === 'PARKING_METER' ? 'display:none' : '';
    var saveLbl   = isDirty ? '保存 ●' : '保存';
    var disAttr   = isSaving ? ' disabled' : '';

    var actionCell = '<button class="veh-save-btn" data-key="' + esc(key) + '"' + disAttr +
      ' onclick="PcVehicle._save(this)">' + esc(saveLbl) + '</button>';
    if (isCarshare) {
      var savedSlot = getSlotData_(vehicleId, carshareLabel, slot);
      var rowId     = savedSlot ? (savedSlot.rowId || '') : '';
      actionCell += '<button class="veh-del-btn" data-rowid="' + esc(rowId) + '"' + disAttr +
        ' onclick="PcVehicle._delete(this)">削除</button>';
    }

    return '<td class="veh-slot">' + esc(slotLabel_(slot)) + '</td>' +
      '<td><select class="veh-sel" data-key="' + esc(key) + '" data-field="driver"' +
        ' onchange="PcVehicle._onChange(this)">' + buildDriverOpts_(vals.driver) + '</select></td>' +
      '<td><div class="veh-chips" data-pchips="' + esc(key) + '">' +
        buildPassengerInner_(vals.passengers, cleaners, key) + '</div></td>' +
      '<td><select class="veh-sel" data-key="' + esc(key) + '" data-field="areaCode"' +
        ' onchange="PcVehicle._onChange(this)">' + buildAreaOpts_(vals.areaCode) + '</select></td>' +
      '<td><select class="veh-sel" data-key="' + esc(key) + '" data-field="location"' +
        ' onchange="PcVehicle._onLocChange(this)">' + buildLocationOpts_(vals.location) + '</select></td>' +
      '<td><input class="veh-inp veh-nmat" type="text" placeholder="HH:mm" maxlength="5"' +
        ' data-key="' + esc(key) + '" data-field="nextMoveAt"' +
        ' value="' + esc(vals.nextMoveAt) + '"' +
        ' oninput="PcVehicle._onChange(this)" style="width:60px;' + nmStyle + '">' +
        '<span style="color:var(--muted);' + dashStyle + '">—</span></td>' +
      '<td><input class="veh-inp" type="text"' +
        ' data-key="' + esc(key) + '" data-field="notes"' +
        ' value="' + esc(vals.notes) + '"' +
        ' oninput="PcVehicle._onChange(this)" style="min-width:80px;max-width:140px"></td>' +
      '<td style="white-space:nowrap">' + actionCell + '</td>';
  }

  function alertClass_(vehicleId, carshareLabel, slot) {
    var vals = getEffectiveValues_(vehicleId, carshareLabel, slot);
    return vals.location === 'PARKING_METER' && isParkingAlert_(vals.nextMoveAt, nowHhMm())
      ? ' veh-row--alert' : '';
  }

  function buildVehicleBlock_(v) {
    var isCarshare = v.vehicleId === 'CARSHARE';
    var label      = isCarshare ? esc(v.carshareLabel || 'カーシェア') : esc(v.name);

    if (isCarshare) {
      var allAlt = alertClass_('CARSHARE', v.carshareLabel, 'ALL');
      return '<tr class="veh-row--sep' + allAlt + '">' +
        '<td class="veh-vname">' + label + '</td>' +
        buildRowCells_(v, 'ALL') +
        '</tr>';
    }

    var amAlt = alertClass_(v.vehicleId, '', 'AM');
    var pmAlt = alertClass_(v.vehicleId, '', 'PM');
    return '<tr class="veh-row--sep' + amAlt + '">' +
      '<td class="veh-vname" rowspan="2">' + label + '</td>' +
      buildRowCells_(v, 'AM') +
      '</tr>' +
      '<tr' + (pmAlt ? ' class="' + pmAlt.trim() + '"' : '') + '>' +
      buildRowCells_(v, 'PM') +
      '</tr>';
  }

  // 配車タブは読み取り専用（1台1行）。編集はオペレーター②で行う（2026-12-10 決定）。
  function renderTable_() {
    if (!V.boardData) return '<div class="veh-loading">読み込み中...</div>';
    var vehicles = V.boardData.vehicles || [];
    if (!vehicles.length) return '<div class="veh-loading">配車データがありません</div>';

    var rows = '';
    vehicles.forEach(function(v) {
      var s       = summarizeVehicle_(v);
      var drvHtml = s.driver ? esc(s.driver) : '<span class="veh-unset">未設定</span>';
      var paxHtml = s.passengers.length ? esc(s.passengers.join('、')) : '<span class="veh-unset">—</span>';
      rows += '<tr>' +
        '<td class="veh-vname">' + esc(s.name) + '</td>' +
        '<td>' + drvHtml + '</td>' +
        '<td>' + paxHtml + '</td>' +
        '</tr>';
    });

    return '<div class="veh-tbl-wrap"><table class="veh-tbl veh-tbl--ro">' +
      '<thead><tr><th>車</th><th>ドライバー</th><th>乗せる人</th></tr></thead>' +
      '<tbody>' + rows + '</tbody>' +
      '</table></div>';
  }

  function renderBody_() {
    var bodyEl = V.panelEl && V.panelEl.querySelector('.veh-body');
    if (bodyEl) bodyEl.innerHTML = renderTable_();
  }

  function fullRender_() {
    if (!V.panelEl) return;
    V.panelEl.innerHTML =
      '<div class="veh-ctrl">' +
      '<button class="veh-nav-btn" onclick="PcVehicle._nav(-1)">←</button>' +
      '<button class="veh-nav-btn" onclick="PcVehicle._nav(0)">今日</button>' +
      '<button class="veh-nav-btn" onclick="PcVehicle._nav(1)">→</button>' +
      '<span class="veh-date-label">' + esc(V.date) + '</span>' +
      '<span class="veh-last-upd" id="veh-last-upd"></span>' +
      '<a class="veh-op-link" href="operator.html">編集はオペレーターで →</a>' +
      '</div>' +
      '<div class="veh-err" id="veh-err" hidden></div>' +
      '<div class="veh-body">' +
      (V.boardData ? renderTable_() : '<div class="veh-loading">読み込み中...</div>') +
      '</div>';
  }

  function updateLastUpd_() {
    var el = document.getElementById('veh-last-upd');
    if (el) el.textContent = '最終更新: ' + nowHhMm();
  }

  function showErr_(msg) {
    var el = document.getElementById('veh-err');
    if (!el) return;
    el.textContent = msg;
    el.hidden = !msg;
  }

  // ── API ──────────────────────────────────────────────────────────────────────

  function loadBoard_() {
    if (!V.callApi) return;
    showErr_('');
    V.callApi({ action: 'getVehicleBoard', date: V.date }).then(function(r) {
      if (!r.ok) { showErr_('データ取得エラー: ' + (r.error || '不明')); return; }
      V.boardData = r;
      renderBody_();
      updateLastUpd_();
    }).catch(function(e) {
      showErr_('通信エラー: ' + (e.message || '不明'));
    });
  }

  function silentReload_() {
    if (!V.callApi) return;
    if (document.visibilityState !== 'visible') return;
    if (Object.keys(V.dirty).length > 0) return;
    V.callApi({ action: 'getVehicleBoard', date: V.date }).then(function(r) {
      if (!r.ok) return;
      V.boardData = r;
      renderBody_();
      updateLastUpd_();
    }).catch(function() {});
  }

  function startAutoRefresh_() {
    if (V.refreshTimer) clearInterval(V.refreshTimer);
    V.refreshTimer = setInterval(silentReload_, 30000);
  }

  // ── Public action methods ─────────────────────────────────────────────────────

  function _nav(delta) {
    V.date = delta === 0 ? todayJst() : offsetDate(V.date, delta);
    V.boardData = null;
    V.dirty     = {};
    V.saving    = {};
    fullRender_();
    loadBoard_();
  }

  function _onChange(el) {
    var key   = el.getAttribute('data-key');
    var field = el.getAttribute('data-field');
    if (!key || !field) return;
    if (!V.dirty[key]) {
      var pts = key.split('|');
      V.dirty[key] = getEffectiveValues_(pts[0], pts[1], pts[2]);
    }
    V.dirty[key][field] = el.value;
    // Update save button to show dirty state
    var btn = V.panelEl && V.panelEl.querySelector('.veh-save-btn[data-key="' + key + '"]');
    if (btn && !btn.disabled) btn.textContent = '保存 ●';
  }

  function _onLocChange(el) {
    _onChange(el);
    var row = el.closest('tr');
    if (!row) return;
    var nmInput = row.querySelector('.veh-nmat');
    var nmDash  = nmInput && nmInput.nextElementSibling;
    var isPm    = el.value === 'PARKING_METER';
    if (nmInput) nmInput.style.display = isPm ? '' : 'none';
    if (nmDash)  nmDash.style.display  = isPm ? 'none' : '';
  }

  function _addPassenger(selectEl) {
    var key  = selectEl.getAttribute('data-key');
    var name = selectEl.value;
    if (!key || !name) return;
    if (!V.dirty[key]) {
      var pts = key.split('|');
      V.dirty[key] = getEffectiveValues_(pts[0], pts[1], pts[2]);
    }
    if (V.dirty[key].passengers.indexOf(name) < 0) {
      V.dirty[key].passengers.push(name);
    }
    _updatePassengersCell_(key);
  }

  function _removePassenger(btn) {
    var key = btn.getAttribute('data-key');
    var idx = parseInt(btn.getAttribute('data-idx'), 10);
    if (!key || isNaN(idx)) return;
    if (!V.dirty[key]) {
      var pts = key.split('|');
      V.dirty[key] = getEffectiveValues_(pts[0], pts[1], pts[2]);
    }
    V.dirty[key].passengers.splice(idx, 1);
    _updatePassengersCell_(key);
  }

  function _updatePassengersCell_(key) {
    var container = V.panelEl && V.panelEl.querySelector('[data-pchips="' + key + '"]');
    if (!container) return;
    var pts      = key.split('|');
    var vals     = V.dirty[key] || getEffectiveValues_(pts[0], pts[1], pts[2]);
    var cleaners = (V.boardData && V.boardData.cleaners) || [];
    container.innerHTML = buildPassengerInner_(vals.passengers, cleaners, key);
    var btn = V.panelEl && V.panelEl.querySelector('.veh-save-btn[data-key="' + key + '"]');
    if (btn && !btn.disabled) btn.textContent = '保存 ●';
  }

  function _save(btn) {
    var key = btn.getAttribute('data-key');
    if (!key) return;
    var pts           = key.split('|');
    var vehicleId     = pts[0];
    var carshareLabel = pts[1];
    var slot          = pts[2];

    var vals       = getEffectiveValues_(vehicleId, carshareLabel, slot);
    var savedSlot  = getSlotData_(vehicleId, carshareLabel, slot);
    var knownRowId = savedSlot ? (savedSlot.rowId || '') : '';

    V.saving[key] = true;
    btn.disabled  = true;
    btn.textContent = '保存中…';

    V.callApi({
      action:        'saveVehicleSlot',
      date:          V.date,
      vehicleId:     vehicleId,
      carshareLabel: carshareLabel,
      slot:          slot,
      driver:        vals.driver,
      driverType:    vals.driverType || 'DUAL',
      passengers:    vals.passengers,
      areaCode:      vals.areaCode,
      location:      vals.location,
      nextMoveAt:    vals.location === 'PARKING_METER' ? vals.nextMoveAt : '',
      notes:         vals.notes,
      knownRowId:    knownRowId
    }).then(function(r) {
      delete V.saving[key];
      if (!r.ok) {
        if (r.error === 'conflict') {
          showToast_('他の端末で変更されました。再読込してください');
        } else {
          showToast_('保存エラー: ' + (r.error || '不明'));
        }
        renderBody_();
        return;
      }
      delete V.dirty[key];
      // boardData を更新して次の silentReload_ まで stale にならないようにする
      if (V.boardData) {
        var vehicles = V.boardData.vehicles || [];
        for (var i = 0; i < vehicles.length; i++) {
          var v = vehicles[i];
          if (v.vehicleId !== vehicleId || (v.carshareLabel || '') !== carshareLabel) continue;
          var updated = {
            rowId: r.rowId, updatedAt: r.updatedAt,
            driver: vals.driver, driverType: vals.driverType || 'DUAL',
            passengers: vals.passengers, areaCode: vals.areaCode,
            location: vals.location,
            nextMoveAt: vals.location === 'PARKING_METER' ? vals.nextMoveAt : '',
            notes: vals.notes, date: V.date,
            vehicleId: vehicleId, carshareLabel: carshareLabel, slot: slot
          };
          if (slot === 'AM')  v.amSlot  = updated;
          if (slot === 'PM')  v.pmSlot  = updated;
          if (slot === 'ALL') v.allSlot = updated;
          break;
        }
      }
      showToast_('保存しました');
      renderBody_();
      updateLastUpd_();
    }).catch(function(e) {
      delete V.saving[key];
      showToast_('通信エラー: ' + (e.message || '不明'));
      renderBody_();
    });
  }

  function _addCarshare() {
    var label = window.prompt('カーシェアのラベルを入力（例: タイムズカーシェア1）');
    if (!label) return;
    label = label.trim();
    if (!label) return;
    V.callApi({ action: 'addCarshareSlot', date: V.date, carshareLabel: label })
      .then(function(r) {
        if (!r.ok) {
          showToast_(r.error === 'duplicate'
            ? '同じラベルのカーシェアが既に存在します'
            : '追加エラー: ' + (r.error || '不明'));
          return;
        }
        showToast_('カーシェアを追加しました');
        loadBoard_();
      }).catch(function(e) { showToast_('通信エラー: ' + (e.message || '不明')); });
  }

  function _delete(btn) {
    var rowId = btn.getAttribute('data-rowid');
    if (!rowId) return;
    if (!window.confirm('このカーシェア行を削除しますか？')) return;
    btn.disabled = true;
    V.callApi({ action: 'deleteCarshareSlot', rowId: rowId })
      .then(function(r) {
        if (!r.ok) {
          showToast_('削除エラー: ' + (r.error || '不明'));
          btn.disabled = false;
          return;
        }
        showToast_('削除しました');
        loadBoard_();
      }).catch(function(e) {
        showToast_('通信エラー: ' + (e.message || '不明'));
        btn.disabled = false;
      });
  }

  // ── mount ────────────────────────────────────────────────────────────────────

  function mount(panelEl, callApi) {
    if (V.mounted) return;
    V.mounted  = true;
    V.panelEl  = panelEl;
    V.callApi  = callApi;
    V.date     = todayJst();

    injectCss_();
    fullRender_();
    loadBoard_();
    startAutoRefresh_();

    document.addEventListener('visibilitychange', function() {
      if (document.visibilityState === 'visible') silentReload_();
    });
  }

  global.PcVehicle = {
    mount:            mount,
    _nav:             _nav,
    _onChange:        _onChange,
    _onLocChange:     _onLocChange,
    _addPassenger:    _addPassenger,
    _removePassenger: _removePassenger,
    _save:            _save,
    _addCarshare:     _addCarshare,
    _delete:          _delete
  };

})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : {}));
