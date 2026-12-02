/**
 * PC 管理画面 — 「アサイン調整」タブ（追加B2・計画書 §2-4）
 * window.PcAssignRules.mount(container, callApi) で使う。
 * pc-admin.html が管理グループの「アサイン調整」タブとして読み込む。
 *
 * callApi(body): Promise<object>  ← pc-admin.html の callApi と同じシグネチャ
 *
 * 画面でできること：
 *   1. 自動提案の観点の重み（AssignRules）を編集する
 *      … ruleKey・weight（数値）・enabled（ON/OFF）・note（メモ）
 *   2. 清掃員ごとの設定（CleanerPrefs）を編集する
 *      … goodProps（得意物件）・ngProps（NG物件）・preferredAreas（希望エリア）は
 *        「|」区切りの文字列。maxPerDay（1日の上限）・dayOff（休み）・active（有効）。
 *
 * API（docs/tasks/assign-parallel.md の約束どおり）：
 *   getAssignRules  → { ok, rules:[{ruleKey,weight,enabled,note}],
 *                       prefs:[{cleaner,goodProps,ngProps,preferredAreas,maxPerDay,dayOff,active}] }
 *   saveAssignRules ← { rules:[…], prefs:[…] } → { ok:true, saved:{rules:N, prefs:M} }
 *   （goodProps 等は保存時も「|」区切りの文字列のまま送る。名前・大文字小文字は変えない）
 *
 * バックエンドは別タブ（タブ5）が作る。未実装のあいだは getAssignRules が
 * { ok:false } または未対応を返すので、空の表を出して編集だけできる状態にする。
 */
