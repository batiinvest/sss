export const calendarRepo = {
  industrySettings(sb, PRESENTATION_INDUSTRY_CONFIG_PREFIX) {
    return sb
      .from('app_config')
      .select('key,value')
      .like('key', PRESENTATION_INDUSTRY_CONFIG_PREFIX + '%');
  },
  changeLocation(sb, location, previousSchedule) {
    return sb.from('schedules').update({location})
      .eq('id',previousSchedule.id).eq('event_date',previousSchedule.event_date)
      .eq('category',previousSchedule.category)
      .filter('location',previousSchedule.location==null?'is':'eq',previousSchedule.location??'null').select('id,location').single();
  },
  completed(sb, editingScheduleId) {
    return sb
      .from('presentations')
      .select('id')
      .eq('schedule_id', editingScheduleId)
      .eq('status', 'done');
  },
  reopen(sb, reopenedDoneIds) {
    return sb.from('presentations')
      .update({ status: 'planned' })
      .in('id', reopenedDoneIds);
  },
  restoreCompleted(sb, reopenedDoneIds) {
    return sb.from('presentations')
      .update({ status: 'done' })
      .in('id', reopenedDoneIds);
  },
  updateTopic(sb, category, topic, presentation) {
    return sb.from('presentations')
      .update({ category, topic })
      .eq('id', presentation.id);
  },
  linked(sb, id) {
    return sb
      .from('presentations')
      .select('id,status,presented_at')
      .eq('schedule_id', id);
  },
  detachPlanned(sb, plannedIds) {
    return sb.from('presentations')
      .update({ schedule_id: null })
      .in('id', plannedIds);
  },
  detachHistory(sb, historyIds) {
    return sb.from('presentations')
      .update({ schedule_id: null })
      .in('id', historyIds);
  },
  restorePlanned(sb, id, row) {
    return sb.from('presentations')
      .update({ schedule_id: id, presented_at: row.presented_at })
      .eq('id', row.id);
  },
  restoreHistory(sb, id, historyIds) {
    return sb.from('presentations')
      .update({ schedule_id: id })
      .in('id', historyIds);
  },
};
