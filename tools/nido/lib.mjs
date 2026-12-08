// Headless helpers to drive Colofon from a Nido passkey smart account on testnet.
//
// Nido (https://github.com/nidohq/nido, Apache-2.0) deploys a Perch smart account whose
// owner is a P-256 passkey. This file ports the few pieces of Nido's passkey-sdk we need
// (setup-key binding, auth-payload injection, doc application) so a script can sign with a
// *software* P-256 key shaped like a WebAuthn assertion. The on-chain verifier accepts that
// exactly as it accepts a real authenticator, which is how Nido tests its own accounts.
// For tests and demos only: a real user signs with Face ID, Touch ID or a security key.
import {
  Address, Contract, Keypair, Networks, Operation, StrKey, TransactionBuilder, buildAuthorizationEntryPreimage,
  hash, nativeToScVal, rpc, scValToNative, xdr,
} from "@stellar/stellar-sdk";
import { authPayloadXdr, canonicalJson, docHash, requestToPolicyDoc, signingDigest } from "@stellar-registry/perch";
import { p256 } from "@noble/curves/nist.js";
import { createHash } from "node:crypto";

export const RPC_URL = "https://soroban-testnet.stellar.org";
export const FRIENDBOT = "https://friendbot.stellar.org";
export const NETWORK = Networks.TESTNET;
/** Nido's testnet deployment (nidohq/nido DEPLOYED.md); re-check before relying on it. */
export const NIDO = {
  factory: "CCBKEFAW7MB7G7IRKZD4MM3HTRLXLFJO547VP76RCFCYX6BYJCSYJ3SZ",
  verifier: "CB5OHHMFCANLWLHXROFNUA2EBOBR6VCBIIT7YNQD6DM4TFVGBGEFFHTS",
  verifierName: "perch-webauthn-verifier@0.1.3",
};
const BIND_DOMAIN = "nido/bind/v1";
export const server = new rpc.Server(RPC_URL);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- keys ---------------------------------------------------------------------------------
/** A software P-256 key, the shape of a passkey: `pub` is SEC1 uncompressed (65 bytes). */
export function newP256() {
  const d = p256.utils.randomSecretKey();
  return { d, pub: Buffer.from(p256.getPublicKey(d, false)) };
}

/** A WebAuthn-shaped assertion over `payload32` that the on-chain verifier accepts (port of Nido's syntheticAssertion). */
function assertion(d, payload32) {
  const challenge = Buffer.from(payload32).toString("base64url");
  const clientData = Buffer.from(`{"type":"webauthn.get","challenge":"${challenge}","origin":"https://example.com","crossOrigin":false}`);
  const authData = Buffer.alloc(37); authData[32] = 0x1d; // UP|UV|BE|BS; the verifier skips the rpIdHash check
  const digest = createHash("sha256").update(Buffer.concat([authData, createHash("sha256").update(clientData).digest()])).digest();
  const signature = p256.sign(digest, d, { prehash: false, lowS: true });
  return { authData, clientData, signature: Buffer.from(signature) };
}

// ---- account ------------------------------------------------------------------------------
/** The raw submit path: simulate in enforce mode, assemble, sign as the fee payer, send, poll. */
async function send(tx, feePayer) {
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`simulation: ${sim.error}`);
  const built = rpc.assembleTransaction(tx, sim).build();
  built.sign(feePayer);
  const sent = await server.sendTransaction(built);
  if (sent.status === "ERROR") throw new Error(`send: ${sent.errorResult?.toXDR("base64")}`);
  const done = await server.pollTransaction(sent.hash, { attempts: 60 });
  if (done.status !== "SUCCESS") throw new Error(`tx ${done.status}: ${sent.hash}`);
  return { hash: sent.hash, ret: done.returnValue ? scValToNative(done.returnValue) : undefined };
}

export async function fund(kp) {
  const r = await fetch(`${FRIENDBOT}?addr=${kp.publicKey()}`);
  if (!r.ok) throw new Error(`friendbot ${r.status}`);
}

