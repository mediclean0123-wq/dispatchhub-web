/**
 * PC 管理画面 — 周辺マスターシート共通編集
 * Phase B: マスタータブを4サブタブに分離
 * window.PcMasterSheets.mount(container, callApi)
 */
(function(global) {
  'use strict';

  // 4つのサブタブ定義
  var SHEET_GROUPS = [
    { id: 'personnel',  label: '人員',       sheets: ['staff', 'master_cleaners'] },
    { id: 'supplies',   label: '備品・リネン', sheets: ['supply_master', 'master_linen_types'] },
    { id: 'properties', label: '物件まわり',  sheets: ['building_map', 'room_list', 'property_defaults', 'manual_property_list', 'master_owners'] },
    // 請求まわりのマスタ（dispatchhub U-2・U-4。報告書 2026-12-22-billing-master-tab.md §2 / 2026-12-22-billing-preview-csv.md）。
    { id: 'billing',    label: '請求',        sheets: ['prop_billing_master', 'partner_master', 'additional_master', 'additional_prop_pricing', 'billing_exclude', 'billing_fixed_items'] },
    { id: 'settings',   label: '設定',        sheets: ['area_settings'] }
  ];

  var CLIENT_CONFIGS = {
    area_settings:        { label: 'エリア設定',         numberCols: ['SortOrder'], boolCols: [] },
    supply_master:        { label: '備品マスター',        numberCols: ['DefaultQty','UnitPrice','UnitCost'], boolCols: ['Enabled'] },
    building_map:         { label: '物件コードマップ',    numberCols: [], boolCols: [] },
    room_list:            { label: '部屋一覧',            numberCols: [], boolCols: ['Enabled'] },
    property_defaults:    { label: '物件デフォルト',      numberCols: [], boolCols: [] },
    manual_property_list: { label: '手動追加物件リスト',  numberCols: [], boolCols: ['Enabled'] },
    master_owners:        { label: 'オーナーマスター',    numberCols: [], boolCols: [] },
    master_linen_types:   { label: 'リネン種別マスター',  numberCols: [], boolCols: [] },
    master_cleaners:      { label: '清掃員マスター',      numberCols: [], boolCols: [] },
    staff:                { label: 'スタッフ',            numberCols: [], boolCols: ['Active'],
                            editableCols: ['Name', 'Lang', 'Active', 'Role'],
                            keyCols: ['LineUserId'] },
    // 請求まわり（id・列名は GAS の設定表 SHEET_CONFIGS_PMS_ に合わせる）
    prop_billing_master:     { label: '物件請求マスタ',     numberCols: ['単価'], boolCols: [] },
    partner_master:          { label: '請求先マスタ',       numberCols: ['備品代行費の金額', 'ゴミ回収の対応費', 'ゴミ回収の袋単価'], boolCols: [] },
    additional_master:       { label: '追加対応マスタ',     numberCols: ['基本額', '数量単価', '清掃費に対する％'], boolCols: [] },
    additional_prop_pricing: { label: '追加対応物件別料金', numberCols: ['基本額'], boolCols: [] },
    billing_exclude:         { label: 'BillingExclude',     numberCols: [], boolCols: [] },
    billing_fixed_items:     { label: '請求固定項目',       numberCols: ['数量', '金額'], boolCols: [] }
  };

  // 案件 段階2：物件・請求先・オーナーの編集は「案件」タブに集約したので、
  // ここ（マスタータブ）では重なる表を閲覧のみにする（直接の追加・編集ボタンを出さない）。
  // GAS 側の書き込みは案件タブが使うため許可のまま＝ここはUIの導線を外すだけ。
  var READONLY_SHEETS_ = {
    prop_billing_master: '案件タブの物件編集',
    partner_master:      '案件タブの請求先編集',
    master_owners:       '案件タブ（請求先を新規登録でオーナーを追加）',
    building_map:        '案件タブ'
  };
  function isReadOnly_(sheetId) { return Object.prototype.hasOwnProperty.call(READONLY_SHEETS_, sheetId); }

  var container_ = null;
  var callApi_   = null;

  var state = {
    serverSheets: [],
    activeGroup:  'personnel',
    sections:     {},       // { [sheetId]: { loaded, loading, rows, header } }
    loadedGroups: {}        // { [groupId]: true }
  };

  // ── mount ──────────────────────────────────────────────────────────────────

  function mount(container, callApi) {
    container_ = container;
    callApi_   = callApi;
    // Reset state on remount
    state.serverSheets = [];
    state.activeGroup  = 'personnel';
    state.sections     = {};
    state.loadedGroups = {};
    container_.innerHTML = '';
    container_.appendChild(buildSkeleton_());
    loadSheetList_();
  }

  // ── UI 骨格 ────────────────────────────────────────────────────────────────

  function buildSkeleton_() {
    var wrap = document.createElement('div');

    // サブタブバー
    var tabHtml = '<div style="display:flex;gap:0;margin-bottom:1rem;border-bottom:2px solid var(--border)">';
    SHEET_GROUPS.forEach(function(g) {
      var isActive = (g.id === state.activeGroup);
      tabHtml +=
        '<button data-group="' + g.id + '" ' +
        'onclick="PcMasterSheets._switchGroup(\'' + g.id + '\')" ' +
        'style="padding:0.5rem 1rem;border:none;cursor:pointer;font-size:0.9rem;font-family:inherit;background:none;' +
        'border-bottom:' + (isActive ? '2px solid var(--accent)' : '2px solid transparent') + ';' +
        'margin-bottom:-2px;' +
        'font-weight:' + (isActive ? '600' : 'normal') + ';' +
        'color:' + (isActive ? 'var(--accent)' : 'inherit') + '">' +
        esc_(g.label) +
        '</button>';
    });
    tabHtml += '</div>';

    // グループ別コンテンツエリア
    var groupsHtml = '';
    SHEET_GROUPS.forEach(function(g) {
      groupsHtml += '<div id="ms-group-' + g.id + '"' + (g.id !== state.activeGroup ? ' hidden' : '') + '>';
      g.sheets.forEach(function(sheetId) {
        groupsHtml += buildSectionHtml_(sheetId);
      });
      groupsHtml += '</div>';
    });

    // 共有モーダル（グループの外に1つ）
    var modalHtml =
      '<div id="ms-modal-bg" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:1000" ' +
      'onclick="PcMasterSheets._closeModal()"></div>' +
      '<div id="ms-modal" style="display:none;position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);' +
      'background:var(--card);border-radius:10px;padding:1.25rem 1.5rem;min-width:min(96vw,460px);' +
      'max-height:90vh;overflow-y:auto;z-index:1001"></div>';

    wrap.innerHTML = tabHtml + groupsHtml + modalHtml;
    return wrap;
  }

  function buildSectionHtml_(sheetId) {
    var cfg   = CLIENT_CONFIGS[sheetId] || {};
    var label = cfg.label || sheetId;
    var readOnly = isReadOnly_(sheetId);
    var roBadge = readOnly
      ? '<span style="font-size:0.78rem;color:var(--muted);border:1px solid var(--border);border-radius:10px;padding:0.05rem 0.5rem">閲覧のみ・編集は' + esc_(READONLY_SHEETS_[sheetId]) + 'から</span>'
      : '';
    return (
      '<div class="ms-section" id="ms-section-' + sheetId + '" style="margin-bottom:2rem">' +
        '<div style="display:flex;align-items:center;gap:0.5rem;margin-bottom:0.6rem;flex-wrap:wrap">' +
          '<h3 style="margin:0;font-size:0.95rem;font-weight:600">' + esc_(label) + '</h3>' +
          roBadge +
          '<input type="text" id="ms-search-' + sheetId + '" placeholder="検索（部分一致）" ' +
            'style="padding:0.3rem 0.6rem;border:1px solid var(--border);border-radius:6px;' +
            'font-size:0.85rem;font-family:inherit;background:var(--card);min-width:160px">' +
          '<button id="ms-btn-add-' + sheetId + '" class="btn-reload" style="font-size:0.82rem;display:none" ' +
            'onclick="PcMasterSheets._addRow(\'' + sheetId + '\')">+ 追加</button>' +
          '<button class="btn-reload" style="font-size:0.82rem" ' +
            'onclick="PcMasterSheets._reload(\'' + sheetId + '\')">更新</button>' +
        '</div>' +
        '<div id="ms-loading-' + sheetId + '" class="loading-inline" hidden>読み込み中...</div>' +
        '<div id="ms-err-' + sheetId + '" class="err-msg" hidden></div>' +
        '<div class="tbl-wrap">' +
          '<table id="ms-table-' + sheetId + '" hidden style="font-size:0.85rem">' +
            '<thead id="ms-thead-' + sheetId + '"></thead>' +
            '<tbody id="ms-tbody-' + sheetId + '"></tbody>' +
          '</table>' +
        '</div>' +
        '<div id="ms-empty-' + sheetId + '" class="msg" hidden>データがありません</div>' +
      '</div>'
    );
  }

  function esc_(s) {
    return String(s == null ? '' : s)
      .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  function $_(id)             { return container_.querySelector('#' + id); }
  function $sec_(sheetId, s)  { return container_.querySelector('#ms-' + s + '-' + sheetId); }

  // ── シート一覧読み込み ─────────────────────────────────────────────────────

  function loadSheetList_() {
    callApi_({ action: 'masterSheetList' }).then(function(r) {
      if (!r.ok) {
        if (r.error === 'unauthorized' && window.showReloginPrompt) { window.showReloginPrompt(); return; }
        return;
      }
      state.serverSheets = r.sheets || [];
      // 追加ボタンの表示制御
      state.serverSheets.forEach(function(s) {
        var addBtn = $sec_(s.id, 'btn-add');
        if (addBtn) addBtn.style.display = (s.exists && s.canAdd && !isReadOnly_(s.id)) ? '' : 'none';
      });
      loadGroup_(state.activeGroup);
    }).catch(function() {});
  }

  // ── グループ切り替え ───────────────────────────────────────────────────────

  function switchGroup_(groupId) {
    if (groupId === state.activeGroup) return;

    // 旧グループを非表示
    var oldGroupEl = container_.querySelector('#ms-group-' + state.activeGroup);
    if (oldGroupEl) oldGroupEl.hidden = true;
    var oldTabEl = container_.querySelector('[data-group="' + state.activeGroup + '"]');
    if (oldTabEl) {
      oldTabEl.style.borderBottom  = '2px solid transparent';
      oldTabEl.style.fontWeight    = 'normal';
      oldTabEl.style.color         = 'inherit';
    }

    state.activeGroup = groupId;

    // 新グループを表示
    var newGroupEl = container_.querySelector('#ms-group-' + groupId);
    if (newGroupEl) newGroupEl.hidden = false;
    var newTabEl = container_.querySelector('[data-group="' + groupId + '"]');
    if (newTabEl) {
      newTabEl.style.borderBottom  = '2px solid var(--accent)';
      newTabEl.style.fontWeight    = '600';
      newTabEl.style.color         = 'var(--accent)';
    }

    if (!state.loadedGroups[groupId]) {
      loadGroup_(groupId);
    }
  }

  function loadGroup_(groupId) {
    var grp = null;
    for (var i = 0; i < SHEET_GROUPS.length; i++) {
      if (SHEET_GROUPS[i].id === groupId) { grp = SHEET_GROUPS[i]; break; }
    }
    if (!grp) return;
    state.loadedGroups[groupId] = true;
    grp.sheets.forEach(function(sheetId) { loadRows_(sheetId); });
  }

  // ── 行一覧読み込み ─────────────────────────────────────────────────────────

  function loadRows_(sheetId) {
    if (!state.sections[sheetId]) state.sections[sheetId] = {};
    var sec = state.sections[sheetId];
    if (sec.loading) return;
    sec.loading = true;

    var loadEl  = $sec_(sheetId, 'loading');
    var errEl   = $sec_(sheetId, 'err');
    var tblEl   = $sec_(sheetId, 'table');
    var emptyEl = $sec_(sheetId, 'empty');

    if (loadEl)  loadEl.hidden  = false;
    if (errEl)   errEl.hidden   = true;
    if (tblEl)   tblEl.hidden   = true;
    if (emptyEl) emptyEl.hidden = true;

    callApi_({ action: 'masterSheetGet', sheetId: sheetId }).then(function(r) {
      sec.loading = false;
      if (loadEl) loadEl.hidden = true;
      if (!r.ok) {
        if (r.error === 'unauthorized' && window.showReloginPrompt) { window.showReloginPrompt(); return; }
        showSecErr_(sheetId, 'データ取得に失敗: ' + (r.error || ''));
        return;
      }
      sec.rows   = r.rows   || [];
      sec.header = r.header || [];
      sec.loaded = true;
      renderTable_(sheetId);
    }).catch(function(e) {
      sec.loading = false;
      if (loadEl) loadEl.hidden = true;
      showSecErr_(sheetId, '通信エラー: ' + (e.message || ''));
    });
  }

  // ── テーブル描画 ───────────────────────────────────────────────────────────

  function renderTable_(sheetId) {
    var sec    = state.sections[sheetId] || {};
    var rows   = sec.rows   || [];
    var header = sec.header || [];
    var cfg    = CLIENT_CONFIGS[sheetId] || {};

    var searchEl = $sec_(sheetId, 'search');
    var search   = searchEl ? searchEl.value.trim().toLowerCase() : '';
    if (search) {
      rows = rows.filter(function(r) {
        return header.some(function(h) {
          return String(r[h] == null ? '' : r[h]).toLowerCase().indexOf(search) >= 0;
        });
      });
    }

    var tblEl   = $sec_(sheetId, 'table');
    var emptyEl = $sec_(sheetId, 'empty');

    if (!rows.length) {
      if (tblEl)   tblEl.hidden   = true;
      if (emptyEl) emptyEl.hidden = false;
      return;
    }

    var serverSheet = null;
    for (var i = 0; i < state.serverSheets.length; i++) {
      if (state.serverSheets[i].id === sheetId) { serverSheet = state.serverSheets[i]; break; }
    }
    var addOnly = (serverSheet && serverSheet.addOnly) || isReadOnly_(sheetId);

    var theadEl = $sec_(sheetId, 'thead');
    var tbodyEl = $sec_(sheetId, 'tbody');
    if (!theadEl || !tbodyEl) return;

    theadEl.innerHTML = '<tr>' +
      header.map(function(h) {
        return '<th style="white-space:nowrap;padding:0.4rem 0.6rem;text-align:left;' +
          'position:sticky;top:0;background:var(--card);z-index:1">' + esc_(h) + '</th>';
      }).join('') +
      '<th style="width:50px;position:sticky;top:0;background:var(--card);z-index:1"></th>' +
      '</tr>';

    tbodyEl.innerHTML = '';
    rows.forEach(function(row) {
      var tr = document.createElement('tr');
      var cells = header.map(function(h) {
        var val     = row[h];
        var display = String(val == null ? '' : val);
        if (cfg.boolCols && cfg.boolCols.indexOf(h) >= 0) {
          display = (String(val).toUpperCase() === 'TRUE') ? '✓' : '—';
        }
        return '<td style="max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;' +
          'padding:0.35rem 0.6rem" title="' + esc_(String(val == null ? '' : val)) + '">' +
          esc_(display) + '</td>';
      }).join('');

      var editBtn = addOnly ? '' :
        '<button class="btn-reload" style="font-size:0.78rem;padding:0.25rem 0.5rem" ' +
        'onclick="PcMasterSheets._editRow(\'' + sheetId + '\',' + row.rowNumber + ')">編集</button>';
      tr.innerHTML = cells + '<td style="padding:0.35rem 0.4rem">' + editBtn + '</td>';
      tbodyEl.appendChild(tr);
    });

    if (emptyEl) emptyEl.hidden = true;
    if (tblEl)   tblEl.hidden   = false;
  }

  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('input', function(e) {
      if (!e.target || !e.target.id) return;
      var m = e.target.id.match(/^ms-search-(.+)$/);
      if (m) renderTable_(m[1]);
    });
  }

  // ── 編集モーダル ───────────────────────────────────────────────────────────

  function editRow_(sheetId, rowNumber) {
    if (isReadOnly_(sheetId)) return;   // 案件 段階2：ここは閲覧のみ
    var sec = state.sections[sheetId] || {};
    var row = null;
    var rows = sec.rows || [];
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].rowNumber === rowNumber) { row = rows[i]; break; }
    }
    if (!row) return;

    var cfg     = CLIENT_CONFIGS[sheetId] || {};
    var keyCols = cfg.keyCols || [];
    var header  = sec.header || [];
    var editCols = cfg.editableCols
      ? header.filter(function(h) { return cfg.editableCols.indexOf(h) >= 0; })
      : header.filter(function(h) { return keyCols.indexOf(h) < 0; });

    var fields = editCols.map(function(h) {
      return buildField_(h, row[h], cfg);
    }).join('');

    var readOnlyInfo = keyCols.length
      ? '<p style="font-size:0.82rem;color:var(--muted);margin-bottom:0.75rem">キー: ' +
        keyCols.map(function(k) { return esc_(k) + ' = ' + esc_(row[k]); }).join(', ') + '</p>'
      : '';

    openModal_(
      '編集',
      readOnlyInfo + '<div id="ms-fields">' + fields + '</div>',
      '<button class="btn-reload" onclick="PcMasterSheets._submitEdit(\'' + sheetId + '\',' + rowNumber + ')">保存</button>' +
      '<button class="btn-reload" onclick="PcMasterSheets._closeModal()" style="margin-left:0.5rem">キャンセル</button>'
    );
  }

  function submitEdit_(sheetId, rowNumber) {
    var sec = state.sections[sheetId] || {};
    var row = null;
    var rows = sec.rows || [];
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].rowNumber === rowNumber) { row = rows[i]; break; }
    }
    if (!row) return;

    var cfg     = CLIENT_CONFIGS[sheetId] || {};
    var keyCols = cfg.keyCols || [];
    var header  = sec.header || [];
    var editCols = cfg.editableCols
      ? header.filter(function(h) { return cfg.editableCols.indexOf(h) >= 0; })
      : header.filter(function(h) { return keyCols.indexOf(h) < 0; });

    var changes = {};
    editCols.forEach(function(h) {
      var inp = container_.querySelector('#ms-field-' + h);
      if (inp) {
        changes[h] = inp.type === 'checkbox' ? String(inp.checked).toUpperCase() : inp.value;
      }
    });

    var expectedKey = {};
    keyCols.forEach(function(k) { expectedKey[k] = row[k]; });

    if (sheetId === 'staff' && changes.Role && changes.Role !== row.Role) {
      if (!confirm('Role を「' + esc_(row.Role) + '」→「' + esc_(changes.Role) + '」に変更します。よろしいですか？')) return;
      callApi_({
        action: 'masterSheetUpdate', sheetId: sheetId,
        rowNumber: rowNumber, expectedKey: expectedKey, rowToken: row.rowToken,
        changes: changes, confirmRoleChange: true
      }).then(function(r) { handleSaveResult_(r, sheetId); }).catch(handleSaveErr_);
      return;
    }

    callApi_({
      action: 'masterSheetUpdate', sheetId: sheetId,
      rowNumber: rowNumber, expectedKey: expectedKey, rowToken: row.rowToken,
      changes: changes
    }).then(function(r) { handleSaveResult_(r, sheetId); }).catch(handleSaveErr_);
  }

  // ── 追加モーダル ───────────────────────────────────────────────────────────

  function addRow_(sheetId) {
    if (isReadOnly_(sheetId)) return;   // 案件 段階2：ここは閲覧のみ
    var serverSheet = null;
    for (var i = 0; i < state.serverSheets.length; i++) {
      if (state.serverSheets[i].id === sheetId) { serverSheet = state.serverSheets[i]; break; }
    }
    if (!serverSheet || !serverSheet.canAdd) return;

    var sec    = state.sections[sheetId] || {};
    var header = sec.header || [];
    var cfg    = CLIENT_CONFIGS[sheetId] || {};

    var fields = header.map(function(h) {
      return buildField_(h, '', cfg);
    }).join('');

    openModal_(
      '追加',
      '<div id="ms-fields">' + fields + '</div>',
      '<button class="btn-reload" onclick="PcMasterSheets._submitAdd(\'' + sheetId + '\')">追加</button>' +
      '<button class="btn-reload" onclick="PcMasterSheets._closeModal()" style="margin-left:0.5rem">キャンセル</button>'
    );
  }

  function submitAdd_(sheetId) {
    var sec    = state.sections[sheetId] || {};
    var header = sec.header || [];
    var changes = {};
    header.forEach(function(h) {
      var inp = container_.querySelector('#ms-field-' + h);
      if (inp) {
        changes[h] = inp.type === 'checkbox' ? String(inp.checked).toUpperCase() : inp.value;
      }
    });

    callApi_({ action: 'masterSheetAdd', sheetId: sheetId, changes: changes })
      .then(function(r) {
        if (!r.ok && r.error === 'duplicate_key') {
          if (confirm('同じキーの行が既にあります。続けて追加しますか？')) {
            callApi_({ action: 'masterSheetAdd', sheetId: sheetId, changes: changes, confirmDuplicate: true })
              .then(function(r2) { handleSaveResult_(r2, sheetId); }).catch(handleSaveErr_);
          }
          return;
        }
        handleSaveResult_(r, sheetId);
      }).catch(handleSaveErr_);
  }

  // ── フィールドビルダー ─────────────────────────────────────────────────────

  function buildField_(colName, value, cfg) {
    var id = 'ms-field-' + colName;
    var boolCols   = cfg.boolCols   || [];
    var numberCols = cfg.numberCols || [];

    var label = '<label style="display:block;font-size:0.82rem;color:var(--muted);margin-bottom:0.2rem">' + esc_(colName) + '</label>';
    var style = 'width:100%;padding:0.4rem 0.5rem;border:1px solid var(--border);border-radius:6px;' +
                'font-size:0.88rem;font-family:inherit;background:var(--card);margin-bottom:0.6rem;box-sizing:border-box';

    if (boolCols.indexOf(colName) >= 0) {
      var checked = (String(value).toUpperCase() === 'TRUE') ? ' checked' : '';
      return '<div>' + label + '<input type="checkbox" id="' + id + '"' + checked + ' style="margin-bottom:0.6rem"></div>';
    }
    if (numberCols.indexOf(colName) >= 0) {
      return '<div>' + label + '<input type="number" id="' + id + '" value="' + esc_(value) + '" min="0" style="' + style + '"></div>';
    }
    if (colName === 'Role') {
      var opts = ['ADMIN', 'CLEANER'].map(function(v) {
        return '<option value="' + v + '"' + (v === value ? ' selected' : '') + '>' + v + '</option>';
      }).join('');
      return '<div>' + label + '<select id="' + id + '" style="' + style + '">' + opts + '</select></div>';
    }
    return '<div>' + label + '<input type="text" id="' + id + '" value="' + esc_(value) + '" style="' + style + '"></div>';
  }

  // ── モーダル制御 ───────────────────────────────────────────────────────────

  function openModal_(title, body, footer) {
    var modal = $_('ms-modal');
    modal.innerHTML =
      '<h3 style="margin-bottom:0.75rem;font-size:1rem">' + esc_(title) + '</h3>' +
      body +
      '<div style="margin-top:1rem;text-align:right">' + footer + '</div>';
    $_('ms-modal-bg').style.display = '';
    modal.style.display = '';
  }

  function closeModal_() {
    $_('ms-modal-bg').style.display = 'none';
    $_('ms-modal').style.display    = 'none';
  }

  // ── 保存結果 ───────────────────────────────────────────────────────────────

  function handleSaveResult_(r, sheetId) {
    if (!r.ok) {
      if (r.error === 'unauthorized' && window.showReloginPrompt) { window.showReloginPrompt(); return; }
      var msg = r.error || '不明なエラー';
      if (r.details) msg += '\n' + r.details.map(function(d) { return d.column + ': ' + d.reason; }).join('\n');
      alert('保存に失敗しました: ' + msg);
      if (r.error === 'conflict') { closeModal_(); loadRows_(sheetId); }
      return;
    }
    closeModal_();
    loadRows_(sheetId);
    if (window.showToast) window.showToast('保存しました');
  }

  function handleSaveErr_(e) {
    alert('通信エラー: ' + (e.message || ''));
  }

  function showSecErr_(sheetId, msg) {
    var errEl = $sec_(sheetId, 'err');
    if (errEl) { errEl.textContent = msg; errEl.hidden = false; }
  }

  // ── 公開 API ──────────────────────────────────────────────────────────────

  global.PcMasterSheets = {
    mount:          mount,
    _switchGroup:   function(groupId)         { switchGroup_(groupId); },
    _addRow:        function(sheetId)          { addRow_(sheetId); },
    _editRow:       function(sheetId, rowNum)  { editRow_(sheetId, rowNum); },
    _submitEdit:    function(sheetId, rowNum)  { submitEdit_(sheetId, rowNum); },
    _submitAdd:     function(sheetId)          { submitAdd_(sheetId); },
    _closeModal:    function()                 { closeModal_(); },
    _reload:        function(sheetId)          { loadRows_(sheetId); }
  };

})(window);
