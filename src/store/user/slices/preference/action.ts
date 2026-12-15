import { userService } from '@/services/user';
import { type StoreSetter } from '@/store/types';
import { type UserStore } from '@/store/user';
import { type UserGuide, type UserLab, type UserPreference } from '@/types/user';
import { merge } from '@/utils/merge';
import { setNamespace } from '@/utils/storeDebug';

import { writeUserDisplaySnapshot } from '../../displaySnapshot';

const n = setNamespace('preference');

type Setter = StoreSetter<UserStore>;
export const createPreferenceSlice = (set: Setter, get: () => UserStore, _api?: unknown) =>
  new PreferenceActionImpl(set, get, _api);

export class PreferenceActionImpl {
  readonly #get: () => UserStore;
  readonly #set: Setter;
  /** Tail of in-flight preference writes so rapid toggles land in call order. */
  #preferenceWrite: Promise<unknown> | null = null;

  constructor(set: Setter, get: () => UserStore, _api?: unknown) {
    void _api;
    this.#set = set;
    this.#get = get;
  }

  updateGuideState = async (guide: Partial<UserGuide>, action?: any): Promise<void> => {
    const { updatePreference } = this.#get();
    const nextGuide = merge(this.#get().preference.guide, guide);
    await updatePreference({ guide: nextGuide }, action);
  };

  updateLab = async (lab: Partial<UserLab>, action?: any): Promise<void> => {
    const { updatePreference } = this.#get();
    const nextLab = merge(this.#get().preference.lab, lab);
    await updatePreference({ lab: nextLab }, action || n('updateLab'));
  };

  updatePreference = async (preference: Partial<UserPreference>, action?: any): Promise<void> => {
    const prevPreference = this.#get().preference;
    const nextPreference = merge(prevPreference, preference);
    const userId = this.#get().user?.id;

    this.#set({ preference: nextPreference }, false, action || n('updatePreference'));

    // Send only the changed preference keys (server deep-merges against DB), and
    // serialize concurrent writes so rapid toggles cannot commit out of order.
    const previousWrite = this.#preferenceWrite;
    const write = previousWrite
      ? previousWrite.catch(() => {}).then(() => userService.updatePreference(preference))
      : userService.updatePreference(preference);
    this.#preferenceWrite = write;

    try {
      await write;
    } catch (error) {
      if (this.#preferenceWrite === write && this.#get().user?.id === userId) {
        this.#set({ preference: prevPreference }, false, n('updatePreference/rollback'));
      }
      throw error;
    } finally {
      if (this.#preferenceWrite === write) {
        this.#preferenceWrite = null;
      }
    }

    writeUserDisplaySnapshot(userId, {
      preference: nextPreference,
    });
  };
}

export type PreferenceAction = Pick<PreferenceActionImpl, keyof PreferenceActionImpl>;
