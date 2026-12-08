// 画面（GitHub Pages）から使う設定。どちらも秘密の値ではない。
// - LIFF_ID   : LINE Login チャネルの LIFF アプリの ID
// - GAS_API_URL: DispatchHub のウェブアプリ（デプロイ @1）の /exec の URL
//   ※ GAS を更新するときは「デプロイを管理 → 編集 → 新バージョン」で同じ URL のまま更新する
window.DISPATCH_CONFIG = {
  LIFF_ID:         '2012021038-TOsuVg6o',
  CLEANER_LIFF_ID: '2012021038-Ju8CVZBa',
  ADMIN_LIFF_ID:   '2012021038-WMr3DEd8',
  // オペレーター画面（operator.html）専用の LIFF。管理画面(PC)用の ADMIN_LIFF_ID とは別。
  OPERATOR_LIFF_ID: '2012021038-29vV6nDF',
  // ドライバー画面（driver.html）用の LIFF。
  DRIVER_LIFF_ID:  '2012021038-EOvkFLxP',
  // ドライバー画面の新セクション（driver-ops.js）を出す。
  DRIVER_OPS_UI:   true,
  GAS_API_URL: 'https://script.google.com/macros/s/AKfycbzH9ah7_GqmWf4Y0eT620Sl09T7syoucTlo0ziB1mzThXOZGCEMVpeYv1Kwvtsc1pNT/exec'
};
