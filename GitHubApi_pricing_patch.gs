/**
 * GitHub Pages API adapter for the existing inventory/order app.
 * Add this as a NEW file named GitHubApi.gs in the SAME Apps Script project.
 * Do not replace the existing Code.gs and do not run setup/import/repair functions.
 *
 * API transport is publicly reachable, but every request is authenticated server-side
 * with a shared-password session before dispatch.
 * Deploy as "Execute as: Me" and "Who has access: Anyone" for the GitHub Pages bridge.
 */
function doPost(e) {
  var requestId = '';
  var response;
  try {
    var raw = e && e.parameter && e.parameter.payload ? String(e.parameter.payload) : '';
    if (!raw) throw new Error('リクエストデータがありません');
    if (raw.length > 180000) throw new Error('送信データが大きすぎます');
    var req = JSON.parse(raw);
    if (!req || req.app !== 'suitoutyou-api') throw new Error('不正なリクエストです');
    requestId = String(req.requestId || '');
    if (!/^[a-zA-Z0-9_-]{1,120}$/.test(requestId)) throw new Error('リクエストIDが不正です');
    if (!Array.isArray(req.args)) throw new Error('引数の形式が不正です');
    var method = String(req.method || '');
    var result;
    if (method === 'loginWithPassword') {
      result = loginInventoryWithPassword_(String(req.args[0] || ''));
    } else {
      verifyInventorySession_(String(req.sessionToken || ''));
      result = dispatchGitHubApi_(method, req.args);
    }
    response = { app:'suitoutyou-api', requestId:requestId, ok:true, result:result };
  } catch (err) {
    response = { app:'suitoutyou-api', requestId:requestId, ok:false, error:String(err && err.message ? err.message : err) };
  }
  return githubApiHtml_(response);
}

/** Explicit allow-list: never call arbitrary global functions from a request. */
function dispatchGitHubApi_(method, args) {
  var routes = {
    getBootstrapForApp20261119: function(a) { return getBootstrapForApp20261119.apply(null, a); },
    getInboundHistory: function(a) { return getInboundHistory.apply(null, a); },
    getOrderBacklogs: function(a) { return getOrderBacklogs.apply(null, a); },
    getReports: function(a) { return getReports.apply(null, a); },
    getStocktakeDatesBySupplier: function(a) { return getStocktakeDatesBySupplier.apply(null, a); },
    saveMovement: function(a) { return saveMovement.apply(null, a); },
    saveMovementsBatch: function(a) { return saveMovementsBatch.apply(null, a); },
    saveStocktake: function(a) { return saveStocktake.apply(null, a); },
    saveOrder: function(a) { return saveOrder.apply(null, a); },
    createSplitPlan: function(a) { return createSplitPlan.apply(null, a); },
    saveSplitPlan: function(a) { return saveSplitPlan.apply(null, a); },
    updateOrderStatus: function(a) { return updateOrderStatus.apply(null, a); },
    updateOrder: function(a) { return updateOrder.apply(null, a); },
    deleteOrder: function(a) { return deleteOrder.apply(null, a); },
    setProductSettings: function(a) { return setProductSettings.apply(null, a); },
    setProductSuppliersManually: function(a) { return setProductSuppliersManually.apply(null, a); },
    setGeminiApiKey: function(a) { return setGeminiApiKey.apply(null, a); },
    saveCompanySettings: function(a) { return saveCompanySettings.apply(null, a); },
    aiForecast: function(a) { return aiForecast.apply(null, a); },
    getSyncRevision: function() { return getInventorySyncRevision_(); },
    getBootstrapDelta20261203: function(a) { return getBootstrapDelta20261203_(a[0], a[1], a[2]); },
    getMyAccess: function() { return {authenticated:true}; },
    // 価格管理API（PricingManager.gs を同じApps Scriptへ追加）
    getPricingProducts: function() { return getPricingProducts(); },
    savePricingProduct: function(a) { return savePricingProduct(a[0]); },
    importPricingRows: function(a) { return importPricingRows(a[0], a[1]); },
    getPricingChangedProducts: function() { return getPricingChangedProducts(); },
    exportPricingChangedCsv: function() { return exportPricingChangedCsv(); }
  };
  if (!Object.prototype.hasOwnProperty.call(routes, method)) throw new Error('許可されていないAPIです: ' + method);
  var result = routes[method](args);

  // データを書き換えるAPIだけ同期バージョンを進める。
  // 画面起動時はこの番号だけ確認し、変更がなければ全商品データを再取得しない。
  var mutatingMethods = [
    'saveMovement','saveMovementsBatch','saveStocktake','saveOrder',
    'saveSplitPlan','updateOrderStatus','updateOrder','deleteOrder',
    'setProductSettings','setProductSuppliersManually','setGeminiApiKey','saveCompanySettings',
    'savePricingProduct','importPricingRows'
  ];
  if (mutatingMethods.indexOf(method) !== -1) {
    bumpInventorySyncRevision_(method);
  }
  return result;
}

