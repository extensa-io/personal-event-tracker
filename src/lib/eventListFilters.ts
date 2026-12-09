import { EventType } from '@/server/models/enums';
export const EVENT_FILTER_COOKIE = 'event-list-filters';
export interface EventListFilters { fy?: string; q?: string; type?: string }
export function parseEventListFilters(value?: string): EventListFilters {
  try {
    const input = JSON.parse(decodeURIComponent(value ?? ''));
    return {
      ...(typeof input.fy === 'string' && /^FY\d{2}$/.test(input.fy) ? { fy: input.fy } : {}),
      ...(typeof input.q === 'string' && ['All', 'Q1', 'Q2', 'Q3', 'Q4'].includes(input.q) ? { q: input.q } : {}),
      ...(typeof input.type === 'string' && ['All', ...Object.values(EventType)].includes(input.type) ? { type: input.type } : {}),
    };
  } catch { return {}; }
}
