export const homeRepo = {
  money(sb) {
    return sb.rpc('sss_toss_money');
  },
  recentPresentations(sb) {
    return sb.from('presentations')
      .select('*, members(name)')
      .not('presented_at', 'is', null)
      .order('presented_at', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false })
      .limit(12);
  },
  presentations(sb, options, memberId) {
    return sb.from('presentations').select('*',options).eq('member_id',memberId)
      .order('presented_at',{ascending:false,nullsFirst:false}).order('created_at',{ascending:false});
  },
  planned(sb, memberId) {
    return homeRepo.presentations(sb, {count:'exact'}, memberId).eq('status','planned');
  },
  recent(sb, memberId) {
    return homeRepo.presentations(sb, undefined, memberId)
      .or('status.eq.done,status.is.null,status.eq.""').order('id').limit(6);
  },
  ideas(sb, memberId, month) {
    return sb.from('investment_ideas').select('*')
      .eq('member_id',memberId).lte('month',month).order('month',{ascending:false}).limit(1);
  },
  rankings(sb) {
    return sb.from('presentations')
      .select('id, member_id, category, topic, stock_code, price_at, price_adjusted_at, price_date, price_source, presented_at, status')
      .not('stock_code', 'is', null)
      .not('price_at', 'is', null);
  },
  names(sb) {
    return sb.from('members').select('id, name');
  },
  turns(sb) {
    return sb.from('presentations')
      .select('id, member_id, category, topic, status, schedule_id, presented_at, created_at',{count:'exact'})
      .order('presented_at', {ascending:true}).order('created_at',{ascending:true});
  },
  activeMembers(sb) {
    return sb.from('members')
      .select('id,name,is_active,joined_at').eq('is_active',true).order('joined_at');
  },
  refresh(sb, request) {
    return sb.rpc('sss_toss_refresh',{p_request:request});
  },
};
