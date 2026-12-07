// One door to every Stellar wallet (Varial, xBull, Albedo, LOBSTR, Hana, ...) through Stellar Wallets Kit.
// The app never sees keys or seed phrases: the wallet holds them and only returns signatures.
import { StellarWalletsKit } from '@creit.tech/stellar-wallets-kit/sdk';
import { defaultModules } from '@creit.tech/stellar-wallets-kit/modules/utils';
import { WalletConnectModule, WalletConnectTargetChain } from '@creit.tech/stellar-wallets-kit/modules/wallet-connect';
import { Networks, SwkAppLightTheme, type SwkAppTheme } from '@creit.tech/stellar-wallets-kit/types';

// Acervo palette (see style.css), so the wallet picker looks like the rest of the app.
const acervo: SwkAppTheme = {
  ...SwkAppLightTheme,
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
};

// WalletConnect lets a computer sign with the wallet on the phone (scan a QR code). It needs a free
// Reown project ID in VITE_WALLETCONNECT_PROJECT_ID; without it the option is simply not offered.
const wcProject = import.meta.env?.VITE_WALLETCONNECT_PROJECT_ID as string | undefined;
export const phoneWalletEnabled = !!wcProject;
const walletConnect = () => wcProject ? [new WalletConnectModule({
  projectId: wcProject,
  allowedChains: [WalletConnectTargetChain.TESTNET],
  metadata: { name: 'Colofon', description: 'Estate plans on Stellar (testnet)', url: location.origin, icons: [location.origin + '/assets/colofon.svg'] },
})] : [];

let started = false;
function kit() {
  if (!started) {
    StellarWalletsKit.init({ modules: [...defaultModules({ filterBy: m => ['varial', 'xbull', 'albedo', 'lobstr', 'hana', 'rabet'].includes(m.productId) }), ...walletConnect()], network: Networks.TESTNET, theme: acervo, authModal: { showInstallLabel: true, hideUnsupportedWallets: true } });
    started = true;
  }
  return StellarWalletsKit;
}

/** Opens the wallet picker and returns the chosen account. */
export async function pickWallet(): Promise<string> {
  const { address } = await kit().authModal();
  return address;
}
export async function disconnectWallet(): Promise<void> {
  if (started) await StellarWalletsKit.disconnect();
}
export async function walletAddress(): Promise<string> {
  return (await kit().getAddress()).address;
}
/** The network the wallet reports, or null when that wallet cannot tell (the passphrase sent to sign still binds the transaction). */
export async function walletNetwork(): Promise<string | null> {
  try { return (await kit().getNetwork()).networkPassphrase || null; } catch { return null; }
}
export async function signXdr(xdr: string, address: string, networkPassphrase: string): Promise<string> {
  const { signedTxXdr } = await kit().signTransaction(xdr, { networkPassphrase, address });
  if (!signedTxXdr) throw new Error('empty signature');
  return signedTxXdr;
}
/** SEP-53 message signature, base64. */
export async function signText(message: string, address: string, networkPassphrase: string): Promise<string> {
  const { signedMessage } = await kit().signMessage(message, { networkPassphrase, address });
  if (!signedMessage) throw new Error('empty signature');
  return signedMessage;
}

/** The account the kit remembered from a previous visit (it persists the choice in localStorage), or '' when none. */
export async function restoreWallet(): Promise<string> {
  try { return (await kit().getAddress()).address || ''; } catch { return ''; }
}
