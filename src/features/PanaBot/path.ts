export const PANABOT_PATH = '/me/panabot';

export const isPanabotUrl = (url?: string | null) =>
  url?.split(/[?#]/, 1)[0]?.replace(/\/+$/, '') === PANABOT_PATH;
