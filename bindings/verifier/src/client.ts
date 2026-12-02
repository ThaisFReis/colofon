import {Groth16Error, VerificationKey, Proof} from './types.js';
import {Result, Spec, AssembledTransaction, Client as ContractClient, ClientOptions as ContractClientOptions, MethodOptions, ExternalExecutableRef} from '@stellar/stellar-sdk/contract';
import {Address} from '@stellar/stellar-sdk';

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- intentional: Client is both the typed interface and the ContractClient subclass that dispatches its methods via Proxy.
export interface Client {
  /**
   * Returns the account allowed to call `upgrade`.
   */
  admin(options?: MethodOptions): Promise<AssembledTransaction<Result<string, Groth16Error>>>;
  /**
   * Replaces the contract WASM in place, keeping the contract ID. Only the
   * admin may call it; `ctg upgrade verifier` invokes it after
   * `ctg zk build --embed-vk` changes the embedded verification key.
   */
  upgrade(args: { new_wasm_hash: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Groth16Error>>>;
  verify_proof(args: { vk: VerificationKey; proof: Proof; pub_signals: Array<bigint> }, options?: MethodOptions): Promise<AssembledTransaction<Result<boolean, Groth16Error>>>;
  /**
   * Verifies with the verification key baked into the contract by
   * `ctg zk build --embed-vk`, which overwrites `src/vk.rs`.
   *
   * Prefer this once a circuit is frozen: it removes the VK argument from
   * every transaction and makes the deployed contract self-contained. Use
   * `verify_proof` instead while a circuit is still changing.
   */
  verify_proof_embedded(args: { proof: Proof; pub_signals: Array<bigint> }, options?: MethodOptions): Promise<AssembledTransaction<Result<boolean, Groth16Error>>>;
}

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- intentional: Client is both the typed interface and the ContractClient subclass that dispatches its methods via Proxy.
export class Client extends ContractClient {
  constructor(public readonly options: ContractClientOptions) {
    super(
      new Spec(["AAAAAQAAAAAAAAAAAAAABVByb29mAAAAAAAAAwAAAAAAAAABYQAAAAAAA+4AAABgAAAAAAAAAAFiAAAAAAAD7gAAAMAAAAAAAAAAAWMAAAAAAAPuAAAAYA==", "AAAABAAAAAAAAAAAAAAADEdyb3RoMTZFcnJvcgAAAAIAAAAAAAAAFU1hbGZvcm1lZFZlcmlmeWluZ0tleQAAAAAAAAAAAAAAAAAAC0FkbWluTm90U2V0AAAAAAE=", "AAAAAQAAAAAAAAAAAAAAD1ZlcmlmaWNhdGlvbktleQAAAAAFAAAAAAAAAAVhbHBoYQAAAAAAA+4AAABgAAAAAAAAAARiZXRhAAAD7gAAAMAAAAAAAAAABWRlbHRhAAAAAAAD7gAAAMAAAAAAAAAABWdhbW1hAAAAAAAD7gAAAMAAAAAAAAAAAmljAAAAAAPqAAAD7gAAAGA=", "AAAAAAAAAC5SZXR1cm5zIHRoZSBhY2NvdW50IGFsbG93ZWQgdG8gY2FsbCBgdXBncmFkZWAuAAAAAAAFYWRtaW4AAAAAAAAAAAAAAQAAA+kAAAATAAAH0AAAAAxHcm90aDE2RXJyb3I=", "AAAAAAAAAMJSZXBsYWNlcyB0aGUgY29udHJhY3QgV0FTTSBpbiBwbGFjZSwga2VlcGluZyB0aGUgY29udHJhY3QgSUQuIE9ubHkgdGhlCmFkbWluIG1heSBjYWxsIGl0OyBgY3RnIHVwZ3JhZGUgdmVyaWZpZXJgIGludm9rZXMgaXQgYWZ0ZXIKYGN0ZyB6ayBidWlsZCAtLWVtYmVkLXZrYCBjaGFuZ2VzIHRoZSBlbWJlZGRlZCB2ZXJpZmljYXRpb24ga2V5LgAAAAAAB3VwZ3JhZGUAAAAAAQAAAAAAAAANbmV3X3dhc21faGFzaAAAAAAAA+4AAAAgAAAAAQAAA+kAAAACAAAH0AAAAAxHcm90aDE2RXJyb3I=", "AAAAAAAAAAAAAAAMdmVyaWZ5X3Byb29mAAAAAwAAAAAAAAACdmsAAAAAB9AAAAAPVmVyaWZpY2F0aW9uS2V5AAAAAAAAAAAFcHJvb2YAAAAAAAfQAAAABVByb29mAAAAAAAAAAAAAAtwdWJfc2lnbmFscwAAAAPqAAAADAAAAAEAAAPpAAAAAQAAB9AAAAAMR3JvdGgxNkVycm9y", "AAAAAAAAAIpTdG9yZXMgdGhlIGFjY291bnQgYWxsb3dlZCB0byBjYWxsIGB1cGdyYWRlYC4gQ2FhdGluZ2EgcGFzc2VzIHRoZQpkZXBsb3lpbmcgaWRlbnRpdHkgdGhyb3VnaCBgZGVwbG95QXJnczogeyBhZG1pbjogIiR7c291cmNlLmFkZHJlc3N9IiB9YC4AAAAAAA1fX2NvbnN0cnVjdG9yAAAAAAAAAQAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAA==", "AAAAAAAAAT1WZXJpZmllcyB3aXRoIHRoZSB2ZXJpZmljYXRpb24ga2V5IGJha2VkIGludG8gdGhlIGNvbnRyYWN0IGJ5CmBjdGcgemsgYnVpbGQgLS1lbWJlZC12a2AsIHdoaWNoIG92ZXJ3cml0ZXMgYHNyYy92ay5yc2AuCgpQcmVmZXIgdGhpcyBvbmNlIGEgY2lyY3VpdCBpcyBmcm96ZW46IGl0IHJlbW92ZXMgdGhlIFZLIGFyZ3VtZW50IGZyb20KZXZlcnkgdHJhbnNhY3Rpb24gYW5kIG1ha2VzIHRoZSBkZXBsb3llZCBjb250cmFjdCBzZWxmLWNvbnRhaW5lZC4gVXNlCmB2ZXJpZnlfcHJvb2ZgIGluc3RlYWQgd2hpbGUgYSBjaXJjdWl0IGlzIHN0aWxsIGNoYW5naW5nLgAAAAAAABV2ZXJpZnlfcHJvb2ZfZW1iZWRkZWQAAAAAAAACAAAAAAAAAAVwcm9vZgAAAAAAB9AAAAAFUHJvb2YAAAAAAAAAAAAAC3B1Yl9zaWduYWxzAAAAA+oAAAAMAAAAAQAAA+kAAAABAAAH0AAAAAxHcm90aDE2RXJyb3I="]),
      options
    );
  }

   static deploy<T = Client>(args: { admin: string | Address }, options: MethodOptions & Omit<ContractClientOptions, 'contractId'> & { salt?: Uint8Array; address?: string; } & ({ wasmHash: Uint8Array | string; format?: "hex" | "base64"; externalRef?: never; } | { externalRef: ExternalExecutableRef; wasmHash?: never; format?: never; })): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy(args, options);
  }
  public readonly fromJson = {
    admin : this.txFromJson<Result<string, Groth16Error>>,  upgrade : this.txFromJson<Result<null, Groth16Error>>,  verify_proof : this.txFromJson<Result<boolean, Groth16Error>>,  verify_proof_embedded : this.txFromJson<Result<boolean, Groth16Error>>
  };

  /** @deprecated Use fromJson instead. */
  public readonly fromJSON = this.fromJson;

}