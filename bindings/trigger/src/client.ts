import {TriggerError, PlanStatus, ContractEvent} from './types.js';
import {Result, Spec, AssembledTransaction, Client as ContractClient, ClientOptions as ContractClientOptions, MethodOptions, ExternalExecutableRef} from '@stellar/stellar-sdk/contract';
import {Address, xdr} from '@stellar/stellar-sdk';

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- intentional: Client is both the typed interface and the ContractClient subclass that dispatches its methods via Proxy.
export interface Client {
  /**
   * Renova o TTL do estado do plano, da instância e do código. Sem
   * autorização; quem chama (o keeper) paga o aluguel do contrato.
   */
  bump(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, TriggerError>>>;
  admin(options?: MethodOptions): Promise<AssembledTransaction<Result<string, TriggerError>>>;
  state(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<PlanStatus, TriggerError>>>;
  vault(options?: MethodOptions): Promise<AssembledTransaction<string>>;
  /**
   * O titular encerra o plano (ativo ou em carência). Depois disso o Cofre
   * nunca libera, e o titular saca o saldo com `vault.withdraw`.
   */
  revoke(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, TriggerError>>>;
  /**
   * Executa o plano: carência vencida + maioria dos guardiões. Marca
   * `Executed` antes de chamar o Cofre. Qualquer pessoa pode chamar.
   */
  execute(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, TriggerError>>>;
  upgrade(args: { new_wasm_hash: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, TriggerError>>>;
  /**
   * Versão do código. Sobe a cada `ctg upgrade` do Gatilho (o ID não muda).
   */
  version(options?: MethodOptions): Promise<AssembledTransaction<number>>;
  /**
   * Prova de vida do titular. Na carência, cancela a contagem e apaga as
   * confirmações dos guardiões.
   */
  check_in(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, TriggerError>>>;
  /**
   * Só o Registro registra (chamado dentro de `create_plan`).
   */
  register(args: { plan_id: bigint; owner: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, TriggerError>>>;
  registry(options?: MethodOptions): Promise<AssembledTransaction<string>>;
  /**
   * Abre a carência quando o prazo de inatividade venceu. Qualquer pessoa
   * pode chamar; repetir com o plano já em carência não muda nada.
   */
  start_grace(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, TriggerError>>>;
  /**
   * Um guardião confirma o óbito. Só vale durante a carência.
   */
  confirm_death(args: { plan_id: bigint; guardian: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, TriggerError>>>;
}

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- intentional: Client is both the typed interface and the ContractClient subclass that dispatches its methods via Proxy.
export class Client extends ContractClient {
  constructor(public readonly options: ContractClientOptions) {
    super(
      new Spec(["AAAAAgAAAAAAAAAAAAAAB0RhdGFLZXkAAAAABAAAAAAAAAAAAAAABUFkbWluAAAAAAAAAAAAAAAAAAAIUmVnaXN0cnkAAAAAAAAAAAAAAAVWYXVsdAAAAAAAAAEAAAAAAAAABlN0YXR1cwAAAAAAAQAAAAY=", "AAAABQAAAAAAAAAAAAAAB1Jldm9rZWQAAAAAAQAAAAdyZXZva2VkAAAAAAEAAAAAAAAAB3BsYW5faWQAAAAABgAAAAEAAAAC", "AAAABQAAAAAAAAAAAAAACEV4ZWN1dGVkAAAAAQAAAAhleGVjdXRlZAAAAAIAAAAAAAAAB3BsYW5faWQAAAAABgAAAAEAAAAAAAAAAmF0AAAAAAAGAAAAAAAAAAI=", "AAAABQAAAAAAAAAAAAAACUNoZWNrZWRJbgAAAAAAAAEAAAAKY2hlY2tlZF9pbgAAAAAAAgAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAQAAAAAAAAACYXQAAAAAAAYAAAAAAAAAAg==", "AAAABAAAADNGYWl4YSAzMDArIChDb2ZyZSAxMDArLCBSZWdpc3RybyAyMDArLCBTQUMgMeKAkzEzKS4AAAAAAAAAAAxUcmlnZ2VyRXJyb3IAAAAIAAAAAAAAAAtBZG1pbk5vdFNldAAAAAEtAAAAAAAAAAxQbGFuTm90Rm91bmQAAAEuAAAAAAAAABFBbHJlYWR5UmVnaXN0ZXJlZAAAAAAAAS8AAAAAAAAACldyb25nU3RhdGUAAAAAATAAAAAAAAAACFRvb0Vhcmx5AAABMQAAAAAAAAALTm90R3VhcmRpYW4AAAABMgAAAAAAAAAQQWxyZWFkeUNvbmZpcm1lZAAAATMAAAAAAAAAD1RocmVzaG9sZE5vdE1ldAAAAAE0", "AAAABQAAAAAAAAAAAAAADEdyYWNlU3RhcnRlZAAAAAEAAAANZ3JhY2Vfc3RhcnRlZAAAAAAAAAMAAAAAAAAAB3BsYW5faWQAAAAABgAAAAEAAAAAAAAAAmF0AAAAAAAGAAAAAAAAAAAAAAAHZW5kc19hdAAAAAAGAAAAAAAAAAI=", "AAAABQAAAAAAAAAAAAAADkRlYXRoQ29uZmlybWVkAAAAAAABAAAAD2RlYXRoX2NvbmZpcm1lZAAAAAAEAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAABAAAAAAAAAAhndWFyZGlhbgAAABMAAAAAAAAAAAAAAA1jb25maXJtYXRpb25zAAAAAAAABAAAAAAAAAAAAAAACXRocmVzaG9sZAAAAAAAAAQAAAAAAAAAAg==", "AAAAAAAAAIFSZW5vdmEgbyBUVEwgZG8gZXN0YWRvIGRvIHBsYW5vLCBkYSBpbnN0w6JuY2lhIGUgZG8gY8OzZGlnby4gU2VtCmF1dG9yaXphw6fDo287IHF1ZW0gY2hhbWEgKG8ga2VlcGVyKSBwYWdhIG8gYWx1Z3VlbCBkbyBjb250cmF0by4AAAAAAAAEYnVtcAAAAAEAAAAAAAAAB3BsYW5faWQAAAAABgAAAAEAAAPpAAAAAgAAB9AAAAAMVHJpZ2dlckVycm9y", "AAAAAAAAAAAAAAAFYWRtaW4AAAAAAAAAAAAAAQAAA+kAAAATAAAH0AAAAAxUcmlnZ2VyRXJyb3I=", "AAAAAAAAAAAAAAAFc3RhdGUAAAAAAAABAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAABAAAD6QAAB9AAAAAKUGxhblN0YXR1cwAAAAAH0AAAAAxUcmlnZ2VyRXJyb3I=", "AAAAAAAAAAAAAAAFdmF1bHQAAAAAAAAAAAAAAQAAABM=", "AAAAAAAAAIRPIHRpdHVsYXIgZW5jZXJyYSBvIHBsYW5vIChhdGl2byBvdSBlbSBjYXLDqm5jaWEpLiBEZXBvaXMgZGlzc28gbyBDb2ZyZQpudW5jYSBsaWJlcmEsIGUgbyB0aXR1bGFyIHNhY2EgbyBzYWxkbyBjb20gYHZhdWx0LndpdGhkcmF3YC4AAAAGcmV2b2tlAAAAAAABAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAABAAAD6QAAAAIAAAfQAAAADFRyaWdnZXJFcnJvcg==", "AAAAAAAAAINFeGVjdXRhIG8gcGxhbm86IGNhcsOqbmNpYSB2ZW5jaWRhICsgbWFpb3JpYSBkb3MgZ3VhcmRpw7Vlcy4gTWFyY2EKYEV4ZWN1dGVkYCBhbnRlcyBkZSBjaGFtYXIgbyBDb2ZyZS4gUXVhbHF1ZXIgcGVzc29hIHBvZGUgY2hhbWFyLgAAAAAHZXhlY3V0ZQAAAAABAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAABAAAD6QAAAAIAAAfQAAAADFRyaWdnZXJFcnJvcg==", "AAAAAAAAAAAAAAAHdXBncmFkZQAAAAABAAAAAAAAAA1uZXdfd2FzbV9oYXNoAAAAAAAD7gAAACAAAAABAAAD6QAAAAIAAAfQAAAADFRyaWdnZXJFcnJvcg==", "AAAAAAAAAEpWZXJzw6NvIGRvIGPDs2RpZ28uIFNvYmUgYSBjYWRhIGBjdGcgdXBncmFkZWAgZG8gR2F0aWxobyAobyBJRCBuw6NvIG11ZGEpLgAAAAAAB3ZlcnNpb24AAAAAAAAAAAEAAAAE", "AAAAAAAAAGRQcm92YSBkZSB2aWRhIGRvIHRpdHVsYXIuIE5hIGNhcsOqbmNpYSwgY2FuY2VsYSBhIGNvbnRhZ2VtIGUgYXBhZ2EgYXMKY29uZmlybWHDp8O1ZXMgZG9zIGd1YXJkacO1ZXMuAAAACGNoZWNrX2luAAAAAQAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAQAAA+kAAAACAAAH0AAAAAxUcmlnZ2VyRXJyb3I=", "AAAAAAAAADpTw7MgbyBSZWdpc3RybyByZWdpc3RyYSAoY2hhbWFkbyBkZW50cm8gZGUgYGNyZWF0ZV9wbGFuYCkuAAAAAAAIcmVnaXN0ZXIAAAACAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAAAAAAABW93bmVyAAAAAAAAEwAAAAEAAAPpAAAAAgAAB9AAAAAMVHJpZ2dlckVycm9y", "AAAAAAAAAAAAAAAIcmVnaXN0cnkAAAAAAAAAAQAAABM=", "AAAAAAAAAIhBYnJlIGEgY2Fyw6puY2lhIHF1YW5kbyBvIHByYXpvIGRlIGluYXRpdmlkYWRlIHZlbmNldS4gUXVhbHF1ZXIgcGVzc29hCnBvZGUgY2hhbWFyOyByZXBldGlyIGNvbSBvIHBsYW5vIGrDoSBlbSBjYXLDqm5jaWEgbsOjbyBtdWRhIG5hZGEuAAAAC3N0YXJ0X2dyYWNlAAAAAAEAAAAAAAAAB3BsYW5faWQAAAAABgAAAAEAAAPpAAAAAgAAB9AAAAAMVHJpZ2dlckVycm9y", "AAAAAAAAAHRSZWdpc3RybyBlIENvZnJlIGNoZWdhbSBwZWxvIGNvbnN0cnV0b3IgKGBkZXBsb3lBcmdzYCBjb20KYCR7Y29udHJhY3RzLjxub21lPi5jb250cmFjdElkfWAgbm8gYGNhYXRpbmdhLmNvbmZpZy50c2ApLgAAAA1fX2NvbnN0cnVjdG9yAAAAAAAAAwAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAAAAAAhyZWdpc3RyeQAAABMAAAAAAAAABXZhdWx0AAAAAAAAEwAAAAA=", "AAAAAAAAAD1VbSBndWFyZGnDo28gY29uZmlybWEgbyDDs2JpdG8uIFPDsyB2YWxlIGR1cmFudGUgYSBjYXLDqm5jaWEuAAAAAAAADWNvbmZpcm1fZGVhdGgAAAAAAAACAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAAAAAAACGd1YXJkaWFuAAAAEwAAAAEAAAPpAAAAAgAAB9AAAAAMVHJpZ2dlckVycm9y", "AAAAAQAAAAAAAAAAAAAABFBsYW4AAAACAAAAAAAAAAZjb25maWcAAAAAB9AAAAAKUGxhbkNvbmZpZwAAAAAAAAAAAAVvd25lcgAAAAAAABM=", "AAAAAQAAAEJNZXNtbyBmb3JtYXRvIGRvIGBQcm9vZmAgZG8gdmVyaWZpY2Fkb3IgZ2VyYWRvIHBlbG8gYGN0ZyB6ayBpbml0YC4AAAAAAAAAAAAFUHJvb2YAAAAAAAADAAAAAAAAAAFhAAAAAAAD7gAAAGAAAAAAAAAAAWIAAAAAAAPuAAAAwAAAAAAAAAABYwAAAAAAA+4AAABg", "AAAAAwAAAAAAAAAAAAAACVBsYW5TdGF0ZQAAAAAAAAQAAAAAAAAABkFjdGl2ZQAAAAAAAAAAAAAAAAAFR3JhY2UAAAAAAAABAAAAAAAAAAhFeGVjdXRlZAAAAAIAAAAAAAAAB1Jldm9rZWQAAAAAAw==", "AAAAAQAAADFQYXLDom1ldHJvcyBkZSB1bSBwbGFubywgZXNjb2xoaWRvcyBwZWxvIHRpdHVsYXIuAAAAAAAAAAAAAApQbGFuQ29uZmlnAAAAAAAHAAAAQUF0aXZvIGRvIENvZnJlIChlbmRlcmXDp28gZGEgU0FDKS4gSW11dMOhdmVsIGRlcG9pcyBkYSBjcmlhw6fDo28uAAAAAAAABWFzc2V0AAAAAAAAEwAAAEJSYWl6IGRhIMOhcnZvcmUgZGUgaGVyZGVpcm9zIChtb2RvIFpLKS4gSWdub3JhZGEgbm8gbW9kbyBlc3DDs2xpby4AAAAAABJiZW5lZmljaWFyaWVzX3Jvb3QAAAAAAAwAAAB9Q29udGEgZG8gZXNww7NsaW8gKGludmVudGFyaWFudGUgKyBoZXJkZWlyb3MpLiBgU29tZWAgPSBtb2RvIGVzcMOzbGlvOgpvIENvZnJlIHBhZ2EgdHVkbyBhIGVsYSBlIG8gYGNsYWltX3prYCBmaWNhIGRlc2xpZ2Fkby4AAAAAAAAGZXN0YXRlAAAAAAPoAAAAEwAAAD1EdXJhw6fDo28gZGEgY2Fyw6puY2lhLCBlbSBxdWUgbyB0aXR1bGFyIGFpbmRhIHBvZGUgY2FuY2VsYXIuAAAAAAAACmdyYWNlX3NlY3MAAAAAAAYAAABAUXVlbSBjb25maXJtYSBvIMOzYml0byAoMSBhIDEwLCBzZW0gcmVwZXRpw6fDo28sIHNlbSBvIHRpdHVsYXIpLgAAAAlndWFyZGlhbnMAAAAAAAPqAAAAEwAAADVUZW1wbyBzZW0gY2hlY2staW4gYXTDqSBhIGNhcsOqbmNpYSBwb2RlciBzZXIgYWJlcnRhLgAAAAAAAA9pbmFjdGl2aXR5X3NlY3MAAAAABgAAAClDb25maXJtYcOnw7VlcyBleGlnaWRhcyAoMS4uPWd1YXJkacO1ZXMpLgAAAAAAAAl0aHJlc2hvbGQAAAAAAAAE", "AAAAAQAAAAAAAAAAAAAAClBsYW5TdGF0dXMAAAAAAAQAAAAAAAAADWNvbmZpcm1hdGlvbnMAAAAAAAPqAAAAEwAAAAAAAAANZ3JhY2Vfc3RhcnRlZAAAAAAAAAYAAAAAAAAADWxhc3RfY2hlY2tfaW4AAAAAAAAGAAAAAAAAAAVzdGF0ZQAAAAAAB9AAAAAJUGxhblN0YXRlAAAA"]),
      options
    );
  }

   static deploy<T = Client>(args: { admin: string | Address; registry: string | Address; vault: string | Address }, options: MethodOptions & Omit<ContractClientOptions, 'contractId'> & { salt?: Uint8Array; address?: string; } & ({ wasmHash: Uint8Array | string; format?: "hex" | "base64"; externalRef?: never; } | { externalRef: ExternalExecutableRef; wasmHash?: never; format?: never; })): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy(args, options);
  }
  public readonly fromJson = {
    bump : this.txFromJson<Result<null, TriggerError>>,  admin : this.txFromJson<Result<string, TriggerError>>,  state : this.txFromJson<Result<PlanStatus, TriggerError>>,  vault : this.txFromJson<string>,  revoke : this.txFromJson<Result<null, TriggerError>>,  execute : this.txFromJson<Result<null, TriggerError>>,  upgrade : this.txFromJson<Result<null, TriggerError>>,  version : this.txFromJson<number>,  check_in : this.txFromJson<Result<null, TriggerError>>,  register : this.txFromJson<Result<null, TriggerError>>,  registry : this.txFromJson<string>,  start_grace : this.txFromJson<Result<null, TriggerError>>,  confirm_death : this.txFromJson<Result<null, TriggerError>>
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
   * Build a topics filter row for the "Revoked" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  revokedEventFilter(topicValues?: { plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("Revoked", topicValues);
  }
  /**
   * Build a topics filter row for the "Executed" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  executedEventFilter(topicValues?: { plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("Executed", topicValues);
  }
  /**
   * Build a topics filter row for the "CheckedIn" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  checkedInEventFilter(topicValues?: { plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("CheckedIn", topicValues);
  }
  /**
   * Build a topics filter row for the "GraceStarted" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  graceStartedEventFilter(topicValues?: { plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("GraceStarted", topicValues);
  }
  /**
   * Build a topics filter row for the "DeathConfirmed" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  deathConfirmedEventFilter(topicValues?: { plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("DeathConfirmed", topicValues);
  }
}