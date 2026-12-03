/**
 * ヒロヤ価格管理モジュール（既存 Code.gs とは別ファイルで追加）
 * 初回に setupPricingDatabase() を手動実行。既存の在庫・発注シートは変更しません。
 * 商品コードは1商品に複数のYahoo!コードを許容。コードは内部で1件ずつ保持し、CSVもコード単位で出力。
 */
const PRICING = {
  PRODUCTS: '価格管理_商品',
  CODES: '価格管理_Yahooコード',
  LOG: '価格管理_取込履歴',
  PRODUCT_HEADERS: ['共通ID','商品名','メーカー','楽天コード','計算方式','仕入値','送料','梱包費','その他経費','手数料率','目標利益率','手動販売価格','現在販売価格','計算販売価格','仕入値更新日時','手動設定保持','メモ','初回確認'],
  CODE_HEADERS: ['共通ID','Yahoo!商品コード','有効','現在価格','出力対象','更新日時'],
  LOG_HEADERS: ['日時','処理','共通ID','商品コード','内容']
};

function setupPricingDatabase() {
  const ss = SpreadsheetApp.getActive();
  [[PRICING.PRODUCTS,PRICING.PRODUCT_HEADERS],[PRICING.CODES,PRICING.CODE_HEADERS],[PRICING.LOG,PRICING.LOG_HEADERS]].forEach(([name,headers])=>{
    let sh=ss.getSheetByName(name); if(!sh) sh=ss.insertSheet(name);
    if(sh.getLastRow()===0){sh.getRange(1,1,1,headers.length).setValues([headers]);sh.setFrozenRows(1);}else if(name===PRICING.PRODUCTS&&sh.getLastColumn()<headers.length){sh.getRange(1,sh.getLastColumn()+1,1,headers.length-sh.getLastColumn()).setValues([headers.slice(sh.getLastColumn())]);}
  });
  return '価格管理シートを準備しました。既存の在庫・発注シートは変更していません。';
}

function getPricingProducts() {
  const ss=SpreadsheetApp.getActive(), p=pricingRows_(ss.getSheetByName(PRICING.PRODUCTS)), c=pricingRows_(ss.getSheetByName(PRICING.CODES));
  const codes={}; c.forEach(x=>{(codes[x[0]]||(codes[x[0]]=[])).push({code:String(x[1]||''),active:x[2]!==false,price:Number(x[3]||0),export:x[4]===true});});
  return p.map(r=>({id:String(r[0]||''),name:String(r[1]||''),maker:String(r[2]||''),rakutenCode:String(r[3]||''),method:String(r[4]||'excel'),cost:Number(r[5]||0),shipping:Number(r[6]||0),packing:Number(r[7]||0),expenses:Number(r[8]||0),feeRate:Number(r[9]||0),targetMargin:Number(r[10]||0),manualPrice:r[11]===''?'':Number(r[11]),currentPrice:Number(r[12]||0),calculatedPrice:Number(r[13]||0),costUpdatedAt:r[14]||'',manualKeep:r[15]===true,memo:String(r[16]||''),initialReview:r[17]===true,yahooCodes:codes[String(r[0]||'')]||[]}));
}

/** data: {id,name,maker,rakutenCode,method,cost,shipping,packing,expenses,feeRate,targetMargin,manualPrice,currentPrice,manualKeep,memo,yahooCodes:[{code,price,active}]} */
function savePricingProduct(data) {
  if(!data||!String(data.id||'').trim()) throw new Error('共通IDが必要です');
  const id=String(data.id).trim(), lock=LockService.getScriptLock(); lock.waitLock(15000);
  try {
    const ss=SpreadsheetApp.getActive(), sh=ss.getSheetByName(PRICING.PRODUCTS), codes=ss.getSheetByName(PRICING.CODES);
    const rows=pricingRows_(sh), index=rows.findIndex(r=>String(r[0])===id), old=index>=0?rows[index]:[];
    const keep= data.manualKeep===true;
    const manualPrice=(data.manualPrice!==undefined&&data.manualPrice!=='' )?Number(data.manualPrice):(keep?old[11]:'');
    const row=[id,String(data.name||old[1]||''),String(data.maker||old[2]||''),String(data.rakutenCode||old[3]||''),String(data.method||old[4]||'excel'),Number(data.cost??old[5]??0),Number(data.shipping??old[6]??0),Number(data.packing??old[7]??0),Number(data.expenses??old[8]??0),Number(data.feeRate??old[9]??0),Number(data.targetMargin??old[10]??0),manualPrice,Number(data.currentPrice??old[12]??0),Number(old[13]||0),old[14]||'',keep,String(data.memo||old[16]||''),data.initialReview===true||(old[17]===true)];
    if(index>=0) sh.getRange(index+2,1,1,row.length).setValues([row]); else sh.appendRow(row);
    const all=pricingRows_(codes), existing=all.map((r,i)=>({r,i})).filter(x=>String(x.r[0])===id);
    const next=(Array.isArray(data.yahooCodes)?data.yahooCodes:[]).map(x=>({code:String(x.code||'').trim(),price:Number(x.price||0),active:x.active!==false})).filter(x=>x.code);
    existing.reverse().forEach(x=>codes.deleteRow(x.i+2));
    if(next.length) codes.getRange(codes.getLastRow()+1,1,next.length,6).setValues(next.map(x=>[id,x.code,x.active,x.price,true,new Date()]));
    pricingLog_('商品保存',id,'Yahooコード '+next.length+'件');
    return {ok:true,product:getPricingProducts().find(x=>x.id===id)};
  } finally {lock.releaseLock();}
}

