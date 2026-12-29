export const investmentQueries = {
  access() {
    return sb.rpc('sss_trade_desk',{p:{}});
  },
  presentation(presentationId) {
    return sb.from('presentations')
      .select('*').eq('id', presentationId).maybeSingle();
  },
  stock(code) {
    return sb.from('stock_prices')
      .select('stock_code,stock_name,market,price,market_cap')
      .eq('stock_code', code).maybeSingle();
  },
  idea(id) {
    return sb.from('investment_ideas').select('pick_id').eq('pick_id', id).maybeSingle();
  },
  recentTrades(id) {
    return sb.from('trades')
      .select('id,trade_type,price,quantity,note,traded_at')
      .eq('pick_id', id)
      .order('traded_at', { ascending: false })
      .limit(8);
  },
};
