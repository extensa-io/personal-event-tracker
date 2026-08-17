import { ObjectId } from 'mongodb';

/**
 * Global presenter catalog entry. Mirrors IPresentation: `presenters` is the
 * source of truth, soft-deleted via `isActive`.
 *
 * `role` is the presenter's default role. Sessions embed a name+role snapshot
 * (see ISession.presenter) so a session can override the role if needed.
 *
 * The PresenterName / PresenterRole enums are no longer the source of truth for
 * names; they remain as the seed list for src/scripts/seedPresenters.ts and as
 * the canonical set of roles.
 */
export interface IPresenter {
  _id?: ObjectId;
  name: string;
  role: string;
  isActive?: boolean;
  createdAt?: Date;
}
