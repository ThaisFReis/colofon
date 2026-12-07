// Passkey (WebAuthn) as a local lock for the account screen. It proves that someone with this device's
// biometrics or PIN is opening the account; it does NOT sign transactions (the wallets do) and nothing is
// verified by a server. The list it protects holds public addresses only.
const b64 = (buf: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

export const passkeySupported = () => typeof window !== 'undefined' && !!window.PublicKeyCredential && !!navigator.credentials;

/** Creates a passkey on this device and returns its credential id. */
export async function createPasskey(label: string): Promise<string> {
  const cred = await navigator.credentials.create({ publicKey: {
    challenge: crypto.getRandomValues(new Uint8Array(32)),
    rp: { name: 'Colofon', id: location.hostname },
    user: { id: crypto.getRandomValues(new Uint8Array(16)), name: label, displayName: label },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
    timeout: 60_000,
  } }) as PublicKeyCredential | null;
  if (!cred) throw new Error('passkey not created');
  return b64(cred.rawId);
}
/** Asks the device to verify the user with the stored passkey. Throws if cancelled or not verified. */
export async function unlockWithPasskey(credentialId: string): Promise<void> {
  const res = await navigator.credentials.get({ publicKey: {
    challenge: crypto.getRandomValues(new Uint8Array(32)),
    rpId: location.hostname,
    allowCredentials: [{ type: 'public-key', id: unb64(credentialId) }],
    userVerification: 'required',
    timeout: 60_000,
  } });
  if (!res) throw new Error('passkey not verified');
}
