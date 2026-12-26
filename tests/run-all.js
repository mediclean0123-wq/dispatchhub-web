'use strict';
// tests/ 内の test-*.js を順に実行する（GAS 側リポジトリと同じ方式）。
//
// 最初の失敗で止めず、すべてのテストファイルを実行してから失敗の一覧を出す。
//  - 同期的に throw するファイル（require 時の例外・トップレベルの assert など）は
//    try/catch で捕まえて記録し、次のファイルへ進む。
//  - 各テストが自前で立てる process.exitCode（非同期の ✗ を含む）は、
//    プロセス終了時にまとめて集計する。
const fs = require('fs');
const path = require('path');
const dir = __dirname;

const files = fs.readdirSync(dir)
  .filter(f => /^test-.+\.js$/.test(f))
  .sort();

const crashed = []; // require 中に例外で止まったファイル

files.forEach(f => {
  console.log('\n--- ' + f + ' ---');
  try {
    require(path.join(dir, f));
  } catch (e) {
    console.error('  ✗ 例外で中断: ' + (e && e.stack ? e.stack : e));
    crashed.push(f);
    process.exitCode = 1;
  }
});

// 非同期テスト（Playwright など）の ✗ は process.exitCode に反映されるため、
// イベントループが空になった最後にまとめて集計する。
process.on('exit', () => {
  console.log('\n==== テスト結果 ====');
  console.log('実行したファイル: ' + files.length);
  if (crashed.length) {
    console.log('例外で中断したファイル (' + crashed.length + '):');
    crashed.forEach(f => console.log('  - ' + f));
  }
  if (process.exitCode && process.exitCode !== 0) {
    console.log('失敗あり（exit code ' + process.exitCode + '）');
    if (!crashed.length) {
      console.log('（アサーション失敗は上のログの ✗ 行を確認してください）');
    }
  } else {
    console.log('すべて通過しました');
  }
});
