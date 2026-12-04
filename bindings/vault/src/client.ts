import {VaultError, Links, Proof, PlanVault, ContractEvent} from './types.js';
import {Result, Spec, AssembledTransaction, Client as ContractClient, ClientOptions as ContractClientOptions, MethodOptions, ExternalExecutableRef} from '@stellar/stellar-sdk/contract';
import {Address, xdr} from '@stellar/stellar-sdk';

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- intentional: Client is both the typed interface and the ContractClient subclass that dispatches its methods via Proxy.
export interface Client {
  /**
   * Renews the TTL of the instance, the plan state in the Vault and the plan in
   * the Registry. No authorization: the keeper calls it periodically.
   */
  bump(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, VaultError>>>;
  admin(options?: MethodOptions): Promise<AssembledTransaction<Result<string, VaultError>>>;
  links(options?: MethodOptions): Promise<AssembledTransaction<Result<Links, VaultError>>>;
  /**
   * Heir plans: after the claim window, sends what was not claimed to the
   * designated estate account, so a lost secret does not lock a share forever.
   * No signature: anyone (usually the keeper) can call it.
   */
  sweep(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, VaultError>>>;
  deposit(args: { plan_id: bigint; from: string | Address; amount: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, VaultError>>>;
  /**
   * Only the Trigger releases. Freezes the balance as the base for shares; no
   * funds leave here, the heirs claim later.
   */
  release(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, VaultError>>>;
  upgrade(args: { new_wasm_hash: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, VaultError>>>;
  /**
   * Payment by heir proof. Requires no signature: the proof is the
   * authorization and the destination is bound to it, so a relayer can
   * submit the transaction for an heir without XLM.
   */
  claim_zk(args: { plan_id: bigint; recipient: string | Address; bps: number; nullifier: bigint; proof: Proof }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, VaultError>>>;
  /**
   * Owner withdrawal while the plan has not been released.
   */
  withdraw(args: { plan_id: bigint; amount: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, VaultError>>>;
  plan_state(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<PlanVault>>;
  /**
   * Called by `ctg wire` (postDeploy). Idempotent with the same address;
   * changing the Trigger once stored is refused.
   */
  set_trigger(args: { trigger: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, VaultError>>>;
  /**
   * Estate plans: pays the frozen total to the estate account, which splits it
   * according to the probate inventory. No signature: the destination comes from
   * the Trigger (fixed trust account, or designated by the guardians).
   */
  claim_estate(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, VaultError>>>;
  is_nullifier_used(args: { plan_id: bigint; nullifier: bigint }, options?: MethodOptions): Promise<AssembledTransaction<boolean>>;
}

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- intentional: Client is both the typed interface and the ContractClient subclass that dispatches its methods via Proxy.
export class Client extends ContractClient {
  constructor(public readonly options: ContractClientOptions) {
    super(
      new Spec(["AAAAAQAAAAAAAAAAAAAABUxpbmtzAAAAAAAAAwAAAAAAAAAIcmVnaXN0cnkAAAATAAAARlN0b3JlZCBieSBgY3RnIHdpcmVgIGFmdGVyIHRoZSBUcmlnZ2VyIGlzIGRlcGxveWVkIChjbG9zZXMgdGhlIGN5Y2xlKS4AAAAAAAd0cmlnZ2VyAAAAA+gAAAATAAAAAAAAAAh2ZXJpZmllcgAAABM=", "AAAABQAAAAAAAAAAAAAABVN3ZXB0AAAAAAAAAQAAAAVzd2VwdAAAAAAAAAMAAAAAAAAAB3BsYW5faWQAAAAABgAAAAEAAAAAAAAABmVzdGF0ZQAAAAAAEwAAAAAAAAAAAAAABmFtb3VudAAAAAAACwAAAAAAAAAC", "AAAAAgAAAAAAAAAAAAAAB0RhdGFLZXkAAAAABAAAAAAAAAAAAAAABUFkbWluAAAAAAAAAAAAAAAAAAAFTGlua3MAAAAAAAABAAAAAAAAAARQbGFuAAAAAQAAAAYAAAABAAAAAAAAAAlOdWxsaWZpZXIAAAAAAAACAAAABgAAAAw=", "AAAABQAAAAAAAAAAAAAACFJlbGVhc2VkAAAAAQAAAAhyZWxlYXNlZAAAAAIAAAAAAAAAB3BsYW5faWQAAAAABgAAAAEAAAAAAAAABmZyb3plbgAAAAAACwAAAAAAAAAC", "AAAAAQAAAAAAAAAAAAAACVBsYW5WYXVsdAAAAAAAAAYAAAApQ3VycmVudCBiYWxhbmNlIG9mIHRoZSBwbGFuIGluIHRoZSB2YXVsdC4AAAAAAAAHYmFsYW5jZQAAAAALAAAAOVRvdGFsIGZyb3plbiBhdCBgcmVsZWFzZWA7IHRoZSBiYXNlIGZvciBjb21wdXRpbmcgc2hhcmVzLgAAAAAAAAZmcm96ZW4AAAAAAAsAAAAhQW1vdW50IGFscmVhZHkgcGFpZCB0byB0aGUgaGVpcnMuAAAAAAAABHBhaWQAAAALAAAAAAAAAAhyZWxlYXNlZAAAAAEAAAAAAAAAC3JlbGVhc2VkX2F0AAAAAAYAAABJVGhlIHVuY2xhaW1lZCByZXN0IGFscmVhZHkgd2VudCB0byB0aGUgZXN0YXRlOyBoZWlycyBjYW4gbm8gbG9uZ2VyIGNsYWltLgAAAAAAAAVzd2VwdAAAAAAAAAE=", "AAAABQAAAAAAAAAAAAAACUNsYWltZWRaawAAAAAAAAEAAAAKY2xhaW1lZF96awAAAAAABAAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAQAAAAAAAAAJbnVsbGlmaWVyAAAAAAAADAAAAAAAAAAAAAAACXJlY2lwaWVudAAAAAAAABMAAAAAAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAAg==", "AAAABQAAAAAAAAAAAAAACURlcG9zaXRlZAAAAAAAAAEAAAAJZGVwb3NpdGVkAAAAAAAAAwAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAQAAAAAAAAAEZnJvbQAAABMAAAAAAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAAg==", "AAAABQAAAAAAAAAAAAAACVdpdGhkcmF3bgAAAAAAAAEAAAAJd2l0aGRyYXduAAAAAAAAAgAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAQAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAI=", "AAAABAAAALFDb2RlcyBpbiB0aGUgMTAwKyByYW5nZSBzbyB0aGV5IGRvIG5vdCBjbGFzaCB3aXRoIHRoZSBTQUMgZXJyb3JzICgx4oCTMTMpIG9yCndpdGggdGhvc2Ugb2YgdGhlIHByb3RvY29sJ3Mgb3RoZXIgY29udHJhY3RzIHdoZW4gYW4gZXJyb3IgcHJvcGFnYXRlcyB0aHJvdWdoIGEgY3Jvc3MtY29udHJhY3QgY2FsbC4AAAAAAAAAAAAAClZhdWx0RXJyb3IAAAAAABMAAAAAAAAAC0FkbWluTm90U2V0AAAAAGUAAAAAAAAACU5vdExpbmtlZAAAAAAAAGYAAAAAAAAADUFscmVhZHlMaW5rZWQAAAAAAABnAAAAAAAAAA1JbnZhbGlkQW1vdW50AAAAAAAAaAAAAAAAAAATSW5zdWZmaWNpZW50QmFsYW5jZQAAAABpAAAAAAAAAA9BbHJlYWR5UmVsZWFzZWQAAAAAagAAAAAAAAALTm90UmVsZWFzZWQAAAAAawAAAAAAAAAMSW52YWxpZFNoYXJlAAAAbAAAAAAAAAANTnVsbGlmaWVyVXNlZAAAAAAAAG0AAAAAAAAADEludmFsaWRQcm9vZgAAAG4AAAAAAAAADlNoYXJlc0V4Y2VlZGVkAAAAAABvAAAAAAAAABVOb25DYW5vbmljYWxOdWxsaWZpZXIAAAAAAABwAAAAAAAAAApFc3RhdGVNb2RlAAAAAABxAAAAAAAAAA1Ob3RFc3RhdGVNb2RlAAAAAAAAcgAAAAAAAAAOTm90aGluZ1RvQ2xhaW0AAAAAAHMAAAAAAAAADkVzdGF0ZU5vdFJlYWR5AAAAAAB0AAAAAAAAABFDbGFpbVdpbmRvd0Nsb3NlZAAAAAAAAHUAAAAAAAAAD0NsYWltV2luZG93T3BlbgAAAAB2AAAAAAAAAAxOb3RIZWlyc01vZGUAAAB3", "AAAABQAAAAAAAAAAAAAADUNsYWltZWRFc3RhdGUAAAAAAAABAAAADmNsYWltZWRfZXN0YXRlAAAAAAADAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAABAAAAAAAAAAZlc3RhdGUAAAAAABMAAAAAAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAAg==", "AAAAAAAAAI1SZW5ld3MgdGhlIFRUTCBvZiB0aGUgaW5zdGFuY2UsIHRoZSBwbGFuIHN0YXRlIGluIHRoZSBWYXVsdCBhbmQgdGhlIHBsYW4gaW4KdGhlIFJlZ2lzdHJ5LiBObyBhdXRob3JpemF0aW9uOiB0aGUga2VlcGVyIGNhbGxzIGl0IHBlcmlvZGljYWxseS4AAAAAAAAEYnVtcAAAAAEAAAAAAAAAB3BsYW5faWQAAAAABgAAAAEAAAPpAAAAAgAAB9AAAAAKVmF1bHRFcnJvcgAA", "AAAAAAAAAAAAAAAFYWRtaW4AAAAAAAAAAAAAAQAAA+kAAAATAAAH0AAAAApWYXVsdEVycm9yAAA=", "AAAAAAAAAAAAAAAFbGlua3MAAAAAAAAAAAAAAQAAA+kAAAfQAAAABUxpbmtzAAAAAAAH0AAAAApWYXVsdEVycm9yAAA=", "AAAAAAAAAMdIZWlyIHBsYW5zOiBhZnRlciB0aGUgY2xhaW0gd2luZG93LCBzZW5kcyB3aGF0IHdhcyBub3QgY2xhaW1lZCB0byB0aGUKZGVzaWduYXRlZCBlc3RhdGUgYWNjb3VudCwgc28gYSBsb3N0IHNlY3JldCBkb2VzIG5vdCBsb2NrIGEgc2hhcmUgZm9yZXZlci4KTm8gc2lnbmF0dXJlOiBhbnlvbmUgKHVzdWFsbHkgdGhlIGtlZXBlcikgY2FuIGNhbGwgaXQuAAAAAAVzd2VlcAAAAAAAAAEAAAAAAAAAB3BsYW5faWQAAAAABgAAAAEAAAPpAAAACwAAB9AAAAAKVmF1bHRFcnJvcgAA", "AAAAAAAAAAAAAAAHZGVwb3NpdAAAAAADAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAAAAAAABGZyb20AAAATAAAAAAAAAAZhbW91bnQAAAAAAAsAAAABAAAD6QAAAAIAAAfQAAAAClZhdWx0RXJyb3IAAA==", "AAAAAAAAAHJPbmx5IHRoZSBUcmlnZ2VyIHJlbGVhc2VzLiBGcmVlemVzIHRoZSBiYWxhbmNlIGFzIHRoZSBiYXNlIGZvciBzaGFyZXM7IG5vCmZ1bmRzIGxlYXZlIGhlcmUsIHRoZSBoZWlycyBjbGFpbSBsYXRlci4AAAAAAAdyZWxlYXNlAAAAAAEAAAAAAAAAB3BsYW5faWQAAAAABgAAAAEAAAPpAAAAAgAAB9AAAAAKVmF1bHRFcnJvcgAA", "AAAAAAAAAAAAAAAHdXBncmFkZQAAAAABAAAAAAAAAA1uZXdfd2FzbV9oYXNoAAAAAAAD7gAAACAAAAABAAAD6QAAAAIAAAfQAAAAClZhdWx0RXJyb3IAAA==", "AAAAAAAAALFQYXltZW50IGJ5IGhlaXIgcHJvb2YuIFJlcXVpcmVzIG5vIHNpZ25hdHVyZTogdGhlIHByb29mIGlzIHRoZQphdXRob3JpemF0aW9uIGFuZCB0aGUgZGVzdGluYXRpb24gaXMgYm91bmQgdG8gaXQsIHNvIGEgcmVsYXllciBjYW4Kc3VibWl0IHRoZSB0cmFuc2FjdGlvbiBmb3IgYW4gaGVpciB3aXRob3V0IFhMTS4AAAAAAAAIY2xhaW1femsAAAAFAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAAAAAAACXJlY2lwaWVudAAAAAAAABMAAAAAAAAAA2JwcwAAAAAEAAAAAAAAAAludWxsaWZpZXIAAAAAAAAMAAAAAAAAAAVwcm9vZgAAAAAAB9AAAAAFUHJvb2YAAAAAAAABAAAD6QAAAAsAAAfQAAAAClZhdWx0RXJyb3IAAA==", "AAAAAAAAADZPd25lciB3aXRoZHJhd2FsIHdoaWxlIHRoZSBwbGFuIGhhcyBub3QgYmVlbiByZWxlYXNlZC4AAAAAAAh3aXRoZHJhdwAAAAIAAAAAAAAAB3BsYW5faWQAAAAABgAAAAAAAAAGYW1vdW50AAAAAAALAAAAAQAAA+kAAAACAAAH0AAAAApWYXVsdEVycm9yAAA=", "AAAAAAAAAAAAAAAKcGxhbl9zdGF0ZQAAAAAAAQAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAQAAB9AAAAAJUGxhblZhdWx0AAAA", "AAAAAAAAAHFDYWxsZWQgYnkgYGN0ZyB3aXJlYCAocG9zdERlcGxveSkuIElkZW1wb3RlbnQgd2l0aCB0aGUgc2FtZSBhZGRyZXNzOwpjaGFuZ2luZyB0aGUgVHJpZ2dlciBvbmNlIHN0b3JlZCBpcyByZWZ1c2VkLgAAAAAAAAtzZXRfdHJpZ2dlcgAAAAABAAAAAAAAAAd0cmlnZ2VyAAAAABMAAAABAAAD6QAAAAIAAAfQAAAAClZhdWx0RXJyb3IAAA==", "AAAAAAAAANpFc3RhdGUgcGxhbnM6IHBheXMgdGhlIGZyb3plbiB0b3RhbCB0byB0aGUgZXN0YXRlIGFjY291bnQsIHdoaWNoIHNwbGl0cyBpdAphY2NvcmRpbmcgdG8gdGhlIHByb2JhdGUgaW52ZW50b3J5LiBObyBzaWduYXR1cmU6IHRoZSBkZXN0aW5hdGlvbiBjb21lcyBmcm9tCnRoZSBUcmlnZ2VyIChmaXhlZCB0cnVzdCBhY2NvdW50LCBvciBkZXNpZ25hdGVkIGJ5IHRoZSBndWFyZGlhbnMpLgAAAAAADGNsYWltX2VzdGF0ZQAAAAEAAAAAAAAAB3BsYW5faWQAAAAABgAAAAEAAAPpAAAACwAAB9AAAAAKVmF1bHRFcnJvcgAA", "AAAAAAAAALdSZWdpc3RyeSBhbmQgdmVyaWZpZXIgY29tZSBpbiB0aHJvdWdoIHRoZSBjb25zdHJ1Y3RvciAoYGRlcGxveUFyZ3NgIGluCmBjYWF0aW5nYS5jb25maWcudHNgKTsgdGhlIFRyaWdnZXIsIHdoaWNoIGRlcGVuZHMgb24gdGhlIFZhdWx0LCBjb21lcyBsYXRlcgp0aHJvdWdoIGBzZXRfdHJpZ2dlcmAgaW4gYGN0ZyB3aXJlYC4AAAAADV9fY29uc3RydWN0b3IAAAAAAAADAAAAAAAAAAVhZG1pbgAAAAAAABMAAAAAAAAACHJlZ2lzdHJ5AAAAEwAAAAAAAAAIdmVyaWZpZXIAAAATAAAAAA==", "AAAAAAAAAAAAAAARaXNfbnVsbGlmaWVyX3VzZWQAAAAAAAACAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAAAAAAACW51bGxpZmllcgAAAAAAAAwAAAABAAAAAQ==", "AAAAAQAAAAAAAAAAAAAABFBsYW4AAAACAAAAAAAAAAZjb25maWcAAAAAB9AAAAAKUGxhbkNvbmZpZwAAAAAAAAAAAAVvd25lcgAAAAAAABM=", "AAAAAQAAAEZTYW1lIGxheW91dCBhcyB0aGUgYFByb29mYCBvZiB0aGUgdmVyaWZpZXIgZ2VuZXJhdGVkIGJ5IGBjdGcgemsgaW5pdGAuAAAAAAAAAAAABVByb29mAAAAAAAAAwAAAAAAAAABYQAAAAAAA+4AAABgAAAAAAAAAAFiAAAAAAAD7gAAAMAAAAAAAAAAAWMAAAAAAAPuAAAAYA==", "AAAAAwAAAAAAAAAAAAAACVBsYW5TdGF0ZQAAAAAAAAQAAAAAAAAABkFjdGl2ZQAAAAAAAAAAAAAAAAAFR3JhY2UAAAAAAAABAAAAAAAAAAhFeGVjdXRlZAAAAAIAAAAAAAAAB1Jldm9rZWQAAAAAAw==", "AAAAAQAAACpQYXJhbWV0ZXJzIG9mIGEgcGxhbiwgY2hvc2VuIGJ5IHRoZSBvd25lci4AAAAAAAAAAAAKUGxhbkNvbmZpZwAAAAAACAAAADRWYXVsdCBhc3NldCAoU0FDIGFkZHJlc3MpLiBJbW11dGFibGUgYWZ0ZXIgY3JlYXRpb24uAAAABWFzc2V0AAAAAAAAEwAAADpUaW1lIGd1YXJkaWFucyBoYXZlIHRvIGNvbnRlc3QgYW4gYXBwcm92ZWQgZXN0YXRlIGFjY291bnQuAAAAAAAOY2hhbGxlbmdlX3NlY3MAAAAAAAYAAABIVGltZSBoZWlycyBoYXZlIHRvIGNsYWltIGJlZm9yZSB0aGUgcmVzdCBjYW4gZ28gdG8gdGhlIGVzdGF0ZSAoYEhlaXJzYCkuAAAAEWNsYWltX3dpbmRvd19zZWNzAAAAAAAABgAAAAAAAAALZGVzdGluYXRpb24AAAAH0AAAAAtEZXN0aW5hdGlvbgAAAABETGVuZ3RoIG9mIHRoZSBncmFjZSBwZXJpb2QsIGR1cmluZyB3aGljaCB0aGUgb3duZXIgY2FuIHN0aWxsIGNhbmNlbC4AAAAKZ3JhY2Vfc2VjcwAAAAAABgAAAD9XaG8gY29uZmlybXMgdGhlIGRlYXRoICgxIHRvIDEwLCBubyBkdXBsaWNhdGVzLCBub3QgdGhlIG93bmVyKS4AAAAACWd1YXJkaWFucwAAAAAAA+oAAAATAAAAPlRpbWUgd2l0aG91dCBhIGNoZWNrLWluIGJlZm9yZSB0aGUgZ3JhY2UgcGVyaW9kIGNhbiBiZSBvcGVuZWQuAAAAAAAPaW5hY3Rpdml0eV9zZWNzAAAAAAYAAAAnUmVxdWlyZWQgY29uZmlybWF0aW9ucyAoMS4uPWd1YXJkaWFucykuAAAAAAl0aHJlc2hvbGQAAAAAAAAE", "AAAAAQAAAAAAAAAAAAAAClBsYW5TdGF0dXMAAAAAAAQAAAAAAAAADWNvbmZpcm1hdGlvbnMAAAAAAAPqAAAAEwAAAAAAAAANZ3JhY2Vfc3RhcnRlZAAAAAAAAAYAAAAAAAAADWxhc3RfY2hlY2tfaW4AAAAAAAAGAAAAAAAAAAVzdGF0ZQAAAAAAB9AAAAAJUGxhblN0YXRlAAAA", "AAAAAgAAAC1XaGVyZSB0aGUgZnVuZHMgZ28gb25jZSB0aGUgcGxhbiBpcyBleGVjdXRlZC4AAAAAAAAAAAAAC0Rlc3RpbmF0aW9uAAAAAAMAAAABAAAAQ0EgZml4ZWQgYWNjb3VudCwgZS5nLiBhIHJldm9jYWJsZSBsaXZpbmcgdHJ1c3QgdGhhdCBhbHJlYWR5IGV4aXN0cy4AAAAABVRydXN0AAAAAAAAAQAAABMAAAAAAAAAgVRoZSBlc3RhdGUgYWNjb3VudCwgZGVzaWduYXRlZCBieSB0aGUgZ3VhcmRpYW5zIGFmdGVyIGV4ZWN1dGlvbjogdGhlCmV4ZWN1dG9yIG9yIGFkbWluaXN0cmF0b3IgaXMgb25seSBhcHBvaW50ZWQgYWZ0ZXIgdGhlIGRlYXRoLgAAAAAAAApEZXNpZ25hdGVkAAAAAAABAAAAjk9uZSBzaGFyZSBwZXIgaGVpciwgY2xhaW1lZCB3aXRoIGEgWksgcHJvb2YgYWdhaW5zdCB0aGlzIHRyZWUgcm9vdC4KV2hhdCBpcyBsZWZ0IGFmdGVyIHRoZSBjbGFpbSB3aW5kb3cgZ29lcyB0byB0aGUgZGVzaWduYXRlZCBlc3RhdGUgYWNjb3VudC4AAAAAAAVIZWlycwAAAAAAAAEAAAAM"]),
      options
    );
  }

   static deploy<T = Client>(args: { admin: string | Address; registry: string | Address; verifier: string | Address }, options: MethodOptions & Omit<ContractClientOptions, 'contractId'> & { salt?: Uint8Array; address?: string; } & ({ wasmHash: Uint8Array | string; format?: "hex" | "base64"; externalRef?: never; } | { externalRef: ExternalExecutableRef; wasmHash?: never; format?: never; })): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy(args, options);
  }
  public readonly fromJson = {
    bump : this.txFromJson<Result<null, VaultError>>,  admin : this.txFromJson<Result<string, VaultError>>,  links : this.txFromJson<Result<Links, VaultError>>,  sweep : this.txFromJson<Result<bigint, VaultError>>,  deposit : this.txFromJson<Result<null, VaultError>>,  release : this.txFromJson<Result<null, VaultError>>,  upgrade : this.txFromJson<Result<null, VaultError>>,  claim_zk : this.txFromJson<Result<bigint, VaultError>>,  withdraw : this.txFromJson<Result<null, VaultError>>,  plan_state : this.txFromJson<PlanVault>,  set_trigger : this.txFromJson<Result<null, VaultError>>,  claim_estate : this.txFromJson<Result<bigint, VaultError>>,  is_nullifier_used : this.txFromJson<boolean>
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
   * Build a topics filter row for the "Swept" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  sweptEventFilter(topicValues?: { plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("Swept", topicValues);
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