// linkify.js — メモ・指示文の中の URL をタップできるリンクにする共通処理。
// オペレーター画面（operator.html）とドライバー画面（driver-ops.js）で同じものを使う。
//
// 安全のため：
//  - リンク化するのは http:// / https:// の URL だけ。javascript: や data: などの
//    危険なスキームは正規表現にマッチしないので、そもそもリンクにならない（素のテキスト扱い）。
//  - URL 以外の文字は必ず HTML エスケープする（XSS 防止）。
//  - <a> には rel="noopener noreferrer" と target="_blank" を付ける。
//
// ブラウザでは window.Linkify、Node（テスト）では module.exports として同じ API を公開する。

(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.Linkify = api;
})(this, function () {
  'use strict';

  // operator.html の esc と同じ対応（出力を変えないため）。
  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // 文字列中の http(s) URL を <a> に、それ以外はエスケープして返す。
  function linkifyUrls(text) {
    var s = String(text == null ? '' : text);
    var re = /https?:\/\/[^\s<>"']+/g;
    var out = '', last = 0, m;
    while ((m = re.exec(s)) !== null) {
      out += escapeHtml(s.slice(last, m.index));
      var url = m[0];
      out += '<a href="' + escapeHtml(url) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(url) + '</a>';
      last = m.index + url.length;
    }
    out += escapeHtml(s.slice(last));
    return out;
  }

  return { linkifyUrls: linkifyUrls, escapeHtml: escapeHtml };
});
