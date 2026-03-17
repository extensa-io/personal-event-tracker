import { ObjectId } from 'mongodb';

export type ReportStatus = 'draft' | 'published';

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
  linkedPlanIds?: ObjectId[];
  createdAt: Date;
  updatedAt: Date;
}
