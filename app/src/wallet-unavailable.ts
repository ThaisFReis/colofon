// Only used by COLOFON_PREVIEW=1 when dependencies cannot be installed.
// No signing, emulation, or wallet messages are performed in this mode.
const unavailable = async (): Promise<any> => { throw new Error('A conexão Freighter está indisponível neste preview local: falta instalar a dependência da carteira.'); };
export const isConnected = unavailable;
export const getAddress = unavailable;
export const getNetworkDetails = unavailable;
export const requestAccess = unavailable;
export const signTransaction = unavailable;
