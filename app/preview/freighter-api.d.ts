// Narrow contract used by this app; also permits typechecking the read-only offline preview.
declare module '@stellar/freighter-api' {
  type WalletError = { message: string; code?: number };
  export function isConnected(): Promise<{ isConnected: boolean; error?: WalletError }>;
  export function getAddress(): Promise<{ address: string; error?: WalletError }>;
  export function requestAccess(): Promise<{ address: string; error?: WalletError }>;
  export function getNetworkDetails(): Promise<{ networkPassphrase: string; error?: WalletError }>;
  export function signTransaction(xdr: string, options: { networkPassphrase: string; address: string }): Promise<{ signedTxXdr: string; error?: WalletError }>;
}
