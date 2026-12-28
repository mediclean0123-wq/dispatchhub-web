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

    '.pmn-subtabs { display: flex; gap: 0.4rem; margin-bottom: 0.75rem; border-bottom: 2px solid #e0e0e0; }',
    '.pmn-subtab { padding: 0.45rem 1rem; border: none; background: none; cursor: pointer;',
    '  font-size: 0.9rem; font-family: inherit; color: #666; border-bottom: 2px solid transparent; margin-bottom: -2px; }',
    '.pmn-subtab.active { color: #00a84f; font-weight: bold; border-bottom-color: #00a84f; }',
    '.pmn-hint { font-size: 0.78rem; color: #888; margin: 0 0 0.6rem; }',
    '.pmn-reason-inline { padding: 0.4rem 0; display: flex; gap: 0.4rem; align-items: center; flex-wrap: wrap; }',
    '.pmn-reason-inline input, .pmn-reason-inline select { padding: 0.3rem 0.5rem; border: 1px solid #ccc; border-radius: 5px; font-size: 0.85rem; font-family: inherit; }',
    '.pmn-btn-cancel { border-color: #f48fb1; background: #fce4ec; color: #880e4f; }',
    '.pmn-btn-undo { border-color: #80cbc4; background: #e0f2f1; color: #00695c; }',
    '.pmn-btn-task { border-color: #a5d6a7; background: #e8f5e9; color: #2e7d32; }',
    '.pmn-src-manual { background: #e3f2fd; color: #1565c0; }',
    '.pmn-src-ical { background: #ede7f6; color: #5e35b1; }',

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
    runNow: { status: 'idle', requestedAt: null, pollCount: 0, pollTimer: null, lastFinishedAt: '', fetchedInitial: false },

    // 清掃の変更・対応ビュー
    view: 'reserve',          // 'reserve' | 'cleans' | 'rooms'
    clDate: null,             // 選択中の日（yyyy-MM-dd）
    clByDate: {},             // getScheduleRange の byDate
    clLoaded: false,
    clLineRequests: [],       // saveScheduleChange の反映待ち
    clCancelPending: {},      // uid -> true（cleanCancel 処理中）
    clUndoPending: {},        // uid -> true（cleanCancelUndo 処理中）
    clOpenUid: null,          // インライン（キャンセル理由/追加対応/日付変更）を開いている uid
    clOpenKind: null,         // 'cancel' | 'task' | 'date'

    // 部屋番号ビュー
    rmRoomList: {},           // 建物コード -> [部屋番号]
    rmRows: [],               // getRoomAssignStatus の raRows
    rmPending: {},            // uid -> true
    rmLoaded: false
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

      /* ── サブタブ（予約 / 清掃の変更・対応 / 部屋番号）── */
      '<div class="pmn-subtabs">',
      '<button class="pmn-subtab active" id="pmn-sub-reserve" data-view="reserve">予約</button>',
      '<button class="pmn-subtab" id="pmn-sub-cleans" data-view="cleans">清掃の変更・対応</button>',
      '<button class="pmn-subtab" id="pmn-sub-rooms" data-view="rooms">部屋番号</button>',
      '</div>',

      /* ── 予約ビュー（手入力予約。今ある機能）── */
      '<div id="pmn-view-reserve">',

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

      '</div>', /* /#pmn-view-reserve */

      /* ── 清掃の変更・対応ビュー（日別。清掃日変更・キャンセル/取消・追加対応）── */
      '<div id="pmn-view-cleans" hidden>',
      '<div class="pmn-toolbar">',
      '<button class="pmn-btn-sm" id="pmn-cl-prev">‹ 前日</button>',
      '<input type="date" class="pmn-form-input" id="pmn-cl-date" style="width:9.5rem">',
      '<button class="pmn-btn-sm" id="pmn-cl-next">翌日 ›</button>',
      '<span class="pmn-count-label" id="pmn-cl-count"></span>',
      '<button class="pmn-btn" id="pmn-cl-reload" style="margin-left:auto">更新</button>',
      '</div>',
      '<div class="pmn-hint">清掃員・ドライバーの割り当ては管理ボードで行います。ここでは清掃日の変更・キャンセル・追加対応のみ。</div>',
      '<div id="pmn-cl-loading" class="pmn-loading" hidden>読み込み中...</div>',
      '<div id="pmn-cl-err" class="pmn-err-msg" hidden></div>',
      '<div class="pmn-tbl-wrap"><table class="pmn-tbl" id="pmn-cl-tbl" hidden>',
      '<thead><tr><th>物件名</th><th>清掃日</th><th>区分</th><th>担当</th><th>対応</th><th>状態</th><th>操作</th></tr></thead>',
      '<tbody id="pmn-cl-tbody"></tbody></table></div>',
      '<div id="pmn-cl-empty" class="pmn-empty" hidden>この日の清掃はありません</div>',
      '</div>', /* /#pmn-view-cleans */

      /* ── 部屋番号ビュー（部屋番号の振り分け）── */
      '<div id="pmn-view-rooms" hidden>',
      '<div class="pmn-toolbar">',
      '<span class="pmn-count-label" id="pmn-rm-count"></span>',
      '<button class="pmn-btn" id="pmn-rm-reload" style="margin-left:auto">更新</button>',
      '</div>',
      '<div class="pmn-hint">部屋番号を選ぶと振り分けます（約5〜10分で担当者にアルバムが届きます）。割り当ては管理ボードと同じ処理です。</div>',
      '<div id="pmn-rm-loading" class="pmn-loading" hidden>読み込み中...</div>',
      '<div id="pmn-rm-err" class="pmn-err-msg" hidden></div>',
      '<div class="pmn-tbl-wrap"><table class="pmn-tbl" id="pmn-rm-tbl" hidden>',
      '<thead><tr><th>清掃日</th><th>建物</th><th>担当</th><th>部屋番号</th><th>状態</th></tr></thead>',
      '<tbody id="pmn-rm-tbody"></tbody></table></div>',
      '<div id="pmn-rm-empty" class="pmn-empty" hidden>部屋番号の振り分け対象はありません</div>',
      '</div>', /* /#pmn-view-rooms */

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

    // サブタブ
    container.querySelectorAll('.pmn-subtab[data-view]').forEach(function(btn) {
      btn.addEventListener('click', function() { switchView(btn.getAttribute('data-view')); });
    });
    // 清掃の変更・対応ビューのツールバー
    $('pmn-cl-prev').addEventListener('click', function() { shiftClDate(-1); });
    $('pmn-cl-next').addEventListener('click', function() { shiftClDate(1); });
    $('pmn-cl-date').addEventListener('change', function() {
      var v = $('pmn-cl-date').value;
      if (v && v < todayJst()) { v = todayJst(); $('pmn-cl-date').value = v; }   // 今日より前は今日に戻す
      state.clDate = v;
      renderCleans();
    });
    $('pmn-cl-reload').addEventListener('click', function() { state.clLoaded = false; loadCleans(); });
    // 部屋番号ビューのツールバー
    $('pmn-rm-reload').addEventListener('click', function() { state.rmLoaded = false; loadRooms(); });
  }

  // ── サブタブ切り替え ───────────────────────────────────────────────────────────

  function switchView(view) {
    if (view !== 'reserve' && view !== 'cleans' && view !== 'rooms') return;
    state.view = view;
    container.querySelectorAll('.pmn-subtab[data-view]').forEach(function(b) {
      b.classList.toggle('active', b.getAttribute('data-view') === view);
    });
    $('pmn-view-reserve').hidden = (view !== 'reserve');
    $('pmn-view-cleans').hidden  = (view !== 'cleans');
    $('pmn-view-rooms').hidden   = (view !== 'rooms');
    if (view === 'cleans' && !state.clLoaded) loadCleans();
    if (view === 'rooms'  && !state.rmLoaded) loadRooms();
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

  // ── 日付ユーティリティ ─────────────────────────────────────────────────────────

  function addDaysStr(ymd, n) {
    var p = String(ymd).split('-');
    var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]));
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }

  // ── 純関数（テスト用）────────────────────────────────────────────────────────

  /** getScheduleRange の byDate から、その日の清掃アイテム配列を返す。 */
  function cleansForDate_(byDate, date) {
    var d = (byDate && byDate[date]) || null;
    return (d && d.items) ? d.items.slice() : [];
  }

  /** iCal の清掃日変更ができるか（手入力でない・明日以降）。board.html と同じ判定。 */
  function canChangeIcalDate_(item, tomorrow) {
    if (!item) return false;
    if (String(item.source || '') === 'MANUAL') return false;   // 手入力は予約タブで
    var base = item.autoDate || item.date || '';
    return !!base && base >= tomorrow;
  }

  /** 建物コードの部屋番号一覧（無ければ []）。 */
  function roomsForBuilding_(roomList, buildingCode) {
    return (roomList && roomList[buildingCode]) ? roomList[buildingCode].slice() : [];
  }

  // ── 清掃の変更・対応ビュー ───────────────────────────────────────────────────

  // 追加対応の種類（管理ボードと同じ4つ）。不正・空は WORK に寄せる。
  var TASK_TYPES_ = ['WORK', 'TIME', 'CARRY', 'OTHER'];
  function normalizeTaskType_(t) {
    var s = String(t == null ? '' : t).trim().toUpperCase();
    return TASK_TYPES_.indexOf(s) >= 0 ? s : 'WORK';
  }

  // 清掃の変更・対応ビューで読み込む日数（今日〜today+この日数）。
  var CLEANS_RANGE_DAYS_ = 60;
  // 空のときのメッセージ。読み込んだ範囲（loadedTo）より先の日なら範囲外の案内、範囲内なら通常の空。
  // （読み込んでいる範囲の外で「清掃はありません」と誤解させないため。）
  function cleansEmptyMessage_(clDate, loadedTo, rangeDays) {
    if (clDate && loadedTo && clDate > loadedTo) {
      return '読み込んだ範囲の外です（今日から' + (rangeDays || CLEANS_RANGE_DAYS_) + '日先まで表示できます）。';
    }
    return 'この日の清掃はありません';
  }

  function showClErr(msg) { var e = $('pmn-cl-err'); if (e) { e.textContent = msg; e.hidden = false; } }

  function shiftClDate(delta) {
    var next = addDaysStr(state.clDate || todayJst(), delta);
    if (next < todayJst()) return;                 // 今日より前へは動かさない
    state.clDate = next;
    $('pmn-cl-date').value = state.clDate;
    renderCleans();
  }

  function loadCleans() {
    state.clLoaded = true;
    if (!state.clDate) state.clDate = todayJst();
    var dateInp = $('pmn-cl-date');
    dateInp.min = todayJst();                       // 今日より前は選べない
    dateInp.value = state.clDate;
    $('pmn-cl-loading').hidden = false; $('pmn-cl-err').hidden = true;
    $('pmn-cl-tbl').hidden = true; $('pmn-cl-empty').hidden = true;
    var from = todayJst(), to = addDaysStr(from, CLEANS_RANGE_DAYS_);
    state.clTo = to;                                // 読み込んだ範囲（範囲外メッセージ用）
    Promise.all([
      callApiFn({ action: 'getScheduleRange', fromDate: from, toDate: to }),
      callApiFn({ action: 'getCancelStatus' }).catch(function() { return { ok: false }; })
    ]).then(function(res) {
      var sr = res[0] || {}, cs = res[1] || {};
      $('pmn-cl-loading').hidden = true;
      if (!sr.ok) { showClErr('一覧の取得に失敗しました（' + (sr.error || '不明') + '）'); return; }
      state.clByDate       = sr.byDate || {};
      state.clLineRequests = sr.lineRequests || [];
      if (cs && cs.ok) {
        state.clCancelPending = cs.pendingCancelByUid || {};
        state.clUndoPending   = cs.pendingUndoByUid   || {};
      }
      renderCleans();
    }).catch(function(e) {
      $('pmn-cl-loading').hidden = true;
      showClErr('通信エラー: ' + (e.message || '不明'));
    });
  }

  function clStatusBadge(item) {
    var uid = item.uid;
    if (state.clCancelPending[uid]) return '<span class="pmn-badge pmn-badge-cancel">処理中（キャンセル）</span>';
    if (state.clUndoPending[uid])   return '<span class="pmn-badge pmn-badge-change">処理中（取消）</span>';
    var lr = (state.clLineRequests || []).filter(function(r) { return r.uid === uid; })[0];
    if (lr) {
      var res = String(lr.result || '').toUpperCase();
      if (res === 'ERROR') return '<span class="pmn-badge pmn-badge-error">反映に失敗</span>';
      return '<span class="pmn-badge pmn-badge-change">反映待ち（最大5分）</span>';
    }
    if (item.cancelled) return '<span class="pmn-badge pmn-badge-cancel">キャンセル済み</span>';
    return '';
  }

  function renderCleans() {
    if (!state.clLoaded) return;
    var items = cleansForDate_(state.clByDate, state.clDate);
    $('pmn-cl-count').textContent = items.length ? items.length + ' 件' : '';
    if (!items.length) {
      $('pmn-cl-tbl').hidden = true;
      var emptyEl = $('pmn-cl-empty');
      emptyEl.textContent = cleansEmptyMessage_(state.clDate, state.clTo, CLEANS_RANGE_DAYS_);
      emptyEl.hidden = false;
      return;
    }
    $('pmn-cl-empty').hidden = true; $('pmn-cl-tbl').hidden = false;
    var tomorrow = addDaysStr(todayJst(), 1);
    var today = todayJst();
    var tbody = $('pmn-cl-tbody');
    tbody.innerHTML = '';
    items.forEach(function(item) {
      var uid = item.uid || '';
      var srcBadge = (String(item.source || '') === 'MANUAL')
        ? '<span class="pmn-badge pmn-src-manual">手入力</span>' : '<span class="pmn-badge pmn-src-ical">iCal</span>';
      var dateDisp = item.date ? esc(String(item.date).slice(5).replace('-', '/')) : '—';
      var pending  = !!(state.clCancelPending[uid] || state.clUndoPending[uid]);
      var acts = '';
      if (uid && !pending) {
        if (item.cancelled) {
          acts += '<button class="pmn-btn-sm pmn-btn-undo" data-cl-undo="' + esc(uid) + '">取り消し</button> ';
        } else if (item.date >= today) {
          acts += '<button class="pmn-btn-sm pmn-btn-cancel" data-cl-cancel="' + esc(uid) + '">キャンセル</button> ';
        }
        acts += '<button class="pmn-btn-sm pmn-btn-task" data-cl-task="' + esc(uid) + '">追加対応</button> ';
        if (canChangeIcalDate_(item, tomorrow) && !item.cancelled) {
          acts += '<button class="pmn-btn-sm pmn-btn-chg" data-cl-date="' + esc(uid) + '">清掃日変更</button>';
        }
      }
      var tr = document.createElement('tr');
      tr.className = 'pmn-row-normal';
      tr.innerHTML =
        '<td class="pmn-prop-cell" title="' + esc(item.propertyName) + '">' + esc(item.propertyName) + '</td>' +
        '<td>' + dateDisp + '</td>' +
        '<td>' + srcBadge + '</td>' +
        '<td>' + esc(item.staff || '') + '</td>' +
        '<td style="text-align:center">' + (item.taskCount ? esc(item.taskCount) : '') + '</td>' +
        '<td class="pmn-status-cell">' + clStatusBadge(item) + '</td>' +
        '<td class="pmn-action-cell">' + acts + '</td>';
      tbody.appendChild(tr);

      if (state.clOpenUid === uid && state.clOpenKind) {
        var inlineTr = document.createElement('tr');
        inlineTr.className = 'pmn-change-row';
        inlineTr.innerHTML = '<td colspan="7">' + clInlineHtml(item) + '</td>';
        tbody.appendChild(inlineTr);
      }
    });
    bindCleanEvents();
  }

  function clInlineHtml(item) {
    var uid = esc(item.uid);
    if (state.clOpenKind === 'cancel') {
      return '<div class="pmn-reason-inline">' +
        '<label>キャンセル理由</label>' +
        '<input type="text" id="pmn-cl-reason-' + uid + '" placeholder="理由（任意・最大100字）" maxlength="100" style="min-width:16rem">' +
        '<button class="pmn-btn-sm pmn-btn-cancel" data-cl-cancel-ok="' + uid + '">キャンセルする</button>' +
        '<button class="pmn-btn-sm" data-cl-close="1">閉じる</button></div>';
    }
    if (state.clOpenKind === 'task') {
      return '<div class="pmn-reason-inline">' +
        '<label>種類</label>' +
        '<select id="pmn-cl-tasktype-' + uid + '">' +
          '<option value="WORK">作業追加（WORK）</option>' +
          '<option value="TIME">時間変更（TIME）</option>' +
          '<option value="CARRY">持ち込み（CARRY）</option>' +
          '<option value="OTHER">その他（OTHER）</option>' +
        '</select>' +
        '<label>追加対応の内容</label>' +
        '<input type="text" id="pmn-cl-task-' + uid + '" placeholder="内容（最大200字）" maxlength="200" style="min-width:18rem">' +
        '<label><input type="checkbox" id="pmn-cl-photo-' + uid + '"> 写真必須</label>' +
        '<button class="pmn-btn-sm pmn-btn-task" data-cl-task-ok="' + uid + '">登録</button>' +
        '<button class="pmn-btn-sm" data-cl-close="1">閉じる</button></div>';
    }
    if (state.clOpenKind === 'date') {
      var base = item.autoDate || item.date || '';
      return '<div class="pmn-reason-inline">' +
        '<label>新しい清掃日</label>' +
        '<input type="date" id="pmn-cl-newdate-' + uid + '" value="' + esc(base) + '">' +
        '<button class="pmn-btn-sm pmn-btn-chg" data-cl-date-ok="' + uid + '">変更する</button>' +
        '<button class="pmn-btn-sm" data-cl-close="1">閉じる</button></div>';
    }
    return '';
  }

  function openClInline(uid, kind) {
    state.clOpenUid = (state.clOpenUid === uid && state.clOpenKind === kind) ? null : uid;
    state.clOpenKind = state.clOpenUid ? kind : null;
    renderCleans();
  }

  function clItemByUid(uid) {
    return cleansForDate_(state.clByDate, state.clDate).filter(function(i) { return i.uid === uid; })[0] || null;
  }

  function bindCleanEvents() {
    var tbody = $('pmn-cl-tbody');
    tbody.querySelectorAll('[data-cl-cancel]').forEach(function(b) { b.addEventListener('click', function() { openClInline(b.getAttribute('data-cl-cancel'), 'cancel'); }); });
    tbody.querySelectorAll('[data-cl-undo]').forEach(function(b) { b.addEventListener('click', function() { submitCleanUndo(b.getAttribute('data-cl-undo')); }); });
    tbody.querySelectorAll('[data-cl-task]').forEach(function(b) { b.addEventListener('click', function() { openClInline(b.getAttribute('data-cl-task'), 'task'); }); });
    tbody.querySelectorAll('[data-cl-date]').forEach(function(b) { b.addEventListener('click', function() { openClInline(b.getAttribute('data-cl-date'), 'date'); }); });
    tbody.querySelectorAll('[data-cl-close]').forEach(function(b) { b.addEventListener('click', function() { state.clOpenUid = null; state.clOpenKind = null; renderCleans(); }); });
    tbody.querySelectorAll('[data-cl-cancel-ok]').forEach(function(b) { b.addEventListener('click', function() { submitCleanCancel(b.getAttribute('data-cl-cancel-ok')); }); });
    tbody.querySelectorAll('[data-cl-task-ok]').forEach(function(b) { b.addEventListener('click', function() { submitCleanTask(b.getAttribute('data-cl-task-ok')); }); });
    tbody.querySelectorAll('[data-cl-date-ok]').forEach(function(b) { b.addEventListener('click', function() { submitCleanDateChange(b.getAttribute('data-cl-date-ok')); }); });
  }

  function submitCleanCancel(uid) {
    var reasonEl = document.getElementById('pmn-cl-reason-' + uid);
    var reason = reasonEl ? reasonEl.value.trim() : '';
    callApiFn({ action: 'cleanCancel', uid: uid, reason: reason }).then(function(data) {
      if (!data.ok) { alert('キャンセルに失敗しました: ' + (data.error || '不明')); return; }
      state.clCancelPending[uid] = true;
      state.clOpenUid = null; state.clOpenKind = null;
      renderCleans();
    }).catch(function(e) { alert('通信エラー: ' + (e.message || '不明')); });
  }

  function submitCleanUndo(uid) {
    callApiFn({ action: 'cleanCancelUndo', uid: uid }).then(function(data) {
      if (!data.ok) { alert('取り消しに失敗しました: ' + (data.error || '不明')); return; }
      state.clUndoPending[uid] = true;
      renderCleans();
    }).catch(function(e) { alert('通信エラー: ' + (e.message || '不明')); });
  }

  function submitCleanTask(uid) {
    var item = clItemByUid(uid);
    if (!item) return;
    var typeEl = document.getElementById('pmn-cl-tasktype-' + uid);
    var type = normalizeTaskType_(typeEl ? typeEl.value : 'WORK');
    var contentEl = document.getElementById('pmn-cl-task-' + uid);
    var content = contentEl ? contentEl.value.trim() : '';
    if (!content) { alert('追加対応の内容を入力してください'); return; }
    var photoEl = document.getElementById('pmn-cl-photo-' + uid);
    callApiFn({
      action: 'addCleanTask', propertyName: item.propertyName,
      type: type, content: content, photoRequired: !!(photoEl && photoEl.checked),
      targetMode: 'DATE', targetDate: item.date
    }).then(function(data) {
      if (!data.ok) { alert('登録に失敗しました: ' + (data.error || '不明')); return; }
      state.clOpenUid = null; state.clOpenKind = null;
      state.clLoaded = false; loadCleans();   // taskCount を取り直す
    }).catch(function(e) { alert('通信エラー: ' + (e.message || '不明')); });
  }

  function submitCleanDateChange(uid) {
    var item = clItemByUid(uid);
    if (!item) return;
    var inp = document.getElementById('pmn-cl-newdate-' + uid);
    var newDate = inp ? inp.value.trim() : '';
    if (!newDate) { alert('新しい清掃日を入力してください'); return; }
    if (newDate < addDaysStr(todayJst(), 1)) { alert('清掃日は明日以降にしてください'); return; }
    callApiFn({
      action: 'saveScheduleChange', kind: 'CHANGE', uid: uid,
      propertyName: item.propertyName, oldDate: item.autoDate || item.date, newDate: newDate
    }).then(function(data) {
      if (!data.ok) { alert('清掃日の変更に失敗しました: ' + (data.error || '不明')); return; }
      state.clLineRequests.push({ uid: uid, kind: 'CHANGE', propertyName: item.propertyName, newDate: newDate, result: 'PENDING' });
      state.clOpenUid = null; state.clOpenKind = null;
      renderCleans();
    }).catch(function(e) { alert('通信エラー: ' + (e.message || '不明')); });
  }

  // ── 部屋番号ビュー ─────────────────────────────────────────────────────────────

  function showRmErr(msg) { var e = $('pmn-rm-err'); if (e) { e.textContent = msg; e.hidden = false; } }

  function loadRooms() {
    state.rmLoaded = true;
    $('pmn-rm-loading').hidden = false; $('pmn-rm-err').hidden = true;
    $('pmn-rm-tbl').hidden = true; $('pmn-rm-empty').hidden = true;
    Promise.all([
      callApiFn({ action: 'getRoomList' }),
      callApiFn({ action: 'getRoomAssignStatus' })
    ]).then(function(res) {
      $('pmn-rm-loading').hidden = true;
      var rl = res[0] || {}, ras = res[1] || {};
      if (!rl.ok || !ras.ok) { showRmErr('部屋情報の取得に失敗しました'); return; }
      state.rmRoomList = rl.rooms || {};
      state.rmRows     = ras.rows || [];
      renderRooms();
    }).catch(function(e) {
      $('pmn-rm-loading').hidden = true;
      showRmErr('通信エラー: ' + (e.message || '不明'));
    });
  }

  function renderRooms() {
    if (!state.rmLoaded) return;
    var rows = state.rmRows || [];
    $('pmn-rm-count').textContent = rows.length ? rows.length + ' 件' : '';
    if (!rows.length) { $('pmn-rm-tbl').hidden = true; $('pmn-rm-empty').hidden = false; return; }
    $('pmn-rm-empty').hidden = true; $('pmn-rm-tbl').hidden = false;
    var tbody = $('pmn-rm-tbody');
    tbody.innerHTML = '';
    rows.forEach(function(r) {
      var uid = r.uid || '';
      var rooms = roomsForBuilding_(state.rmRoomList, r.buildingCode);
      var pending = !!(state.rmPending[uid] || r.pending);
      var dateDisp = r.date ? esc(String(r.date).slice(5).replace('-', '/')) : '—';
      var status = pending ? '<span class="pmn-badge pmn-badge-change">⏳ 反映待ち（約5〜10分）</span>'
        : (r.locked ? '<span class="pmn-badge">—</span>' : (r.assignedRoom ? '<span class="pmn-badge pmn-badge-add">' + esc(r.assignedRoom) + '</span>' : ''));
      var cell;
      if (pending || r.locked) {
        cell = esc(r.assignedRoom || '');
      } else {
        cell = '<select class="pmn-form-sel" data-rm-uid="' + esc(uid) + '" style="min-width:7rem">' +
          '<option value="">-- 選ぶ --</option>' +
          rooms.map(function(rm) { return '<option value="' + esc(rm) + '"' + (rm === r.assignedRoom ? ' selected' : '') + '>' + esc(rm) + '</option>'; }).join('') +
          '</select>';
      }
      var tr = document.createElement('tr');
      tr.className = 'pmn-row-normal';
      tr.innerHTML =
        '<td>' + dateDisp + '</td>' +
        '<td>' + esc(r.buildingCode || '') + '</td>' +
        '<td>' + esc(r.staff || '') + '</td>' +
        '<td>' + cell + '</td>' +
        '<td class="pmn-status-cell">' + status + '</td>';
      tbody.appendChild(tr);
    });
    tbody.querySelectorAll('[data-rm-uid]').forEach(function(sel) {
      sel.addEventListener('change', function() {
        var uid = sel.getAttribute('data-rm-uid');
        var room = sel.value;
        if (!room) return;
        submitRoomAssign(uid, room, sel);
      });
    });
  }

  function submitRoomAssign(uid, room, sel) {
    if (!confirm(room + ' 号室に振り分けますか？（約5〜10分で担当者にアルバムが届きます）')) { renderRooms(); return; }
    if (sel) sel.disabled = true;
    callApiFn({ action: 'roomAssign', uid: uid, roomNumber: room }).then(function(data) {
      if (!data.ok) { alert('振り分けに失敗しました: ' + (data.error || '不明')); if (sel) sel.disabled = false; return; }
      state.rmPending[uid] = true;
      renderRooms();
    }).catch(function(e) { if (sel) sel.disabled = false; alert('通信エラー: ' + (e.message || '不明')); });
  }

  // ── グローバルエクスポート ────────────────────────────────────────────────────

  global.PcManual = {
    mount:          mount,
    findDuplicate_: findDuplicate,
    sortedList_:    sortedList,
    cleansForDate_: cleansForDate_,
    canChangeIcalDate_: canChangeIcalDate_,
    roomsForBuilding_: roomsForBuilding_,
    addDaysStr_:    addDaysStr,
    normalizeTaskType_: normalizeTaskType_,
    cleansEmptyMessage_: cleansEmptyMessage_
  };

})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : {}));
