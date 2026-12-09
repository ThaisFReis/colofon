// Builds the heir's proof inside the browser, so nobody needs a terminal.
// The kit's secret goes only into the proof generator running in this page. It is not sent anywhere,
// not stored, and not logged; callers keep the parsed kit in a local variable and drop it afterwards.
import { parseProof, type HeirProof } from './claim.ts';
import type { Kit } from './kit.ts';
import { AppError, L } from './i18n.ts';

export type Stage = 'download' | 'prove' | 'verify';

/** Folder the circuit files are served from (see vite.config.ts), next to the app. */
const circuitUrl = (name: string) => new URL(`${import.meta.env.BASE_URL}circuit/${name}`, location.href).toString();

async function fetched(name: string): Promise<Uint8Array> {
  const response = await fetch(circuitUrl(name));
  if (!response.ok) throw new AppError(L('Não consegui baixar os arquivos para gerar a prova. Verifique a conexão e tente de novo.', 'Could not download the files needed to build the proof. Check your connection and try again.'));
  const bytes = new Uint8Array(await response.arrayBuffer());
  // A host that answers with its home page instead of the file would otherwise fail deep inside the prover.
  if (name.endsWith('.wasm') && (bytes[0] !== 0 || bytes[1] !== 0x61 || bytes[2] !== 0x73 || bytes[3] !== 0x6d)) throw new AppError(L('Não consegui baixar os arquivos para gerar a prova. Verifique a conexão e tente de novo.', 'Could not download the files needed to build the proof. Check your connection and try again.'));
  return bytes;
}

/**
 * Turns a kit into a proof that the Vault accepts. Checks it against the verification key before
 * returning, so a damaged kit fails here and not on the network.
 */
export async function proveInBrowser(kit: Kit, stage: (s: Stage) => void = () => {}): Promise<HeirProof> {
  stage('download');
  const [snarkjs, wasm, zkey, vk] = await Promise.all([
    import('snarkjs'), fetched('heir_membership.wasm'), fetched('heir_membership.zkey'), fetched('verification_key.json'),
  ]);
  try {
    let result: { proof: unknown; publicSignals: string[] };
    stage('prove');
    try {
      // The library's own message can include the inputs, so it is not repeated.
      result = await snarkjs.groth16.fullProve(kit.proof_input, { type: 'mem', data: wasm } as any, { type: 'mem', data: zkey } as any) as any;
    } catch {
      throw new AppError(L('O kit não gerou uma prova válida: ele pode estar danificado ou ter sido editado.', 'The kit did not produce a valid proof: it may be damaged or edited.'));
    }
    stage('verify');
    if (!await snarkjs.groth16.verify(JSON.parse(new TextDecoder().decode(vk)), result.publicSignals, result.proof as any)) {
      throw new AppError(L('A prova gerada não passou na conferência. Confira se o kit é o original.', 'The generated proof did not pass the check. Make sure the kit is the original.'));
    }
    return parseProof([JSON.stringify(result.proof), JSON.stringify(result.publicSignals)]);
  } finally { await release(); }
}

/** snarkjs keeps worker threads alive until the curve is released. */
async function release() { try { await (globalThis as any).curve_bls12381?.terminate?.(); } catch { /* nothing to release */ } }
