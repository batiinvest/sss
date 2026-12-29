export const orderRepo = {
  lookup(sb, _editBaseline, _editInsertRequest) {
    return sb.from('presentations').select('*').eq('id', _editBaseline.id || _editInsertRequest?.payload.id).maybeSingle();
  },
  remove(sb, _editDraft) {
    return sb.from('presentations').delete().eq('id', _editDraft.id);
  },
  setTopic(sb, topic, presentation) {
    return sb.from('presentations').update({ topic }).eq('id', presentation.id)
      .eq('edit_revision', presentation.edit_revision).select().maybeSingle();
  },
};
