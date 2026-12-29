const investmentRepo = {
  money(sb) {
    return sb.rpc('sss_toss_money');
  },
  assets(sb) {
    return sb.rpc('sss_daily_assets');
  },
  existing(sb, me, thisMonth) {
    return sb.from('investment_ideas').select('*')
      .eq('member_id', me.id).eq('month', thisMonth).limit(1);
  },
  price(sb, stockCode) {
    return sb.from('stock_prices')
      .select('price,market_cap').eq('stock_code',stockCode).single();
  },
  checkMonth(sb, memberId, month) {
    return sb.from('picks')
      .select('id,stock_code,stock_name').eq('member_id', memberId).eq('month', month).maybeSingle();
  },
  updatePick(sb, payload, already) {
    return sb.from('picks').update(payload).eq('id', already.id);
  },
};
