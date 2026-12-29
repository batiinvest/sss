export const portfolioRepo = {
  money(sb) {
    return sb.rpc('sss_toss_money');
  },
  desk(sb, p) {
    return sb.rpc('sss_trade_desk',{p});
  },
  limitOrder(sb, body) {
    return sb.functions.invoke('sss-limit-order',{body});
  },
  budget(sb) {
    return sb.rpc('sss_free_budget');
  },
};
