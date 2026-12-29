export const ideasRepo = {
  access(sb) {
    return sb.rpc('sss_trade_desk',{p:{}});
  },
  presentation(sb, presentationId) {
    return sb.from('presentations')
      .select('*').eq('id', presentationId).maybeSingle();
  },
  stock(sb, presentation) {
    return sb.from('stock_prices')
      .select('stock_code,stock_name,market,price,market_cap')
      .eq('stock_code', presentation.stock_code).maybeSingle();
  },
};
