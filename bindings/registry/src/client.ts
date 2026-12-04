import {RegistryError, Plan, PlanConfig, ContractEvent} from './types.js';
import {Result, Spec, AssembledTransaction, Client as ContractClient, ClientOptions as ContractClientOptions, MethodOptions, ExternalExecutableRef} from '@stellar/stellar-sdk/contract';
import {Address, xdr} from '@stellar/stellar-sdk';

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- intentional: Client is both the typed interface and the ContractClient subclass that dispatches its methods via Proxy.
export interface Client {
  /**
   * Renews the TTL of the plan, the instance and the code. No authorization: it only
   * extends the life of the data. The caller (the keeper) pays the rent.
   */
  bump(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, RegistryError>>>;
  admin(options?: MethodOptions): Promise<AssembledTransaction<Result<string, RegistryError>>>;
  trigger(options?: MethodOptions): Promise<AssembledTransaction<Result<string, RegistryError>>>;
  /**
   * Required by `ctg upgrade`: replaces the WASM keeping the contractId.
   */
  upgrade(args: { new_wasm_hash: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, RegistryError>>>;
  /**
   * Read by the Trigger and the Vault on every operation; renews the plan's TTL.
   */
  get_plan(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<Plan, RegistryError>>>;
  /**
   * Creates the plan and registers it in the Trigger (state `Active`). The plan is a
   * unilateral act of the owner: heirs and guardians sign nothing.
   */
  create_plan(args: { owner: string | Address; config: PlanConfig }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, RegistryError>>>;
  /**
   * Called by `ctg wire` (postDeploy): closes the Registry ↔ Trigger cycle.
   * Idempotent with the same address; changing it once stored is refused.
   */
  set_trigger(args: { trigger: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, RegistryError>>>;
  /**
   * The owner changes heirs, guardians, periods or destination while the plan
   * is active (asks the Trigger). The asset does not change: the Vault already holds a balance in it.
   */
  update_plan(args: { plan_id: bigint; config: PlanConfig }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, RegistryError>>>;
}

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- intentional: Client is both the typed interface and the ContractClient subclass that dispatches its methods via Proxy.
export class Client extends ContractClient {
  constructor(public readonly options: ContractClientOptions) {
    super(
      new Spec(["AAAAAgAAAAAAAAAAAAAAB0RhdGFLZXkAAAAABAAAAAAAAAAAAAAABUFkbWluAAAAAAAAAAAAAAAAAAAHVHJpZ2dlcgAAAAAAAAAAAAAAAAZOZXh0SWQAAAAAAAEAAAAAAAAABFBsYW4AAAABAAAABg==", "AAAABQAAAAAAAAAAAAAAC1BsYW5DcmVhdGVkAAAAAAEAAAAMcGxhbl9jcmVhdGVkAAAABAAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAQAAAAAAAAAFb3duZXIAAAAAAAATAAAAAAAAAAAAAAAFYXNzZXQAAAAAAAATAAAAAAAAAAAAAAALZXN0YXRlX21vZGUAAAAAAQAAAAAAAAAC", "AAAABQAAAAAAAAAAAAAAC1BsYW5VcGRhdGVkAAAAAAEAAAAMcGxhbl91cGRhdGVkAAAAAQAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAQAAAAI=", "AAAABAAAAKRDb2RlcyBpbiB0aGUgMjAwKyByYW5nZSBzbyB0aGV5IGRvIG5vdCBjbGFzaCB3aXRoIHRoZSBTQUMgZXJyb3JzICgx4oCTMTMpIG9yIHdpdGgKdGhvc2Ugb2YgdGhlIHByb3RvY29sJ3Mgb3RoZXIgY29udHJhY3RzIHdoZW4gYW4gZXJyb3IgcHJvcGFnYXRlcyBhY3Jvc3MgY29udHJhY3RzLgAAAAAAAAANUmVnaXN0cnlFcnJvcgAAAAAAAAoAAAAAAAAAC0FkbWluTm90U2V0AAAAAMkAAAAAAAAADFBsYW5Ob3RGb3VuZAAAAMoAAAAAAAAAC0ludmFsaWRSb290AAAAAMsAAAAAAAAACU5vdExpbmtlZAAAAAAAAMwAAAAAAAAADUFscmVhZHlMaW5rZWQAAAAAAADNAAAAAAAAABBJbnZhbGlkR3VhcmRpYW5zAAAAzgAAAAAAAAAQSW52YWxpZFRocmVzaG9sZAAAAM8AAAAAAAAADUludmFsaWRQZXJpb2QAAAAAAADQAAAAAAAAAA1QbGFuTm90QWN0aXZlAAAAAAAA0QAAAAAAAAALQXNzZXRDaGFuZ2UAAAAA0g==", "AAAAAAAAAJVSZW5ld3MgdGhlIFRUTCBvZiB0aGUgcGxhbiwgdGhlIGluc3RhbmNlIGFuZCB0aGUgY29kZS4gTm8gYXV0aG9yaXphdGlvbjogaXQgb25seQpleHRlbmRzIHRoZSBsaWZlIG9mIHRoZSBkYXRhLiBUaGUgY2FsbGVyICh0aGUga2VlcGVyKSBwYXlzIHRoZSByZW50LgAAAAAAAARidW1wAAAAAQAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAQAAA+kAAAACAAAH0AAAAA1SZWdpc3RyeUVycm9yAAAA", "AAAAAAAAAAAAAAAFYWRtaW4AAAAAAAAAAAAAAQAAA+kAAAATAAAH0AAAAA1SZWdpc3RyeUVycm9yAAAA", "AAAAAAAAAAAAAAAHdHJpZ2dlcgAAAAAAAAAAAQAAA+kAAAATAAAH0AAAAA1SZWdpc3RyeUVycm9yAAAA", "AAAAAAAAAERSZXF1aXJlZCBieSBgY3RnIHVwZ3JhZGVgOiByZXBsYWNlcyB0aGUgV0FTTSBrZWVwaW5nIHRoZSBjb250cmFjdElkLgAAAAd1cGdyYWRlAAAAAAEAAAAAAAAADW5ld193YXNtX2hhc2gAAAAAAAPuAAAAIAAAAAEAAAPpAAAAAgAAB9AAAAANUmVnaXN0cnlFcnJvcgAAAA==", "AAAAAAAAAExSZWFkIGJ5IHRoZSBUcmlnZ2VyIGFuZCB0aGUgVmF1bHQgb24gZXZlcnkgb3BlcmF0aW9uOyByZW5ld3MgdGhlIHBsYW4ncyBUVEwuAAAACGdldF9wbGFuAAAAAQAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAQAAA+kAAAfQAAAABFBsYW4AAAfQAAAADVJlZ2lzdHJ5RXJyb3IAAAA=", "AAAAAAAAAI9DcmVhdGVzIHRoZSBwbGFuIGFuZCByZWdpc3RlcnMgaXQgaW4gdGhlIFRyaWdnZXIgKHN0YXRlIGBBY3RpdmVgKS4gVGhlIHBsYW4gaXMgYQp1bmlsYXRlcmFsIGFjdCBvZiB0aGUgb3duZXI6IGhlaXJzIGFuZCBndWFyZGlhbnMgc2lnbiBub3RoaW5nLgAAAAALY3JlYXRlX3BsYW4AAAAAAgAAAAAAAAAFb3duZXIAAAAAAAATAAAAAAAAAAZjb25maWcAAAAAB9AAAAAKUGxhbkNvbmZpZwAAAAAAAQAAA+kAAAAGAAAH0AAAAA1SZWdpc3RyeUVycm9yAAAA", "AAAAAAAAAI9DYWxsZWQgYnkgYGN0ZyB3aXJlYCAocG9zdERlcGxveSk6IGNsb3NlcyB0aGUgUmVnaXN0cnkg4oaUIFRyaWdnZXIgY3ljbGUuCklkZW1wb3RlbnQgd2l0aCB0aGUgc2FtZSBhZGRyZXNzOyBjaGFuZ2luZyBpdCBvbmNlIHN0b3JlZCBpcyByZWZ1c2VkLgAAAAALc2V0X3RyaWdnZXIAAAAAAQAAAAAAAAAHdHJpZ2dlcgAAAAATAAAAAQAAA+kAAAACAAAH0AAAAA1SZWdpc3RyeUVycm9yAAAA", "AAAAAAAAAKtUaGUgb3duZXIgY2hhbmdlcyBoZWlycywgZ3VhcmRpYW5zLCBwZXJpb2RzIG9yIGRlc3RpbmF0aW9uIHdoaWxlIHRoZSBwbGFuCmlzIGFjdGl2ZSAoYXNrcyB0aGUgVHJpZ2dlcikuIFRoZSBhc3NldCBkb2VzIG5vdCBjaGFuZ2U6IHRoZSBWYXVsdCBhbHJlYWR5IGhvbGRzIGEgYmFsYW5jZSBpbiBpdC4AAAAAC3VwZGF0ZV9wbGFuAAAAAAIAAAAAAAAAB3BsYW5faWQAAAAABgAAAAAAAAAGY29uZmlnAAAAAAfQAAAAClBsYW5Db25maWcAAAAAAAEAAAPpAAAAAgAAB9AAAAANUmVnaXN0cnlFcnJvcgAAAA==", "AAAAAAAAAAAAAAANX19jb25zdHJ1Y3RvcgAAAAAAAAEAAAAAAAAABWFkbWluAAAAAAAAEwAAAAA=", "AAAAAQAAAAAAAAAAAAAABFBsYW4AAAACAAAAAAAAAAZjb25maWcAAAAAB9AAAAAKUGxhbkNvbmZpZwAAAAAAAAAAAAVvd25lcgAAAAAAABM=", "AAAAAQAAAEZTYW1lIGxheW91dCBhcyB0aGUgYFByb29mYCBvZiB0aGUgdmVyaWZpZXIgZ2VuZXJhdGVkIGJ5IGBjdGcgemsgaW5pdGAuAAAAAAAAAAAABVByb29mAAAAAAAAAwAAAAAAAAABYQAAAAAAA+4AAABgAAAAAAAAAAFiAAAAAAAD7gAAAMAAAAAAAAAAAWMAAAAAAAPuAAAAYA==", "AAAAAwAAAAAAAAAAAAAACVBsYW5TdGF0ZQAAAAAAAAQAAAAAAAAABkFjdGl2ZQAAAAAAAAAAAAAAAAAFR3JhY2UAAAAAAAABAAAAAAAAAAhFeGVjdXRlZAAAAAIAAAAAAAAAB1Jldm9rZWQAAAAAAw==", "AAAAAQAAACpQYXJhbWV0ZXJzIG9mIGEgcGxhbiwgY2hvc2VuIGJ5IHRoZSBvd25lci4AAAAAAAAAAAAKUGxhbkNvbmZpZwAAAAAACAAAADRWYXVsdCBhc3NldCAoU0FDIGFkZHJlc3MpLiBJbW11dGFibGUgYWZ0ZXIgY3JlYXRpb24uAAAABWFzc2V0AAAAAAAAEwAAADpUaW1lIGd1YXJkaWFucyBoYXZlIHRvIGNvbnRlc3QgYW4gYXBwcm92ZWQgZXN0YXRlIGFjY291bnQuAAAAAAAOY2hhbGxlbmdlX3NlY3MAAAAAAAYAAABIVGltZSBoZWlycyBoYXZlIHRvIGNsYWltIGJlZm9yZSB0aGUgcmVzdCBjYW4gZ28gdG8gdGhlIGVzdGF0ZSAoYEhlaXJzYCkuAAAAEWNsYWltX3dpbmRvd19zZWNzAAAAAAAABgAAAAAAAAALZGVzdGluYXRpb24AAAAH0AAAAAtEZXN0aW5hdGlvbgAAAABETGVuZ3RoIG9mIHRoZSBncmFjZSBwZXJpb2QsIGR1cmluZyB3aGljaCB0aGUgb3duZXIgY2FuIHN0aWxsIGNhbmNlbC4AAAAKZ3JhY2Vfc2VjcwAAAAAABgAAAD9XaG8gY29uZmlybXMgdGhlIGRlYXRoICgxIHRvIDEwLCBubyBkdXBsaWNhdGVzLCBub3QgdGhlIG93bmVyKS4AAAAACWd1YXJkaWFucwAAAAAAA+oAAAATAAAAPlRpbWUgd2l0aG91dCBhIGNoZWNrLWluIGJlZm9yZSB0aGUgZ3JhY2UgcGVyaW9kIGNhbiBiZSBvcGVuZWQuAAAAAAAPaW5hY3Rpdml0eV9zZWNzAAAAAAYAAAAnUmVxdWlyZWQgY29uZmlybWF0aW9ucyAoMS4uPWd1YXJkaWFucykuAAAAAAl0aHJlc2hvbGQAAAAAAAAE", "AAAAAQAAAAAAAAAAAAAAClBsYW5TdGF0dXMAAAAAAAQAAAAAAAAADWNvbmZpcm1hdGlvbnMAAAAAAAPqAAAAEwAAAAAAAAANZ3JhY2Vfc3RhcnRlZAAAAAAAAAYAAAAAAAAADWxhc3RfY2hlY2tfaW4AAAAAAAAGAAAAAAAAAAVzdGF0ZQAAAAAAB9AAAAAJUGxhblN0YXRlAAAA", "AAAAAgAAAC1XaGVyZSB0aGUgZnVuZHMgZ28gb25jZSB0aGUgcGxhbiBpcyBleGVjdXRlZC4AAAAAAAAAAAAAC0Rlc3RpbmF0aW9uAAAAAAMAAAABAAAAQ0EgZml4ZWQgYWNjb3VudCwgZS5nLiBhIHJldm9jYWJsZSBsaXZpbmcgdHJ1c3QgdGhhdCBhbHJlYWR5IGV4aXN0cy4AAAAABVRydXN0AAAAAAAAAQAAABMAAAAAAAAAgVRoZSBlc3RhdGUgYWNjb3VudCwgZGVzaWduYXRlZCBieSB0aGUgZ3VhcmRpYW5zIGFmdGVyIGV4ZWN1dGlvbjogdGhlCmV4ZWN1dG9yIG9yIGFkbWluaXN0cmF0b3IgaXMgb25seSBhcHBvaW50ZWQgYWZ0ZXIgdGhlIGRlYXRoLgAAAAAAAApEZXNpZ25hdGVkAAAAAAABAAAAjk9uZSBzaGFyZSBwZXIgaGVpciwgY2xhaW1lZCB3aXRoIGEgWksgcHJvb2YgYWdhaW5zdCB0aGlzIHRyZWUgcm9vdC4KV2hhdCBpcyBsZWZ0IGFmdGVyIHRoZSBjbGFpbSB3aW5kb3cgZ29lcyB0byB0aGUgZGVzaWduYXRlZCBlc3RhdGUgYWNjb3VudC4AAAAAAAVIZWlycwAAAAAAAAEAAAAM"]),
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