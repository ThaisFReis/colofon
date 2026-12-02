import {VaultError, Links, Proof, PlanVault, ContractEvent} from './types.js';
import {Result, Spec, AssembledTransaction, Client as ContractClient, ClientOptions as ContractClientOptions, MethodOptions, ExternalExecutableRef} from '@stellar/stellar-sdk/contract';
import {Address, xdr} from '@stellar/stellar-sdk';

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- intentional: Client is both the typed interface and the ContractClient subclass that dispatches its methods via Proxy.
export interface Client {
  /**
   * Renova o TTL da instância, do estado do plano no Cofre e do plano no
   * Registro. Sem autorização: o keeper chama periodicamente.
   */
  bump(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, VaultError>>>;
  admin(options?: MethodOptions): Promise<AssembledTransaction<Result<string, VaultError>>>;
  links(options?: MethodOptions): Promise<AssembledTransaction<Result<Links, VaultError>>>;
  deposit(args: { plan_id: bigint; from: string | Address; amount: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, VaultError>>>;
  /**
   * Só o Gatilho libera. Congela o saldo como base das partes; nenhum
   * valor sai aqui, os herdeiros reclamam depois.
   */
  release(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, VaultError>>>;
  upgrade(args: { new_wasm_hash: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, VaultError>>>;
  /**
   * Pagamento por prova de herdeiro. Não exige assinatura: a prova é a
   * autorização e o destino está amarrado a ela, então um relayer pode
   * enviar a transação por um herdeiro sem XLM.
   */
  claim_zk(args: { plan_id: bigint; recipient: string | Address; bps: number; nullifier: bigint; proof: Proof }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, VaultError>>>;
  /**
   * Saque do titular enquanto o plano não foi liberado.
   */
  withdraw(args: { plan_id: bigint; amount: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, VaultError>>>;
  plan_state(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<PlanVault>>;
  /**
   * Chamado pelo `ctg wire` (postDeploy). Idempotente com o mesmo endereço;
   * trocar o Gatilho depois de gravado é recusado.
   */
  set_trigger(args: { trigger: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, VaultError>>>;
  /**
   * Modo espólio: paga o total congelado à conta do espólio (inventariante
   * + herdeiros), que faz a partilha conforme o inventário. Sem assinatura:
   * o destino é fixo no plano.
   */
  claim_estate(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, VaultError>>>;
  is_nullifier_used(args: { plan_id: bigint; nullifier: bigint }, options?: MethodOptions): Promise<AssembledTransaction<boolean>>;
}

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- intentional: Client is both the typed interface and the ContractClient subclass that dispatches its methods via Proxy.
export class Client extends ContractClient {
  constructor(public readonly options: ContractClientOptions) {
    super(
      new Spec(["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", "AAAAAAAAAAAAAAAFYWRtaW4AAAAAAAAAAAAAAQAAA+kAAAATAAAH0AAAAApWYXVsdEVycm9yAAA=", "AAAAAAAAAAAAAAAFbGlua3MAAAAAAAAAAAAAAQAAA+kAAAfQAAAABUxpbmtzAAAAAAAH0AAAAApWYXVsdEVycm9yAAA=", "AAAAAAAAAAAAAAAHZGVwb3NpdAAAAAADAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAAAAAAABGZyb20AAAATAAAAAAAAAAZhbW91bnQAAAAAAAsAAAABAAAD6QAAAAIAAAfQAAAAClZhdWx0RXJyb3IAAA==", "AAAAAAAAAHBTw7MgbyBHYXRpbGhvIGxpYmVyYS4gQ29uZ2VsYSBvIHNhbGRvIGNvbW8gYmFzZSBkYXMgcGFydGVzOyBuZW5odW0KdmFsb3Igc2FpIGFxdWksIG9zIGhlcmRlaXJvcyByZWNsYW1hbSBkZXBvaXMuAAAAB3JlbGVhc2UAAAAAAQAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAQAAA+kAAAACAAAH0AAAAApWYXVsdEVycm9yAAA=", "AAAAAAAAAAAAAAAHdXBncmFkZQAAAAABAAAAAAAAAA1uZXdfd2FzbV9oYXNoAAAAAAAD7gAAACAAAAABAAAD6QAAAAIAAAfQAAAAClZhdWx0RXJyb3IAAA==", "AAAAAAAAALlQYWdhbWVudG8gcG9yIHByb3ZhIGRlIGhlcmRlaXJvLiBOw6NvIGV4aWdlIGFzc2luYXR1cmE6IGEgcHJvdmEgw6kgYQphdXRvcml6YcOnw6NvIGUgbyBkZXN0aW5vIGVzdMOhIGFtYXJyYWRvIGEgZWxhLCBlbnTDo28gdW0gcmVsYXllciBwb2RlCmVudmlhciBhIHRyYW5zYcOnw6NvIHBvciB1bSBoZXJkZWlybyBzZW0gWExNLgAAAAAAAAhjbGFpbV96awAAAAUAAAAAAAAAB3BsYW5faWQAAAAABgAAAAAAAAAJcmVjaXBpZW50AAAAAAAAEwAAAAAAAAADYnBzAAAAAAQAAAAAAAAACW51bGxpZmllcgAAAAAAAAwAAAAAAAAABXByb29mAAAAAAAH0AAAAAVQcm9vZgAAAAAAAAEAAAPpAAAACwAAB9AAAAAKVmF1bHRFcnJvcgAA", "AAAAAAAAADRTYXF1ZSBkbyB0aXR1bGFyIGVucXVhbnRvIG8gcGxhbm8gbsOjbyBmb2kgbGliZXJhZG8uAAAACHdpdGhkcmF3AAAAAgAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAAAAAAZhbW91bnQAAAAAAAsAAAABAAAD6QAAAAIAAAfQAAAAClZhdWx0RXJyb3IAAA==", "AAAAAAAAAAAAAAAKcGxhbl9zdGF0ZQAAAAAAAQAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAQAAB9AAAAAJUGxhblZhdWx0AAAA", "AAAAAAAAAHhDaGFtYWRvIHBlbG8gYGN0ZyB3aXJlYCAocG9zdERlcGxveSkuIElkZW1wb3RlbnRlIGNvbSBvIG1lc21vIGVuZGVyZcOnbzsKdHJvY2FyIG8gR2F0aWxobyBkZXBvaXMgZGUgZ3JhdmFkbyDDqSByZWN1c2Fkby4AAAALc2V0X3RyaWdnZXIAAAAAAQAAAAAAAAAHdHJpZ2dlcgAAAAATAAAAAQAAA+kAAAACAAAH0AAAAApWYXVsdEVycm9yAAA=", "AAAAAAAAAK5Nb2RvIGVzcMOzbGlvOiBwYWdhIG8gdG90YWwgY29uZ2VsYWRvIMOgIGNvbnRhIGRvIGVzcMOzbGlvIChpbnZlbnRhcmlhbnRlCisgaGVyZGVpcm9zKSwgcXVlIGZheiBhIHBhcnRpbGhhIGNvbmZvcm1lIG8gaW52ZW50w6FyaW8uIFNlbSBhc3NpbmF0dXJhOgpvIGRlc3Rpbm8gw6kgZml4byBubyBwbGFuby4AAAAAAAxjbGFpbV9lc3RhdGUAAAABAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAABAAAD6QAAAAsAAAfQAAAAClZhdWx0RXJyb3IAAA==", "AAAAAAAAAKRSZWdpc3RybyBlIHZlcmlmaWNhZG9yIGNoZWdhbSBwZWxvIGNvbnN0cnV0b3IgKGBkZXBsb3lBcmdzYCBubwpgY2FhdGluZ2EuY29uZmlnLnRzYCk7IG8gR2F0aWxobywgcXVlIGRlcGVuZGUgZG8gQ29mcmUsIGNoZWdhIGRlcG9pcwpwb3IgYHNldF90cmlnZ2VyYCBubyBgY3RnIHdpcmVgLgAAAA1fX2NvbnN0cnVjdG9yAAAAAAAAAwAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAAAAAAhyZWdpc3RyeQAAABMAAAAAAAAACHZlcmlmaWVyAAAAEwAAAAA=", "AAAAAAAAAAAAAAARaXNfbnVsbGlmaWVyX3VzZWQAAAAAAAACAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAAAAAAACW51bGxpZmllcgAAAAAAAAwAAAABAAAAAQ==", "AAAAAQAAAAAAAAAAAAAABFBsYW4AAAACAAAAAAAAAAZjb25maWcAAAAAB9AAAAAKUGxhbkNvbmZpZwAAAAAAAAAAAAVvd25lcgAAAAAAABM=", "AAAAAQAAAEJNZXNtbyBmb3JtYXRvIGRvIGBQcm9vZmAgZG8gdmVyaWZpY2Fkb3IgZ2VyYWRvIHBlbG8gYGN0ZyB6ayBpbml0YC4AAAAAAAAAAAAFUHJvb2YAAAAAAAADAAAAAAAAAAFhAAAAAAAD7gAAAGAAAAAAAAAAAWIAAAAAAAPuAAAAwAAAAAAAAAABYwAAAAAAA+4AAABg", "AAAAAwAAAAAAAAAAAAAACVBsYW5TdGF0ZQAAAAAAAAQAAAAAAAAABkFjdGl2ZQAAAAAAAAAAAAAAAAAFR3JhY2UAAAAAAAABAAAAAAAAAAhFeGVjdXRlZAAAAAIAAAAAAAAAB1Jldm9rZWQAAAAAAw==", "AAAAAQAAADFQYXLDom1ldHJvcyBkZSB1bSBwbGFubywgZXNjb2xoaWRvcyBwZWxvIHRpdHVsYXIuAAAAAAAAAAAAAApQbGFuQ29uZmlnAAAAAAAHAAAAQUF0aXZvIGRvIENvZnJlIChlbmRlcmXDp28gZGEgU0FDKS4gSW11dMOhdmVsIGRlcG9pcyBkYSBjcmlhw6fDo28uAAAAAAAABWFzc2V0AAAAAAAAEwAAAEJSYWl6IGRhIMOhcnZvcmUgZGUgaGVyZGVpcm9zIChtb2RvIFpLKS4gSWdub3JhZGEgbm8gbW9kbyBlc3DDs2xpby4AAAAAABJiZW5lZmljaWFyaWVzX3Jvb3QAAAAAAAwAAAB9Q29udGEgZG8gZXNww7NsaW8gKGludmVudGFyaWFudGUgKyBoZXJkZWlyb3MpLiBgU29tZWAgPSBtb2RvIGVzcMOzbGlvOgpvIENvZnJlIHBhZ2EgdHVkbyBhIGVsYSBlIG8gYGNsYWltX3prYCBmaWNhIGRlc2xpZ2Fkby4AAAAAAAAGZXN0YXRlAAAAAAPoAAAAEwAAAD1EdXJhw6fDo28gZGEgY2Fyw6puY2lhLCBlbSBxdWUgbyB0aXR1bGFyIGFpbmRhIHBvZGUgY2FuY2VsYXIuAAAAAAAACmdyYWNlX3NlY3MAAAAAAAYAAABAUXVlbSBjb25maXJtYSBvIMOzYml0byAoMSBhIDEwLCBzZW0gcmVwZXRpw6fDo28sIHNlbSBvIHRpdHVsYXIpLgAAAAlndWFyZGlhbnMAAAAAAAPqAAAAEwAAADVUZW1wbyBzZW0gY2hlY2staW4gYXTDqSBhIGNhcsOqbmNpYSBwb2RlciBzZXIgYWJlcnRhLgAAAAAAAA9pbmFjdGl2aXR5X3NlY3MAAAAABgAAAClDb25maXJtYcOnw7VlcyBleGlnaWRhcyAoMS4uPWd1YXJkacO1ZXMpLgAAAAAAAAl0aHJlc2hvbGQAAAAAAAAE", "AAAAAQAAAAAAAAAAAAAAClBsYW5TdGF0dXMAAAAAAAQAAAAAAAAADWNvbmZpcm1hdGlvbnMAAAAAAAPqAAAAEwAAAAAAAAANZ3JhY2Vfc3RhcnRlZAAAAAAAAAYAAAAAAAAADWxhc3RfY2hlY2tfaW4AAAAAAAAGAAAAAAAAAAVzdGF0ZQAAAAAAB9AAAAAJUGxhblN0YXRlAAAA"]),
      options
    );
  }

   static deploy<T = Client>(args: { admin: string | Address; registry: string | Address; verifier: string | Address }, options: MethodOptions & Omit<ContractClientOptions, 'contractId'> & { salt?: Uint8Array; address?: string; } & ({ wasmHash: Uint8Array | string; format?: "hex" | "base64"; externalRef?: never; } | { externalRef: ExternalExecutableRef; wasmHash?: never; format?: never; })): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy(args, options);
  }
  public readonly fromJson = {
    bump : this.txFromJson<Result<null, VaultError>>,  admin : this.txFromJson<Result<string, VaultError>>,  links : this.txFromJson<Result<Links, VaultError>>,  deposit : this.txFromJson<Result<null, VaultError>>,  release : this.txFromJson<Result<null, VaultError>>,  upgrade : this.txFromJson<Result<null, VaultError>>,  claim_zk : this.txFromJson<Result<bigint, VaultError>>,  withdraw : this.txFromJson<Result<null, VaultError>>,  plan_state : this.txFromJson<PlanVault>,  set_trigger : this.txFromJson<Result<null, VaultError>>,  claim_estate : this.txFromJson<Result<bigint, VaultError>>,  is_nullifier_used : this.txFromJson<boolean>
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
   * Build a topics filter row for the "Released" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  releasedEventFilter(topicValues?: { plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("Released", topicValues);
  }
  /**
   * Build a topics filter row for the "ClaimedZk" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  claimedZkEventFilter(topicValues?: { plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("ClaimedZk", topicValues);
  }
  /**
   * Build a topics filter row for the "Deposited" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  depositedEventFilter(topicValues?: { plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("Deposited", topicValues);
  }
  /**
   * Build a topics filter row for the "Withdrawn" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  withdrawnEventFilter(topicValues?: { plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("Withdrawn", topicValues);
  }
  /**
   * Build a topics filter row for the "ClaimedEstate" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  claimedEstateEventFilter(topicValues?: { plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("ClaimedEstate", topicValues);
  }
}