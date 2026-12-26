'use strict';

/**
 * 画面ファイル（HTML / JS / CSS）とテスト用ブラウザの場所を、
 * 実行環境（フォルダ名・ブラウザの置き場所）に依存せず解決するヘルパー。
 *
 * これまでテストは `path.join(__dirname, '..', 'board.html')` のように
 * 「tests/ の一つ上に画面ファイルがある」ことを前提にしていたため、
 * 別のフォルダ構成（例：画面ファイルを web/ や 隣の dispatchhub-web に置く）だと
 * 失敗していた。ここで探索順を一元化して環境差を吸収する。
 *
 * 画面ファイルの探索順：
 *   1. 環境変数 DISPATCHHUB_WEB_DIR（別名 DISPATCHHUB_WEB）が指すディレクトリ
 *   2. <リポジトリ直下>（自分の直下に画面ファイルがあれば最優先。worktree で自分の
 *      変更を見るため。隣の dispatchhub-web より先に読む）
 *   3. <リポジトリ直下>/web
 *   4. <リポジトリ直下>/../dispatchhub-web（隣に置かれた公開リポジトリ）
 *
 * テスト用ブラウザ（Playwright / Chromium）の実行ファイルは環境変数で差し替えられる：
 *   DISPATCHHUB_CHROME（最優先） / PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH / CHROME_PATH
 */

const fs = require('fs');
const path = require('path');

const REPO_ROOT = path.join(__dirname, '..');

// 画面ファイルを探す候補ディレクトリを優先順で返す。
function candidateRoots() {
  const roots = [];
  const env = process.env.DISPATCHHUB_WEB_DIR || process.env.DISPATCHHUB_WEB;
  if (env) roots.push(path.resolve(env));
  roots.push(REPO_ROOT);                                      // 自リポジトリ直下を最優先
  roots.push(path.join(REPO_ROOT, 'web'));                    // ./web
  roots.push(path.join(REPO_ROOT, '..', 'dispatchhub-web'));  // 隣の dispatchhub-web
  return roots;
}

// file が実在する最初の候補ディレクトリ（無ければ REPO_ROOT）。
function rootFor(file) {
  for (const r of candidateRoots()) {
    try { if (fs.existsSync(path.join(r, file))) return r; } catch (e) { /* 候補が無いだけ */ }
  }
  return REPO_ROOT;
}

// 画面ファイルの絶対パス（readFileSync / file:// URL 用）。
function webPath(file) {
  return path.join(rootFor(file), file);
}

// 画面ファイルを require（純関数モジュールの読み込み用）。
function webRequire(file) {
  return require(webPath(file));
}

// 画面ファイルの置き場所（ディレクトリ）。従来の path.join(__dirname, '..') の代わり。
// 画面ファイル（*.html）が見つかる最初の候補を返す。
function webRoot() {
  for (const r of candidateRoots()) {
    try {
      if (fs.readdirSync(r).some(f => /\.html$/.test(f))) return r;
    } catch (e) { /* 候補が無いだけ */ }
  }
  return REPO_ROOT;
}

// Playwright / Chromium を起動する。ブラウザの実行ファイルは環境変数で差し替え可能。
function launchChromium(chromium, opts) {
  const o = Object.assign({ headless: true }, opts || {});
  const exe = process.env.DISPATCHHUB_CHROME
    || process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
    || process.env.CHROME_PATH;
  if (exe && !o.executablePath) o.executablePath = exe;
  return chromium.launch(o);
}

module.exports = { REPO_ROOT, candidateRoots, rootFor, webPath, webRequire, webRoot, launchChromium };
