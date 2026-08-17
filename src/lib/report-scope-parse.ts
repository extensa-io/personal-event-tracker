import { ObjectId } from 'mongodb';
import { ReportScope } from '@/server/models/report';

// Returns the presenter name if it is in `validPresenters`, undefined if
// empty/missing, or null if a non-empty value isn't a known presenter.
// Callers pass the active presenter names (see findPresenterNames) so this
// stays pure and the `presenters` collection remains the source of truth.
export function normalizePresenter(
  raw: unknown,
  validPresenters: Set<string>
): string | undefined | null {
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  return validPresenters.has(trimmed) ? trimmed : null;
}

// Wire format: { type: 'custom', planIds: string[], eventIds: string[] }
//          or  { type: 'period', fiscalYear: string, quarter?: string }
// Returns the domain shape with ObjectId, or null if the input is invalid.
export function normalizeScopeFromJson(raw: unknown): ReportScope | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  if (obj.type === 'custom') {
    const planIds = Array.isArray(obj.planIds) ? obj.planIds : [];
    const eventIds = Array.isArray(obj.eventIds) ? obj.eventIds : [];
    try {
      return {
        type: 'custom',
        planIds: planIds.map(id => new ObjectId(String(id))),
        eventIds: eventIds.map(id => new ObjectId(String(id))),
      };
    } catch {
      return null;
    }
  }

  if (obj.type === 'period') {
    const fiscalYear = typeof obj.fiscalYear === 'string' ? obj.fiscalYear.trim() : '';
    if (!fiscalYear) return null;
    const quarter = typeof obj.quarter === 'string' && obj.quarter.trim() ? obj.quarter.trim() : undefined;
    return { type: 'period', fiscalYear, ...(quarter ? { quarter } : {}) };
  }

  return null;
}
