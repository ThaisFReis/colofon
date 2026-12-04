import {TriggerError, PlanStatus, EstateProposal, ContractEvent} from './types.js';
import {Result, Spec, AssembledTransaction, Client as ContractClient, ClientOptions as ContractClientOptions, MethodOptions, ExternalExecutableRef} from '@stellar/stellar-sdk/contract';
import {Address, xdr} from '@stellar/stellar-sdk';

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- intentional: Client is both the typed interface and the ContractClient subclass that dispatches its methods via Proxy.
export interface Client {
  /**
   * Renews the TTL of the plan state, the instance and the code. No
   * authorization; the caller (the keeper) pays the contract's rent.
   */
  bump(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, TriggerError>>>;
  admin(options?: MethodOptions): Promise<AssembledTransaction<Result<string, TriggerError>>>;
  state(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<PlanStatus, TriggerError>>>;
  vault(options?: MethodOptions): Promise<AssembledTransaction<string>>;
  /**
   * The owner ends the plan (active or in grace). After that the Vault
   * never releases, and the owner withdraws the balance with `vault.withdraw`.
   */
  revoke(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, TriggerError>>>;
  /**
   * Executes the plan: grace expired + majority of guardians. Marks
   * `Executed` before calling the Vault. Anyone can call it.
   */
  execute(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, TriggerError>>>;
  upgrade(args: { new_wasm_hash: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, TriggerError>>>;
  /**
   * Code version. Goes up on every `ctg upgrade` of the Trigger (the ID does not change).
   */
  version(options?: MethodOptions): Promise<AssembledTransaction<number>>;
  /**
   * Owner's proof of life. During grace, cancels the countdown and clears the
   * guardians' confirmations.
   */
  check_in(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, TriggerError>>>;
  /**
   * Only the Registry registers (called inside `create_plan`).
   */
  register(args: { plan_id: bigint; owner: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, TriggerError>>>;
  registry(options?: MethodOptions): Promise<AssembledTransaction<string>>;
  /**
   * Account the Vault may pay as the estate, with the document hash (zeros for
   * `Trust`). `None` until the plan is executed and the designation is final.
   */
  estate_of(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<[string, Uint8Array] | null>>;
  /**
   * Opens the grace period once the inactivity period has expired. Anyone
   * can call it; repeating it with the plan already in grace changes nothing.
   */
  start_grace(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, TriggerError>>>;
  /**
   * A guardian confirms the death. Only valid during grace.
   */
  confirm_death(args: { plan_id: bigint; guardian: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, TriggerError>>>;
  /**
   * Another guardian approves. The account and hash are part of what the
   * guardian signs, so a proposal swapped in the meantime does not get the vote.
   */
  approve_estate(args: { plan_id: bigint; guardian: string | Address; account: string | Address; doc_hash: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, TriggerError>>>;
  /**
   * Any guardian drops a proposal that is not final yet; it starts over.
   */
  contest_estate(args: { plan_id: bigint; guardian: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, TriggerError>>>;
  /**
   * A guardian proposes the estate account. Replaces any proposal that is not
   * final yet; the proposer counts as the first approval.
   */
  propose_estate(args: { plan_id: bigint; guardian: string | Address; account: string | Address; doc_hash: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, TriggerError>>>;
  /**
   * Proposal in progress or final, if any.
   */
  estate_proposal(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<EstateProposal | null>>;
}

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- intentional: Client is both the typed interface and the ContractClient subclass that dispatches its methods via Proxy.
export class Client extends ContractClient {
  constructor(public readonly options: ContractClientOptions) {
    super(
      new Spec(["AAAAAgAAAAAAAAAAAAAAB0RhdGFLZXkAAAAABQAAAAAAAAAAAAAABUFkbWluAAAAAAAAAAAAAAAAAAAIUmVnaXN0cnkAAAAAAAAAAAAAAAVWYXVsdAAAAAAAAAEAAAAAAAAABlN0YXR1cwAAAAAAAQAAAAYAAAABAAAAAAAAAAZFc3RhdGUAAAAAAAEAAAAG", "AAAABQAAAAAAAAAAAAAAB1Jldm9rZWQAAAAAAQAAAAdyZXZva2VkAAAAAAEAAAAAAAAAB3BsYW5faWQAAAAABgAAAAEAAAAC", "AAAABQAAAAAAAAAAAAAACEV4ZWN1dGVkAAAAAQAAAAhleGVjdXRlZAAAAAIAAAAAAAAAB3BsYW5faWQAAAAABgAAAAEAAAAAAAAAAmF0AAAAAAAGAAAAAAAAAAI=", "AAAABQAAAAAAAAAAAAAACUNoZWNrZWRJbgAAAAAAAAEAAAAKY2hlY2tlZF9pbgAAAAAAAgAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAQAAAAAAAAACYXQAAAAAAAYAAAAAAAAAAg==", "AAAABAAAADNSYW5nZSAzMDArIChWYXVsdCAxMDArLCBSZWdpc3RyeSAyMDArLCBTQUMgMeKAkzEzKS4AAAAAAAAAAAxUcmlnZ2VyRXJyb3IAAAAMAAAAAAAAAAtBZG1pbk5vdFNldAAAAAEtAAAAAAAAAAxQbGFuTm90Rm91bmQAAAEuAAAAAAAAABFBbHJlYWR5UmVnaXN0ZXJlZAAAAAAAAS8AAAAAAAAACldyb25nU3RhdGUAAAAAATAAAAAAAAAACFRvb0Vhcmx5AAABMQAAAAAAAAALTm90R3VhcmRpYW4AAAABMgAAAAAAAAAQQWxyZWFkeUNvbmZpcm1lZAAAATMAAAAAAAAAD1RocmVzaG9sZE5vdE1ldAAAAAE0AAAAAAAAABBGaXhlZERlc3RpbmF0aW9uAAABNQAAAAAAAAAKTm9Qcm9wb3NhbAAAAAABNgAAAAAAAAASRXN0YXRlQWxyZWFkeUZpbmFsAAAAAAE3AAAAAAAAABBQcm9wb3NhbE1pc21hdGNoAAABOA==", "AAAABQAAAAAAAAAAAAAADEdyYWNlU3RhcnRlZAAAAAEAAAANZ3JhY2Vfc3RhcnRlZAAAAAAAAAMAAAAAAAAAB3BsYW5faWQAAAAABgAAAAEAAAAAAAAAAmF0AAAAAAAGAAAAAAAAAAAAAAAHZW5kc19hdAAAAAAGAAAAAAAAAAI=", "AAAAAQAAACFFc3RhdGUgYWNjb3VudCB1bmRlciBkZXNpZ25hdGlvbi4AAAAAAAAAAAAADkVzdGF0ZVByb3Bvc2FsAAAAAAAEAAAAAAAAAAdhY2NvdW50AAAAABMAAAAAAAAACWFwcHJvdmFscwAAAAAAA+oAAAATAAAARHNoYTI1NiBvZiB0aGUgYXBwb2ludGluZyBkb2N1bWVudC4gVGhlIGRvY3VtZW50IG5ldmVyIGdvZXMgb24tY2hhaW4uAAAACGRvY19oYXNoAAAD7gAAACAAAABJMCB3aGlsZSB0aGUgdGhyZXNob2xkIGlzIG5vdCBtZXQ7IG90aGVyd2lzZSB3aGVuIHRoZSBjb250ZXN0IHdpbmRvdyBlbmRzLgAAAAAAAAhyZWFkeV9hdAAAAAY=", "AAAABQAAAAAAAAAAAAAADkRlYXRoQ29uZmlybWVkAAAAAAABAAAAD2RlYXRoX2NvbmZpcm1lZAAAAAAEAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAABAAAAAAAAAAhndWFyZGlhbgAAABMAAAAAAAAAAAAAAA1jb25maXJtYXRpb25zAAAAAAAABAAAAAAAAAAAAAAACXRocmVzaG9sZAAAAAAAAAQAAAAAAAAAAg==", "AAAABQAAAAAAAAAAAAAADkVzdGF0ZUFwcHJvdmVkAAAAAAABAAAAD2VzdGF0ZV9hcHByb3ZlZAAAAAAFAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAABAAAAAAAAAAhndWFyZGlhbgAAABMAAAAAAAAAAAAAAAlhcHByb3ZhbHMAAAAAAAAEAAAAAAAAAAAAAAAJdGhyZXNob2xkAAAAAAAABAAAAAAAAAAAAAAACHJlYWR5X2F0AAAABgAAAAAAAAAC", "AAAABQAAAAAAAAAAAAAADkVzdGF0ZVByb3Bvc2VkAAAAAAABAAAAD2VzdGF0ZV9wcm9wb3NlZAAAAAAEAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAABAAAAAAAAAAhndWFyZGlhbgAAABMAAAAAAAAAAAAAAAdhY2NvdW50AAAAABMAAAAAAAAAAAAAAAhkb2NfaGFzaAAAA+4AAAAgAAAAAAAAAAI=", "AAAABQAAAAAAAAAAAAAAD0VzdGF0ZUNvbnRlc3RlZAAAAAABAAAAEGVzdGF0ZV9jb250ZXN0ZWQAAAACAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAABAAAAAAAAAAhndWFyZGlhbgAAABMAAAAAAAAAAg==", "AAAAAAAAAIBSZW5ld3MgdGhlIFRUTCBvZiB0aGUgcGxhbiBzdGF0ZSwgdGhlIGluc3RhbmNlIGFuZCB0aGUgY29kZS4gTm8KYXV0aG9yaXphdGlvbjsgdGhlIGNhbGxlciAodGhlIGtlZXBlcikgcGF5cyB0aGUgY29udHJhY3QncyByZW50LgAAAARidW1wAAAAAQAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAQAAA+kAAAACAAAH0AAAAAxUcmlnZ2VyRXJyb3I=", "AAAAAAAAAAAAAAAFYWRtaW4AAAAAAAAAAAAAAQAAA+kAAAATAAAH0AAAAAxUcmlnZ2VyRXJyb3I=", "AAAAAAAAAAAAAAAFc3RhdGUAAAAAAAABAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAABAAAD6QAAB9AAAAAKUGxhblN0YXR1cwAAAAAH0AAAAAxUcmlnZ2VyRXJyb3I=", "AAAAAAAAAAAAAAAFdmF1bHQAAAAAAAAAAAAAAQAAABM=", "AAAAAAAAAI1UaGUgb3duZXIgZW5kcyB0aGUgcGxhbiAoYWN0aXZlIG9yIGluIGdyYWNlKS4gQWZ0ZXIgdGhhdCB0aGUgVmF1bHQKbmV2ZXIgcmVsZWFzZXMsIGFuZCB0aGUgb3duZXIgd2l0aGRyYXdzIHRoZSBiYWxhbmNlIHdpdGggYHZhdWx0LndpdGhkcmF3YC4AAAAAAAAGcmV2b2tlAAAAAAABAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAABAAAD6QAAAAIAAAfQAAAADFRyaWdnZXJFcnJvcg==", "AAAAAAAAAHhFeGVjdXRlcyB0aGUgcGxhbjogZ3JhY2UgZXhwaXJlZCArIG1ham9yaXR5IG9mIGd1YXJkaWFucy4gTWFya3MKYEV4ZWN1dGVkYCBiZWZvcmUgY2FsbGluZyB0aGUgVmF1bHQuIEFueW9uZSBjYW4gY2FsbCBpdC4AAAAHZXhlY3V0ZQAAAAABAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAABAAAD6QAAAAIAAAfQAAAADFRyaWdnZXJFcnJvcg==", "AAAAAAAAAAAAAAAHdXBncmFkZQAAAAABAAAAAAAAAA1uZXdfd2FzbV9oYXNoAAAAAAAD7gAAACAAAAABAAAD6QAAAAIAAAfQAAAADFRyaWdnZXJFcnJvcg==", "AAAAAAAAAFVDb2RlIHZlcnNpb24uIEdvZXMgdXAgb24gZXZlcnkgYGN0ZyB1cGdyYWRlYCBvZiB0aGUgVHJpZ2dlciAodGhlIElEIGRvZXMgbm90IGNoYW5nZSkuAAAAAAAAB3ZlcnNpb24AAAAAAAAAAAEAAAAE", "AAAAAAAAAGNPd25lcidzIHByb29mIG9mIGxpZmUuIER1cmluZyBncmFjZSwgY2FuY2VscyB0aGUgY291bnRkb3duIGFuZCBjbGVhcnMgdGhlCmd1YXJkaWFucycgY29uZmlybWF0aW9ucy4AAAAACGNoZWNrX2luAAAAAQAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAQAAA+kAAAACAAAH0AAAAAxUcmlnZ2VyRXJyb3I=", "AAAAAAAAADpPbmx5IHRoZSBSZWdpc3RyeSByZWdpc3RlcnMgKGNhbGxlZCBpbnNpZGUgYGNyZWF0ZV9wbGFuYCkuAAAAAAAIcmVnaXN0ZXIAAAACAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAAAAAAABW93bmVyAAAAAAAAEwAAAAEAAAPpAAAAAgAAB9AAAAAMVHJpZ2dlckVycm9y", "AAAAAAAAAAAAAAAIcmVnaXN0cnkAAAAAAAAAAQAAABM=", "AAAAAAAAAJRBY2NvdW50IHRoZSBWYXVsdCBtYXkgcGF5IGFzIHRoZSBlc3RhdGUsIHdpdGggdGhlIGRvY3VtZW50IGhhc2ggKHplcm9zIGZvcgpgVHJ1c3RgKS4gYE5vbmVgIHVudGlsIHRoZSBwbGFuIGlzIGV4ZWN1dGVkIGFuZCB0aGUgZGVzaWduYXRpb24gaXMgZmluYWwuAAAACWVzdGF0ZV9vZgAAAAAAAAEAAAAAAAAAB3BsYW5faWQAAAAABgAAAAEAAAPoAAAD7QAAAAIAAAATAAAD7gAAACA=", "AAAAAAAAAI9PcGVucyB0aGUgZ3JhY2UgcGVyaW9kIG9uY2UgdGhlIGluYWN0aXZpdHkgcGVyaW9kIGhhcyBleHBpcmVkLiBBbnlvbmUKY2FuIGNhbGwgaXQ7IHJlcGVhdGluZyBpdCB3aXRoIHRoZSBwbGFuIGFscmVhZHkgaW4gZ3JhY2UgY2hhbmdlcyBub3RoaW5nLgAAAAALc3RhcnRfZ3JhY2UAAAAAAQAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAQAAA+kAAAACAAAH0AAAAAxUcmlnZ2VyRXJyb3I=", "AAAAAAAAAIBSZWdpc3RyeSBhbmQgVmF1bHQgY29tZSBpbiB0aHJvdWdoIHRoZSBjb25zdHJ1Y3RvciAoYGRlcGxveUFyZ3NgIHdpdGgKYCR7Y29udHJhY3RzLjxuYW1lPi5jb250cmFjdElkfWAgaW4gYGNhYXRpbmdhLmNvbmZpZy50c2ApLgAAAA1fX2NvbnN0cnVjdG9yAAAAAAAAAwAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAAAAAAhyZWdpc3RyeQAAABMAAAAAAAAABXZhdWx0AAAAAAAAEwAAAAA=", "AAAAAAAAADdBIGd1YXJkaWFuIGNvbmZpcm1zIHRoZSBkZWF0aC4gT25seSB2YWxpZCBkdXJpbmcgZ3JhY2UuAAAAAA1jb25maXJtX2RlYXRoAAAAAAAAAgAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAAAAAAhndWFyZGlhbgAAABMAAAABAAAD6QAAAAIAAAfQAAAADFRyaWdnZXJFcnJvcg==", "AAAAAAAAAJFBbm90aGVyIGd1YXJkaWFuIGFwcHJvdmVzLiBUaGUgYWNjb3VudCBhbmQgaGFzaCBhcmUgcGFydCBvZiB3aGF0IHRoZQpndWFyZGlhbiBzaWducywgc28gYSBwcm9wb3NhbCBzd2FwcGVkIGluIHRoZSBtZWFudGltZSBkb2VzIG5vdCBnZXQgdGhlIHZvdGUuAAAAAAAADmFwcHJvdmVfZXN0YXRlAAAAAAAEAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAAAAAAACGd1YXJkaWFuAAAAEwAAAAAAAAAHYWNjb3VudAAAAAATAAAAAAAAAAhkb2NfaGFzaAAAA+4AAAAgAAAAAQAAA+kAAAACAAAH0AAAAAxUcmlnZ2VyRXJyb3I=", "AAAAAAAAAERBbnkgZ3VhcmRpYW4gZHJvcHMgYSBwcm9wb3NhbCB0aGF0IGlzIG5vdCBmaW5hbCB5ZXQ7IGl0IHN0YXJ0cyBvdmVyLgAAAA5jb250ZXN0X2VzdGF0ZQAAAAAAAgAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAAAAAAhndWFyZGlhbgAAABMAAAABAAAD6QAAAAIAAAfQAAAADFRyaWdnZXJFcnJvcg==", "AAAAAAAAAH9BIGd1YXJkaWFuIHByb3Bvc2VzIHRoZSBlc3RhdGUgYWNjb3VudC4gUmVwbGFjZXMgYW55IHByb3Bvc2FsIHRoYXQgaXMgbm90CmZpbmFsIHlldDsgdGhlIHByb3Bvc2VyIGNvdW50cyBhcyB0aGUgZmlyc3QgYXBwcm92YWwuAAAAAA5wcm9wb3NlX2VzdGF0ZQAAAAAABAAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAAAAAAhndWFyZGlhbgAAABMAAAAAAAAAB2FjY291bnQAAAAAEwAAAAAAAAAIZG9jX2hhc2gAAAPuAAAAIAAAAAEAAAPpAAAAAgAAB9AAAAAMVHJpZ2dlckVycm9y", "AAAAAAAAACZQcm9wb3NhbCBpbiBwcm9ncmVzcyBvciBmaW5hbCwgaWYgYW55LgAAAAAAD2VzdGF0ZV9wcm9wb3NhbAAAAAABAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAABAAAD6AAAB9AAAAAORXN0YXRlUHJvcG9zYWwAAA==", "AAAAAQAAAAAAAAAAAAAABFBsYW4AAAACAAAAAAAAAAZjb25maWcAAAAAB9AAAAAKUGxhbkNvbmZpZwAAAAAAAAAAAAVvd25lcgAAAAAAABM=", "AAAAAQAAAEZTYW1lIGxheW91dCBhcyB0aGUgYFByb29mYCBvZiB0aGUgdmVyaWZpZXIgZ2VuZXJhdGVkIGJ5IGBjdGcgemsgaW5pdGAuAAAAAAAAAAAABVByb29mAAAAAAAAAwAAAAAAAAABYQAAAAAAA+4AAABgAAAAAAAAAAFiAAAAAAAD7gAAAMAAAAAAAAAAAWMAAAAAAAPuAAAAYA==", "AAAAAwAAAAAAAAAAAAAACVBsYW5TdGF0ZQAAAAAAAAQAAAAAAAAABkFjdGl2ZQAAAAAAAAAAAAAAAAAFR3JhY2UAAAAAAAABAAAAAAAAAAhFeGVjdXRlZAAAAAIAAAAAAAAAB1Jldm9rZWQAAAAAAw==", "AAAAAQAAACpQYXJhbWV0ZXJzIG9mIGEgcGxhbiwgY2hvc2VuIGJ5IHRoZSBvd25lci4AAAAAAAAAAAAKUGxhbkNvbmZpZwAAAAAACAAAADRWYXVsdCBhc3NldCAoU0FDIGFkZHJlc3MpLiBJbW11dGFibGUgYWZ0ZXIgY3JlYXRpb24uAAAABWFzc2V0AAAAAAAAEwAAADpUaW1lIGd1YXJkaWFucyBoYXZlIHRvIGNvbnRlc3QgYW4gYXBwcm92ZWQgZXN0YXRlIGFjY291bnQuAAAAAAAOY2hhbGxlbmdlX3NlY3MAAAAAAAYAAABIVGltZSBoZWlycyBoYXZlIHRvIGNsYWltIGJlZm9yZSB0aGUgcmVzdCBjYW4gZ28gdG8gdGhlIGVzdGF0ZSAoYEhlaXJzYCkuAAAAEWNsYWltX3dpbmRvd19zZWNzAAAAAAAABgAAAAAAAAALZGVzdGluYXRpb24AAAAH0AAAAAtEZXN0aW5hdGlvbgAAAABETGVuZ3RoIG9mIHRoZSBncmFjZSBwZXJpb2QsIGR1cmluZyB3aGljaCB0aGUgb3duZXIgY2FuIHN0aWxsIGNhbmNlbC4AAAAKZ3JhY2Vfc2VjcwAAAAAABgAAAD9XaG8gY29uZmlybXMgdGhlIGRlYXRoICgxIHRvIDEwLCBubyBkdXBsaWNhdGVzLCBub3QgdGhlIG93bmVyKS4AAAAACWd1YXJkaWFucwAAAAAAA+oAAAATAAAAPlRpbWUgd2l0aG91dCBhIGNoZWNrLWluIGJlZm9yZSB0aGUgZ3JhY2UgcGVyaW9kIGNhbiBiZSBvcGVuZWQuAAAAAAAPaW5hY3Rpdml0eV9zZWNzAAAAAAYAAAAnUmVxdWlyZWQgY29uZmlybWF0aW9ucyAoMS4uPWd1YXJkaWFucykuAAAAAAl0aHJlc2hvbGQAAAAAAAAE", "AAAAAQAAAAAAAAAAAAAAClBsYW5TdGF0dXMAAAAAAAQAAAAAAAAADWNvbmZpcm1hdGlvbnMAAAAAAAPqAAAAEwAAAAAAAAANZ3JhY2Vfc3RhcnRlZAAAAAAAAAYAAAAAAAAADWxhc3RfY2hlY2tfaW4AAAAAAAAGAAAAAAAAAAVzdGF0ZQAAAAAAB9AAAAAJUGxhblN0YXRlAAAA", "AAAAAgAAAC1XaGVyZSB0aGUgZnVuZHMgZ28gb25jZSB0aGUgcGxhbiBpcyBleGVjdXRlZC4AAAAAAAAAAAAAC0Rlc3RpbmF0aW9uAAAAAAMAAAABAAAAQ0EgZml4ZWQgYWNjb3VudCwgZS5nLiBhIHJldm9jYWJsZSBsaXZpbmcgdHJ1c3QgdGhhdCBhbHJlYWR5IGV4aXN0cy4AAAAABVRydXN0AAAAAAAAAQAAABMAAAAAAAAAgVRoZSBlc3RhdGUgYWNjb3VudCwgZGVzaWduYXRlZCBieSB0aGUgZ3VhcmRpYW5zIGFmdGVyIGV4ZWN1dGlvbjogdGhlCmV4ZWN1dG9yIG9yIGFkbWluaXN0cmF0b3IgaXMgb25seSBhcHBvaW50ZWQgYWZ0ZXIgdGhlIGRlYXRoLgAAAAAAAApEZXNpZ25hdGVkAAAAAAABAAAAjk9uZSBzaGFyZSBwZXIgaGVpciwgY2xhaW1lZCB3aXRoIGEgWksgcHJvb2YgYWdhaW5zdCB0aGlzIHRyZWUgcm9vdC4KV2hhdCBpcyBsZWZ0IGFmdGVyIHRoZSBjbGFpbSB3aW5kb3cgZ29lcyB0byB0aGUgZGVzaWduYXRlZCBlc3RhdGUgYWNjb3VudC4AAAAAAAVIZWlycwAAAAAAAAEAAAAM"]),
      options
    );
  }

   static deploy<T = Client>(args: { admin: string | Address; registry: string | Address; vault: string | Address }, options: MethodOptions & Omit<ContractClientOptions, 'contractId'> & { salt?: Uint8Array; address?: string; } & ({ wasmHash: Uint8Array | string; format?: "hex" | "base64"; externalRef?: never; } | { externalRef: ExternalExecutableRef; wasmHash?: never; format?: never; })): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy(args, options);
  }
  public readonly fromJson = {
    bump : this.txFromJson<Result<null, TriggerError>>,  admin : this.txFromJson<Result<string, TriggerError>>,  state : this.txFromJson<Result<PlanStatus, TriggerError>>,  vault : this.txFromJson<string>,  revoke : this.txFromJson<Result<null, TriggerError>>,  execute : this.txFromJson<Result<null, TriggerError>>,  upgrade : this.txFromJson<Result<null, TriggerError>>,  version : this.txFromJson<number>,  check_in : this.txFromJson<Result<null, TriggerError>>,  register : this.txFromJson<Result<null, TriggerError>>,  registry : this.txFromJson<string>,  estate_of : this.txFromJson<[string, Uint8Array] | null>,  start_grace : this.txFromJson<Result<null, TriggerError>>,  confirm_death : this.txFromJson<Result<null, TriggerError>>,  approve_estate : this.txFromJson<Result<null, TriggerError>>,  contest_estate : this.txFromJson<Result<null, TriggerError>>,  propose_estate : this.txFromJson<Result<null, TriggerError>>,  estate_proposal : this.txFromJson<EstateProposal | null>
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
  /**
   * Build a topics filter row for the "EstateApproved" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  estateApprovedEventFilter(topicValues?: { plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("EstateApproved", topicValues);
  }
  /**
   * Build a topics filter row for the "EstateProposed" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  estateProposedEventFilter(topicValues?: { plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("EstateProposed", topicValues);
  }
  /**
   * Build a topics filter row for the "EstateContested" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  estateContestedEventFilter(topicValues?: { plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("EstateContested", topicValues);
  }
}