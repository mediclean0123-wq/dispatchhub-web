/**
 * PC 管理画面 — 手入力予約タブ
 * window.PcManual.mount(container, callApi) で使う。
 * pc-admin.html が「手入力予約」タブとして読み込む。
 *
 * callApi(body): Promise<object>  ← pc-admin.html の callApi と同じシグネチャ
 */
(function(global) {
  'use strict';

  // ── ユーティリティ ───────────────────────────────────────────────────────────

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function todayJst() {
    var d = new Date();
    var jst = new Date(d.getTime() + 9 * 60 * 60 * 1000);
    return jst.toISOString().slice(0, 10);
  }

  // ── CSS ─────────────────────────────────────────────────────────────────────

  var CSS = [
    '.pmn-wrap { font-size: 14px; }',

    '.pmn-toolbar { display: flex; gap: 0.5rem; margin-bottom: 0.75rem;',
    '  flex-wrap: wrap; align-items: center; }',

    '.pmn-btn { padding: 0.4rem 0.9rem; border: 1px solid #00a84f; border-radius: 6px;',
    '  background: #fff; color: #00a84f; cursor: pointer; font-size: 0.85rem;',
    '  font-family: inherit; font-weight: bold; }',
    '.pmn-btn:disabled { opacity: 0.4; cursor: not-allowed; }',
    '.pmn-btn:active:not(:disabled) { opacity: 0.75; }',
    '.pmn-btn-primary { background: #00a84f; color: #fff; }',
    '.pmn-btn-primary:hover:not(:disabled) { background: #008a3f; }',
    '.pmn-btn-sm { font-size: 0.78rem; padding: 0.2rem 0.5rem; border-radius: 5px;',
    '  border: 1px solid #ccc; background: #fff; cursor: pointer; font-family: inherit; white-space: nowrap; }',
    '.pmn-btn-sm:active { opacity: 0.75; }',
    '.pmn-btn-chg { border-color: #90caf9; background: #e3f2fd; color: #1565c0; }',
    '.pmn-btn-del { border-color: #f48fb1; background: #fce4ec; color: #880e4f; }',

    '.pmn-sort-toggle { display: flex; border: 1px solid #e0e0e0; border-radius: 6px; overflow: hidden; }',
    '.pmn-sort-btn { padding: 0.35rem 0.75rem; border: none; background: #fff;',
    '  color: #888; cursor: pointer; font-size: 0.82rem; font-family: inherit; white-space: nowrap; }',
    '.pmn-sort-btn.active { background: #00a84f; color: #fff; }',
    '.pmn-sort-btn:active { opacity: 0.8; }',

    '.pmn-run-now-wrap { display: flex; align-items: center; gap: 0.4rem; margin-left: auto; }',
    '.pmn-run-now-btn { padding: 0.35rem 0.75rem; border: 1.5px solid #81c784;',
    '  border-radius: 6px; background: #f1f8e9; color: #2e7d32; cursor: pointer;',
    '  font-size: 0.82rem; font-family: inherit; font-weight: bold; white-space: nowrap; }',
    '.pmn-run-now-btn:active { background: #c8e6c9; }',
    '.pmn-run-now-btn:disabled { border-color: #9e9e9e; background: #f5f5f5; color: #9e9e9e; cursor: default; }',
    '.pmn-run-now-info { font-size: 0.72rem; color: #888; white-space: nowrap; }',

    '.pmn-run-now-popup { background: #fff; border: 1px solid #a5d6a7; border-radius: 8px;',
    '  padding: 0.75rem 1rem; margin-bottom: 0.75rem; display: flex; gap: 0.75rem;',
    '  align-items: center; flex-wrap: wrap; box-shadow: 0 1px 4px rgba(0,0,0,0.1); }',
    '.pmn-run-now-popup[hidden] { display: none; }',
    '.pmn-run-now-popup p { margin: 0; font-size: 0.85rem; flex: 1; min-width: 200px; }',
    '.pmn-run-now-popup-btns { display: flex; gap: 0.4rem; }',

    '.pmn-form-card { background: #fff; border: 1px solid #c8e6c9; border-radius: 8px;',
    '  padding: 1rem; margin-bottom: 0.75rem; box-shadow: 0 1px 3px rgba(0,0,0,0.07); }',
    '.pmn-form-card[hidden] { display: none; }',
    '.pmn-form-title { font-weight: bold; font-size: 0.95rem; margin-bottom: 0.75rem; color: #2e7d32; }',
    '.pmn-type-row { display: flex; gap: 0.5rem; margin-bottom: 0.75rem; }',
    '.pmn-type-btn { flex: 1; max-width: 120px; padding: 0.4rem 0;',
    '  border: 1.5px solid #ccc; border-radius: 6px; background: #fff; color: #666;',
    '  font-size: 0.88rem; cursor: pointer; font-family: inherit; }',
    '.pmn-type-btn.active { background: #00a84f; color: #fff; border-color: #00a84f; }',
    '.pmn-form-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));',
    '  gap: 0.6rem 1rem; }',
    '.pmn-form-field { display: flex; flex-direction: column; gap: 0.2rem; }',
    '.pmn-form-field label { font-size: 0.8rem; color: #666; }',
    '.pmn-form-input, .pmn-form-sel { padding: 0.4rem 0.5rem; border: 1px solid #ccc;',
    '  border-radius: 6px; font-size: 0.88rem; font-family: inherit; background: #fff; }',
    '.pmn-form-input:focus, .pmn-form-sel:focus { outline: 2px solid #00a84f; outline-offset: 1px; }',
    '.pmn-prop-toggle { font-size: 0.78rem; color: #1976d2; cursor: pointer;',
    '  text-decoration: underline; margin-top: 0.2rem; display: inline-block; }',
    '.pmn-form-btns { display: flex; gap: 0.5rem; margin-top: 0.75rem; flex-wrap: wrap; }',
    '.pmn-form-err { color: #c00; font-size: 0.82rem; margin-top: 0.3rem; }',
    '.pmn-add-log { margin: 0 0 0.5rem; padding: 0; list-style: none; font-size: 0.82rem; }',
    '.pmn-add-log li { padding: 0.1rem 0; color: #2e7d32; }',
    '.pmn-add-log li.log-error { color: #c62828; }',
    '.pmn-sameday-row { display: flex; align-items: center; gap: 0.4rem; padding-top: 0.6rem; }',
    '.pmn-sameday-row label { font-size: 0.88rem; cursor: pointer; }',

    '.pmn-dup-warn { background: #fff8e1; border: 1px solid #ffe082; border-radius: 6px;',
    '  padding: 0.6rem 0.8rem; margin-bottom: 0.5rem; font-size: 0.85rem; color: #5d4037; }',
    '.pmn-dup-warn[hidden] { display: none; }',
    '.pmn-dup-warn-btns { display: flex; gap: 0.5rem; margin-top: 0.4rem; }',

    '.pmn-tbl-wrap { overflow-x: auto; }',
    '.pmn-tbl { width: 100%; border-collapse: collapse; min-width: 700px;',
    '  background: #fff; border-radius: 8px; overflow: hidden;',
    '  box-shadow: 0 1px 3px rgba(0,0,0,0.08); }',
    '.pmn-tbl th { background: #f5f7fa; padding: 0.5rem 0.75rem; text-align: left;',
    '  font-size: 0.8rem; color: #888; border-bottom: 1px solid #e0e0e0; white-space: nowrap; cursor: default; }',
    '.pmn-tbl td { padding: 0.5rem 0.75rem; border-bottom: 1px solid #e0e0e0;',
    '  font-size: 0.88rem; vertical-align: middle; }',
    '.pmn-tbl tr:last-child td { border-bottom: none; }',
    '.pmn-tbl tr.pmn-row-normal:hover td { background: #fafafa; }',
    '.pmn-tbl td.pmn-prop-cell { max-width: 220px; overflow: hidden;',
    '  text-overflow: ellipsis; white-space: nowrap; }',
    '.pmn-tbl td.pmn-action-cell { white-space: nowrap; }',
    '.pmn-tbl td.pmn-status-cell { white-space: nowrap; }',

    '.pmn-badge { display: inline-block; padding: 0.15rem 0.45rem; border-radius: 4px;',
    '  font-size: 0.75rem; font-weight: bold; white-space: nowrap; }',
    '.pmn-badge-add    { background: #e3f2fd; color: #1565c0; }',
    '.pmn-badge-change { background: #fff3cd; color: #856404; }',
    '.pmn-badge-cancel { background: #fce4ec; color: #880e4f; }',
    '.pmn-badge-error  { background: #ffebee; color: #c62828; }',
    '.pmn-badge-spot   { background: #e8f5e9; color: #2e7d32;',
    '  border: 1px solid #a5d6a7; font-size: 0.72rem; vertical-align: middle; }',

    '.pmn-change-row td { background: #f9fbe7 !important; }',
    '.pmn-change-inline { padding: 0.4rem 0 0.1rem; display: flex; gap: 0.5rem; align-items: center; flex-wrap: wrap; }',
    '.pmn-change-inline label { font-size: 0.8rem; color: #666; }',
    '.pmn-change-inline input { padding: 0.3rem 0.5rem; border: 1px solid #ccc; border-radius: 5px;',
    '  font-size: 0.85rem; font-family: inherit; }',

    '.pmn-loading { text-align: center; color: #888; padding: 2rem; font-size: 0.9rem; }',
    '.pmn-err-msg { color: #c00; padding: 0.5rem; font-size: 0.88rem; }',
    '.pmn-empty { text-align: center; color: #888; padding: 2rem; font-size: 0.88rem; }',
    '.pmn-count-label { font-size: 0.82rem; color: #888; white-space: nowrap; }'
  ].join('\n');

  // ── 状態 ─────────────────────────────────────────────────────────────────────

  var state = {
    reservations: null,
    pendingRequests: [],
    cleanScheduleItems: [],
    candidates: [],
    allProperties: [],
    candidatesLoaded: false,
    showAllProps: false,
    sortMode: 'by-date',
    filterProp: '',
    loading: false,
    formOpen: false,
    isSpot: false,
    sameDay: false,
    changeUid: null,
    localAdds: [],
    runNow: { status: 'idle', requestedAt: null, pollCount: 0, pollTimer: null, lastFinishedAt: '', fetchedInitial: false }
  };

  var container;
  var callApiFn;

  // ── mount ─────────────────────────────────────────────────────────────────────

  function mount(el, callApi) {
    container = el;
    callApiFn = callApi;
    injectStyles();
    render();
    loadReservations();
    fetchRunNowStatus();
  }

  function injectStyles() {
    if (document.getElementById('pmn-styles')) return;
    var style = document.createElement('style');
    style.id = 'pmn-styles';
    style.textContent = CSS;
    document.head.appendChild(style);
  }

  // ── 要素参照 ─────────────────────────────────────────────────────────────────

  function $(id) { return container.querySelector('#' + id); }

  // ── render（骨格） ────────────────────────────────────────────────────────────

  function render() {
    container.innerHTML = [
      '<div class="pmn-wrap">',

      /* ── ツールバー ── */
      '<div class="pmn-toolbar">',
      '<button class="pmn-btn pmn-btn-primary" id="pmn-btn-add">+ 追加</button>',
      '<div class="pmn-sort-toggle">',
      '<button class="pmn-sort-btn active" id="pmn-sort-date">清掃日順</button>',
      '<button class="pmn-sort-btn" id="pmn-sort-recent">追加した順</button>',
      '</div>',
      '<span class="pmn-count-label" id="pmn-count"></span>',
      '<div class="pmn-run-now-wrap">',
      '<button class="pmn-run-now-btn" id="pmn-run-now-btn">今すぐ反映</button>',
      '<span class="pmn-run-now-info" id="pmn-run-now-info"></span>',
      '</div>',
      '<button class="pmn-btn" id="pmn-btn-reload">更新</button>',
      '</div>',

      /* ── 今すぐ反映 確認ポップアップ ── */
      '<div class="pmn-run-now-popup" id="pmn-run-now-popup" hidden>',
      '<p>明日以降の手入力予約を変更しました。今すぐ清掃スケジュールに反映しますか？</p>',
      '<div class="pmn-run-now-popup-btns">',
      '<button class="pmn-btn" id="pmn-popup-later">あとで</button>',
      '<button class="pmn-btn pmn-btn-primary" id="pmn-popup-now">今すぐ反映</button>',
      '</div>',
      '</div>',

      /* ── 追加フォーム ── */
      '<div class="pmn-form-card" id="pmn-form-card" hidden>',
      '<div class="pmn-form-title" id="pmn-form-title-label">予約を追加</div>',
      '<ul class="pmn-add-log" id="pmn-add-log" hidden></ul>',
      '<div class="pmn-type-row">',
      '<button class="pmn-type-btn active" id="pmn-type-normal">通常</button>',
      '<button class="pmn-type-btn" id="pmn-type-spot">スポット</button>',
      '</div>',
      '<div class="pmn-dup-warn" id="pmn-dup-warn" hidden>',
      '<div id="pmn-dup-msg"></div>',
      '<div class="pmn-dup-warn-btns">',
      '<button class="pmn-btn pmn-btn-primary" id="pmn-dup-force" style="font-size:0.78rem">それでも保存</button>',
      '<button class="pmn-btn" id="pmn-dup-cancel" style="font-size:0.78rem">戻る</button>',
      '</div>',
      '</div>',
      '<div class="pmn-form-grid" id="pmn-form-grid">',
      '<div class="pmn-form-field">',
      '<label>物件名 <span style="color:#c00">*</span></label>',
      '<select class="pmn-form-sel" id="pmn-form-prop"><option value="">-- 物件を選ぶ --</option></select>',
      '<span class="pmn-prop-toggle" id="pmn-prop-toggle">すべての物件から選ぶ</span>',
      '</div>',
      '<div class="pmn-form-field" id="pmn-spot-content-field">',
      '<label>対応内容 <span style="color:#c00">*</span></label>',
      '<input class="pmn-form-input" type="text" id="pmn-form-content" placeholder="清掃内容など">',
      '</div>',
      '<div class="pmn-form-field">',
      '<label id="pmn-dtend-label">清掃日（チェックアウト） <span style="color:#c00">*</span></label>',
      '<input class="pmn-form-input" type="date" id="pmn-form-dtend">',
      '</div>',
      '<div class="pmn-form-field" id="pmn-dtstart-field">',
      '<label>チェックイン日</label>',
      '<input class="pmn-form-input" type="date" id="pmn-form-dtstart">',
      '</div>',
      '<div class="pmn-form-field" id="pmn-guest-field">',
      '<label>ゲスト名</label>',
      '<input class="pmn-form-input" type="text" id="pmn-form-guest" placeholder="任意">',
      '</div>',
      '<div class="pmn-form-field" id="pmn-memo-field">',
      '<label>メモ</label>',
      '<input class="pmn-form-input" type="text" id="pmn-form-memo" placeholder="任意">',
      '</div>',
      '</div>',
      '<div class="pmn-sameday-row" id="pmn-sameday-row">',
      '<input type="checkbox" id="pmn-sameday-check">',
      '<label for="pmn-sameday-check">同日チェックイン</label>',
      '</div>',
      '<div class="pmn-form-err" id="pmn-form-err" hidden></div>',
      '<div class="pmn-form-btns">',
      '<button class="pmn-btn pmn-btn-primary" id="pmn-form-save">保存</button>',
      '<button class="pmn-btn pmn-btn-primary" id="pmn-form-save-cont" style="background:#43a047;border-color:#43a047">続けて追加</button>',
      '<button class="pmn-btn" id="pmn-form-cancel">キャンセル</button>',
      '</div>',
      '</div>',

      /* ── テーブル ── */
      '<div id="pmn-loading" class="pmn-loading" hidden>読み込み中...</div>',
      '<div id="pmn-err-msg" class="pmn-err-msg" hidden></div>',
      '<div class="pmn-tbl-wrap">',
      '<table class="pmn-tbl" id="pmn-tbl" hidden>',
      '<thead><tr>',
      '<th>#</th>',
      '<th>物件名</th>',
      '<th>清掃日</th>',
      '<th>チェックイン</th>',
      '<th>同日イン</th>',
      '<th>ゲスト名</th>',
      '<th>メモ</th>',
      '<th>状態</th>',
      '<th>操作</th>',
      '</tr></thead>',
      '<tbody id="pmn-tbody"></tbody>',
      '</table>',
      '</div>',
      '<div id="pmn-empty" class="pmn-empty" hidden>手入力予約はありません</div>',

      '</div>'
    ].join('');

    bindEvents();
  }

  function bindEvents() {
    $('pmn-btn-add').addEventListener('click', openAddForm);
    $('pmn-btn-reload').addEventListener('click', function() {
      state.localAdds = [];
      loadReservations();
    });
    $('pmn-sort-date').addEventListener('click', function() {
      state.sortMode = 'by-date';
      renderList();
      updateSortButtons();
    });
    $('pmn-sort-recent').addEventListener('click', function() {
      state.sortMode = 'by-recent';
      renderList();
      updateSortButtons();
    });
    $('pmn-type-normal').addEventListener('click', function() { setType(false); });
    $('pmn-type-spot').addEventListener('click',   function() { setType(true); });
    $('pmn-form-save').addEventListener('click',      function() { submitAdd(false); });
    $('pmn-form-save-cont').addEventListener('click', function() { submitAdd(true); });
    $('pmn-form-cancel').addEventListener('click', closeAddForm);
    $('pmn-prop-toggle').addEventListener('click', togglePropList);
    $('pmn-sameday-check').addEventListener('change', function() {
      state.sameDay = this.checked;
    });
    $('pmn-dup-cancel').addEventListener('click', function() {
      $('pmn-dup-warn').hidden = true;
    });
    $('pmn-run-now-btn').addEventListener('click', callRunNowApi);
    $('pmn-popup-later').addEventListener('click', function() {
      $('pmn-run-now-popup').hidden = true;
    });
    $('pmn-popup-now').addEventListener('click', function() {
      $('pmn-run-now-popup').hidden = true;
      callRunNowApi();
    });
  }

  // ── データ読み込み ────────────────────────────────────────────────────────────

  function loadReservations() {
    state.loading = true;
    $('pmn-loading').hidden = false;
    $('pmn-err-msg').hidden  = true;
    $('pmn-tbl').hidden      = true;
    $('pmn-empty').hidden    = true;

    callApiFn({ action: 'getManualReservations' }).then(function(data) {
      state.loading = false;
      $('pmn-loading').hidden = true;
      if (!data.ok) {
        showErr('データの取得に失敗しました（' + (data.error || '不明') + '）');
        return;
      }
      state.reservations      = data.reservations      || [];
      state.pendingRequests   = data.pendingRequests   || [];
      state.cleanScheduleItems = data.cleanScheduleItems || [];
      renderList();
    }).catch(function(e) {
      state.loading = false;
      $('pmn-loading').hidden = true;
      showErr('通信エラー: ' + (e.message || '不明'));
    });
  }

  function loadCandidates() {
    if (state.candidatesLoaded) { renderPropSelect(); return; }
    callApiFn({ action: 'getManualPropertyCandidates' }).then(function(data) {
      if (!data.ok) return;
      state.candidates      = data.candidates     || [];
      state.allProperties   = data.allProperties  || [];
      state.candidatesLoaded = true;
      if (state.candidates.length === 0) state.showAllProps = true;
      renderPropSelect();
    }).catch(function() {});
  }

  function fetchRunNowStatus() {
    if (state.runNow.fetchedInitial) return;
    state.runNow.fetchedInitial = true;
    callApiFn({ action: 'getRunNowStatus' }).then(function(data) {
      if (data && data.ok && data.lastFinishedAt) {
        state.runNow.lastFinishedAt = data.lastFinishedAt;
        renderRunNow();
      }
    }).catch(function() {});
  }

  // ── リスト表示 ────────────────────────────────────────────────────────────────

  function sortedList() {
    var list = (state.reservations || []).slice();
    if (state.sortMode === 'by-recent') {
      list.reverse();
    } else {
      list.sort(function(a, b) {
        return a.dtend < b.dtend ? -1 : a.dtend > b.dtend ? 1 : 0;
      });
    }
    return list;
  }

  function pendingBadgeHtml(uid) {
    var prs = state.pendingRequests || [];
    for (var i = 0; i < prs.length; i++) {
      var pr = prs[i];
      if (pr.uid !== uid) continue;
      var k   = String(pr.kind   || '').toUpperCase();
      var res = String(pr.result || '').toUpperCase();
      if (res === 'ERROR')           return '<span class="pmn-badge pmn-badge-error">エラー</span>';
      if (k === 'MANUAL_ADD')    return '<span class="pmn-badge pmn-badge-add">追加待ち</span>';
      if (k === 'MANUAL_CHANGE') return '<span class="pmn-badge pmn-badge-change">変更待ち</span>';
      if (k === 'MANUAL_CANCEL') return '<span class="pmn-badge pmn-badge-cancel">キャンセル待ち</span>';
    }
    return '';
  }

  function renderList() {
    if (state.reservations === null) return;
    var list = sortedList();
    updateCountLabel(list.length);
    updateSortButtons();

    if (!list.length) {
      $('pmn-tbl').hidden   = true;
      $('pmn-empty').hidden = false;
      return;
    }
    $('pmn-empty').hidden = true;
    $('pmn-tbl').hidden   = false;

    var tbody = $('pmn-tbody');
    tbody.innerHTML = '';
    list.forEach(function(r, i) {
      var isSpot    = !!(r.note && r.note.startsWith('[SPOT]'));
      var spotBadge = isSpot ? ' <span class="pmn-badge pmn-badge-spot">スポット</span>' : '';
      var statusBadge = pendingBadgeHtml(r.uid);
      var isChanging  = (state.changeUid === r.uid);
      var dtendDisp   = r.dtend   ? esc(r.dtend.slice(5, 10).replace('-', '/')) : '—';
      var dtstart     = !isSpot && r.dtstart ? esc(r.dtstart.slice(5, 10).replace('-', '/')) : '—';
      var sameDayDisp = (!isSpot && r.sameDay === 'Yes') ? '✓' : '';
      var guestDisp   = !isSpot ? esc(r.guestName || '') : '';
      var noteDisp    = !isSpot ? esc(r.note || '') : '';

      var tr = document.createElement('tr');
      tr.className = 'pmn-row-normal';
      tr.innerHTML =
        '<td>' + (i + 1) + '</td>' +
        '<td class="pmn-prop-cell" title="' + esc(r.propName) + '">' + esc(r.propName) + spotBadge + '</td>' +
        '<td>' + dtendDisp + '</td>' +
        '<td>' + dtstart + '</td>' +
        '<td style="text-align:center">' + sameDayDisp + '</td>' +
        '<td>' + guestDisp + '</td>' +
        '<td>' + noteDisp + '</td>' +
        '<td class="pmn-status-cell">' + statusBadge + '</td>' +
        '<td class="pmn-action-cell">' +
        (r.uid ? '<button class="pmn-btn-sm pmn-btn-chg" data-uid="' + esc(r.uid) + '">変更</button> ' +
                 '<button class="pmn-btn-sm pmn-btn-del" data-uid="' + esc(r.uid) + '" data-prop="' + esc(r.propName) + '">削除</button>' : '') +
        '</td>';
      tbody.appendChild(tr);

      if (isChanging) {
        var changeTr = document.createElement('tr');
        changeTr.className = 'pmn-change-row';
        changeTr.id = 'pmn-change-row-' + esc(r.uid);
        changeTr.innerHTML =
          '<td colspan="9"><div class="pmn-change-inline">' +
          '<label>新しいチェックアウト日</label>' +
          '<input type="date" id="pmn-change-dtend-' + esc(r.uid) + '" value="' + esc(r.dtend) + '">' +
          '<button class="pmn-btn-sm pmn-btn-chg" data-uid="' + esc(r.uid) + '" data-prop="' + esc(r.propName) + '" id="pmn-change-submit-' + esc(r.uid) + '">保存</button>' +
          '<button class="pmn-btn-sm" data-uid="' + esc(r.uid) + '" id="pmn-change-close-' + esc(r.uid) + '">閉じる</button>' +
          '</div></td>';
        tbody.appendChild(changeTr);
      }
    });

    tbody.querySelectorAll('.pmn-btn-chg[data-uid]').forEach(function(btn) {
      btn.addEventListener('click', function() {
        var uid = btn.dataset.uid;
        if (btn.id && btn.id.startsWith('pmn-change-submit-')) {
          submitChange(uid, btn.dataset.prop);
        } else {
          state.changeUid = (state.changeUid === uid) ? null : uid;
          renderList();
        }
      });
    });
    tbody.querySelectorAll('.pmn-btn-del[data-uid]').forEach(function(btn) {
      btn.addEventListener('click', function() {
        deleteReservation(btn.dataset.uid, btn.dataset.prop);
      });
    });
    tbody.querySelectorAll('[id^="pmn-change-close-"]').forEach(function(btn) {
      btn.addEventListener('click', function() {
        state.changeUid = null;
        renderList();
      });
    });
  }

  function updateCountLabel(count) {
    var el = $('pmn-count');
    if (!el) return;
    var total = (state.reservations || []).length;
    el.textContent = total ? total + ' 件' : '';
  }

  function updateSortButtons() {
    $('pmn-sort-date').classList.toggle('active',   state.sortMode === 'by-date');
    $('pmn-sort-recent').classList.toggle('active', state.sortMode === 'by-recent');
  }

  // ── 物件 select ───────────────────────────────────────────────────────────────

  function renderPropSelect() {
    var sel = $('pmn-form-prop');
    if (!sel) return;
    var list = state.showAllProps ? state.allProperties : (state.candidates || []);
    var cur  = sel.value;
    sel.innerHTML = '<option value="">-- 物件を選ぶ --</option>' +
      list.map(function(p) {
        return '<option value="' + esc(p) + '"' + (p === cur ? ' selected' : '') + '>' + esc(p) + '</option>';
      }).join('');
    var tog = $('pmn-prop-toggle');
    if (tog) tog.textContent = state.showAllProps ? '← 候補のみ表示' : 'すべての物件から選ぶ';
  }

  function togglePropList() {
    state.showAllProps = !state.showAllProps;
    renderPropSelect();
  }

  // ── 追加フォーム ──────────────────────────────────────────────────────────────

  function openAddForm() {
    state.formOpen = true;
    $('pmn-form-card').hidden = false;
    $('pmn-btn-add').hidden   = true;
    $('pmn-dup-warn').hidden  = true;
    $('pmn-form-err').hidden  = true;
    $('pmn-form-prop').value  = '';
    $('pmn-form-dtend').value  = '';
    $('pmn-form-dtstart').value = '';
    $('pmn-form-content').value = '';
    $('pmn-form-guest').value   = '';
    $('pmn-form-memo').value    = '';
    $('pmn-sameday-check').checked = false;
    state.sameDay = false;
    state.isSpot  = false;
    setType(false);
    clearAddLog();
    loadCandidates();
  }

  function closeAddForm() {
    state.formOpen = false;
    $('pmn-form-card').hidden = true;
    $('pmn-btn-add').hidden   = false;
    $('pmn-dup-warn').hidden  = true;
  }

  function setType(isSpot) {
    state.isSpot = isSpot;
    $('pmn-type-normal').classList.toggle('active', !isSpot);
    $('pmn-type-spot').classList.toggle('active',    isSpot);
    $('pmn-dtstart-field').hidden      = isSpot;
    $('pmn-sameday-row').hidden        = isSpot;
    $('pmn-guest-field').hidden        = isSpot;
    $('pmn-spot-content-field').hidden = !isSpot;
    $('pmn-dtend-label').textContent   = isSpot
      ? '清掃日 *'
      : '清掃日（チェックアウト） *';
  }

  function clearAddLog() {
    var el = $('pmn-add-log');
    if (el) { el.innerHTML = ''; el.hidden = true; }
  }

  function appendAddLog(msg, isError) {
    var el = $('pmn-add-log');
    if (!el) return;
    el.hidden = false;
    var li = document.createElement('li');
    li.textContent = msg;
    if (isError) li.className = 'log-error';
    el.appendChild(li);
  }

  function showFormErr(msg) {
    var el = $('pmn-form-err');
    el.textContent = msg;
    el.hidden = false;
  }

  function showErr(msg) {
    var el = $('pmn-err-msg');
    el.textContent = msg;
    el.hidden = false;
  }

  // ── 重複チェック ──────────────────────────────────────────────────────────────

  /**
   * 重複を検出し、見つかった場合はソースを示す文字列を返す。
   * 重複なし → null
   * 手入力予約と重複 → 'manual'
   * クリーンスケジュール（iCal 由来）と重複 → 'ical'
   * クリーンスケジュール（ソース不明）と重複 → 'schedule'
   */
  function findDuplicate(propName, dtend, excludeUid) {
    var reservations = state.reservations || [];
    for (var i = 0; i < reservations.length; i++) {
      var r = reservations[i];
      if (excludeUid && r.uid === excludeUid) continue;
      if (r.propName === propName && r.dtend === dtend) return 'manual';
    }
    var pending = state.pendingRequests || [];
    for (var j = 0; j < pending.length; j++) {
      var p = pending[j];
      if (p.kind !== 'MANUAL_ADD') continue;
      if (p.propName === propName && p.dtend === dtend) return 'manual';
    }
    var localAdds = state.localAdds || [];
    for (var k = 0; k < localAdds.length; k++) {
      if (localAdds[k].propName === propName && localAdds[k].dtend === dtend) return 'manual';
    }
    var schedItems = state.cleanScheduleItems || [];
    for (var m = 0; m < schedItems.length; m++) {
      var s = schedItems[m];
      if (s.propName === propName && s.dtend === dtend) {
        var src = String(s.source || '').toUpperCase();
        if (src === 'ICAL' || src === 'AIRBNB' || src === 'AIRHOST') return 'ical';
        return 'schedule';
      }
    }
    return null;
  }

  function dupSourceLabel(src) {
    if (src === 'manual')   return '手入力予約と重複しています';
    if (src === 'ical')     return 'iCal 由来の予約と重複しています';
    return '清掃スケジュールの予約と重複しています';
  }

  // ── 保存 ─────────────────────────────────────────────────────────────────────

  function submitAdd(continueAdding) {
    $('pmn-form-err').hidden = true;
    $('pmn-dup-warn').hidden = true;
    var propName = $('pmn-form-prop').value.trim();
    var dtend    = $('pmn-form-dtend').value.trim();
    var isSpot   = state.isSpot;

    if (!propName) { showFormErr('物件名を選んでください'); return; }
    if (!dtend)    { showFormErr('清掃日を入力してください'); return; }
    if (dtend < todayJst()) { showFormErr('清掃日は今日以降にしてください'); return; }

    var resolvedPropName, dtstart, sameDay, guestName, memo;
    if (isSpot) {
      var content = $('pmn-form-content').value.trim();
      if (!content) { showFormErr('対応内容を入力してください'); return; }
      resolvedPropName = propName + content;
      dtstart   = '';
      sameDay   = 'No';
      guestName = '';
      memo      = '[SPOT]';
    } else {
      resolvedPropName = propName;
      dtstart   = $('pmn-form-dtstart').value.trim();
      sameDay   = state.sameDay ? 'Yes' : 'No';
      guestName = $('pmn-form-guest').value.trim();
      memo      = $('pmn-form-memo').value.trim();
    }

    var dupSrc = findDuplicate(resolvedPropName, dtend, null);
    if (dupSrc) {
      $('pmn-dup-msg').textContent = dupSourceLabel(dupSrc) + '。それでも保存しますか？';
      $('pmn-dup-warn').hidden = false;
      $('pmn-dup-force').onclick = function() {
        $('pmn-dup-warn').hidden = true;
        doSaveAdd(resolvedPropName, dtstart, dtend, sameDay, guestName, memo, continueAdding, isSpot);
      };
      return;
    }
    doSaveAdd(resolvedPropName, dtstart, dtend, sameDay, guestName, memo, continueAdding, isSpot);
  }

  function doSaveAdd(propName, dtstart, dtend, sameDay, guestName, memo, continueAdding, isSpot) {
    $('pmn-form-save').disabled      = true;
    $('pmn-form-save-cont').disabled = true;
    callApiFn({
      action: 'saveManualReservation', kind: 'MANUAL_ADD',
      propertyName: propName, dtstart: dtstart, dtend: dtend,
      sameDay: sameDay, guestName: guestName, memo: memo, isSpot: !!isSpot
    }).then(function(data) {
      $('pmn-form-save').disabled      = false;
      $('pmn-form-save-cont').disabled = false;
      if (!data.ok) {
        if (continueAdding) {
          appendAddLog('✗ 保存に失敗しました: ' + (data.error || '不明'), true);
        } else {
          showFormErr('保存に失敗しました: ' + (data.error || '不明'));
        }
        return;
      }
      if (!state.localAdds) state.localAdds = [];
      state.localAdds.push({ propName: propName, dtend: dtend });

      if (continueAdding) {
        var dateLabel = dtend.slice(5, 10).replace('-', '/');
        appendAddLog('✓ ' + propName + ' ' + dateLabel + ' を追加しました（反映待ち）');
        $('pmn-form-dtstart').value  = '';
        $('pmn-form-dtend').value    = '';
        $('pmn-form-content').value  = '';
        $('pmn-form-guest').value    = '';
        $('pmn-form-memo').value     = '';
        $('pmn-sameday-check').checked = false;
        state.sameDay = false;
        $('pmn-dup-warn').hidden = true;
        $('pmn-form-err').hidden = true;
      } else {
        maybeShowRunNowPopup(dtend);
        closeAddForm();
      }
      loadReservations();
    }).catch(function(e) {
      $('pmn-form-save').disabled      = false;
      $('pmn-form-save-cont').disabled = false;
      if (continueAdding) {
        appendAddLog('✗ 通信エラー: ' + (e.message || '不明'), true);
      } else {
        showFormErr('通信エラー: ' + (e.message || '不明'));
      }
    });
  }

  // ── 変更（チェックアウト日） ──────────────────────────────────────────────────

  function submitChange(uid, propName) {
    var inp = document.getElementById('pmn-change-dtend-' + uid);
    if (!inp) return;
    var newDtend = inp.value.trim();
    if (!newDtend) { alert('チェックアウト日を入力してください'); return; }
    if (newDtend < todayJst()) { alert('チェックアウト日は今日以降にしてください'); return; }

    var dupSrc = findDuplicate(propName, newDtend, uid);
    if (dupSrc) {
      if (!confirm(dupSourceLabel(dupSrc) + '。それでも保存しますか？')) return;
    }
    callApiFn({
      action: 'saveManualReservation', kind: 'MANUAL_CHANGE',
      propertyName: propName, uid: uid, dtend: newDtend
    }).then(function(data) {
      if (!data.ok) { alert('保存エラー: ' + (data.error || '不明')); return; }
      maybeShowRunNowPopup(newDtend);
      state.changeUid = null;
      loadReservations();
    }).catch(function(e) {
      alert('通信エラー: ' + (e.message || '不明'));
    });
  }

  // ── 削除 ─────────────────────────────────────────────────────────────────────

  function deleteReservation(uid, propName) {
    if (!confirm('「' + propName + '」の予約を削除しますか？')) return;
    var cxItem  = (state.reservations || []).filter(function(r) { return r.uid === uid; })[0];
    var cxDtend = cxItem ? (cxItem.dtend || '') : '';
    callApiFn({ action: 'deleteManualReservation', uid: uid }).then(function(data) {
      if (!data.ok) { alert('削除エラー: ' + (data.error || '不明')); return; }
      maybeShowRunNowPopup(cxDtend);
      loadReservations();
    }).catch(function(e) {
      alert('通信エラー: ' + (e.message || '不明'));
    });
  }

  // ── 今すぐ反映 ────────────────────────────────────────────────────────────────

  function renderRunNow() {
    var btn  = $('pmn-run-now-btn');
    var info = $('pmn-run-now-info');
    if (!btn || !info) return;
    var rn = state.runNow;
    if (rn.status === 'pending') {
      btn.textContent  = '受付済み';
      btn.disabled     = true;
      info.textContent = 'スケジューラ実行中…（最大8分）';
    } else if (rn.status === 'done') {
      btn.textContent  = '今すぐ反映';
      btn.disabled     = false;
      var t = rn.lastFinishedAt ? rn.lastFinishedAt.slice(11, 16) : '';
      info.textContent = t ? '反映済み ' + t : '反映済み';
    } else {
      btn.textContent  = '今すぐ反映';
      btn.disabled     = false;
      info.textContent = rn.lastFinishedAt ? '最終反映 ' + rn.lastFinishedAt.slice(11, 16) : '';
    }
  }

  function callRunNowApi() {
    if (state.runNow.status === 'pending') return;
    $('pmn-run-now-popup').hidden = true;
    callApiFn({ action: 'requestRunNow' }).then(function(data) {
      if (!data.ok) { alert('エラー: ' + (data.error || '不明')); return; }
      state.runNow.status      = 'pending';
      state.runNow.requestedAt = new Date().toISOString();
      state.runNow.pollCount   = 0;
      renderRunNow();
      schedulePoll();
    }).catch(function(e) {
      alert('エラー: ' + (e.message || '不明'));
    });
  }

  function schedulePoll() {
    if (state.runNow.pollTimer) clearTimeout(state.runNow.pollTimer);
    state.runNow.pollTimer = setTimeout(pollRunNow, 30000);
  }

  function pollRunNow() {
    state.runNow.pollTimer = null;
    if (state.runNow.status !== 'pending') return;
    callApiFn({ action: 'getRunNowStatus' }).then(function(data) {
      if (!data.ok) {
        state.runNow.pollCount++;
        if (state.runNow.pollCount < 10) schedulePoll();
        else { state.runNow.status = 'idle'; renderRunNow(); }
        return;
      }
      var finished = data.lastFinishedAt || '';
      if (finished) state.runNow.lastFinishedAt = finished;
      if (finished && state.runNow.requestedAt && finished > state.runNow.requestedAt) {
        state.runNow.status = 'done';
        renderRunNow();
        return;
      }
      state.runNow.pollCount++;
      renderRunNow();
      if (state.runNow.pollCount < 10) {
        schedulePoll();
      } else {
        state.runNow.status = 'idle';
        renderRunNow();
      }
    }).catch(function() {
      state.runNow.pollCount++;
      if (state.runNow.pollCount < 10) schedulePoll();
      else { state.runNow.status = 'idle'; renderRunNow(); }
    });
  }

  function maybeShowRunNowPopup(date) {
    if (!date || date <= todayJst()) return;
    if (state.runNow.status === 'pending') return;
    $('pmn-run-now-popup').hidden = false;
  }

  // ── グローバルエクスポート ────────────────────────────────────────────────────

  global.PcManual = {
    mount:          mount,
    findDuplicate_: findDuplicate,
    sortedList_:    sortedList
  };

})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : {}));