/** アプリデータの同期バージョン。セクション別の更新番号も返す。 */
function getInventorySyncRevision_() {
  var props = PropertiesService.getScriptProperties();
  var revision = Number(props.getProperty('INVENTORY_SYNC_REVISION') || 1);
  if (!Number.isFinite(revision) || revision < 1) revision = 1;
  props.setProperty('INVENTORY_SYNC_REVISION', String(revision));
  var raw = props.getProperty('INVENTORY_SECTION_REVISIONS');
  var sections;
  try { sections = raw ? JSON.parse(raw) : null; } catch (e) { sections = null; }
  if (!sections || typeof sections !== 'object') {
    sections = {products:revision,orders:revision,backlogs:revision,settings:revision,inboundHistory:revision};
    props.setProperty('INVENTORY_SECTION_REVISIONS', JSON.stringify(sections));
  }
  return { revision:String(revision), sections:sections };
}

function getChangedSectionsForMethod_(method) {
  var map = {
    saveMovement:['products','inboundHistory','backlogs'],
    saveMovementsBatch:['products','inboundHistory','backlogs'],
    saveStocktake:['products'],
    saveOrder:['orders','backlogs'],
    saveSplitPlan:['orders','backlogs'],
    updateOrderStatus:['orders','backlogs'],
    updateOrder:['orders','backlogs'],
    deleteOrder:['orders','backlogs'],
    setProductSettings:['products'],
    setProductSuppliersManually:['products'],
    setGeminiApiKey:['settings'],
    saveCompanySettings:['settings']
  };
  return map[method] || [];
}

function bumpInventorySyncRevision_(method) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var props = PropertiesService.getScriptProperties();
    var current = Number(props.getProperty('INVENTORY_SYNC_REVISION') || 1);
    if (!Number.isFinite(current) || current < 1) current = 1;
    current++;
    props.setProperty('INVENTORY_SYNC_REVISION', String(current));
    var raw = props.getProperty('INVENTORY_SECTION_REVISIONS');
    var sections;
    try { sections = raw ? JSON.parse(raw) : null; } catch (e) { sections = null; }
    if (!sections || typeof sections !== 'object') sections = {products:1,orders:1,backlogs:1,settings:1,inboundHistory:1};
    getChangedSectionsForMethod_(method).forEach(function(key) { sections[key] = current; });
    props.setProperty('INVENTORY_SECTION_REVISIONS', JSON.stringify(sections));
  } finally {
    lock.releaseLock();
  }
}

/** 変更されたデータ区分だけを再取得する。 */
function getBootstrapDelta20261203_(requested, from, to) {
  if (!Array.isArray(requested)) throw new Error('差分区分の指定が不正です');
  var allowed = ['products','orders','backlogs','settings','inboundHistory'];
  var sections = requested.filter(function(x, i, a) { return allowed.indexOf(String(x)) >= 0 && a.indexOf(x) === i; });
  var result = {ok:true, changedSections:sections};
  if (sections.indexOf('products') >= 0) result.products = getProducts_(from, to);
  if (sections.indexOf('orders') >= 0) result.orders = JSON.parse(JSON.stringify(getOrders_()));
  if (sections.indexOf('backlogs') >= 0) {
    result.backlogs = JSON.parse(JSON.stringify(getBacklogRows_()));
    result.backlogTotalsByProductId = getBacklogTotalsByProductId_(result.backlogs);
  }
  if (sections.indexOf('settings') >= 0) result.settings = JSON.parse(JSON.stringify(getSettings_()));
  if (sections.indexOf('inboundHistory') >= 0) result.inboundHistory = JSON.parse(JSON.stringify(getInboundHistory()));
  return result;
}

