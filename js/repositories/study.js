const studyRepo = {
  seedDraft(sb, PRESENTATION_DRAFT_CYCLE_CONFIG_KEY, payload) {
    return sb.from('app_config').upsert(
        {
          key: PRESENTATION_DRAFT_CYCLE_CONFIG_KEY,
          value: payload,
        },
        {
          onConflict: 'key',
          ignoreDuplicates: true,
        }
      );
  },
  advanceDraft(sb, payload, PRESENTATION_DRAFT_CYCLE_CONFIG_KEY, markerFilter) {
    return sb.from('app_config')
      .update({ value: payload })
      .eq('key', PRESENTATION_DRAFT_CYCLE_CONFIG_KEY)
      .or(markerFilter);
  },
  carryovers(sb, PRESENTATION_DRAFT_CARRYOVER_CONFIG_PREFIX) {
    return sb.from('app_config')
      .select('key,value')
      .like('key', PRESENTATION_DRAFT_CARRYOVER_CONFIG_PREFIX + '%');
  },
  addCarryovers(sb, requested, PRESENTATION_DRAFT_CARRYOVER_CONFIG_PREFIX) {
    return sb.from('app_config').upsert(
        [...requested].map(id => ({
          key: PRESENTATION_DRAFT_CARRYOVER_CONFIG_PREFIX + id,
          value: true,
        })),
        { onConflict: 'key' }
      );
  },
  seedRegistry(sb, PRESENTATION_CYCLE_REGISTRY_KEY) {
    return sb.from('app_config').upsert({
        key: PRESENTATION_CYCLE_REGISTRY_KEY, value: { version: 1, revision: 0, cycles: [] },
      }, { onConflict: 'key', ignoreDuplicates: true });
  },
  topicKeys(sb, PRESENTATION_INDUSTRY_CONFIG_PREFIX) {
    return sb.from('app_config').select('key')
      .like('key', PRESENTATION_INDUSTRY_CONFIG_PREFIX + 'cycle:schedules:%');
  },
  updateRegistry(sb, next, PRESENTATION_CYCLE_REGISTRY_KEY, saved) {
    return sb.from('app_config').update({ value: next })
      .eq('key', PRESENTATION_CYCLE_REGISTRY_KEY).eq('value->>revision', String(saved.revision))
      .select('value').maybeSingle();
  },
  complete(client, patches) {
    return client
      .from('presentations')
      .update({ status: 'done' })
      .in('id', patches.map(patch => patch.id));
  },
  assign(client, patch) {
    return client
      .from('presentations')
      .update(patch.payload)
      .eq('id', patch.id);
  },
  rollback(client, original, patch) {
    return client
      .from('presentations')
      .update(original)
      .eq('id', patch.id);
  },
  presentations(sb) {
    return sb.from('presentations')
      .select('*, members(name)',{count:'exact'}).order('created_at');
  },
  insert(client, original) {
    return client.from('presentations').insert(original).select().single();
  },
  lookup(client, original) {
    return client.from('presentations').select('*').eq('id', original.id).maybeSingle();
  },
  current(client, baseline) {
    return client.from('presentations').select('*').eq('id', baseline.id).maybeSingle();
  },
  edit(client, patch, baseline) {
    return client.from('presentations').update(patch).eq('id', baseline.id).eq('edit_revision', baseline.edit_revision).select().maybeSingle();
  },
  planned(sb, _me) {
    return sb.from('presentations')
      .select('*').eq('status','planned').eq('member_id',_me.id)
      .order('created_at', { ascending: true });
  },
  turns(sb) {
    return sb.from('presentations')
      .select('id,member_id,category,topic,status,schedule_id,presented_at,created_at')
      .eq('status','planned').is('schedule_id',null)
      .order('created_at', { ascending: false }).limit(10);
  },
  members(sb) {
    return sb.from('members').select('*').eq('is_active', true).order('joined_at');
  },
  linked(sb) {
    return sb.from('presentations')
      .select('id,member_id,category,topic,status,schedule_id,presented_at,created_at');
  },
  schedules(sb) {
    return sb.from('schedules')
      .select('id,title,category,event_date,event_time')
      .order('event_date', { ascending: true });
  },
  rename(sb, newTopic, draftId) {
    return sb.from('presentations')
      .update({ topic: newTopic })
      .eq('id', draftId);
  },
  updateDraft(sb, storagePayload, existing) {
    return sb.from('presentations')
      .update(storagePayload)
      .eq('id', existing.id);
  },
  createDraft(sb, _me, storagePayload) {
    return sb.from('presentations')
      .insert({ member_id: _me.id, ...storagePayload }).select().single();
  },
};
