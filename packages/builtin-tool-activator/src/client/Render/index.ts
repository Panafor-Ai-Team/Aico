import { ActivatorApiName } from '../../types';
import ActivateSkill from './ActivateSkill';
import ActivateTools from './ActivateTools';

export const LobeActivatorRenders = {
  [ActivatorApiName.activateSkill]: ActivateSkill,
  [ActivatorApiName.activateTools]: ActivateTools,
};
