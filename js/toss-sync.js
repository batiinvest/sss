'use strict';
const TossSync = (() => {
  const day = time => new Date(Date.parse(time) + 32400000).toISOString().slice(0,10);
  const positive = v => +v > 0 && Number.isInteger(+v) && +v <= 2147483647;
  const validNumber = v => /^(?:\d+)(?:\.\d+)?$/.test(String(v)) && Number.isFinite(+v);
  function compare(file, positions, ideas, trades, members, now) {
    const age = now - Date.parse(file?.asOf);
    if (file?.format !== 'sss-toss-1' || !Array.isArray(file.holdings) || !Array.isArray(file.orders)
      || !validNumber(file.buyingPower) || !Number.isFinite(age) || age < -60000) throw Error('SSS 토스 조회 파일과 PC 시간을 확인하세요.');
    const assets = new Map(), ids = new Set();
    const active = new Map(members.filter(m => m.is_active).map(m => [m.id,m.name]));
    const asset = symbol => {
      if (!assets.has(symbol)) assets.set(symbol,{symbol, name:symbol, local:0, broker:0, cost:0, pending:0});
      return assets.get(symbol);
    };
    for (const h of file.holdings) {
      if (!h.symbol || !['KRW','USD'].includes(h.currency) || !validNumber(h.quantity) || asset(h.symbol).currency) throw Error('잔고 데이터 확인이 필요합니다.');
      Object.assign(asset(h.symbol),{currency:h.currency,name:h.name || h.symbol,average:h.average,broker:+h.quantity,last:h.last});
    }
    for (const p of positions) {
      if (p.status !== 'hold') continue;
      if (!p.stock_code || !positive(p.buy_quantity)) throw Error('SSS 보유 수량을 확인하세요.');
      const a = asset(p.stock_code);
      a.local += +p.buy_quantity;
      a.cost += +p.buy_quantity * +p.buy_price;
      a.name = p.stock_name;
    }
    const codes = new Map(positions.map(p => [p.pick_id,p.stock_code]));
    const rows = [...file.orders].sort((a,b) => Date.parse(a.at)-Date.parse(b.at)).map(o => {
      if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(o.id) || ids.has(o.id) || !o.symbol) throw Error('주문 식별자가 없거나 중복되었습니다.');
      ids.add(o.id);
      const a = asset(o.symbol);
      const note = 'SSS-TOSS-' + o.id;
      const row = {o,a};
      const hold = reason => ({...row,reason});
      if (trades.some(t => t.note === note)) return hold('등록 완료');
      if (o.currency !== 'KRW' || !/^[A-Z0-9]{6}$/.test(o.symbol)) return hold('해외·기타');
      if (!['BUY','SELL'].includes(o.side) || o.status !== 'FILLED' || !validNumber(o.price) || !validNumber(o.quantity)
        || !positive(o.price) || !positive(o.quantity) || !Number.isSafeInteger(+o.amount) || +o.amount !== +o.price * +o.quantity
        || !Number.isFinite(Date.parse(o.at)) || Date.parse(o.at)>Math.min(now,Date.parse(file.asOf)) || !/(Z|[+-]\d\d:\d\d)$/.test(o.at)) return hold('체결 상세 확인');
      if (Date.parse(o.at)<Date.parse(file.asOf)-31*86400000) return hold('조회 기간 확인');
      const date = day(o.at), type = o.side.toLowerCase();
      const history = trades.filter(t => codes.get(t.pick_id) === o.symbol);
      const manual=history.filter(t=>day(t.traded_at)===date && t.trade_type===type && !/^SSS-TOSS-/.test(t.note||''));
      if (manual.length) {
        const t=manual[0], p=positions.find(x=>x.pick_id===t.pick_id);
        if (type==='sell' && manual.length===1 && p?.status==='sold' && !a.local && !a.broker
          && t.id && p.member_id===t.member_id && active.has(t.member_id)
          && +t.quantity===+o.quantity && +t.price===+o.price
          && !history.some(x=>x.id!==t.id && day(x.traded_at)>=date)
          && file.orders.filter(x=>x.symbol===o.symbol && x.side==='SELL').length===1) {
          a.name=p.stock_name || o.symbol;
          return {...row,reason:'기존 매도 확인',existingSale:t.id,member:t.member_id,owner:active.get(t.member_id)};
        }
        return hold('수기 거래 대조');
      }
      if (history.some(t => Date.parse(t.traded_at)>Date.parse(o.at))) return hold('과거 거래 확인');
      const held = positions.filter(p => p.stock_code===o.symbol && p.status==='hold');
      const picks = ideas.filter(p => p.stock_code===o.symbol && p.month===date.slice(0,7));
      const owners = new Set([...held,...(type==='buy'?picks:[])].map(p=>p.member_id));
      const [owner] = owners;
      if (held.length>1 || owners.size!==1 || !active.has(owner)) return hold('담당자 확인');
      if (type==='sell' && (!held.length || +(held[0]._corporatePosition?.tradableQuantity ?? held[0].buy_quantity) < +o.quantity)) return hold('매도 수량 확인');
      a.name = held[0]?.stock_name || picks[0]?.stock_name || a.name;
      a.pending += (type==='buy'?1:-1)*+o.quantity;
      return {...row,owner:active.get(owner),payload:{member_id:owner,...(held.length?{position_id:held[0].pick_id}:{stock_code:o.symbol}),
        trade_type:type,price:+o.price,quantity:+o.quantity,note,traded_at:new Date(o.at).toISOString()}};
    });
    for (const row of rows) {
      if (!row.payload) continue;
      const a = row.a;
      if (age>900000) row.reason='새 파일 필요';
      else if (a.currency==='USD' || a.local+a.pending!==a.broker || !a.pending) row.reason='잔고 대조 필요';
      else if (rows.some(r=>r.a===a && r.reason && r.reason!=='등록 완료')) row.reason='같은 종목 확인';
      else if (rows.some(r=>r.a===a && r.payload && r.o.side!==row.o.side)) row.reason='매수·매도 순서 확인';
    }
    return {assets:[...assets.values()].filter(a=>a.local||a.broker), rows};
  }
  function reconcile(file,positions,ideas,trades,members,now=Date.now()) {
    const first=compare(file,positions,ideas,trades,members,now);
    const unique=r=>first.rows.filter(x=>x.a===r.a && x.reason!=='등록 완료').length===1;
    const exits=first.rows.filter(r=>unique(r) && (r.existingSale || (r.payload?.trade_type==='sell'
      && r.a.broker===0 && r.a.local===+r.o.quantity && (!r.reason || r.reason==='새 파일 필요'))));
    const ownerOf=r=>r.member ?? r.payload.member_id;
    const entries=first.rows.filter(r=>r.o.side==='BUY' && unique(r) && r.a.currency==='KRW'
      && !r.a.local && r.a.broker===+r.o.quantity && (r.payload || (r.reason==='담당자 확인'
      && !ideas.some(p=>p.stock_code===r.o.symbol && p.month===day(r.o.at).slice(0,7)))));
    const pairs=[];
    // Prioritize same-day matches, then require mutual uniqueness within seven calendar days.
    for (const days of [0,7]) {
      const eligible=(s,b)=>(!b.payload || ownerOf(s)===b.payload.member_id)
        && Date.parse(s.o.at)<=Date.parse(b.o.at)
        && Date.parse(day(b.o.at))-Date.parse(day(s.o.at))<=days*86400000;
      const sells=exits.filter(s=>!pairs.some(p=>p.sell===s));
      const buys=entries.filter(b=>!pairs.some(p=>p.buy===b));
      for (const buy of buys) {
        const matches=sells.filter(s=>eligible(s,buy));
        if (matches.length!==1 || buys.filter(b=>eligible(matches[0],b)).length!==1) continue;
        pairs.push({sell:matches[0],buy});
      }
    }
    // These temporary assignments never modify monthly recommendations.
    const inferred=pairs.map(({sell,buy})=>({stock_code:buy.o.symbol,member_id:ownerOf(sell),
      stock_name:buy.a.name,month:day(buy.o.at).slice(0,7)}));
    const plan=pairs.length?compare(file,positions,[...ideas,...inferred],trades,members,now):first;
    plan.switches=pairs.map(pair=>{
      const sell=plan.rows.find(r=>r.o.id===pair.sell.o.id);
      const buy=plan.rows.find(r=>r.o.id===pair.buy.o.id);
      const reason=(sell.existingSale ? null : sell.reason) || buy.reason;
      buy.reason=reason || '교체 확인 대기';
      if (!sell.existingSale) sell.reason=buy.reason;
      return {sell,buy,reason};
    });
    for (const row of plan.rows) {
      if (!row.reason && row.o.side==='SELL' && !row.a.broker && entries.some(b=>!pairs.some(p=>p.buy===b)
        && Date.parse(b.o.at)>=Date.parse(row.o.at) && Date.parse(day(b.o.at))-Date.parse(day(row.o.at))<=604800000))
        row.reason='교체 관계 확인';
    }
    return plan;
  }
  return {reconcile,day};
})();
if (typeof module !== 'undefined') module.exports = TossSync;
