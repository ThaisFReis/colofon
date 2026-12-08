// "Account" of the app: a list of linked wallets kept only in this browser, optionally locked by a passkey.
// Nothing here is sent anywhere, and the contracts never see it: they only know wallet addresses.
// Pure helpers (no DOM), so they can be tested.
export const MAX_WALLETS = 8;
export const PROFILE_KEY = 'colofon:profile';
export type Profile = { v: 1; wallets: string[]; credentialId?: string };
export const emptyProfile = (): Profile => ({ v: 1, wallets: [] });
// G... (classic) or C... (smart account, e.g. a passkey account); the format check is enough for a local list.
export const isAccountAddress = (a: string) => /^[GC][A-Z2-7]{55}$/.test(a);

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export function loadProfile(store: Pick<Storage, 'getItem'>): Profile {
  try {
    const raw = JSON.parse(store.getItem(PROFILE_KEY) || 'null');
    if (!raw || raw.v !== 1 || !Array.isArray(raw.wallets)) return emptyProfile();
    const wallets = [...new Set((raw.wallets as unknown[]).filter((w): w is string => typeof w === 'string' && isAccountAddress(w)))].slice(0, MAX_WALLETS);
    const credentialId = typeof raw.credentialId === 'string' && /^[A-Za-z0-9_-]{1,1024}$/.test(raw.credentialId) ? raw.credentialId : undefined;
    return { v: 1, wallets, ...(credentialId ? { credentialId } : {}) };
  } catch { return emptyProfile(); }
}
export function saveProfile(store: Pick<Store, 'setItem'>, p: Profile): void { store.setItem(PROFILE_KEY, JSON.stringify(p)); }

export type LinkResult = { ok: true; profile: Profile } | { ok: false; reason: 'invalid' | 'duplicate' | 'limit' };
export function linkWallet(p: Profile, address: string): LinkResult {
  if (!isAccountAddress(address)) return { ok: false, reason: 'invalid' };
  if (p.wallets.includes(address)) return { ok: false, reason: 'duplicate' };
  if (p.wallets.length >= MAX_WALLETS) return { ok: false, reason: 'limit' };
  return { ok: true, profile: { ...p, wallets: [...p.wallets, address] } };
}
export function unlinkWallet(p: Profile, address: string): Profile { return { ...p, wallets: p.wallets.filter((w) => w !== address) }; }
/** Wallets whose plans the account screen reads: the linked ones plus the one connected now. */
export function accountWallets(p: Profile, connected: string): string[] {
  return [...new Set([...p.wallets, ...(isAccountAddress(connected) ? [connected] : [])])];
}
