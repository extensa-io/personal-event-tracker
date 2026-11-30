import { ObjectId } from 'mongodb';

export type ReportStatus = 'draft' | 'published';

export type ReportScope =
  | { type: 'custom'; planIds: ObjectId[]; eventIds: ObjectId[] }
  | { type: 'period'; fiscalYear: string; quarter?: string };

export interface IReport {
  _id?: ObjectId;
  slug: string;
  title: string;
  teaser: string;
  content: string;
  status: ReportStatus;
  period: {
    fiscalYear: string;
    quarter?: string;
    label?: string;
  };
  scope?: ReportScope;
  /** Optional presenter filter. Value is a PresenterName enum string. */
  presenter?: string;
  /** Immutable publication appendix; never recomputed by public rendering. */
  dataSnapshot?: {
    version: 1;
    capturedAt: Date;
    badges: import('@/lib/report-scope').BadgeStats[];
    stats: import('@/lib/report-scope').ScopeStats;
    quotes: import('@/lib/report-scope').EventQuote[];
  } | null;
  createdAt: Date;
  updatedAt: Date;
}
