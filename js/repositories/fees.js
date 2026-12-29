export const feeLedger = {
  removeRegular(ids) {
    return sb.from('study_fees').delete().in('id', ids);
  },
  removeExtra(id) {
    return sb.from('study_fees').delete().eq('id', id);
  },
  removeExpense(id) {
    return sb.from('study_expenses').delete().eq('id', id);
  },
  findExtra(memberId, month, amount) {
    return sb.from('study_fees').select('id').eq('member_id',memberId)
      .eq('month',month).eq('amount',amount).eq('fee_type','extra').limit(1);
  },
  addExtra(memberId, month, amount, note) {
    return sb.from('study_fees').insert({
      member_id: memberId, month, amount, fee_type: 'extra', note,
    });
  },
  addExpense(category, amount, spentAt, note, createdBy) {
    return sb.from('study_expenses').insert({
      category, amount, spent_at: spentAt, note,
      created_by: createdBy,
    });
  },
  read() {
    return Promise.all([
      readLedgerRows('study_fees','*, members(name)','paid_at'),
      readLedgerRows('study_expenses','*','spent_at')
    ]);
  },
};
