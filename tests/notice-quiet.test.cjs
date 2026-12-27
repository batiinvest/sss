const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const source=require('node:fs').readFileSync('sw.js','utf8');
const code=source.slice(source.indexOf('function isQuietTime'),source.indexOf('// Only opted-in devices'));
const pref={enabled:true,from:'22:00',until:'08:00',except:true};
const {isQuietTime}=vm.runInNewContext(code+';({isQuietTime})');
test('quiet hours start inclusively, end exclusively, cross midnight and allow urgent exceptions',()=>{
 const quiet=(h,m,kind='filled',settings=pref)=>isQuietTime(settings,kind,new Date(2026,11,27,h,m));
 assert.equal(quiet(21,59),false);assert.equal(quiet(22,0),true);assert.equal(quiet(7,59),true);assert.equal(quiet(8,0),false);
 for(const kind of ['rejected','sync_alert','price_alert']){
  assert.equal(quiet(2,0,kind),false);assert.equal(quiet(2,0,kind,{...pref,except:false}),true);
 }
 assert.equal(quiet(12,0,'filled',{...pref,from:'09:00',until:'13:00'}),true);
 for(const patch of [{enabled:false},{from:'08:00'},{until:'33:00'}])assert.equal(quiet(1,0,'filled',{...pref,...patch}),false);
});
test('push is silent only with an active schedule and falls back when storage fails',async()=>{
 const context={Date:class extends Date{getHours(){return 23}getMinutes(){return 0}},URL,self:{registration:{scope:'https://example.org/sss/'}}};
 const options=vm.runInNewContext(code+';quietOptions',context);
 assert.equal((await options('filled')).silent,undefined);
 context.caches={open:async()=>({match:async key=>key==='https://example.org/sss/quiet-hours'?{json:async()=>pref}:null})};
 assert.equal((await options('filled')).silent,true);
 assert.equal((await options('rejected')).silent,undefined);
});
