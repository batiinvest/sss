export const annualLedger = {
  settle(request) {
    return sb.rpc('sss_annual_settle', request);
  },
  history() {
    return sb.from('annual_settlements')
      .select('*, members(name)')
      .order('year', { ascending: false });
  },
};
