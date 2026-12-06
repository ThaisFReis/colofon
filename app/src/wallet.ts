// One door to every Stellar wallet (Varial, xBull, Albedo, LOBSTR, Hana, ...) through Stellar Wallets Kit.
// The app never sees keys or seed phrases: the wallet holds them and only returns signatures.
import { StellarWalletsKit } from '@creit.tech/stellar-wallets-kit/sdk';
import { defaultModules } from '@creit.tech/stellar-wallets-kit/modules/utils';
import { Networks } from '@creit.tech/stellar-wallets-kit/types';

let started = false;
function kit() {
  if (!started) {
    StellarWalletsKit.init({ modules: defaultModules(), network: Networks.TESTNET });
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