/** A call signed by a plain G key (fee payer and authorizer). */
export async function callAs(kp, contract, fn, args = []) {
  const tx = new TransactionBuilder(await server.getAccount(kp.publicKey()), { fee: "10000000", networkPassphrase: NETWORK })
    .addOperation(new Contract(contract).call(fn, ...args)).setTimeout(120).build();
  return send(tx, kp);
}

/** Deploys a Nido account whose admin passkey is `key.pub`, paid by `payer` (a funded G account). */
export async function createNidoAccount(payer, key) {
  const secret = crypto.getRandomValues(new Uint8Array(32));
  const setup = Keypair.fromRawEd25519Seed(Buffer.from(secret));
  const digest = hash(Buffer.concat([Buffer.from(BIND_DOMAIN), hash(Buffer.from(NETWORK)), StrKey.decodeContract(NIDO.factory), key.pub]));
  const sig = setup.sign(Buffer.from(digest));
  const r = await callAs(payer, NIDO.factory, "create_account", [
    xdr.ScVal.scvBytes(Buffer.from(setup.rawPublicKey())), xdr.ScVal.scvBytes(key.pub), xdr.ScVal.scvBytes(sig),
  ]);
  return new NidoAccount(r.ret, payer, key);
}

export class NidoAccount {
  /** @param address the C address; @param payer the G key that pays fees; @param admin the admin passkey ({d, pub}) */
  constructor(address, payer, admin) { this.address = address; this.payer = payer; this.admin = admin; }

  async #view(fn) {
    const tx = new TransactionBuilder(await server.getAccount(this.payer.publicKey()), { fee: "1000000", networkPassphrase: NETWORK })
      .addOperation(new Contract(this.address).call(fn)).setTimeout(60).build();
    const sim = await server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) throw new Error(`${fn}: ${sim.error}`);
    return scValToNative(sim.result.retval);
  }
  /** Installed rules with their ids and scopes, and the configuration revision. Rule ids are NOT contiguous after a re-apply: always read them. */
  async rules() {
    const c = await this.#view("configuration");
    return { revision: BigInt(c.revision), rules: c.rules.map((r) => ({ id: r.id, name: r.name, scope: r.context_type[0] === "CallContract" ? r.context_type[1] : null })) };
  }
  async ruleId(name) {
    const r = (await this.rules()).rules.find((x) => x.name === name);
    if (!r) throw new Error(`no rule named ${name}`);
    return r.id;
  }

  /**
   * Signs `op` (an invokeHostFunction operation whose auth entry is this account's) with `key`,
   * naming one rule id per authorization context, then submits it. The fee payer never authorizes anything.
   */
  async signAndSend(op, ruleIds, key = this.admin) {
    const unsigned = new xdr.Operation({
      sourceAccount: op.sourceAccount,
      body: xdr.OperationBody.invokeHostFunction(new xdr.InvokeHostFunctionOp({
        hostFunction: xdr.expectUnionVariant(op.body, "invokeHostFunction").invokeHostFunctionOp.hostFunction, auth: [],
      })),
    });
    const simTx = new TransactionBuilder(await server.getAccount(this.payer.publicKey()), { fee: "10000000", networkPassphrase: NETWORK })
      .addOperation(unsigned).setTimeout(0).build();
    // `false`: classic address credentials, which the account's __check_auth expects.
    const sim = await server.simulateTransaction(simTx, undefined, undefined, false);
    if (rpc.Api.isSimulationError(sim)) throw new Error(`recording simulation: ${sim.error}`);
    const entry = sim.result.auth[0];
    const expiry = sim.latestLedger + 1000;
    const payload = hash(buildAuthorizationEntryPreimage(entry, expiry, NETWORK).toXDR());
    const scheme = (await this.#view("capabilities")).auth_digest;
    if (scheme !== "addr_oz_v1") throw new Error(`unsupported auth digest scheme ${scheme}`);
    const a = assertion(key.d, signingDigest(this.address, payload, ruleIds));
    const sigData = xdr.ScVal.scvMap([
      ["authenticator_data", a.authData], ["client_data", a.clientData], ["signature", a.signature],
    ].map(([k, v]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: xdr.ScVal.scvBytes(v) }))).toXDR();
    const payloadScVal = xdr.ScVal.fromXDR(Buffer.from(authPayloadXdr({
      contextRuleIds: [...ruleIds],
      signers: [{ signer: { kind: "external", verifier: NIDO.verifier, key: key.pub }, signature: sigData }],
    })));
    const assembled = rpc.assembleTransaction(simTx, sim).build();
    return send(withSignature(assembled, expiry, payloadScVal), this.payer);
  }

  /** account.execute(target, fn, args): how the admin passkey calls any other contract. */
  execute(target, fn, args, ruleIds = [0]) {
    const op = Operation.invokeContractFunction({
      contract: this.address, function: "execute",
      args: [Address.fromString(target).toScVal(), nativeToScVal(fn, { type: "symbol" }), xdr.ScVal.scvVec(args)],
    });
    return this.signAndSend(op, ruleIds);
  }
  /** A direct call to `contract.fn` authorized by a scoped rule (a session key), not through `execute`. */
  invokeScoped(contract, fn, args, ruleIds, key) {
    return this.signAndSend(Operation.invokeContractFunction({ contract, function: fn, args }), ruleIds, key);
  }

  /**
   * Replaces the account's rules with a policy document. `permissions` follow perch's request shape
   * (name, on: 'self-admin' | {contract}, by: [signerId], functions, until, cap). Always keep the admin rule.
   */
  async applyDoc({ signers, permissions }) {
    const doc = requestToPolicyDoc({
      network: NETWORK,
      signers: signers.map((s) => ({ id: s.id, verifier: NIDO.verifier, "verifier-name": NIDO.verifierName, key: s.pub.toString("hex") })),
      permissions,
    });
    const { revision } = await this.rules();
    const op = Operation.invokeContractFunction({
      contract: this.address, function: "apply_doc",
      args: [
        xdr.ScVal.scvBytes(Buffer.from(canonicalJson(doc), "utf8")),
        nativeToScVal(0, { type: "u32" }),
        nativeToScVal(revision, { type: "u64" }),
      ],
    });
    const r = await this.signAndSend(op, [0]);
    return { ...r, docHash: docHash(doc) };
  }
}

