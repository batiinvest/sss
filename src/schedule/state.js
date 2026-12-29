// ── 공통 전역 변수
let schedules     = [];
let members       = [];
let presentations = [];

let calYear  = new Date().getFullYear();
let calMonth = new Date().getMonth(); // 0-indexed

let editingScheduleId = null;

// ── 공통 상수
const CAT_LABEL = { industry: '산업 분석', stock: '기업 분석', dinner: '회식', other: '기타' };
const CAT_CLASS = { industry: 'ev-meeting', stock: 'ev-deadline', dinner: 'ev-dinner', other: 'ev-other' };
const MONTH_KR  = ['1월','2월','3월','4월','5월','6월','7월','8월','9월','10월','11월','12월'];
const PRESENTATION_GROUP_SIZE = 3;
const PRESENTATION_DRAFT_CYCLE_CONFIG_KEY = 'presentation_draft_cycle_v1';
const PRESENTATION_DRAFT_CARRYOVER_CONFIG_PREFIX = 'presentation_draft_carryover_v1:';
const PRESENTATION_DRAFT_RECOVERY_CONFIG_KEY = 'presentation_draft_recovery_v1';
const PRESENTATION_INDUSTRY_CONFIG_PREFIX = 'presentation_industry_v1:';
const PRESENTATION_ORDER_SYNC_STORAGE_KEY = 'sss:presentation-order-sync';
const PRESENTATION_ORDER_SYNC_EVENT = 'sss:presentation-order-changed';
// 최초 배포 전에 일정 연결 없이 남은 planned 행만 이전 사이클로 분리한다.
const PRESENTATION_DRAFT_MIGRATION_EPOCH = '2026-07-25T02:37:00.000Z';
const PRESENTATION_DEFAULT_EVENT_TIME = '20:00:00';
let presentationDraftEpoch = null;
let presentationDraftCycleKey = null;
let presentationDraftCycleMarker = null;
let presentationDraftCarryoverIds = new Set();

function notifyPresentationOrderChanged(orderedMemberIds = []) {
  const detail = {
    order: [...new Set((orderedMemberIds || []).filter(Boolean).map(String))],
    changedAt: new Date().toISOString(),
    revision: Date.now() + '-' + Math.random().toString(36).slice(2),
  };
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PRESENTATION_ORDER_SYNC_STORAGE_KEY, JSON.stringify(detail));
    }
  } catch (error) {
    console.warn('발표 순서 변경 알림 저장 오류:', error);
  }
  try {
    if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
      window.dispatchEvent(new CustomEvent(PRESENTATION_ORDER_SYNC_EVENT, { detail }));
    }
  } catch (error) {
    console.warn('발표 순서 변경 알림 전송 오류:', error);
  }
  return detail;
}

function isPresentationSchedule(schedule) {
  return !!schedule && ['industry', 'stock'].includes(schedule.category);
}
