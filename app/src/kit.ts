// Reads an heir's kit (the printed envelope or its JSON) in the browser.
// Pure functions: no network, no storage, nothing logged. The kit holds the heir's secret, so error
// messages never quote it and the parsed value must only live in a local variable while a proof is built.
import { AppError, L } from './i18n.ts';

export type Kit = {
  network: string;
  registry: string;
  /** The only account the proof can pay. */
  recipient: string;
  proof_input: { secret: string; plan_id: string | number; [key: string]: unknown };
};

const notAKit = () => new AppError(L(
  'Este arquivo não é um kit de herdeiro do Colofon. Use o arquivo ou a folha que o titular entregou.',
  'This is not a Colofon heir kit. Use the file or the sheet the owner gave you.'));

/** The text of the kit. A kit sealed to the heir's own key needs a tool outside the browser. */
export function readKit(text: string): Kit {
  if (text.length > 64 * 1024) throw notAKit();
  let json: any;
  try { json = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); } catch { throw notAKit(); }
  if (json?.format) throw new AppError(L(
    'Este kit está selado com uma chave sua. Peça ao titular a versão impressa, ou abra o guia do herdeiro para a opção avançada.',
    'This kit is sealed with a key of yours. Ask the owner for the printed version, or open the heir guide for the advanced option.'));
  if (json?.type !== 'heir-kit' || typeof json.proof_input?.secret !== 'string' || json.proof_input.plan_id === undefined
    || typeof json.recipient !== 'string' || typeof json.registry !== 'string' || typeof json.network !== 'string') throw notAKit();
  return json as Kit;
}

/** Stops a kit from another plan, registry or network before any work is spent on it. */
export function checkKitFits(kit: Kit, plan: { id: string; registry: string; network: string }): void {
  if (kit.network !== plan.network || kit.registry !== plan.registry) throw new AppError(L(
    'Este kit é de outro registro ou de outra rede, não deste plano.',
    'This kit belongs to another registry or network, not to this plan.'));
  if (String(kit.proof_input.plan_id) !== plan.id) throw new AppError(L(
    `Este kit é do plano nº ${kit.proof_input.plan_id}, não do plano nº ${plan.id}.`,
    `This kit is for plan no. ${kit.proof_input.plan_id}, not plan no. ${plan.id}.`));
}