/** Import normalized source rows. Existing manual price/cost controls are preserved unless explicitly allowCostOverwrite=true. */
function importPricingRows(rows, allowCostOverwrite) {
  if(!Array.isArray(rows)) throw new Error('取込データの形式が不正です');
  if(rows.length>5000) throw new Error('一度に取り込めるのは5000商品までです');
  const lock=LockService.getScriptLock();lock.waitLock(30000);
  try {
    const ss=SpreadsheetApp.getActive(),sh=ss.getSheetByName(PRICING.PRODUCTS); const old=pricingRows_(sh), map={};old.forEach((r,i)=>map[String(r[0])]={r,i});
    let updated=0,created=0,skipped=0;
    rows.forEach(x=>{
      const id=String(x.id||'').trim();if(!id){skipped++;return;}
      const found=map[id],r=found?found.r.slice():Array(17).fill('');
      const cost=Number(x.cost||0), keep=found&&r[15]===true;
      r[0]=id;r[1]=String(x.name||r[1]||'');r[2]=String(x.maker||r[2]||'');r[3]=String(x.rakutenCode||r[3]||'');r[4]=String(r[4]||'excel');while(r.length<18)r.push('');if(!found&&x.initialReview===true)r[17]=true;
      if(!found||allowCostOverwrite===true||!keep){r[5]=cost;r[14]=new Date();}if(!found&&x.currentPrice!==undefined)r[12]=Number(x.currentPrice||0);
      // 手動入力項目・Yahooコード・現在価格は取込では上書きしない
      if(found){sh.getRange(found.i+2,1,1,17).setValues([r]);updated++;}else{sh.appendRow(r);created++;}
    });
    pricingLog_('仕入データ取込','',`新規${created}件/更新${updated}件/スキップ${skipped}件`);
    return {ok:true,created,updated,skipped};
  } finally {lock.releaseLock();}
}

function calculatePricingProduct(data) {
  const cost=Number(data.cost||0), fixed=Number(data.shipping||0)+Number(data.packing||0)+Number(data.expenses||0), fee=Math.min(.99,Math.max(0,Number(data.feeRate||0))), margin=Math.min(.99,Math.max(0,Number(data.targetMargin||0)));
  if(String(data.method||'excel')==='targetMargin') return Math.ceil((cost+fixed)/(1-fee-margin));
  // Excel方式は元ブックのメーカー別式をそのまま登録するため、ここでは自動推測せず手動価格を優先。
  return data.manualPrice!==''&&data.manualPrice!=null?Number(data.manualPrice):Number(data.currentPrice||0);
}

function getPricingChangedProducts() {
  return getPricingProducts().map(p=>({...p,calculatedPrice:calculatePricingProduct(p),changed:Math.round(calculatePricingProduct(p))!==Math.round(p.currentPrice)})).filter(p=>p.changed);
}

/** Output only changed products; one row per active Yahoo code. CSV columns match uploaded Yahoo CSV: name,code,price. */
function exportPricingChangedCsv() {
  const rows=[['name','code','price']];
  getPricingChangedProducts().forEach(p=>p.yahooCodes.filter(c=>c.active&&c.code).forEach(c=>rows.push([p.name,c.code,Math.round(p.calculatedPrice)])));
  if(rows.length===1) throw new Error('価格変更が必要な商品がありません');
  const csv=rows.map(r=>r.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(',')).join('\r\n');
  return {filename:'yahoo_price_changes_'+Utilities.formatDate(new Date(),Session.getScriptTimeZone(),'yyyyMMdd_HHmmss')+'.csv',csv:csv};
}

function pricingRows_(sh){if(!sh||sh.getLastRow()<2)return[];return sh.getRange(2,1,sh.getLastRow()-1,sh.getLastColumn()).getValues();}
function pricingLog_(action,id,detail){const sh=SpreadsheetApp.getActive().getSheetByName(PRICING.LOG);if(sh)sh.appendRow([new Date(),action,id, '',detail]);}
