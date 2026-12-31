function deskPortion(buy,cash,price,quantity,percent){
  if(![25,50,100].includes(percent))return 0;
  if(buy&&(!Number.isSafeInteger(price)||price<1))return 0;
  const budget=buy?cash:quantity;
  return Number.isFinite(budget)&&budget>0?Math.floor(budget*percent/100/(buy?price:1)):0;
}
function deskHoldingButtons(id,code){
 if(!deskAccess||deskAccess.me!==id||!/^[0-9A-Z]{6}$/.test(code))return '';
 return '<div class="desk-short">'+['buy','sell'].map(side=>'<button type="button" data-order-side="'+side+'" data-owner="'+escapeHtml(id)+'" data-code="'+code+'">'+(side==='buy'?'매수':'매도')+'</button>').join('')+'</div>';
}
function orderProgress(x){
 const full=x.state==='filled',partial=!full&&x.executed>0;
 const accepted=full||partial||x.delivery==='accepted';
 const approved=accepted||x.state==='approved'||!!x.delivery;
 const stopped=['closed','cancelled','rejected'].includes(x.state)||x.delivery==='declined';
 const complete=full?5:accepted?3:approved?2:1;
 const parts=['신청','승인','접수','체결','장부 반영'].map((text,i)=>{
   const state=i<complete?'done':partial?'partial':!stopped&&i===complete?'active':'waiting';
   const mark={done:'완료',partial:'일부',active:'확인 중',waiting:'미확인'}[state];
   return '<li class="'+state+'" aria-label="'+text+' '+mark+'">'+(state==='done'?'✓ ':'')+text+(state==='partial'?' (일부)':'')+'</li>';
 });
 return '<ol class="order-progress" aria-label="주문 진행 상황">'+parts.join('')+'</ol>';
}
function setupTradeDesk(){
 const el=id=>document.getElementById('desk'+id);
 const root=document.getElementById('desk');
 const label={pending:'승인 대기',approved:'주문 처리 중 · 체결 확인 전',rejected:'반려',cancelled:'신청 취소',closed:'종료',filled:'체결 일치'};
 const live=x=>['pending','approved'].includes(x.state);
 const name=id=>members.find(m=>m.id===id)?.name||'참여자';
 const fmtTime=t=>new Date(t).toLocaleString('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
 const side=x=>x.side==='buy'?'매수':'매도';
 const desc=x=>name(x.owner_id)+' · '+x.stock+' ('+x.symbol+') '+side(x)+' '+x.qty+'주 × '+won(x.price)+' = '+won(x.qty*x.price);
 const call=async p=>{const {data,error}=await portfolioRepo.desk(sb, p);if(error)throw error;return data};
 const delivery={sending:'전송 기록 있음 · 토스 확인 필요',accepted:'토스 접수 · 체결 대기',declined:'토스 거절',unknown:'접수 불명 · 재주문 금지'};
 const feedback={setup:'서버 연결 전입니다. 실주문은 비활성 상태입니다.',connected:'계좌 일치 · 조회 성공. ORDER 권한은 토스 설정에서 확인하세요.',ready:'공용 토스증권 계좌 · 국내 지정가 주문',limit:'배정 예수금 또는 매도 가능 수량을 초과했습니다.',pending:'이미 진행 중인 종목입니다.',held:'다른 참여자가 보유한 종목입니다.',quota:'최근 31일의 해당 한도를 모두 사용했습니다. 주문과 수동 조회는 별도입니다.',hours:'평일 09:00~15:30 한국 시간에 주문하세요. 장외 예약은 지원하지 않습니다.',security:'주문 대상 종목 또는 금액을 확인하세요.',balance:'토스 계좌의 주문가능금액 또는 수량을 확인하세요.',auth:'토스 키 인증 실패',account:'등록 계좌를 확인할 수 없습니다.',stale:'주문이 변경됐거나 확인 시간이 지났습니다.',denied:'권한·잔액·조회 한도를 확인하세요.',offline:'연결 상태를 확인하세요.',accepted:'토스 접수 완료 · 부분·전량 체결을 자동 확인합니다. 확인이 늦어지면 토스 내역을 확인하세요.',declined:'토스 주문 거절 · 권한과 주문 조건을 확인하세요.',unknown:'결과 미확인 · 재주문하지 말고 토스 주문내역을 확인하세요.'};
 const invoke=async body=>{
   try{const r=await portfolioRepo.limitOrder(sb, body);if(!r.error&&r.data?.status)return r.data.status}catch{}
   return body.command==='send'?'unknown':'offline';
 };
 let memberReady=false;
 let data,busy=false,selected=null,seq=0;
 const msg=t=>{el('Msg').textContent=t};
 const problem=e=>msg(e.code==='P0001'?e.message:'처리 결과를 확인할 수 없습니다. 목록을 새로고침하세요.');

 let view=tradeView?'fills':'active';
 function showDeskView(next){
   if(!requestView)return;
   view=next;
   for(const b of el('Views').children)b.setAttribute('aria-pressed',String(b.dataset.view===next));
   el('List').hidden=next==='fills';
   document.getElementById('fundPanel').hidden=next!=='fills';
   if(el('Active'))el('Active').hidden=next!=='active';
   if(el('Past'))el('Past').hidden=next!=='past';
 }
 el('Views').onclick=e=>{if(e.target.dataset.view)showDeskView(e.target.dataset.view)};
 showDeskView(view);
 let openHolding=null,initialRoute=true,skipToggle=false,revision=0;
 let budgetVersion=0;
 async function updateBudget(){
   const box=el('Budget'),version=++budgetVersion;
   box.hidden=!data?.admin||!requestView;
   el('Admin').hidden=box.hidden;
   if(box.hidden){box.textContent='';return}
   if(!box.textContent || box.querySelector('.view-error'))SssView.pending(box,'공용 잔여 한도 조회 중…');
   try{
     const {data:b,error}=await portfolioRepo.budget(sb);
     if(version!==budgetVersion)return;
     if(error||!b||![b.orders,b.manual,b.daily].every(Number.isInteger))throw Error();
     box.textContent='최근 31일 · 공용 잔여 한도\n주문 확인 '+b.orders+'/32회\n수동 조회 '+b.manual+'/13회\n자동 동기화 '+b.daily+'/31회\n주문 전 계좌 조회부터 1회 차감되며, 체결되지 않아도 포함됩니다.';
     if(Number.isInteger(b.available))box.textContent+='\n정기 조회분을 제외한 공용 호출 잔여량 '+b.available+'회 · 주문과 체결 확인이 함께 사용합니다.';
     el('Check').disabled=b.manual<1;
   }catch{if(version===budgetVersion)SssView.failure(box,'공용 잔여 한도를 불러오지 못했습니다.',updateBudget)}
 }
 const badge=d=>{
   const active=d.items.filter(live).length;
   el('Count').dataset.alert=active?'yes':'no';
   el('Count').textContent=active?'진행 중 '+active+'건':'주문 내역';
   investBadge(d);
 };
 const render=()=>{
   revision++;
   deskAccess={admin:data.admin,me:data.me};
   if(!requestView)renderMemberCards();
   openHolding=null;
   selected=null;seq++;
   const mine=members.filter(m=>m.is_active!==false&&m.id===data.me);
   const priority=x=>x.state==='pending'?2:live(x)?1:0;
   const items=data.items.slice().sort((a,b)=>priority(b)-priority(a));
   badge(data);
   el('Check').hidden=!data.admin;updateBudget();
   el('Title').textContent=data.admin?'전체 주문 관리':'내 주문';el('Funds').hidden=true;
   el('Form').innerHTML=mine.length?`<form id="deskOrder">
    <div class="order-grid"><div class="desk-person">주문자<strong>${escapeHtml(mine[0].name)}</strong></div>
    <label>주문 구분<select id="deskSide"><option value="buy">매수</option><option value="sell">매도</option></select></label>
    <div id="deskStock" class="whole"></div>
    <label>주당 지정가 (원)<input id="deskPrice" type="number" inputmode="numeric" required min="1" max="999999999" step="1" aria-describedby="deskQuote"></label>
    <label>수량 (주)<input id="deskQty" type="number" inputmode="numeric" required min="1" max="99999999" step="1" aria-describedby="deskLimit"></label></div>
    <div class="meta" id="deskQuote" aria-live="polite"></div><div class="ratios" id="deskRatios" aria-label="수량 비율"><button type="button" aria-pressed="false" data-ratio="25">25%</button><button type="button" aria-pressed="false" data-ratio="50">50%</button><button type="button" aria-pressed="false" data-ratio="100">100%</button></div>
    <div id="deskLimit" class="meta"></div><div class="desk-total" id="deskTotal" role="status"></div>
    <button class="primary" type="submit" id="deskSubmit" disabled>지정가 주문 확인</button></form>`:'';
   const button=(act,id,text)=>'<button type="button" data-action="'+act+'" data-id="'+id+'">'+text+'</button>';
   const activeCount=items.filter(live).length;
   const tickets=items.map(x=>{
     let controls='';
     if(x.state==='pending'){
       if(x.owner_id===data.me)controls+=button('cancel',x.id,'신청 취소');
     }
     if(x.state==='approved'&&data.admin)controls='<div class="note">토스 주문 내역을 먼저 확인하세요. 재주문하지 마세요. 주문 취소는 토스에서 직접 하세요.</div><a href="https://www.tossinvest.com/" target="_blank" rel="noopener noreferrer">토스증권 열기 ↗</a>'+button('close',x.id,'미주문·취소 확인 후 종료');
     return `<div class="ticket" data-state="${escapeHtml(x.state)}" data-notice="${escapeHtml(x.id)}"><div class="order-head"><strong>${escapeHtml(x.stock)} · ${side(x)}</strong><b>${x.state==='filled'?label.filled:!live(x)?label[x.state]:x.executed>0?'부분 체결':(delivery[x.delivery]||label[x.state])}</b></div>
       ${orderProgress(x)}
       <div>${escapeHtml(name(x.owner_id))} · ${x.symbol} · ${fmt(x.qty)}주 × ${won(x.price)} = ${won(x.qty*x.price)}</div>
       ${x.executed>0?'<div>누적 체결 '+fmt(x.executed)+' / '+fmt(x.qty)+'주 · '+(live(x)?'잔여 ':'미체결 ')+fmt(x.qty-x.executed)+'주 · '+won(x.executed_amount)+'</div>':''}
       <div class="meta">등록 ${fmtTime(x.created_at)}${x.decided_at?' · 처리 '+fmtTime(x.decided_at):''}${x.fill_price?' · 체결가 '+won(x.fill_price):''}</div>${controls}</div>`;
   });
   el('Views').firstElementChild.textContent='진행 중 '+activeCount;
   el('List').innerHTML='<div id="deskActive">'+(tickets.slice(0,activeCount).join('')||'<p class="iv-empty">진행 중인 주문이 없습니다.</p>')+'</div>'+
     '<div id="deskPast"><h3>최근 90일 · '+(items.length-activeCount)+'건</h3>'+(tickets.slice(activeCount).join('')||'<p class="iv-empty">처리된 주문이 없습니다.</p>')+'</div>';
   showDeskView(view);
   if(!mine.length)return;
   const owner=()=>mine[0];
   const val=()=>memberValuation(owner());
   let portion=0;
   const sellable=()=>Math.max(0,Math.floor(Math.min(selected?.quantity||0,Number(selected?._corporatePosition?.tradableQuantity??selected?.quantity??0))));
   const update=()=>{
     const v=val(),buy=el('Side').value==='buy',price=Number(el('Price').value);let qty=Number(el('Qty').value);
     const held=items.filter(x=>live(x)&&x.side==='buy'&&x.owner_id===owner().id).reduce((n,x)=>n+(x.qty-(x.executed||0))*x.price,0);
     const cash=Math.max(0,Math.floor(v.cash-held));
     el('Funds').hidden=!requestView||!Number.isFinite(cash);el('Cash').textContent=won(cash);
     const limit=items.some(x=>live(x)&&x.symbol===selected?.stock_code)?0:sellable();
     for(const b of el('Ratios').children){
       b.disabled=!selected||(buy?!(price>0&&cash>0):!limit);
       b.setAttribute('aria-pressed',String(+b.dataset.ratio===portion));
     }
     if(portion){
       const amount=deskPortion(buy,cash,price,limit,portion);
       el('Qty').value=amount||'';
       qty=amount;
     }
     el('Total').textContent='예상 '+(buy?'매수':'매도')+' 금액 '+won(qty*price);
     el('Limit').textContent=buy?'주문 가능 '+won(cash)+(price>0?' · 최대 '+fmt(deskPortion(true,cash,price,0,100))+'주':'')+
       (held?' · 주문 중 '+won(held):'')+' · 수수료 별도':selected?'보유 '+selected.quantity+'주 · 매도 가능 '+limit+'주':'';
     if(items.some(x=>live(x)&&x.symbol===selected?.stock_code)){el('Limit').textContent='이미 진행 중인 종목입니다.';el('Submit').disabled=true;return}
     if(portion&&!qty)el('Limit').textContent+=' · 선택한 비율로는 1주 미만입니다.';
     el('Submit').disabled=!memberReady||!selected||!Number.isSafeInteger(qty*price)||qty<1||price<1||(buy?qty*price>cash:qty>limit);
   };
   const choose=async position=>{
     const token=++seq;selected=position;portion=0;
     el('Qty').value='';el('Price').value='';update();
     el('Quote').textContent='';
     if(position)SssView.pending(el('Quote'),'참고 시세 확인 중…');
     if(!position)return;
     const code=position.stock_code;
     let entry=memberPriceMap[code];
     try{
       const fetched=(await fetchPriceMapByCodes([code]))[code];
       if(fetched&&(!entry||!Number.isFinite(Date.parse(entry.updatedAt))||Date.parse(fetched.updatedAt)>=Date.parse(entry.updatedAt)))entry=fetched;
     }catch{}
     if(token!==seq)return;
     const t=Date.parse(entry?.updatedAt||entry?.updated_at||'');
     const value=Number(entry?.price);
     if(!Number.isSafeInteger(value)||value<=0||!Number.isFinite(t)||Date.now()-t>4*86400000||t>Date.now()+60000||
       (position._corporatePosition?.history||[]).some(h=>Date.parse(h.ex_date+'T00:00:00+09:00')>t)){
       el('Quote').textContent='최근 시세 미확인 · 지정가를 직접 입력하세요.';return;
     }
     el('Quote').textContent='참고가 '+won(value)+' · '+(entry.quoteDate ? entry.quoteDate+' (시각 미확인)' : fmtTime(t))+' 기준 (한국시간) · 지정가 수정 가능';
     if(!el('Price').value)el('Price').value=value;
     update();
   };
   const reset=()=>{
     portion=0;el('Quote').textContent='';
     seq++;selected=null;msg('');el('Price').value='';el('Qty').value='';
     if(el('Side').value==='sell'){
       const pos=val().positions.filter(x=>x.quantity>0);
       el('Stock').innerHTML='<label>보유 종목<select id="deskHolding"><option value="">'+(pos.length?'종목 선택':'보유 종목 없음')+'</option>'+pos.map((x,i)=>'<option value="'+i+'">'+escapeHtml(x.stock_name)+' · '+fmt(x.quantity)+'주</option>').join('')+'</select></label>';
       el('Holding').onchange=()=>choose(pos[el('Holding').value]);
     }else{
       el('Stock').innerHTML='<label>국내 종목 검색<input autocomplete="off" id="deskQuery" placeholder="종목명 또는 6자리 코드" maxlength="40"></label><div id="deskResults" class="meta"></div>';
       el('Query').oninput=()=>{
         const token=++seq,q=el('Query').value.trim();selected=null;portion=0;el('Quote').textContent='';el('Qty').value='';el('Price').value='';update();el('Results').textContent='';
         if(q)SssView.pending(el('Results'),'종목 검색 중…');
         if(q)setTimeout(async()=>{if(token!==seq)return;
           try{const list=await call({action:'search',q});if(token!==seq)return;
             el('Results').textContent=list.length?'':'등록된 종목이 없습니다.';
             for(const x of list){const b=document.createElement('button');b.type='button';b.textContent=x.name+' · '+x.code;
               b.onclick=()=>{el('Query').value=b.textContent;el('Results').textContent='선택 완료';choose(val().positions.find(v=>v.stock_code===x.code)||{stock_code:x.code,stock_name:x.name})};
               el('Results').appendChild(b)}
           }catch(e){if(token===seq)SssView.failure(el('Results'),'종목을 검색하지 못했습니다.',()=>el('Query').oninput())}
         },300)
       };
     }
     update();
   };
   el('Side').onchange=reset;
   el('Qty').oninput=()=>{portion=0;update()};
   el('Price').oninput=update;
   el('Ratios').onclick=e=>{const b=e.target.closest('[data-ratio]');if(!b||b.disabled)return;portion=+b.dataset.ratio;update()};
   openHolding=(id,code,side)=>{
     if(!mine.some(m=>m.id===id)||!['buy','sell'].includes(side))return;
     const positions=memberValuation(mine.find(m=>m.id===id)).positions.filter(x=>x.quantity>0);
     const idx=positions.findIndex(x=>x.stock_code===code);
     if(idx<0)return;
     if(!root.open){skipToggle=true;root.open=true}
     el('Side').value=side;reset();
     const pos=positions[idx];
     if(side==='sell')el('Holding').value=String(idx);
     else el('Query').value=pos.stock_name+' · '+code;
     choose(pos);
     root.scrollIntoView({block:'start'});el('Qty').focus({preventScroll:true});
   };
   el('Order').onsubmit=e=>{
     e.preventDefault();if(!selected||el('Submit').disabled||busy)return;
     const terms={owner:owner().id,stock:selected.stock_name,code:selected.stock_code,side:el('Side').value,qty:+el('Qty').value,price:+el('Price').value};
     if(!memberReady||terms.owner!==data.me)return;
     sendOrder({mode:'member',id:crypto.randomUUID(),terms},el('Submit'));
   };
   reset();
 };
 async function load(p={}){
   if(busy)return;
   busy=true;
   if(!requestView){
     const error=document.getElementById('memberDeskError');
     if(error.firstChild)SssView.pending(error,'내 주문 정보 확인 중…');
   }
   if(requestView){
     if(p.action)msg('처리 중…');
     else SssView.pending(el('Msg'),'주문 정보 확인 중…');
   }
   if(p.action)document.sssOrderPending=true;
   try{data=await call(p);let status='';
     if(!p.action&&requestView){
       memberReady=false;
       if(data.me){status=await invoke({command:'status',mode:'member'});memberReady=status==='ready'}
       else if(data.admin)status=await invoke({command:'status'});
     }
     render();
     if(!requestView)document.getElementById('memberDeskError').replaceChildren();
     if(!p.action && status==='offline')SssView.failure(el('Msg'),feedback.offline,()=>load());
     else msg(feedback[status]||({cancel:'신청을 취소했습니다.',close:'신청을 종료했습니다.'})[p.action]||'');
   }
   catch(e){
     if(p.action)problem(e);
     else if(requestView)SssView.failure(el('Msg'),'주문 정보를 조회하지 못했습니다.',()=>load());
     else SssView.failure(document.getElementById('memberDeskError'),'내 주문 정보 조회 실패',()=>load());
     return false;
   }finally{
     busy=false;
     if(p.action){
       document.sssOrderPending=false;
       window.parent.postMessage('sss-notices',location.origin);
     }
   }
   if(initialRoute && fundParams.get('desk')==='1' && !fundParams.has('side') && data){
     initialRoute=false;
     if(!root.open){skipToggle=true;root.open=true}
     const id=fundParams.get('notice');
     const card=Array.from(el('List').querySelectorAll('.ticket')).find(t=>t.dataset.notice===id);
     if(card){showDeskView(card.closest('#deskPast')?'past':'active');card.style.outline='2px solid #2374c4';card.tabIndex=-1;card.focus({preventScroll:true})}
     else if(id)msg('이 신청을 확인할 수 없습니다. 계정과 최근 신청 내역을 확인하세요.');
     card?.scrollIntoView({block:'start'});
   }
   if(initialRoute && requestView && openHolding && !fundParams.get('code') && ['buy','sell'].includes(fundParams.get('side'))){
     initialRoute=false;
     el('Side').value=fundParams.get('side');
     el('Side').onchange();
     const idea=fundParams.get('ideaCode');
     if(el('Side').value==='buy'&&/^[0-9A-Z]{6}$/.test(idea||'')){el('Query').value=idea;el('Query').oninput()}
   }
   if(initialRoute&&openHolding){initialRoute=false;openHolding(fundParams.get('member'),fundParams.get('code'),fundParams.get('side'))}
 }
 async function sendOrder(order,button){
   const t=order.terms;
   if(busy||!confirm('실제 공용 토스증권 계좌 · 국내 지정가 주문\n'+desc({...t,owner_id:t.owner,symbol:t.code})+'\n수수료·세금 별도. 확인을 누르면 즉시 실제 주문을 전송합니다.'))return;
   busy=true;button.disabled=true;msg('토스 전송 중 · 다시 누르지 마세요.');
   document.sssOrderPending=true;
   try{
     const status=await invoke({...order,command:'send',confirmedAt:new Date().toISOString(),confirm:'SUBMIT_LIMIT_ORDER'});
     try{data=await call({});render()}catch{memberReady=false;el('Funds').hidden=true}
     msg(feedback[status]||feedback.unknown);
   }finally{
     document.sssOrderPending=false;
     busy=false;
   }
   window.parent.postMessage('sss-notices',location.origin);
 }
 el('List').onclick=async e=>{
   const b=e.target.closest('button[data-action]');if(!b||busy)return;
   const {action,id}=b.dataset,x=data.items.find(i=>i.id===id);
   const ask={cancel:'신청을 취소할까요?',close:'토스에서 미주문 또는 취소를 확인하셨나요? SSS 신청만 종료합니다.'};
   if((action==='cancel'||action==='close')&&x&&confirm(desc(x)+'\n'+ask[action]))load({action,id})
 };
 el('Check').onclick=async()=>{
   if(busy||!data?.admin)return;
   busy=true;SssView.pending(el('Msg'),'주문 없이 토스 계좌 확인 중…');
   const status=await invoke({command:'check'});updateBudget();
   msg(feedback[status]||feedback.offline);busy=false;
 };
 const reloadButton=el('Reload');
 reloadButton.onclick=async()=>{
   if(busy||reloadButton.disabled)return;
   reloadButton.disabled=true;
   try{
     await loadLedger();
     renderMemberCards();
     needsReload=false;
     if(await load()!==false)toast('목록 새로고침 완료');
   }catch{msg('원장 조회 실패 · 다시 새로고침하세요.')}
   finally{reloadButton.disabled=false}
 };
 // Reconcile after connectivity returns. Never replay a submit or approval.
 window.addEventListener('online',()=>{
   if(requestView&&!busy&&!root.querySelector('input:focus,textarea:focus'))load();
 });
 if(requestView){skipToggle=true;root.open=true}
 root.ontoggle=()=>{if(skipToggle){skipToggle=false;return}if(root.open)load()};
 document.getElementById('memberCards').addEventListener('click',e=>{
   const b=e.target.closest('[data-order-side]');if(!b||busy)return;
   navigateToAppRoute('members?'+new URLSearchParams({desk:1,member:b.dataset.owner,code:b.dataset.code,side:b.dataset.orderSide}));
 });
 let refreshing=false,needsReload=false;
 const awaitingFill=()=>data?.items?.some(x=>x.state==='approved'&&x.delivery==='accepted'&&Date.now()-Date.parse(x.decided_at)<7*3600000);
 async function refreshBadge(){
   if(needsReload||!data||busy||refreshing||document.hidden||window.frameElement?.style.display==='none')return;
   refreshing=true;const version=revision;
   try{
     const fresh=await call({});
     if(version!==revision||busy)return;
     const fills=fresh.items.filter(x=>{
       const old=data.items.find(y=>y.id===x.id);
       return (x.state==='filled'&&old?.state!=='filled')||(x.executed||0)>(old?.executed||0)||
         (x.state==='closed'&&old?.state==='approved');
     });
     if(fills.length){
       await loadLedger();
       if(version!==revision||busy)return;
       // Preserve an unsubmitted draft. Never submit it or silently change its terms.
       const drafting=requestView&&!el('Form').hidden&&(el('Qty')?.value||el('Price')?.value||el('Query')?.value);
       if(drafting){
         needsReload=true;
         badge(fresh);
         memberReady=false;
         el('Submit').disabled=true;
         msg('체결이 반영됐습니다. 주문 전 목록 새로고침을 눌러 잔액과 수량을 다시 확인하세요.');
         return;
       }
       data=fresh;
       if(requestView)renderMemberCards();
       render();
       msg(fills.map(x=>x.stock+' '+side(x)+' '+(x.state==='closed'?'잔여 종료 · ':x.state==='filled'?'전량 체결 · ':'부분 체결 · ')+'누적 '+fmt(x.state==='filled'?x.qty:x.executed||0)+'주').join(' · ')+' · 예수금 반영 완료');
       window.parent.postMessage('sss-notices',location.origin);
       return;
     }
     badge(fresh);
     if(fresh.admin&&!awaitingFill())updateBudget();
     if(root.open&&fresh.items.some(x=>x.state==='pending'&&!data.items.some(y=>y.id===x.id)))msg('새 신청이 있습니다. 목록 새로고침을 눌러 확인하세요.');
   }catch{}finally{refreshing=false}
 }
 // Poll only the app ledger, never the brokerage or order endpoint.
 setInterval(()=>{if(awaitingFill())refreshBadge()},5000);
 setInterval(()=>{if(!awaitingFill())refreshBadge()},60000);
 document.addEventListener('visibilitychange',refreshBadge);
 return load;
}
