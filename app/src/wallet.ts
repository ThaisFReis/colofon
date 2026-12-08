// One door to every Stellar wallet (Varial, xBull, Albedo, LOBSTR, Hana, ...) through Stellar Wallets Kit.
// The app never sees keys or seed phrases: the wallet holds them and only returns signatures.
// The kit is loaded on demand (dynamic import), so it stays out of the first download.
import type { SwkAppTheme } from '@creit.tech/stellar-wallets-kit/types';

// Acervo palette (see style.css), so the wallet picker looks like the rest of the app.
const acervo = (light: SwkAppTheme): SwkAppTheme => ({
  ...light,
  'background': '#fbfaf7',
  'background-secondary': '#f1ece0',
  'foreground-strong': '#45403a',
  'foreground': '#45403a',
  'foreground-secondary': '#6e675d',
  'primary': '#1e6b78',
  'primary-foreground': '#ffffff',
  'border': '#d6d0c5',
  'danger': '#a24a2a',
  'border-radius': '4px',
  'font-family': "'Helvetica Neue', Helvetica, Arial, sans-serif",
});

// WalletConnect lets a computer sign with the wallet on the phone (scan a QR code). It needs a free
// Reown project ID in VITE_WALLETCONNECT_PROJECT_ID; without it the option is simply not offered.
const wcProject = import.meta.env?.VITE_WALLETCONNECT_PROJECT_ID as string | undefined;
export const phoneWalletEnabled = !!wcProject;
const walletConnect = async () => { if (!wcProject) return []; const { WalletConnectModule, WalletConnectTargetChain } = await import('@creit.tech/stellar-wallets-kit/modules/wallet-connect'); return [new WalletConnectModule({
  projectId: wcProject,
  allowedChains: [WalletConnectTargetChain.TESTNET],
  metadata: { name: 'Colofon', description: 'Estate plans on Stellar (testnet)', url: location.origin, icons: [location.origin + '/assets/colofon.svg'] },
})]; };

// Nido (passkey smart account: Face ID, Touch ID or a security key, no seed phrase) is offered only when
// VITE_NIDO_BASE names a Nido deployment (for example https://test.nido.fyi). Without it the option is not shown.
// Experimental: the Nido popup ceremony needs a real passkey and has not been exercised from this app.
const nidoBase = import.meta.env?.VITE_NIDO_BASE as string | undefined;
export const nidoEnabled = !!nidoBase;
const nido = async () => { if (!nidoBase) return []; const { NidoModule } = await import('@nidohq/stellar-wallets-kit-module'); return [new NidoModule({ base: nidoBase, networkPassphrase: 'Test SDF Network ; September 2015' })]; };

let started = false;
let loaded: Promise<typeof import('@creit.tech/stellar-wallets-kit/sdk')['StellarWalletsKit']> | undefined;
async function kit() {
  loaded ??= (async () => {
    const [{ StellarWalletsKit }, { defaultModules }, { Networks, SwkAppLightTheme }, wc, nd] = await Promise.all([import('@creit.tech/stellar-wallets-kit/sdk'), import('@creit.tech/stellar-wallets-kit/modules/utils'), import('@creit.tech/stellar-wallets-kit/types'), walletConnect(), nido()]);
    StellarWalletsKit.init({ modules: [...defaultModules({ filterBy: m => ['varial', 'xbull', 'albedo', 'lobstr', 'hana', 'rabet'].includes(m.productId) }), ...wc, ...nd], network: Networks.TESTNET, theme: acervo(SwkAppLightTheme), authModal: { showInstallLabel: true, hideUnsupportedWallets: true } });
    started = true;
    return StellarWalletsKit;
  })();
  return loaded;
}

/** Opens the wallet picker and returns the chosen account. */
export async function pickWallet(): Promise<string> {
  const { address } = await (await kit()).authModal();
  return address;
}
export async function disconnectWallet(): Promise<void> {
  if (started && loaded) await (await loaded).disconnect();
}
export async function walletAddress(): Promise<string> {
  return (await (await kit()).getAddress()).address;
}
/** The network the wallet reports, or null when that wallet cannot tell (the passphrase sent to sign still binds the transaction). */
export async function walletNetwork(): Promise<string | null> {
  try { return (await (await kit()).getNetwork()).networkPassphrase || null; } catch { return null; }
}
export async function signXdr(xdr: string, address: string, networkPassphrase: string): Promise<string> {
  const { signedTxXdr } = await (await kit()).signTransaction(xdr, { networkPassphrase, address });
  if (!signedTxXdr) throw new Error('empty signature');
  return signedTxXdr;
}
/**
 * Signs and reports whether the wallet already broadcast the transaction. Nido's relayer submits smart-account
 * transactions itself and returns the transaction hash in `signedTxXdr` with `submitted: true`; the app must
 * then never broadcast it again. The kit passes the module's result through, but its type omits the flag.
 */
export async function signXdrOutcome(xdr: string, address: string, networkPassphrase: string): Promise<{ value: string; submitted: boolean }> {
  const r = await (await kit()).signTransaction(xdr, { networkPassphrase, address }) as { signedTxXdr: string; submitted?: boolean };
  if (!r.signedTxXdr) throw new Error('empty signature');
  return { value: r.signedTxXdr, submitted: r.submitted === true };
}
/** SEP-53 message signature, base64. */
export async function signText(message: string, address: string, networkPassphrase: string): Promise<string> {
  const { signedMessage } = await (await kit()).signMessage(message, { networkPassphrase, address });
  if (!signedMessage) throw new Error('empty signature');
  return signedMessage;
}

/** The account the kit remembered from a previous visit (it persists the choice in localStorage), or '' when none. */
export async function restoreWallet(): Promise<string> {
  try { return (await (await kit()).getAddress()).address || ''; } catch { return ''; }
}
