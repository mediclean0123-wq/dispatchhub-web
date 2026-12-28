/**
 * PC管理「備品」タブの中の「現地立替」ビュー（表示専用）。
 *
 * 外部スプレッドシート「【清掃】その他管理用シート」の月タブ「経費まとめシート{M}月②」を
 * サーバ（getSupplyExpenseList）経由で読み、日付順の一覧（日付・物件・カテゴリー・内容・
 * 金額・担当・請求先）と合計を表示する。新しい入力はしない（読むだけ）。
 *
 * 既定では「備品・固定備品」だけを表示し、ほかのカテゴリーは切り替え（チップ）で見られる。
 * 合計は「いま表示しているカテゴリー」の金額合計。
 */
(function(global) {
  'use strict';

  // ── Pure functions (Node.js テスト用) ───────────────────────────────────────

  /** 'yyyy-MM' に delta か月を足した 'yyyy-MM' を返す。（pc-calendar.js と同じ） */
  function addMonth_(yearMonth, delta) {
    var p = String(yearMonth).split('-');
    var y = Number(p[0]);
    var m = Number(p[1]) - 1 + Number(delta);
    y += Math.floor(m / 12);
    m = ((m % 12) + 12) % 12;
    return y + '-' + (m + 1 < 10 ? '0' : '') + (m + 1);
  }

  /** 今月を 'yyyy-MM'（Asia/Tokyo）で返す。 */
  function todayJstYm_() {
    var d = new Date(Date.now() + 9 * 60 * 60 * 1000);
    return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0');
  }

  /** 行配列の金額合計。数値でないものは 0 扱い。 */
  function sumAmount_(rows) {
    var t = 0;
    (rows || []).forEach(function(r) { t += (Number(r && r.amount) || 0); });
    return t;
  }

  /** 行に現れるカテゴリーを、最初に出てきた順で重複なく返す。 */
  function distinctCategories_(rows) {
    var seen = {};
    var out = [];
    (rows || []).forEach(function(r) {
      var c = String((r && r.category) || '').trim();
      if (!c || seen[c]) return;
      seen[c] = true;
      out.push(c);
    });
    return out;
  }

  /** visible（カテゴリー名の配列）に含まれる行だけを返す。 */
  function filterByCategories_(rows, visible) {
    var set = {};
    (visible || []).forEach(function(c) { set[c] = true; });
    return (rows || []).filter(function(r) { return set[String((r && r.category) || '').trim()]; });
  }

  /** 日付（yyyy-mm-dd 文字列）昇順に安定ソートした新しい配列を返す。 */
  function sortByDate_(rows) {
    return (rows || [])
      .map(function(x, i) { return { x: x, i: i }; })
      .sort(function(a, b) {
        var da = String((a.x && a.x.date) || ''), db = String((b.x && b.x.date) || '');
        if (da < db) return -1;
        if (da > db) return 1;
        return a.i - b.i;
      })
      .map(function(w) { return w.x; });
  }

  /**
   * 既定で表示するカテゴリーを決める。defaultCats（サーバ指定）のうち当月に出てくるものだけ。
   * 当月に defaultCats が1つも無ければ、迷子にならないよう「当月に出てくる全カテゴリー」を返す。
   */
  function initialVisible_(rows, defaultCats) {
    var present = distinctCategories_(rows);
    var presentSet = {};
    present.forEach(function(c) { presentSet[c] = true; });
    var vis = (defaultCats || []).filter(function(c) { return presentSet[c]; });
    return vis.length ? vis : present;
  }

  // ── Node.js テスト用エクスポート ─────────────────────────────────────────────
  if (typeof module !== 'undefined') {
    module.exports = {
      addMonth_:            addMonth_,
      todayJstYm_:          todayJstYm_,
      sumAmount_:           sumAmount_,
      distinctCategories_:  distinctCategories_,
      filterByCategories_:  filterByCategories_,
      sortByDate_:          sortByDate_,
      initialVisible_:      initialVisible_
    };
    return;
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // 以下はブラウザ専用
  // ─────────────────────────────────────────────────────────────────────────────

  var DEFAULT_CATEGORIES = ['備品', '固定備品'];

  var S = {
    panelEl: null,
    callApi: null,
    yearMonth: null,
    rows: [],
    allCategories: [],
    visible: [],        // いま表示しているカテゴリー名の配列
    defaultCats: DEFAULT_CATEGORIES,
    loading: false,
    error: null
  };

  function esc_(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /** 金額を「¥1,234」表記に。 */
  function fmtYen_(n) {
    var v = Number(n) || 0;
    return '¥' + v.toLocaleString('ja-JP');
  }

  function injectCss_() {
    if (document.getElementById('pc-supply-expense-css')) return;
    var st = document.createElement('style');
    st.id = 'pc-supply-expense-css';
    st.textContent = [
      '.sxp-head{display:flex;align-items:center;gap:.6rem;flex-wrap:wrap;margin:.2rem 0 .6rem;}',
      '.sxp-title{font-size:1.05rem;font-weight:700;min-width:7.5rem;text-align:center;}',
      '.sxp-nav{padding:.3rem .7rem;border:1px solid #c2cdd8;border-radius:6px;background:#fff;cursor:pointer;}',
      '.sxp-nav:hover{background:#f0f4f8;}',
      '.sxp-note{color:#667;font-size:.82rem;margin-left:auto;}',
      '.sxp-cats{display:flex;align-items:center;gap:.4rem;flex-wrap:wrap;margin:.1rem 0 .7rem;}',
      '.sxp-cats-label{color:#667;font-size:.82rem;}',
      '.sxp-chip{padding:.22rem .7rem;border:1px solid #c2cdd8;border-radius:999px;background:#fff;cursor:pointer;font-size:.85rem;}',
      '.sxp-chip.on{background:#2d6cdf;border-color:#2d6cdf;color:#fff;}',
      '.sxp-tbl{width:100%;border-collapse:collapse;font-size:.9rem;}',
      '.sxp-tbl th,.sxp-tbl td{border:1px solid #dfe5ec;padding:.4rem .55rem;text-align:left;vertical-align:top;}',
      '.sxp-tbl th{background:#f3f6fa;font-weight:600;white-space:nowrap;}',
      '.sxp-amt{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums;}',
      '.sxp-date{white-space:nowrap;}',
      '.sxp-total td{font-weight:700;background:#eef3f8;}',
      '.sxp-empty{color:#667;padding:1.2rem .4rem;}',
      '.sxp-err{color:#b4232a;background:#fdf0f0;border:1px solid #f0c9cc;border-radius:6px;padding:.7rem .9rem;}'
    ].join('\n');
    document.head.appendChild(st);
  }

  function mount(container, callApi) {
    S.panelEl = container;
    S.callApi = callApi;
    S.yearMonth = todayJstYm_();
    injectCss_();
    reload_();
  }

  function errorText_(res) {
    var reason = res && res.reason;
    if (reason === 'prop_missing') {
      return 'スプレッドシート ID が未設定です（スクリプトプロパティ '
        + esc_(res.propKey || 'SUPPLY_EXPENSE_SPREADSHEET_ID') + '）。設定後に表示できます。';
    }
    if (reason === 'open_failed') return 'スプレッドシートを開けませんでした。ID と共有設定をご確認ください。';
    if (reason === 'tab_not_found') {
      return 'タブ「' + esc_(res.tab || '') + '」が見つかりません（②なし＝去年の分は読みません）。';
    }
    if (reason === 'header_layout' || reason === 'missing_columns') {
      return '経費まとめシートの並びが想定と違います：' + esc_(res.detail || reason);
    }
    if (reason === 'bad_yearMonth') return '月の指定が不正です。';
    return '読み込みに失敗しました' + (reason ? '（' + esc_(reason) + '）' : '') + '。';
  }

  function reload_() {
    S.loading = true;
    S.error = null;
    renderFrame_('<div class="sxp-empty">読み込み中…</div>');
    S.callApi({ action: 'getSupplyExpenseList', yearMonth: S.yearMonth })
      .then(function(res) {
        S.loading = false;
        if (!res || !res.ok) {
          S.rows = []; S.allCategories = []; S.visible = [];
          S.error = errorText_(res || {});
          render_();
          return;
        }
        S.rows = sortByDate_(res.rows || []);
        if (res.defaultCategories && res.defaultCategories.length) S.defaultCats = res.defaultCategories;
        S.allCategories = distinctCategories_(S.rows);
        S.visible = initialVisible_(S.rows, S.defaultCats);
        S.error = null;
        render_();
      })
      .catch(function() {
        S.loading = false;
        S.rows = []; S.allCategories = []; S.visible = [];
        S.error = '読み込みに失敗しました（通信エラー）。';
        render_();
      });
  }

  // 見出し（月ナビ）だけを描画して本体を inner に差し込む（読み込み中・エラー共用）。
  function renderFrame_(inner) {
    var html = '<div class="sxp-head">' +
      '<button class="sxp-nav" data-nav="-1" type="button">‹ 前月</button>' +
      '<span class="sxp-title">' + esc_(S.yearMonth || '') + '</span>' +
      '<button class="sxp-nav" data-nav="1" type="button">翌月 ›</button>' +
      '<span class="sxp-note">表示専用（現地立替）。入力は経費まとめシート側で行います。</span>' +
      '</div>' + inner;
    if (S.panelEl) S.panelEl.innerHTML = html;
    bindNav_();
  }

  function render_() {
    if (S.error) { renderFrame_('<div class="sxp-err">' + S.error + '</div>'); return; }

    var chips = '';
    if (S.allCategories.length) {
      chips = '<div class="sxp-cats"><span class="sxp-cats-label">カテゴリー</span>';
      S.allCategories.forEach(function(c) {
        var on = S.visible.indexOf(c) !== -1;
        chips += '<button type="button" class="sxp-chip' + (on ? ' on' : '') + '" data-cat="' + esc_(c) + '">'
          + esc_(c) + '</button>';
      });
      chips += '</div>';
    }

    var shown = filterByCategories_(S.rows, S.visible);
    var inner = chips;

    if (!shown.length) {
      inner += '<div class="sxp-empty">表示するカテゴリーの行がありません'
        + (S.rows.length ? '（カテゴリーの切り替えで他の明細を表示できます）' : '') + '。</div>';
      renderFrame_(inner);
      return;
    }

    var body = '';
    shown.forEach(function(r) {
      body += '<tr>'
        + '<td class="sxp-date">' + esc_(r.date) + '</td>'
        + '<td>' + esc_(r.property) + '</td>'
        + '<td>' + esc_(r.category) + '</td>'
        + '<td>' + esc_(r.body) + '</td>'
        + '<td class="sxp-amt">' + fmtYen_(r.amount) + '</td>'
        + '<td>' + esc_(r.staff) + '</td>'
        + '<td>' + esc_(r.billing) + '</td>'
        + '</tr>';
    });

    inner += '<table class="sxp-tbl"><thead><tr>'
      + '<th>日付</th><th>物件</th><th>カテゴリー</th><th>内容</th>'
      + '<th class="sxp-amt">金額</th><th>担当</th><th>請求先</th>'
      + '</tr></thead><tbody>' + body
      + '<tr class="sxp-total"><td colspan="4">合計（表示中のカテゴリー・' + shown.length + '件）</td>'
      + '<td class="sxp-amt">' + fmtYen_(sumAmount_(shown)) + '</td><td></td><td></td></tr>'
      + '</tbody></table>';

    renderFrame_(inner);
  }

  function bindNav_() {
    if (!S.panelEl) return;
    S.panelEl.querySelectorAll('[data-nav]').forEach(function(btn) {
      btn.addEventListener('click', function() {
        if (S.loading) return;
        S.yearMonth = addMonth_(S.yearMonth, Number(btn.getAttribute('data-nav')));
        reload_();
      });
    });
    S.panelEl.querySelectorAll('[data-cat]').forEach(function(btn) {
      btn.addEventListener('click', function() {
        var c = btn.getAttribute('data-cat');
        var i = S.visible.indexOf(c);
        if (i === -1) S.visible.push(c); else S.visible.splice(i, 1);
        render_();
      });
    });
  }

  // public API（pc-admin.html から mount される）＋テスト用フック
  global.PcSupplyExpense = {
    mount: mount,
    _addMonth: addMonth_,
    _sumAmount: sumAmount_,
    _filterByCategories: filterByCategories_
  };

})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : {}));
