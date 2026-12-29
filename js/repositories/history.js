export const historyRepo = {
  idea(sb, item) {
    return sb.from('investment_ideas')
      .select('pick_id,stock_name,stock_code,status,member_name,month,target_price,target_cap,reason,buy_price,buy_quantity,sell_price,realized_return')
      .eq('stock_code', item.stock_code)
      .order('month', { ascending: false })
      .limit(1);
  },
  setPrice(sb, price, id) {
    return sb.from('presentations')
      .update({ price_at: price })
      .eq('id', id);
  },
  setMarketCap(sb, capAt, id) {
    return sb.from('presentations').update({ market_cap_at: capAt }).eq('id', id);
  },
  scheduleDates(sb) {
    return sb.from('schedules').select('id,event_date');
  },
};
