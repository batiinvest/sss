export const shellRepo = {
  signOut(sb) {
    return sb.auth.signOut();
  },
  session(sb) {
    return sb.auth.getSession();
  },
  watch(sb, callback) {
    return sb.auth.onAuthStateChange(callback);
  },
  presentations(sb, term) {
    return sb.from('presentations')
      .select('id,schedule_id,topic,stock_code,status,presented_at,category,members(name)')
      .or(`topic.ilike.%${term}%,stock_code.ilike.%${term}%`)
      .not('presented_at', 'is', null)
      .order('presented_at', { ascending: false, nullsFirst: false }).limit(8);
  },
  ideas(sb, term) {
    return sb.from('investment_ideas')
      .select('pick_id,stock_name,stock_code,status,member_name,month,buy_price,buy_quantity,realized_return')
      .or(`stock_name.ilike.%${term}%,stock_code.ilike.%${term}%`)
      .order('month', { ascending: false }).limit(8);
  },
  inbox(sb, p) {
    return sb.rpc('sss_inbox',{p});
  },
  notices(sb, p) {
    return sb.rpc('sss_notices',{p});
  },
  deviceDetail(sb, sub) {
    return sb.rpc('sss_device_detail',{ep:sub.endpoint,enabled:null});
  },
  updateDevice(sb, sub, enabled) {
    return sb.rpc('sss_device_detail',{ep:sub.endpoint,enabled});
  },
  noticePlan(sb) {
    return sb.from('presentations').select('id,schedule_id,member_id,status,topic,category,created_at,presented_at,stock_code',{count:'exact'}).order('created_at');
  },
  desk(sb) {
    return sb.rpc('sss_trade_desk',{p:{}});
  },
  money(sb) {
    return sb.rpc('sss_toss_money');
  },
};
