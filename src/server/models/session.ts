import { ObjectId } from 'mongodb';
import { IPresentation } from '@/server/models/presentation';
import { IPresenter } from '@/server/models/presenter';

export interface ISession {
  _id?: ObjectId;
  /** Missing on legacy sessions means false. */
  handsOn?: boolean;
  presentation: IPresentation;
  presenter: IPresenter;
  link: string;
  badges: [{
    name: string;
    link: string;
    totalEarned: number;
  }]
}
