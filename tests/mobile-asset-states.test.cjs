const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const html=fs.readFileSync('index.html','utf8');
function fixture(){
  const nodes={};
  const document={getElementById:id=>nodes[id]??={textContent:'',dataset:{},style:{},setAttribute(){}}};
  const ctx={document,BASE_AMOUNT:500000,portfolioPriceAsOf:()=>'',won:n=>n+'원',pct:String,rCls:()=>''};
  vm.runInNewContext(html.slice(html.indexOf('function renderPortfolioOverview('),html.indexOf('async function renderMySection(')),ctx);
  vm.runInNewContext(html.slice(html.indexOf('let assetRequest='),html.indexOf('async function fetchHomeAssets(')),ctx);
  return {ctx,nodes};
}
test('home distinguishes no members, unknown balance, missing price and actual zero',()=>{
  const {ctx,nodes}=fixture();
  ctx.buildPortfolioSnapshot=()=>({memberValuations:[],estimatedTotalAsset:0,totalAsset:0,cash:0,allocations:[]});
  for(const [members,label] of [[[],'참여자 없음'],[[{id:1,base_amount:null}],'평가 대기'],[[{id:1,base_amount:0}],'0원']]){
    ctx.renderPortfolioOverview({members},{});
    assert.equal(nodes.totalAsset.textContent,label);
    assert.equal(nodes.portfolioDonut.hidden,true);
  }
  const empty=ctx.buildPortfolioSnapshot();
  ctx.buildPortfolioSnapshot=()=>({...empty,totalAsset:null,priceMatchedCount:0,holdingCount:1});
  ctx.renderPortfolioOverview({members:[{id:1,base_amount:100}]},{});
  assert.equal(nodes.totalProfit.textContent,'현재가 0/1 확인');
});
test('failed home asset refresh keeps last successful timestamp and retry clears warning',async()=>{
  const {ctx,nodes}=fixture();
  const load=()=>ctx.loadHomeAssets([],null);
  const fail=async()=>{throw Error('offline')};
  ctx.fetchHomeAssets=fail;
  await assert.rejects(load,/offline/);
  assert.equal(nodes.totalAsset.textContent,'조회 실패');
  ctx.fetchHomeAssets=async()=>({me:null});
  await load();
  assert.equal(nodes.memberGuide.hidden,false);
  const stamp=nodes.assetChecked.textContent;
  assert.ok(stamp);
  ctx.fetchHomeAssets=fail;
  await assert.rejects(load,/offline/);
  assert.ok(nodes.assetNotice.textContent.includes(stamp));
  assert.equal(nodes.assetNotice.hidden,false);
  ctx.fetchHomeAssets=async()=>({me:{id:1}});
  await load();
  assert.equal(nodes.assetNotice.hidden,true);
  assert.equal(nodes.memberGuide.hidden,true);
});
test('manual quote errors never announce success and allow a retry',async()=>{
  const {ctx,nodes}=fixture();
  const messages=[];
  ctx.toast=message=>messages.push(message);
  ctx.document.getElementById('priceRefreshBtn').removeAttribute=()=>{};
  vm.runInNewContext(html.slice(html.indexOf('async function triggerAndRefresh('),html.indexOf('async function refreshPrices(')),ctx);
  ctx.refreshPrices=async()=>{throw Error('offline')};
  await ctx.triggerAndRefresh();
  assert.equal(nodes.priceRefreshBtn.disabled,false);
  assert.equal(ctx.document.sssPriceLoading,false);
  ctx.refreshPrices=async()=>'시세 미확인 1건';
  await ctx.triggerAndRefresh();
  assert.equal(messages.length,2);
  assert.match(messages[0],/불러오지 못했습니다/);
  assert.equal(messages[1],'시세 미확인 1건');
});
test('Capacitor includes local top-level styles and scripts linked by each page',()=>{
  const manifest=fs.readFileSync('scripts/prepare-capacitor-web.mjs','utf8');
  for(const page of fs.readdirSync('.').filter(f=>f.endsWith('.html'))){
    for(const [,file] of fs.readFileSync(page,'utf8').matchAll(/(?:href|src)="(?:\.\/)?([\w.-]+\.(?:js|css))(?:\?[^"]*)?"/g)){
      assert.ok(manifest.includes("'"+file+"'"),page+' requires '+file);
    }
  }
});
