import {RegistryError, Plan, PlanConfig, ContractEvent} from './types.js';
import {Result, Spec, AssembledTransaction, Client as ContractClient, ClientOptions as ContractClientOptions, MethodOptions, ExternalExecutableRef} from '@stellar/stellar-sdk/contract';
import {Address, xdr} from '@stellar/stellar-sdk';

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- intentional: Client is both the typed interface and the ContractClient subclass that dispatches its methods via Proxy.
export interface Client {
  /**
   * Renova o TTL do plano, da instância e do código. Sem autorização: só
   * prolonga a vida dos dados. Quem chama (o keeper) paga o aluguel.
   */
  bump(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, RegistryError>>>;
  admin(options?: MethodOptions): Promise<AssembledTransaction<Result<string, RegistryError>>>;
  trigger(options?: MethodOptions): Promise<AssembledTransaction<Result<string, RegistryError>>>;
  /**
   * Exigido pelo `ctg upgrade`: troca o WASM mantendo o contractId.
   */
  upgrade(args: { new_wasm_hash: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, RegistryError>>>;
  /**
   * Lido pelo Gatilho e pelo Cofre a cada operação; renova o TTL do plano.
   */
  get_plan(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<Plan, RegistryError>>>;
  /**
   * Cria o plano e o registra no Gatilho (estado `Active`). O plano é um
   * ato unilateral do titular: herdeiros e guardiões não assinam nada.
   */
  create_plan(args: { owner: string | Address; config: PlanConfig }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, RegistryError>>>;
  /**
   * Chamado pelo `ctg wire` (postDeploy): fecha o ciclo Registro ↔ Gatilho.
   * Idempotente com o mesmo endereço; trocar depois de gravado é recusado.
   */
  set_trigger(args: { trigger: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, RegistryError>>>;
  /**
   * O titular muda herdeiros, guardiões, prazos ou destino enquanto o plano
   * está ativo (pergunta ao Gatilho). O ativo não muda: o Cofre já tem saldo nele.
   */
  update_plan(args: { plan_id: bigint; config: PlanConfig }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, RegistryError>>>;
}

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- intentional: Client is both the typed interface and the ContractClient subclass that dispatches its methods via Proxy.
export class Client extends ContractClient {
  constructor(public readonly options: ContractClientOptions) {
    super(
      new Spec(["AAAAAgAAAAAAAAAAAAAAB0RhdGFLZXkAAAAABAAAAAAAAAAAAAAABUFkbWluAAAAAAAAAAAAAAAAAAAHVHJpZ2dlcgAAAAAAAAAAAAAAAAZOZXh0SWQAAAAAAAEAAAAAAAAABFBsYW4AAAABAAAABg==", "AAAABQAAAAAAAAAAAAAAC1BsYW5DcmVhdGVkAAAAAAEAAAAMcGxhbl9jcmVhdGVkAAAABAAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAQAAAAAAAAAFb3duZXIAAAAAAAATAAAAAAAAAAAAAAAFYXNzZXQAAAAAAAATAAAAAAAAAAAAAAALZXN0YXRlX21vZGUAAAAAAQAAAAAAAAAC", "AAAABQAAAAAAAAAAAAAAC1BsYW5VcGRhdGVkAAAAAAEAAAAMcGxhbl91cGRhdGVkAAAAAQAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAQAAAAI=", "AAAABAAAAJtDw7NkaWdvcyBuYSBmYWl4YSAyMDArIHBhcmEgbsOjbyBjb2xpZGlyIGNvbSBvcyBlcnJvcyBkYSBTQUMgKDHigJMxMykgbmVtIGNvbSBvcwpkZSBvdXRyb3MgY29udHJhdG9zIGRvIHByb3RvY29sbyBxdWFuZG8gbyBlcnJvIHNlIHByb3BhZ2EgZW50cmUgY29udHJhdG9zLgAAAAAAAAAADVJlZ2lzdHJ5RXJyb3IAAAAAAAAKAAAAAAAAAAtBZG1pbk5vdFNldAAAAADJAAAAAAAAAAxQbGFuTm90Rm91bmQAAADKAAAAAAAAAAtJbnZhbGlkUm9vdAAAAADLAAAAAAAAAAlOb3RMaW5rZWQAAAAAAADMAAAAAAAAAA1BbHJlYWR5TGlua2VkAAAAAAAAzQAAAAAAAAAQSW52YWxpZEd1YXJkaWFucwAAAM4AAAAAAAAAEEludmFsaWRUaHJlc2hvbGQAAADPAAAAAAAAAA1JbnZhbGlkUGVyaW9kAAAAAAAA0AAAAAAAAAANUGxhbk5vdEFjdGl2ZQAAAAAAANEAAAAAAAAAC0Fzc2V0Q2hhbmdlAAAAANI=", "AAAAAAAAAIpSZW5vdmEgbyBUVEwgZG8gcGxhbm8sIGRhIGluc3TDom5jaWEgZSBkbyBjw7NkaWdvLiBTZW0gYXV0b3JpemHDp8Ojbzogc8OzCnByb2xvbmdhIGEgdmlkYSBkb3MgZGFkb3MuIFF1ZW0gY2hhbWEgKG8ga2VlcGVyKSBwYWdhIG8gYWx1Z3VlbC4AAAAAAARidW1wAAAAAQAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAQAAA+kAAAACAAAH0AAAAA1SZWdpc3RyeUVycm9yAAAA", "AAAAAAAAAAAAAAAFYWRtaW4AAAAAAAAAAAAAAQAAA+kAAAATAAAH0AAAAA1SZWdpc3RyeUVycm9yAAAA", "AAAAAAAAAAAAAAAHdHJpZ2dlcgAAAAAAAAAAAQAAA+kAAAATAAAH0AAAAA1SZWdpc3RyeUVycm9yAAAA", "AAAAAAAAAD9FeGlnaWRvIHBlbG8gYGN0ZyB1cGdyYWRlYDogdHJvY2EgbyBXQVNNIG1hbnRlbmRvIG8gY29udHJhY3RJZC4AAAAAB3VwZ3JhZGUAAAAAAQAAAAAAAAANbmV3X3dhc21faGFzaAAAAAAAA+4AAAAgAAAAAQAAA+kAAAACAAAH0AAAAA1SZWdpc3RyeUVycm9yAAAA", "AAAAAAAAAEhMaWRvIHBlbG8gR2F0aWxobyBlIHBlbG8gQ29mcmUgYSBjYWRhIG9wZXJhw6fDo287IHJlbm92YSBvIFRUTCBkbyBwbGFuby4AAAAIZ2V0X3BsYW4AAAABAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAABAAAD6QAAB9AAAAAEUGxhbgAAB9AAAAANUmVnaXN0cnlFcnJvcgAAAA==", "AAAAAAAAAIpDcmlhIG8gcGxhbm8gZSBvIHJlZ2lzdHJhIG5vIEdhdGlsaG8gKGVzdGFkbyBgQWN0aXZlYCkuIE8gcGxhbm8gw6kgdW0KYXRvIHVuaWxhdGVyYWwgZG8gdGl0dWxhcjogaGVyZGVpcm9zIGUgZ3VhcmRpw7VlcyBuw6NvIGFzc2luYW0gbmFkYS4AAAAAAAtjcmVhdGVfcGxhbgAAAAACAAAAAAAAAAVvd25lcgAAAAAAABMAAAAAAAAABmNvbmZpZwAAAAAH0AAAAApQbGFuQ29uZmlnAAAAAAABAAAD6QAAAAYAAAfQAAAADVJlZ2lzdHJ5RXJyb3IAAAA=", "AAAAAAAAAJJDaGFtYWRvIHBlbG8gYGN0ZyB3aXJlYCAocG9zdERlcGxveSk6IGZlY2hhIG8gY2ljbG8gUmVnaXN0cm8g4oaUIEdhdGlsaG8uCklkZW1wb3RlbnRlIGNvbSBvIG1lc21vIGVuZGVyZcOnbzsgdHJvY2FyIGRlcG9pcyBkZSBncmF2YWRvIMOpIHJlY3VzYWRvLgAAAAAAC3NldF90cmlnZ2VyAAAAAAEAAAAAAAAAB3RyaWdnZXIAAAAAEwAAAAEAAAPpAAAAAgAAB9AAAAANUmVnaXN0cnlFcnJvcgAAAA==", "AAAAAAAAAJpPIHRpdHVsYXIgbXVkYSBoZXJkZWlyb3MsIGd1YXJkacO1ZXMsIHByYXpvcyBvdSBkZXN0aW5vIGVucXVhbnRvIG8gcGxhbm8KZXN0w6EgYXRpdm8gKHBlcmd1bnRhIGFvIEdhdGlsaG8pLiBPIGF0aXZvIG7Do28gbXVkYTogbyBDb2ZyZSBqw6EgdGVtIHNhbGRvIG5lbGUuAAAAAAALdXBkYXRlX3BsYW4AAAAAAgAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAAAAAAZjb25maWcAAAAAB9AAAAAKUGxhbkNvbmZpZwAAAAAAAQAAA+kAAAACAAAH0AAAAA1SZWdpc3RyeUVycm9yAAAA", "AAAAAAAAAAAAAAANX19jb25zdHJ1Y3RvcgAAAAAAAAEAAAAAAAAABWFkbWluAAAAAAAAEwAAAAA=", "AAAAAQAAAAAAAAAAAAAABFBsYW4AAAACAAAAAAAAAAZjb25maWcAAAAAB9AAAAAKUGxhbkNvbmZpZwAAAAAAAAAAAAVvd25lcgAAAAAAABM=", "AAAAAQAAAEJNZXNtbyBmb3JtYXRvIGRvIGBQcm9vZmAgZG8gdmVyaWZpY2Fkb3IgZ2VyYWRvIHBlbG8gYGN0ZyB6ayBpbml0YC4AAAAAAAAAAAAFUHJvb2YAAAAAAAADAAAAAAAAAAFhAAAAAAAD7gAAAGAAAAAAAAAAAWIAAAAAAAPuAAAAwAAAAAAAAAABYwAAAAAAA+4AAABg", "AAAAAwAAAAAAAAAAAAAACVBsYW5TdGF0ZQAAAAAAAAQAAAAAAAAABkFjdGl2ZQAAAAAAAAAAAAAAAAAFR3JhY2UAAAAAAAABAAAAAAAAAAhFeGVjdXRlZAAAAAIAAAAAAAAAB1Jldm9rZWQAAAAAAw==", "AAAAAQAAADFQYXLDom1ldHJvcyBkZSB1bSBwbGFubywgZXNjb2xoaWRvcyBwZWxvIHRpdHVsYXIuAAAAAAAAAAAAAApQbGFuQ29uZmlnAAAAAAAHAAAAQUF0aXZvIGRvIENvZnJlIChlbmRlcmXDp28gZGEgU0FDKS4gSW11dMOhdmVsIGRlcG9pcyBkYSBjcmlhw6fDo28uAAAAAAAABWFzc2V0AAAAAAAAEwAAAEJSYWl6IGRhIMOhcnZvcmUgZGUgaGVyZGVpcm9zIChtb2RvIFpLKS4gSWdub3JhZGEgbm8gbW9kbyBlc3DDs2xpby4AAAAAABJiZW5lZmljaWFyaWVzX3Jvb3QAAAAAAAwAAAB9Q29udGEgZG8gZXNww7NsaW8gKGludmVudGFyaWFudGUgKyBoZXJkZWlyb3MpLiBgU29tZWAgPSBtb2RvIGVzcMOzbGlvOgpvIENvZnJlIHBhZ2EgdHVkbyBhIGVsYSBlIG8gYGNsYWltX3prYCBmaWNhIGRlc2xpZ2Fkby4AAAAAAAAGZXN0YXRlAAAAAAPoAAAAEwAAAD1EdXJhw6fDo28gZGEgY2Fyw6puY2lhLCBlbSBxdWUgbyB0aXR1bGFyIGFpbmRhIHBvZGUgY2FuY2VsYXIuAAAAAAAACmdyYWNlX3NlY3MAAAAAAAYAAABAUXVlbSBjb25maXJtYSBvIMOzYml0byAoMSBhIDEwLCBzZW0gcmVwZXRpw6fDo28sIHNlbSBvIHRpdHVsYXIpLgAAAAlndWFyZGlhbnMAAAAAAAPqAAAAEwAAADVUZW1wbyBzZW0gY2hlY2staW4gYXTDqSBhIGNhcsOqbmNpYSBwb2RlciBzZXIgYWJlcnRhLgAAAAAAAA9pbmFjdGl2aXR5X3NlY3MAAAAABgAAAClDb25maXJtYcOnw7VlcyBleGlnaWRhcyAoMS4uPWd1YXJkacO1ZXMpLgAAAAAAAAl0aHJlc2hvbGQAAAAAAAAE", "AAAAAQAAAAAAAAAAAAAAClBsYW5TdGF0dXMAAAAAAAQAAAAAAAAADWNvbmZpcm1hdGlvbnMAAAAAAAPqAAAAEwAAAAAAAAANZ3JhY2Vfc3RhcnRlZAAAAAAAAAYAAAAAAAAADWxhc3RfY2hlY2tfaW4AAAAAAAAGAAAAAAAAAAVzdGF0ZQAAAAAAB9AAAAAJUGxhblN0YXRlAAAA"]),
      options
    );
  }

   static deploy<T = Client>(args: { admin: string | Address }, options: MethodOptions & Omit<ContractClientOptions, 'contractId'> & { salt?: Uint8Array; address?: string; } & ({ wasmHash: Uint8Array | string; format?: "hex" | "base64"; externalRef?: never; } | { externalRef: ExternalExecutableRef; wasmHash?: never; format?: never; })): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy(args, options);
  }
  public readonly fromJson = {
    bump : this.txFromJson<Result<null, RegistryError>>,  admin : this.txFromJson<Result<string, RegistryError>>,  trigger : this.txFromJson<Result<string, RegistryError>>,  upgrade : this.txFromJson<Result<null, RegistryError>>,  get_plan : this.txFromJson<Result<Plan, RegistryError>>,  create_plan : this.txFromJson<Result<bigint, RegistryError>>,  set_trigger : this.txFromJson<Result<null, RegistryError>>,  update_plan : this.txFromJson<Result<null, RegistryError>>
  };

  /** @deprecated Use fromJson instead. */
  public readonly fromJSON = this.fromJson;

  /**
   * Parse a raw contract event (topics + data) into a typed {@link ContractEvent}.
   */
  parseEvent(topics: xdr.ScVal[] | string[], data: xdr.ScVal | string): ContractEvent | undefined {
    return this.spec.parseEvent(topics, data) as ContractEvent | undefined;
  }
  /**
   * Build a topics filter row for the "PlanCreated" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  planCreatedEventFilter(topicValues?: { plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("PlanCreated", topicValues);
  }
  /**
   * Build a topics filter row for the "PlanUpdated" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  planUpdatedEventFilter(topicValues?: { plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("PlanUpdated", topicValues);
  }
}