/** Return a tiny HTML document that posts the result to the GitHub Pages parent. */

/** GitHub Pagesへ処理結果を返す */
function githubApiHtml_(message) {
  var json = JSON.stringify(message)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');

  var html =
    '<!doctype html><html><head><meta charset="utf-8"></head><body>' +
    '<script>' +
    '(function(){' +
    'var data=' + json + ';' +
    'try {' +
    'window.top.postMessage(data,"https://hs0319yu-cmd.github.io");' +
    '} catch(e) {' +
    'console.error(e);' +
    '}' +
    '})();' +
    '</' + 'script></body></html>';

  return HtmlService.createHtmlOutput(html)
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}



/**
 * 共通パスワード認証。
 * パスワードはスプレッドシート「設定」シートの「アプリ共通パスワード」行に保存。
 * 認証成功後は30日間有効（利用のたびに延長）のランダムなセッショントークンを発行し、APIごとにサーバー側で確認。
 */
function ensureAppPasswordSetting_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName('設定');
  if (!sh) {
    sh = ss.insertSheet('設定');
    sh.getRange(1,1,1,2).setValues([['キー','値']]);
    sh.setFrozenRows(1);
  }
  var last = sh.getLastRow();
  if (last >= 2) {
    var keys = sh.getRange(2,1,last-1,1).getValues();
    for (var i=0;i<keys.length;i++) {
      if (String(keys[i][0]||'').trim() === 'アプリ共通パスワード') return sh;
    }
  }
  sh.appendRow(['アプリ共通パスワード','']);
  return sh;
}

function getInventoryAppPassword_() {
  var sh = ensureAppPasswordSetting_();
  var last = sh.getLastRow();
  if (last < 2) return '';
  var rows = sh.getRange(2,1,last-1,2).getValues();
  for (var i=0;i<rows.length;i++) {
    if (String(rows[i][0]||'').trim() === 'アプリ共通パスワード' ||
        String(rows[i][0]||'').trim() === 'APP_PASSWORD') {
      return String(rows[i][1]||'').trim();
    }
  }
  return '';
}

function loginInventoryWithPassword_(suppliedPassword) {
  var expected = getInventoryAppPassword_();
  if (!expected) throw new Error('スプレッドシートの「設定」シートに「アプリ共通パスワード」を入力してください。');
  if (!suppliedPassword || suppliedPassword !== expected) throw new Error('パスワードが違います。もう一度入力してください。');
  var token = Utilities.getUuid().replace(/-/g,'') + Utilities.getUuid().replace(/-/g,'');
  var expiresAt = Date.now() + 30 * 24 * 60 * 60 * 1000;
  PropertiesService.getScriptProperties().setProperty(inventorySessionPropertyKey_(token), String(expiresAt));
  return {sessionToken:token, expiresIn:30 * 24 * 60 * 60};
}

function inventorySessionPropertyKey_(token) {
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token, Utilities.Charset.UTF_8);
  var encoded = Utilities.base64EncodeWebSafe(digest).replace(/=+$/g, '');
  return 'INV_SESSION_' + encoded;
}

function verifyInventorySession_(token) {
  if (!token || token.length < 40) throw new Error('ログインが必要です。パスワードを入力してください。');
  var props = PropertiesService.getScriptProperties();
  var key = inventorySessionPropertyKey_(token);
  var expiresAt = Number(props.getProperty(key) || 0);
  if (!expiresAt || expiresAt < Date.now()) {
    props.deleteProperty(key);
    throw new Error('ログインの有効期限が切れました。もう一度パスワードを入力してください。');
  }
  // 利用のたびに30日延長。ブラウザを閉じてもログイン状態を維持。
  props.setProperty(key, String(Date.now() + 30 * 24 * 60 * 60 * 1000));
}