/** `tx` with its first auth entry's signature and expiration set (stellar-sdk 17 transactions are immutable). */
export function withSignature(tx, expiry, signature) {
  const envelope = xdr.expectUnionVariant(tx.toEnvelope(), "envelopeTypeTx").v1;
  const body = envelope.tx;
  const [first, ...rest] = body.operations;
  const inv = xdr.expectUnionVariant(first.body, "invokeHostFunction").invokeHostFunctionOp;
  const orig = inv.auth[0];
  const c = orig.credentials;
  const signed = (x) => new xdr.SorobanAddressCredentials({ address: x.address, nonce: x.nonce, signatureExpirationLedger: expiry, signature });
  const credentials = c.type === "sorobanCredentialsAddressV2"
    ? xdr.SorobanCredentials.sorobanCredentialsAddressV2(signed(c.addressV2))
    : xdr.SorobanCredentials.sorobanCredentialsAddress(signed(c.address));
  const entry = new xdr.SorobanAuthorizationEntry({ credentials, rootInvocation: orig.rootInvocation });
  const op = new xdr.Operation({
    sourceAccount: first.sourceAccount,
    body: xdr.OperationBody.invokeHostFunction(new xdr.InvokeHostFunctionOp({ hostFunction: inv.hostFunction, auth: [entry, ...inv.auth.slice(1)] })),
  });
  const rebuilt = new xdr.Transaction({ sourceAccount: body.sourceAccount, fee: body.fee, seqNum: body.seqNum, cond: body.cond, memo: body.memo, operations: [op, ...rest], ext: body.ext });
  return new (tx.constructor)(xdr.TransactionEnvelope.envelopeTypeTx(new xdr.TransactionV1Envelope({ tx: rebuilt, signatures: envelope.signatures })), tx.networkPassphrase);
}

export const addr = (s) => Address.fromString(s).toScVal();
export const u64 = (n) => nativeToScVal(BigInt(n), { type: "u64" });
export const i128 = (n) => nativeToScVal(BigInt(n), { type: "i128" });
