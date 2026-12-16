// Keep the existing provider ID for saved agents, wallet rates and model grants.
// The deployment selects one issuer for the entire managed stack.
export const isPanaken = () => process.env.AICO_PANAKEN === '1';

export const PANAKEN_ORIGIN = 'https://panaken.vercel.app';
export const PANAKEN_CREDITS_PER_USD = 20_000_000;
export const isPanakenKey = (key: string) => /^pana-[a-f0-9]{60}$/.test(key);

export const assertManagedIssuer = (key: string) => {
  if (isPanaken() ? !isPanakenKey(key) : key.startsWith('pana-')) {
    throw new Error('Managed credential does not belong to this gateway');
  }
};
