import { PresenterName, PresenterRole } from '@/server/models/enums';

export interface IPresenter {
  name: PresenterName;
  role: PresenterRole;
}
