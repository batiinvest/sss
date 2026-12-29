export const adminRepo = {
  money(sb) {
    return sb.rpc('sss_toss_money');
  },
  changes(sb) {
    return sb.rpc('sss_recent_changes');
  },
  snapshot(sb, snapshot) {
    return sb.from('trades').select('id,member_id,pick_id,trade_type,traded_at,note,price,quantity',{count:'exact'})
      .gte('traded_at',new Date(Date.parse(snapshot.asOf)-32*86400000).toISOString());
  },
  watchSession(sb, callback) {
    return sb.auth.onAuthStateChange(callback);
  },
  noticeStatus(sb) {
    return sb.rpc('sss_notice_admin',{p:{}});
  },
  sendNotice(sb, title, body, id) {
    return sb.rpc('sss_notice_admin',{p:{action:'send',id,title,body}});
  },
  editMember(sb, patch, id, original, changingBase, base) {
    let query = sb.from('members').update(patch).eq('id', id);
    query = matchOriginal(query, original, ['name','joined_at','note','is_active']);
    // Compare the balance under the same row lock only for an explicit change.
    if (changingBase) query = base === null
      ? query.is('base_amount', null) : query.eq('base_amount', base);
    return query.select('id').maybeSingle();
  },
  createLogin(email, password) {
    const client = supabase.createClient(SUPABASE_URL, SUPABASE_ANON, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    return client.auth.signUp({ email, password });
  },
  addMember(sb, name, email, base, joined, note) {
    return sb.from('members')
      .insert({ name, email, base_amount: base, joined_at: joined, note });
  },
};