(function(global) {
  'use strict';

  // ── 純粋関数（Node.js テスト用。DOM に触らない）───────────────────────────────

  /** 「|」区切りの文字列 → 配列（前後の空白を落とし、空要素は捨てる）。配列はそのまま返す。 */
  function splitPipe_(v) {
    if (Array.isArray(v)) {
      return v.map(function(s) { return String(s == null ? '' : s).trim(); })
              .filter(function(s) { return s !== ''; });
    }
    return String(v == null ? '' : v)
      .split('|')
      .map(function(s) { return s.trim(); })
      .filter(function(s) { return s !== ''; });
  }

  /** 配列（または文字列）→ 「|」区切りの1本の文字列（空要素は捨てる）。 */
  function joinPipe_(v) {
    return splitPipe_(v).join('|');
  }

  /** 数値に直す。空・数値でなければ既定値。 */
  function toNum_(v, def) {
    if (typeof v === 'number' && isFinite(v)) return v;
    var s = String(v == null ? '' : v).trim();
    if (s === '') return (def == null ? 0 : def);
    var n = Number(s);
    return isFinite(n) ? n : (def == null ? 0 : def);
  }

  /** 真偽に直す。'FALSE'・'0'・''・'いいえ' は false 扱い。 */
  function toBool_(v) {
    if (typeof v === 'boolean') return v;
    var s = String(v == null ? '' : v).trim().toLowerCase();
    if (s === '' || s === 'false' || s === '0' || s === 'no' || s === 'off' ||
        s === 'いいえ' || s === '×' || s === 'x') return false;
    return true;
  }

  /**
   * getAssignRules のレスポンスを、画面で扱いやすい形に直す。
   * rules はそのまま（weight は数値・enabled は真偽に）、
   * prefs の goodProps/ngProps/preferredAreas/dayOff は「|」区切りの文字列を配列にする。
   * @param {object} resp
   * @returns {{rules:Array, prefs:Array}}
   */
  function parseGetResponse_(resp) {
    resp = resp || {};
    var rules = (resp.rules || []).map(function(r) {
      r = r || {};
      return {
        ruleKey: String(r.ruleKey == null ? '' : r.ruleKey),
        weight:  toNum_(r.weight, 0),
        enabled: toBool_(r.enabled),
        note:    String(r.note == null ? '' : r.note)
      };
    });
    var prefs = (resp.prefs || []).map(function(p) {
      p = p || {};
      return {
        cleaner:        String(p.cleaner == null ? '' : p.cleaner),
        goodProps:      splitPipe_(p.goodProps),
        ngProps:        splitPipe_(p.ngProps),
        preferredAreas: splitPipe_(p.preferredAreas),
        maxPerDay:      toNum_(p.maxPerDay, 0),
        dayOff:         splitPipe_(p.dayOff),
        active:         toBool_(p.active)
      };
    });
    return { rules: rules, prefs: prefs };
  }

  /**
   * 画面の編集状態（rules・prefs）から saveAssignRules に送る payload を作る。
   * prefs の goodProps/ngProps/preferredAreas/dayOff は「|」区切りの文字列に戻す。
   * 名前・大文字小文字は変えない。
   * @param {Array} rules  [{ruleKey,weight,enabled,note}]
   * @param {Array} prefs  [{cleaner,goodProps,ngProps,preferredAreas,maxPerDay,dayOff,active}]
   * @returns {{rules:Array, prefs:Array}}
   */
  function buildSavePayload_(rules, prefs) {
    var outRules = (rules || []).map(function(r) {
      r = r || {};
      return {
        ruleKey: String(r.ruleKey == null ? '' : r.ruleKey),
        weight:  toNum_(r.weight, 0),
        enabled: toBool_(r.enabled),
        note:    String(r.note == null ? '' : r.note)
      };
    });
    var outPrefs = (prefs || []).map(function(p) {
      p = p || {};
      return {
        cleaner:        String(p.cleaner == null ? '' : p.cleaner),
        goodProps:      joinPipe_(p.goodProps),
        ngProps:        joinPipe_(p.ngProps),
        preferredAreas: joinPipe_(p.preferredAreas),
        maxPerDay:      toNum_(p.maxPerDay, 0),
        dayOff:         joinPipe_(p.dayOff),
        active:         toBool_(p.active)
      };
    });
    return { rules: outRules, prefs: outPrefs };
  }

  /** saveAssignRules の呼び出し body（callApi に渡す形）を作る。 */
  function buildSaveRequest_(rules, prefs) {
    var payload = buildSavePayload_(rules, prefs);
    return { action: 'saveAssignRules', rules: payload.rules, prefs: payload.prefs };
  }

  // ── Node.js テスト用エクスポート ─────────────────────────────────────────────
  if (typeof module !== 'undefined') {
    module.exports = {
      splitPipe_:         splitPipe_,
      joinPipe_:          joinPipe_,
      toNum_:             toNum_,
      toBool_:            toBool_,
      parseGetResponse_:  parseGetResponse_,
      buildSavePayload_:  buildSavePayload_,
      buildSaveRequest_:  buildSaveRequest_
    };
    return;
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // 以下はブラウザ専用コード
  // ─────────────────────────────────────────────────────────────────────────────

  // 観点キーの日本語ラベル（未知のキーはキーそのものを表示する）
  var RULE_LABELS = {
    sameArea:      'エリアが近い',
    goodProp:      '得意な物件',
    ngProp:        'NG 物件を避ける',
    preferredArea: '希望エリア',
    loadBalance:   '件数のかたより',
    continuity:    '前回と同じ担当',
    building:      '同じ建物でまとめる'
  };

  var S = {
    panelEl: null,
    callApi: null,
    rules:   [],
    prefs:   [],
    saving:  false
  };

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function injectCss_() {
    if (document.getElementById('pc-assignrules-css')) return;
    var st = document.createElement('style');
    st.id = 'pc-assignrules-css';
    st.textContent = [
      '.ar-head{display:flex;align-items:center;gap:0.75rem;flex-wrap:wrap;margin-bottom:0.75rem;}',
      '.ar-title{font-size:1.05rem;font-weight:bold;color:var(--accent-dark);}',
      '.ar-save{padding:0.35rem 1rem;border:1px solid var(--accent);border-radius:6px;background:var(--accent);color:#fff;cursor:pointer;font-weight:bold;}',
      '.ar-save:disabled{opacity:0.5;cursor:default;}',
      '.ar-msg{font-size:0.85rem;}',
      '.ar-msg.ok{color:var(--accent-dark);}',
      '.ar-msg.err{color:#c00;}',
      '.ar-sec-title{font-size:0.95rem;font-weight:bold;margin:1.1rem 0 0.4rem;}',
      '.ar-hint{font-size:0.78rem;color:var(--muted);margin:0 0 0.5rem;}',
      '.ar-table{border-collapse:collapse;width:100%;font-size:0.85rem;}',
      '.ar-table th,.ar-table td{border:1px solid var(--border);padding:0.35rem 0.5rem;text-align:left;vertical-align:top;}',
      '.ar-table th{background:var(--th-bg);}',
      '.ar-table input[type=text],.ar-table input[type=number],.ar-table textarea{width:100%;box-sizing:border-box;font:inherit;padding:0.2rem 0.3rem;border:1px solid var(--border);border-radius:4px;background:var(--card);color:var(--fg);}',
      '.ar-table input[type=number]{width:5rem;}',
      '.ar-table textarea{min-height:2.2rem;resize:vertical;}',
      '.ar-empty{color:var(--muted);padding:0.5rem 0;}'
    ].join('\n');
    document.head.appendChild(st);
  }

  function mount(container, callApi) {
    S.panelEl = container;
    S.callApi = callApi;
    injectCss_();
    render_('<div class="ar-empty">読み込み中…</div>');
    load_();
  }

  function load_() {
    S.callApi({ action: 'getAssignRules' }).then(function(resp) {
      resp = resp || {};
      // ok:false・未対応でも、空の表を出して編集だけはできるようにする
      var parsed = parseGetResponse_(resp);
      S.rules = parsed.rules;
      S.prefs = parsed.prefs;
      renderForm_(resp.ok === false ? '保存先（バックエンド）がまだ未対応です。入力はできますが、保存は未対応のあいだ失敗します。' : '');
    }).catch(function() {
      S.rules = [];
      S.prefs = [];
      renderForm_('読み込みに失敗しました。時間をおいて再読み込みしてください。');
    });
  }

  function labelFor_(ruleKey) {
    return RULE_LABELS[ruleKey] || ruleKey;
  }

  function renderForm_(noteMsg) {
    var html = '';
    html += '<div class="ar-head">';
    html += '<span class="ar-title">アサイン調整</span>';
    html += '<button class="ar-save" id="ar-save-btn">保存</button>';
    html += '<span class="ar-msg" id="ar-msg"></span>';
    html += '</div>';
    if (noteMsg) html += '<p class="ar-hint">' + esc(noteMsg) + '</p>';

    // 観点の重み
    html += '<div class="ar-sec-title">自動提案の観点の重み</div>';
    html += '<p class="ar-hint">重みが大きいほど、その観点を強く考えます。OFF にするとその観点は使いません。</p>';
    html += renderRulesTable_();

    // 清掃員ごとの設定
    html += '<div class="ar-sec-title">清掃員ごとの設定</div>';
    html += '<p class="ar-hint">得意物件・NG物件・希望エリア・休みは「|」（縦棒）で区切って複数書けます（例：物件A|物件B）。</p>';
    html += renderPrefsTable_();

    render_(html);
    bind_();
  }

  function renderRulesTable_() {
    if (!S.rules.length) {
      return '<div class="ar-empty">観点の設定がありません（バックエンドの初期化後に表示されます）。</div>';
    }
    var h = '<table class="ar-table"><thead><tr>' +
      '<th>観点</th><th>重み</th><th>使う</th><th>メモ</th>' +
      '</tr></thead><tbody>';
    S.rules.forEach(function(r, i) {
      h += '<tr data-rule-idx="' + i + '">' +
        '<td>' + esc(labelFor_(r.ruleKey)) +
          '<div class="ar-hint">' + esc(r.ruleKey) + '</div></td>' +
        '<td><input type="number" step="0.1" data-f="weight" value="' + esc(r.weight) + '"></td>' +
        '<td style="text-align:center"><input type="checkbox" data-f="enabled"' + (r.enabled ? ' checked' : '') + '></td>' +
        '<td><input type="text" data-f="note" value="' + esc(r.note) + '"></td>' +
        '</tr>';
    });
    h += '</tbody></table>';
    return h;
  }

  function renderPrefsTable_() {
    if (!S.prefs.length) {
      return '<div class="ar-empty">清掃員の設定がありません（バックエンドの初期化後に表示されます）。</div>';
    }
    var h = '<table class="ar-table"><thead><tr>' +
      '<th>清掃員</th><th>得意物件</th><th>NG物件</th><th>希望エリア</th>' +
      '<th>1日の上限</th><th>休み</th><th>有効</th>' +
      '</tr></thead><tbody>';
    S.prefs.forEach(function(p, i) {
      h += '<tr data-pref-idx="' + i + '">' +
        '<td>' + esc(p.cleaner) + '</td>' +
        '<td><textarea data-f="goodProps">' + esc(p.goodProps.join('|')) + '</textarea></td>' +
        '<td><textarea data-f="ngProps">' + esc(p.ngProps.join('|')) + '</textarea></td>' +
        '<td><textarea data-f="preferredAreas">' + esc(p.preferredAreas.join('|')) + '</textarea></td>' +
        '<td><input type="number" min="0" step="1" data-f="maxPerDay" value="' + esc(p.maxPerDay) + '"></td>' +
        '<td><input type="text" data-f="dayOff" value="' + esc(p.dayOff.join('|')) + '"></td>' +
        '<td style="text-align:center"><input type="checkbox" data-f="active"' + (p.active ? ' checked' : '') + '></td>' +
        '</tr>';
    });
    h += '</tbody></table>';
    return h;
  }

  /** 画面の入力欄から、現在の rules・prefs を読み取る（DOM 依存）。 */
  function collectFormState_() {
    var rules = [];
    S.panelEl.querySelectorAll('tr[data-rule-idx]').forEach(function(tr) {
      var i = Number(tr.getAttribute('data-rule-idx'));
      var base = S.rules[i] || {};
      rules.push({
        ruleKey: base.ruleKey,
        weight:  fieldVal_(tr, 'weight'),
        enabled: fieldChecked_(tr, 'enabled'),
        note:    fieldVal_(tr, 'note')
      });
    });
    var prefs = [];
    S.panelEl.querySelectorAll('tr[data-pref-idx]').forEach(function(tr) {
      var i = Number(tr.getAttribute('data-pref-idx'));
      var base = S.prefs[i] || {};
      prefs.push({
        cleaner:        base.cleaner,
        goodProps:      fieldVal_(tr, 'goodProps'),
        ngProps:        fieldVal_(tr, 'ngProps'),
        preferredAreas: fieldVal_(tr, 'preferredAreas'),
        maxPerDay:      fieldVal_(tr, 'maxPerDay'),
        dayOff:         fieldVal_(tr, 'dayOff'),
        active:         fieldChecked_(tr, 'active')
      });
    });
    return { rules: rules, prefs: prefs };
  }

  function fieldVal_(tr, name) {
    var el = tr.querySelector('[data-f="' + name + '"]');
    return el ? el.value : '';
  }
  function fieldChecked_(tr, name) {
    var el = tr.querySelector('[data-f="' + name + '"]');
    return el ? !!el.checked : false;
  }

  function save_() {
    if (S.saving) return;
    S.saving = true;
    var btn = document.getElementById('ar-save-btn');
    if (btn) btn.disabled = true;
    setMsg_('', '保存中…');

    var state = collectFormState_();
    var req = buildSaveRequest_(state.rules, state.prefs);
    S.callApi(req).then(function(resp) {
      resp = resp || {};
      if (resp.ok) {
        var saved = resp.saved || {};
        setMsg_('ok', '保存しました（観点 ' + toNum_(saved.rules, 0) + ' 件・清掃員 ' + toNum_(saved.prefs, 0) + ' 件）。');
      } else {
        setMsg_('err', '保存できませんでした：' + esc(resp.error || '未対応'));
      }
    }).catch(function() {
      setMsg_('err', '保存に失敗しました。通信を確認してください。');
    }).then(function() {
      S.saving = false;
      if (btn) btn.disabled = false;
    });
  }

  function setMsg_(cls, text) {
    var el = document.getElementById('ar-msg');
    if (!el) return;
    el.className = 'ar-msg' + (cls ? ' ' + cls : '');
    el.textContent = text;
  }

  function render_(html) {
    if (S.panelEl) S.panelEl.innerHTML = html;
  }

  function bind_() {
    var btn = document.getElementById('ar-save-btn');
    if (btn) btn.addEventListener('click', save_);
  }

  global.PcAssignRules = {
    mount:              mount,
    _parseGetResponse:  parseGetResponse_,
    _buildSavePayload:  buildSavePayload_,
    _buildSaveRequest:  buildSaveRequest_,
    _splitPipe:         splitPipe_,
    _joinPipe:          joinPipe_
  };

})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : {}));
