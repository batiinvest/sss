const sessionRepo = {
  ping(sb) {
    return sb.from('members').select('id').limit(1);
  },
  session(sb) {
    return sb.auth.getSession();
  },
  signIn(sb, email, pw) {
    return sb.auth.signInWithPassword({ email, password: pw });
  },
  signOut(sb) {
    return sb.auth.signOut();
  },
  byEmail(sb, email) {
    return sb.from('members').select('*').eq('email', email).maybeSingle();
  },
  byUserId(sb, userId) {
    return sb.from('members').select('*').ilike('email', userId + '@%').maybeSingle();
  },
  positions(sb, me) {
    return sb.from('trade_positions').select('*').eq('member_id', me.id);
  },
  trades(sb, me) {
    return sb.from('trades').select('*').eq('member_id', me.id);
  },
  watch(sb, callback) {
    return sb.auth.onAuthStateChange(callback);
  },
};
