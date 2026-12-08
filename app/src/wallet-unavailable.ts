// Only used by COLOFON_PREVIEW=1 when dependencies cannot be installed.
// No signing, emulation, or wallet messages are performed in this mode.
import { AppError, L } from './i18n.ts';
const unavailable = async (): Promise<never> => { throw new AppError(L('A conexão com a carteira está indisponível neste preview local: falta instalar a dependência.', 'The wallet connection is unavailable in this local preview: the dependency is not installed.')); };
export const pickWallet = unavailable;
export const disconnectWallet = async () => {};
export const walletAddress = unavailable;
export const walletNetwork = async () => null;
export const signXdr = unavailable;
export const signXdrOutcome = unavailable;
export const signText = unavailable;
export const restoreWallet = async () => '';

export const phoneWalletEnabled = false;
export const nidoEnabled = false;
