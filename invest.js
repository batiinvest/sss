async function investmentQuotes(codes, local, snapshot) {
  const [quotes, money] = await Promise.all([local, snapshot || sb.rpc('sss_toss_money').then(r=>r.data,()=>null)]);
  const result={...quotes};
  const checked=Date.parse(money?.checked);
  if(!Number.isFinite(checked)) return result;
  for(const code of codes){
    const price=Number(money.prices?.[code]?.price);
    const old=result[code];
    if(!(price>0 && Number.isFinite(price)) || Date.parse(old?.updatedAt||old?.updated_at)>checked) continue;
    result[code]={...old,price,updatedAt:money.checked,change:old?.price===price?old.change:null,source:'Toss'};
  }
  return result;
}
function investBadge(data){
  const badge=document.getElementById('manageBadge');
  if(!badge||!data?.items)return;
  const count=data.items.filter(x=>x.state==='pending'||(!data.admin&&x.state==='approved')).length;
  badge.hidden=!count;
  badge.textContent=count||'';
  badge.setAttribute('aria-label',(data.admin?'승인 대기 ':'진행 중 ')+count+'건');
}
