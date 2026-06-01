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
  createdAt: Date;
  updatedAt: Date;
}
