import {PoolError, Proof, Links, Freeze, ReleasedSlot, ContractEvent} from './types.js';
import {Result, Spec, AssembledTransaction, Client as ContractClient, ClientOptions as ContractClientOptions, MethodOptions, ExternalExecutableRef} from '@stellar/stellar-sdk/contract';
import {Address, xdr} from '@stellar/stellar-sdk';

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- intentional: Client is both the typed interface and the ContractClient subclass that dispatches its methods via Proxy.
export interface Client {
  /**
   * Renews the TTL of the instance and of one denomination's tree. No
   * authorization; the caller (the keeper) pays the rent.
   */
  bump(args: { denom: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, PoolError>>>;
  /**
   * Pays one note without the heir's spend key. The plan is public and the
   * contract picks the payee:
   * - plan not executed (active, grace or revoked): the owner, who signs;
   * - plan executed and marked, claim window over: the estate account.
   * A frozen plan or note cannot exit (only `clawback` moves it).
   */
  exit(args: { plan_id: bigint; denom: bigint; note_root: bigint; nullifier: bigint; proof: Proof }, options?: MethodOptions): Promise<AssembledTransaction<Result<string, PoolError>>>;
  admin(options?: MethodOptions): Promise<AssembledTransaction<Result<string, PoolError>>>;
  links(options?: MethodOptions): Promise<AssembledTransaction<Result<Links, PoolError>>>;
  pause(args: { order_hash: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, PoolError>>>;
  paused(options?: MethodOptions): Promise<AssembledTransaction<boolean>>;
  /**
   * Appends notes of one denomination and takes `len × denom` from `from`.
   * The pool does not know (or record) which plan the notes belong to.
   */
  deposit(args: { from: string | Address; denom: bigint; commitments: Array<bigint> }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, PoolError>>>;
  unpause(args: { order_hash: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, PoolError>>>;
  upgrade(args: { new_wasm_hash: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, PoolError>>>;
  /**
   * Moves a frozen note to the account named in the order, after the delay.
   * Needs a `note_exit` proof, so only notes whose secret was handed to the
   * court can be moved; the pool cannot find anyone's notes on its own.
   */
  clawback(args: { plan_id: bigint; denom: bigint; note_root: bigint; nullifier: bigint; proof: Proof; to: string | Address; order_hash: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, PoolError>>>;
  is_spent(args: { nullifier: bigint }, options?: MethodOptions): Promise<AssembledTransaction<boolean>>;
  /**
   * Pays one note to `recipient`, chosen by the heir. No signature: the
   * proof authorizes and binds the recipient, so a relayer can submit it.
   */
  withdraw(args: { recipient: string | Address; denom: bigint; note_root: bigint; released_root: bigint; nullifier: bigint; proof: Proof }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, PoolError>>>;
  /**
   * Notes inserted, notes spent and the current root of one denomination.
   */
  note_tree(args: { denom: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<[number, number, bigint], PoolError>>>;
  compliance(options?: MethodOptions): Promise<AssembledTransaction<Result<string, PoolError>>>;
  /**
   * For an order that names a note. The nullifier is computed off-chain
   * from the note's secret (the executor's sealed list).
   */
  freeze_note(args: { nullifier: bigint; order_hash: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, PoolError>>>;
  /**
   * Blocks every path for the plan's notes except `clawback`. If the plan is
   * already in the released tree, its leaf goes back to 0 and the old roots
   * are forgotten, so no proof built on them is accepted.
   */
  freeze_plan(args: { plan_id: bigint; order_hash: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, PoolError>>>;
  frozen_note(args: { nullifier: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Freeze | null>>;
  frozen_plan(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Freeze | null>>;
  /**
   * Commitments from `from`, at most 100, for the off-chain tool to rebuild paths.
   */
  note_leaves(args: { denom: bigint; from: number; limit: number }, options?: MethodOptions): Promise<AssembledTransaction<Array<bigint>>>;
  denominations(options?: MethodOptions): Promise<AssembledTransaction<Result<Array<bigint>, PoolError>>>;
  /**
   * Anyone can call it once the Trigger has executed the plan. Adds the plan
   * to the released tree; heirs prove membership without naming it.
   */
  mark_released(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<number, PoolError>>>;
  released_root(options?: MethodOptions): Promise<AssembledTransaction<bigint>>;
  released_slot(args: { plan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<ReleasedSlot | null>>;
  unfreeze_note(args: { nullifier: bigint; order_hash: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, PoolError>>>;
  unfreeze_plan(args: { plan_id: bigint; order_hash: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, PoolError>>>;
  /**
   * Hands the role to another account (for example a new multisig).
   */
  set_compliance(args: { new_compliance: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, PoolError>>>;
  /**
   * Leaves of the released tree in slot order; 0 marks a frozen slot.
   */
  released_leaves(options?: MethodOptions): Promise<AssembledTransaction<Array<bigint>>>;
}

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- intentional: Client is both the typed interface and the ContractClient subclass that dispatches its methods via Proxy.
export class Client extends ContractClient {
  constructor(public readonly options: ContractClientOptions) {
    super(
      new Spec(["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", "AAAAAAAAAHdSZW5ld3MgdGhlIFRUTCBvZiB0aGUgaW5zdGFuY2UgYW5kIG9mIG9uZSBkZW5vbWluYXRpb24ncyB0cmVlLiBObwphdXRob3JpemF0aW9uOyB0aGUgY2FsbGVyICh0aGUga2VlcGVyKSBwYXlzIHRoZSByZW50LgAAAAAEYnVtcAAAAAEAAAAAAAAABWRlbm9tAAAAAAAACwAAAAEAAAPpAAAAAgAAB9AAAAAJUG9vbEVycm9yAAAA", "AAAAAAAAASdQYXlzIG9uZSBub3RlIHdpdGhvdXQgdGhlIGhlaXIncyBzcGVuZCBrZXkuIFRoZSBwbGFuIGlzIHB1YmxpYyBhbmQgdGhlCmNvbnRyYWN0IHBpY2tzIHRoZSBwYXllZToKLSBwbGFuIG5vdCBleGVjdXRlZCAoYWN0aXZlLCBncmFjZSBvciByZXZva2VkKTogdGhlIG93bmVyLCB3aG8gc2lnbnM7Ci0gcGxhbiBleGVjdXRlZCBhbmQgbWFya2VkLCBjbGFpbSB3aW5kb3cgb3ZlcjogdGhlIGVzdGF0ZSBhY2NvdW50LgpBIGZyb3plbiBwbGFuIG9yIG5vdGUgY2Fubm90IGV4aXQgKG9ubHkgYGNsYXdiYWNrYCBtb3ZlcyBpdCkuAAAAAARleGl0AAAABQAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAAAAAAVkZW5vbQAAAAAAAAsAAAAAAAAACW5vdGVfcm9vdAAAAAAAAAwAAAAAAAAACW51bGxpZmllcgAAAAAAAAwAAAAAAAAABXByb29mAAAAAAAH0AAAAAVQcm9vZgAAAAAAAAEAAAPpAAAAEwAAB9AAAAAJUG9vbEVycm9yAAAA", "AAAAAAAAAAAAAAAFYWRtaW4AAAAAAAAAAAAAAQAAA+kAAAATAAAH0AAAAAlQb29sRXJyb3IAAAA=", "AAAAAAAAAAAAAAAFbGlua3MAAAAAAAAAAAAAAQAAA+kAAAfQAAAABUxpbmtzAAAAAAAH0AAAAAlQb29sRXJyb3IAAAA=", "AAAAAAAAAAAAAAAFcGF1c2UAAAAAAAABAAAAAAAAAApvcmRlcl9oYXNoAAAAAAPuAAAAIAAAAAEAAAPpAAAAAgAAB9AAAAAJUG9vbEVycm9yAAAA", "AAAAAAAAAAAAAAAGcGF1c2VkAAAAAAAAAAAAAQAAAAE=", "AAAAAAAAAIpBcHBlbmRzIG5vdGVzIG9mIG9uZSBkZW5vbWluYXRpb24gYW5kIHRha2VzIGBsZW4gw5cgZGVub21gIGZyb20gYGZyb21gLgpUaGUgcG9vbCBkb2VzIG5vdCBrbm93IChvciByZWNvcmQpIHdoaWNoIHBsYW4gdGhlIG5vdGVzIGJlbG9uZyB0by4AAAAAAAdkZXBvc2l0AAAAAAMAAAAAAAAABGZyb20AAAATAAAAAAAAAAVkZW5vbQAAAAAAAAsAAAAAAAAAC2NvbW1pdG1lbnRzAAAAA+oAAAAMAAAAAQAAA+kAAAAMAAAH0AAAAAlQb29sRXJyb3IAAAA=", "AAAAAAAAAAAAAAAHdW5wYXVzZQAAAAABAAAAAAAAAApvcmRlcl9oYXNoAAAAAAPuAAAAIAAAAAEAAAPpAAAAAgAAB9AAAAAJUG9vbEVycm9yAAAA", "AAAAAAAAAAAAAAAHdXBncmFkZQAAAAABAAAAAAAAAA1uZXdfd2FzbV9oYXNoAAAAAAAD7gAAACAAAAABAAAD6QAAAAIAAAfQAAAACVBvb2xFcnJvcgAAAA==", "AAAAAAAAANNNb3ZlcyBhIGZyb3plbiBub3RlIHRvIHRoZSBhY2NvdW50IG5hbWVkIGluIHRoZSBvcmRlciwgYWZ0ZXIgdGhlIGRlbGF5LgpOZWVkcyBhIGBub3RlX2V4aXRgIHByb29mLCBzbyBvbmx5IG5vdGVzIHdob3NlIHNlY3JldCB3YXMgaGFuZGVkIHRvIHRoZQpjb3VydCBjYW4gYmUgbW92ZWQ7IHRoZSBwb29sIGNhbm5vdCBmaW5kIGFueW9uZSdzIG5vdGVzIG9uIGl0cyBvd24uAAAAAAhjbGF3YmFjawAAAAcAAAAAAAAAB3BsYW5faWQAAAAABgAAAAAAAAAFZGVub20AAAAAAAALAAAAAAAAAAlub3RlX3Jvb3QAAAAAAAAMAAAAAAAAAAludWxsaWZpZXIAAAAAAAAMAAAAAAAAAAVwcm9vZgAAAAAAB9AAAAAFUHJvb2YAAAAAAAAAAAAAAnRvAAAAAAATAAAAAAAAAApvcmRlcl9oYXNoAAAAAAPuAAAAIAAAAAEAAAPpAAAAAgAAB9AAAAAJUG9vbEVycm9yAAAA", "AAAAAAAAAAAAAAAIaXNfc3BlbnQAAAABAAAAAAAAAAludWxsaWZpZXIAAAAAAAAMAAAAAQAAAAE=", "AAAAAAAAAIlQYXlzIG9uZSBub3RlIHRvIGByZWNpcGllbnRgLCBjaG9zZW4gYnkgdGhlIGhlaXIuIE5vIHNpZ25hdHVyZTogdGhlCnByb29mIGF1dGhvcml6ZXMgYW5kIGJpbmRzIHRoZSByZWNpcGllbnQsIHNvIGEgcmVsYXllciBjYW4gc3VibWl0IGl0LgAAAAAAAAh3aXRoZHJhdwAAAAYAAAAAAAAACXJlY2lwaWVudAAAAAAAABMAAAAAAAAABWRlbm9tAAAAAAAACwAAAAAAAAAJbm90ZV9yb290AAAAAAAADAAAAAAAAAANcmVsZWFzZWRfcm9vdAAAAAAAAAwAAAAAAAAACW51bGxpZmllcgAAAAAAAAwAAAAAAAAABXByb29mAAAAAAAH0AAAAAVQcm9vZgAAAAAAAAEAAAPpAAAAAgAAB9AAAAAJUG9vbEVycm9yAAAA", "AAAAAAAAAEVOb3RlcyBpbnNlcnRlZCwgbm90ZXMgc3BlbnQgYW5kIHRoZSBjdXJyZW50IHJvb3Qgb2Ygb25lIGRlbm9taW5hdGlvbi4AAAAAAAAJbm90ZV90cmVlAAAAAAAAAQAAAAAAAAAFZGVub20AAAAAAAALAAAAAQAAA+kAAAPtAAAAAwAAAAQAAAAEAAAADAAAB9AAAAAJUG9vbEVycm9yAAAA", "AAAAAAAAAAAAAAAKY29tcGxpYW5jZQAAAAAAAAAAAAEAAAPpAAAAEwAAB9AAAAAJUG9vbEVycm9yAAAA", "AAAAAAAAAHhGb3IgYW4gb3JkZXIgdGhhdCBuYW1lcyBhIG5vdGUuIFRoZSBudWxsaWZpZXIgaXMgY29tcHV0ZWQgb2ZmLWNoYWluCmZyb20gdGhlIG5vdGUncyBzZWNyZXQgKHRoZSBleGVjdXRvcidzIHNlYWxlZCBsaXN0KS4AAAALZnJlZXplX25vdGUAAAAAAgAAAAAAAAAJbnVsbGlmaWVyAAAAAAAADAAAAAAAAAAKb3JkZXJfaGFzaAAAAAAD7gAAACAAAAABAAAD6QAAAAIAAAfQAAAACVBvb2xFcnJvcgAAAA==", "AAAAAAAAAMZCbG9ja3MgZXZlcnkgcGF0aCBmb3IgdGhlIHBsYW4ncyBub3RlcyBleGNlcHQgYGNsYXdiYWNrYC4gSWYgdGhlIHBsYW4gaXMKYWxyZWFkeSBpbiB0aGUgcmVsZWFzZWQgdHJlZSwgaXRzIGxlYWYgZ29lcyBiYWNrIHRvIDAgYW5kIHRoZSBvbGQgcm9vdHMKYXJlIGZvcmdvdHRlbiwgc28gbm8gcHJvb2YgYnVpbHQgb24gdGhlbSBpcyBhY2NlcHRlZC4AAAAAAAtmcmVlemVfcGxhbgAAAAACAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAAAAAAACm9yZGVyX2hhc2gAAAAAA+4AAAAgAAAAAQAAA+kAAAACAAAH0AAAAAlQb29sRXJyb3IAAAA=", "AAAAAAAAAAAAAAALZnJvemVuX25vdGUAAAAAAQAAAAAAAAAJbnVsbGlmaWVyAAAAAAAADAAAAAEAAAPoAAAH0AAAAAZGcmVlemUAAA==", "AAAAAAAAAAAAAAALZnJvemVuX3BsYW4AAAAAAQAAAAAAAAAHcGxhbl9pZAAAAAAGAAAAAQAAA+gAAAfQAAAABkZyZWV6ZQAA", "AAAAAAAAAE5Db21taXRtZW50cyBmcm9tIGBmcm9tYCwgYXQgbW9zdCAxMDAsIGZvciB0aGUgb2ZmLWNoYWluIHRvb2wgdG8gcmVidWlsZCBwYXRocy4AAAAAAAtub3RlX2xlYXZlcwAAAAADAAAAAAAAAAVkZW5vbQAAAAAAAAsAAAAAAAAABGZyb20AAAAEAAAAAAAAAAVsaW1pdAAAAAAAAAQAAAABAAAD6gAAAAw=", "AAAAAAAAAIpgdW5pdGAgPSBiYXNlIHVuaXRzIHBlciB3aG9sZSB0b2tlbiAoMTBeZGVjaW1hbHMpOyB0aGUgZGVub21pbmF0aW9ucyBhcmUKMSwgMTAsIDEwMCwgMSwwMDAgYW5kIDEwLDAwMCB0b2tlbnMuIGBjbGF3YmFja19kZWxheWAgaW4gc2Vjb25kcy4AAAAAAA1fX2NvbnN0cnVjdG9yAAAAAAAACQAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAAAAAApjb21wbGlhbmNlAAAAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAACHJlZ2lzdHJ5AAAAEwAAAAAAAAAHdHJpZ2dlcgAAAAATAAAAAAAAAA1ub3RlX3ZlcmlmaWVyAAAAAAAAEwAAAAAAAAANZXhpdF92ZXJpZmllcgAAAAAAABMAAAAAAAAABHVuaXQAAAALAAAAAAAAAA5jbGF3YmFja19kZWxheQAAAAAABgAAAAA=", "AAAAAAAAAAAAAAANZGVub21pbmF0aW9ucwAAAAAAAAAAAAABAAAD6QAAA+oAAAALAAAH0AAAAAlQb29sRXJyb3IAAAA=", "AAAAAAAAAIhBbnlvbmUgY2FuIGNhbGwgaXQgb25jZSB0aGUgVHJpZ2dlciBoYXMgZXhlY3V0ZWQgdGhlIHBsYW4uIEFkZHMgdGhlIHBsYW4KdG8gdGhlIHJlbGVhc2VkIHRyZWU7IGhlaXJzIHByb3ZlIG1lbWJlcnNoaXAgd2l0aG91dCBuYW1pbmcgaXQuAAAADW1hcmtfcmVsZWFzZWQAAAAAAAABAAAAAAAAAAdwbGFuX2lkAAAAAAYAAAABAAAD6QAAAAQAAAfQAAAACVBvb2xFcnJvcgAAAA==", "AAAAAAAAAAAAAAANcmVsZWFzZWRfcm9vdAAAAAAAAAAAAAABAAAADA==", "AAAAAAAAAAAAAAANcmVsZWFzZWRfc2xvdAAAAAAAAAEAAAAAAAAAB3BsYW5faWQAAAAABgAAAAEAAAPoAAAH0AAAAAxSZWxlYXNlZFNsb3Q=", "AAAAAAAAAAAAAAANdW5mcmVlemVfbm90ZQAAAAAAAAIAAAAAAAAACW51bGxpZmllcgAAAAAAAAwAAAAAAAAACm9yZGVyX2hhc2gAAAAAA+4AAAAgAAAAAQAAA+kAAAACAAAH0AAAAAlQb29sRXJyb3IAAAA=", "AAAAAAAAAAAAAAANdW5mcmVlemVfcGxhbgAAAAAAAAIAAAAAAAAAB3BsYW5faWQAAAAABgAAAAAAAAAKb3JkZXJfaGFzaAAAAAAD7gAAACAAAAABAAAD6QAAAAIAAAfQAAAACVBvb2xFcnJvcgAAAA==", "AAAAAAAAAD9IYW5kcyB0aGUgcm9sZSB0byBhbm90aGVyIGFjY291bnQgKGZvciBleGFtcGxlIGEgbmV3IG11bHRpc2lnKS4AAAAADnNldF9jb21wbGlhbmNlAAAAAAABAAAAAAAAAA5uZXdfY29tcGxpYW5jZQAAAAAAEwAAAAEAAAPpAAAAAgAAB9AAAAAJUG9vbEVycm9yAAAA", "AAAAAAAAAEFMZWF2ZXMgb2YgdGhlIHJlbGVhc2VkIHRyZWUgaW4gc2xvdCBvcmRlcjsgMCBtYXJrcyBhIGZyb3plbiBzbG90LgAAAAAAAA9yZWxlYXNlZF9sZWF2ZXMAAAAAAAAAAAEAAAPqAAAADA==", "AAAAAQAAAAAAAAAAAAAABFBsYW4AAAACAAAAAAAAAAZjb25maWcAAAAAB9AAAAAKUGxhbkNvbmZpZwAAAAAAAAAAAAVvd25lcgAAAAAAABM=", "AAAAAQAAAEZTYW1lIGxheW91dCBhcyB0aGUgYFByb29mYCBvZiB0aGUgdmVyaWZpZXIgZ2VuZXJhdGVkIGJ5IGBjdGcgemsgaW5pdGAuAAAAAAAAAAAABVByb29mAAAAAAAAAwAAAAAAAAABYQAAAAAAA+4AAABgAAAAAAAAAAFiAAAAAAAD7gAAAMAAAAAAAAAAAWMAAAAAAAPuAAAAYA==", "AAAAAwAAAAAAAAAAAAAACVBsYW5TdGF0ZQAAAAAAAAQAAAAAAAAABkFjdGl2ZQAAAAAAAAAAAAAAAAAFR3JhY2UAAAAAAAABAAAAAAAAAAhFeGVjdXRlZAAAAAIAAAAAAAAAB1Jldm9rZWQAAAAAAw==", "AAAAAQAAACpQYXJhbWV0ZXJzIG9mIGEgcGxhbiwgY2hvc2VuIGJ5IHRoZSBvd25lci4AAAAAAAAAAAAKUGxhbkNvbmZpZwAAAAAACAAAADRWYXVsdCBhc3NldCAoU0FDIGFkZHJlc3MpLiBJbW11dGFibGUgYWZ0ZXIgY3JlYXRpb24uAAAABWFzc2V0AAAAAAAAEwAAADpUaW1lIGd1YXJkaWFucyBoYXZlIHRvIGNvbnRlc3QgYW4gYXBwcm92ZWQgZXN0YXRlIGFjY291bnQuAAAAAAAOY2hhbGxlbmdlX3NlY3MAAAAAAAYAAABIVGltZSBoZWlycyBoYXZlIHRvIGNsYWltIGJlZm9yZSB0aGUgcmVzdCBjYW4gZ28gdG8gdGhlIGVzdGF0ZSAoYEhlaXJzYCkuAAAAEWNsYWltX3dpbmRvd19zZWNzAAAAAAAABgAAAAAAAAALZGVzdGluYXRpb24AAAAH0AAAAAtEZXN0aW5hdGlvbgAAAABETGVuZ3RoIG9mIHRoZSBncmFjZSBwZXJpb2QsIGR1cmluZyB3aGljaCB0aGUgb3duZXIgY2FuIHN0aWxsIGNhbmNlbC4AAAAKZ3JhY2Vfc2VjcwAAAAAABgAAAD9XaG8gY29uZmlybXMgdGhlIGRlYXRoICgxIHRvIDEwLCBubyBkdXBsaWNhdGVzLCBub3QgdGhlIG93bmVyKS4AAAAACWd1YXJkaWFucwAAAAAAA+oAAAATAAAAPlRpbWUgd2l0aG91dCBhIGNoZWNrLWluIGJlZm9yZSB0aGUgZ3JhY2UgcGVyaW9kIGNhbiBiZSBvcGVuZWQuAAAAAAAPaW5hY3Rpdml0eV9zZWNzAAAAAAYAAAAnUmVxdWlyZWQgY29uZmlybWF0aW9ucyAoMS4uPWd1YXJkaWFucykuAAAAAAl0aHJlc2hvbGQAAAAAAAAE", "AAAAAQAAAAAAAAAAAAAAClBsYW5TdGF0dXMAAAAAAAQAAAAAAAAADWNvbmZpcm1hdGlvbnMAAAAAAAPqAAAAEwAAAAAAAAANZ3JhY2Vfc3RhcnRlZAAAAAAAAAYAAAAAAAAADWxhc3RfY2hlY2tfaW4AAAAAAAAGAAAAAAAAAAVzdGF0ZQAAAAAAB9AAAAAJUGxhblN0YXRlAAAA", "AAAAAgAAAC1XaGVyZSB0aGUgZnVuZHMgZ28gb25jZSB0aGUgcGxhbiBpcyBleGVjdXRlZC4AAAAAAAAAAAAAC0Rlc3RpbmF0aW9uAAAAAAMAAAABAAAAQ0EgZml4ZWQgYWNjb3VudCwgZS5nLiBhIHJldm9jYWJsZSBsaXZpbmcgdHJ1c3QgdGhhdCBhbHJlYWR5IGV4aXN0cy4AAAAABVRydXN0AAAAAAAAAQAAABMAAAAAAAAAgVRoZSBlc3RhdGUgYWNjb3VudCwgZGVzaWduYXRlZCBieSB0aGUgZ3VhcmRpYW5zIGFmdGVyIGV4ZWN1dGlvbjogdGhlCmV4ZWN1dG9yIG9yIGFkbWluaXN0cmF0b3IgaXMgb25seSBhcHBvaW50ZWQgYWZ0ZXIgdGhlIGRlYXRoLgAAAAAAAApEZXNpZ25hdGVkAAAAAAABAAAAjk9uZSBzaGFyZSBwZXIgaGVpciwgY2xhaW1lZCB3aXRoIGEgWksgcHJvb2YgYWdhaW5zdCB0aGlzIHRyZWUgcm9vdC4KV2hhdCBpcyBsZWZ0IGFmdGVyIHRoZSBjbGFpbSB3aW5kb3cgZ29lcyB0byB0aGUgZGVzaWduYXRlZCBlc3RhdGUgYWNjb3VudC4AAAAAAAVIZWlycwAAAAAAAAEAAAAM"]),
      options
    );
  }

   static deploy<T = Client>(args: { admin: string | Address; compliance: string | Address; token: string | Address; registry: string | Address; trigger: string | Address; note_verifier: string | Address; exit_verifier: string | Address; unit: bigint; clawback_delay: bigint }, options: MethodOptions & Omit<ContractClientOptions, 'contractId'> & { salt?: Uint8Array; address?: string; } & ({ wasmHash: Uint8Array | string; format?: "hex" | "base64"; externalRef?: never; } | { externalRef: ExternalExecutableRef; wasmHash?: never; format?: never; })): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy(args, options);
  }
  public readonly fromJson = {
    bump : this.txFromJson<Result<null, PoolError>>,  exit : this.txFromJson<Result<string, PoolError>>,  admin : this.txFromJson<Result<string, PoolError>>,  links : this.txFromJson<Result<Links, PoolError>>,  pause : this.txFromJson<Result<null, PoolError>>,  paused : this.txFromJson<boolean>,  deposit : this.txFromJson<Result<bigint, PoolError>>,  unpause : this.txFromJson<Result<null, PoolError>>,  upgrade : this.txFromJson<Result<null, PoolError>>,  clawback : this.txFromJson<Result<null, PoolError>>,  is_spent : this.txFromJson<boolean>,  withdraw : this.txFromJson<Result<null, PoolError>>,  note_tree : this.txFromJson<Result<[number, number, bigint], PoolError>>,  compliance : this.txFromJson<Result<string, PoolError>>,  freeze_note : this.txFromJson<Result<null, PoolError>>,  freeze_plan : this.txFromJson<Result<null, PoolError>>,  frozen_note : this.txFromJson<Freeze | null>,  frozen_plan : this.txFromJson<Freeze | null>,  note_leaves : this.txFromJson<Array<bigint>>,  denominations : this.txFromJson<Result<Array<bigint>, PoolError>>,  mark_released : this.txFromJson<Result<number, PoolError>>,  released_root : this.txFromJson<bigint>,  released_slot : this.txFromJson<ReleasedSlot | null>,  unfreeze_note : this.txFromJson<Result<null, PoolError>>,  unfreeze_plan : this.txFromJson<Result<null, PoolError>>,  set_compliance : this.txFromJson<Result<null, PoolError>>,  released_leaves : this.txFromJson<Array<bigint>>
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
   * Build a topics filter row for the "Clawback" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  clawbackEventFilter(topicValues?: { plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("Clawback", topicValues);
  }
  /**
   * Build a topics filter row for the "CourtOrder" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  courtOrderEventFilter(topicValues?: { action?: string }): string[] {
    return this.spec.eventTopicFilter("CourtOrder", topicValues);
  }
  /**
   * Build a topics filter row for the "NoteExited" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  noteExitedEventFilter(topicValues?: { plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("NoteExited", topicValues);
  }
  /**
   * Build a topics filter row for the "PlanReleased" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  planReleasedEventFilter(topicValues?: { plan_id?: bigint }): string[] {
    return this.spec.eventTopicFilter("PlanReleased", topicValues);
  }
  /**
   * Build a topics filter row for the "NoteWithdrawn" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  noteWithdrawnEventFilter(topicValues?: { denom?: bigint }): string[] {
    return this.spec.eventTopicFilter("NoteWithdrawn", topicValues);
  }
  /**
   * Build a topics filter row for the "NotesDeposited" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  notesDepositedEventFilter(topicValues?: { denom?: bigint }): string[] {
    return this.spec.eventTopicFilter("NotesDeposited", topicValues);
  }
}