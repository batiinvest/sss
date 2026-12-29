export const profileRepo = {
  trades(sb, myMember) {
    return sb.from('trades').select('*',{count:'exact'}).eq('member_id',myMember.id)
      .order('traded_at',{ascending:false});
  },
  completed(sb, myMember) {
    return sb.from('presentations').select('id',{count:'exact',head:true}).eq('member_id',myMember.id).eq('status', 'done');
  },
  settlements(sb, myMember) {
    return sb.from('settlements').select('*, picks:trade_accounts(stock_name)').eq('member_id',myMember.id).order('settled_at',{ascending:false});
  },
  changePassword(sb, pw) {
    return sb.auth.updateUser({ password: pw });
  },
  updateProfile(sb, name, phone, note, myMember) {
    return sb.from('members').update({ name, phone, note }).eq('id', myMember.id);
  },
};
