// Estate off-ramp on testnet: withdraws from an account through an anchor
// (SEP-1 discovery, SEP-10 authentication, SEP-24 interactive withdrawal).
//
// The form is filled in the browser, with test data: this script prints its URL,
// waits, sends the payment the anchor asks for and follows it to completion.
//
// usage: SOURCE_SECRET=S... node tools/anchor-withdraw.mjs [--amount 5] [--asset native|CODE:ISSUER]
//          [--max <amount>]  the most it may pay, if the form was filled with another amount (default: --amount)
//          [--id <withdrawal>]  resume a withdrawal whose form was already sent
// Testnet only.
import { Asset, BASE_FEE, Horizon, Keypair, Memo, Networks, Operation, TransactionBuilder, WebAuth } from "@stellar/stellar-sdk";

const HOME = process.env.ANCHOR_DOMAIN ?? "testanchor.stellar.org";
const args = Object.fromEntries(process.argv.slice(2).reduce((acc, v, i, all) => (i % 2 ? acc : [...acc, [v.replace(/^--/, ""), all[i + 1]]]), []));
const amount = args.amount ?? "5";
const max = args.max ?? amount;
const [code, issuer] = (args.asset ?? "native").split(":");
const asset = code === "native" ? Asset.native() : new Asset(code, issuer);
if (!process.env.SOURCE_SECRET) throw new Error("set SOURCE_SECRET to the testnet account that withdraws");
const kp = Keypair.fromSecret(process.env.SOURCE_SECRET);
const horizon = new Horizon.Server("https://horizon-testnet.stellar.org");

async function json(url, options) {
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000), ...options });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${new URL(url).pathname}: ${res.status} ${body.error ?? ""}`);
  return body;
}

const toml = await (await fetch(`https://${HOME}/.well-known/stellar.toml`, { signal: AbortSignal.timeout(30_000) })).text();
const field = (name) => {
  const m = toml.match(new RegExp(`^${name}\\s*=\\s*"([^"]+)"`, "m"));
  if (!m) throw new Error(`stellar.toml has no ${name}`);
  return m[1];
};
const authUrl = field("WEB_AUTH_ENDPOINT");
const sep24 = field("TRANSFER_SERVER_SEP0024");
const signingKey = field("SIGNING_KEY");
if (field("NETWORK_PASSPHRASE") !== Networks.TESTNET) throw new Error("this script is for testnet anchors only");

// SEP-10: never sign a challenge without checking that it is one. readChallengeTx
// requires sequence 0, only manageData operations and the anchor's signature.
const challenge = await json(`${authUrl}?account=${kp.publicKey()}&home_domain=${HOME}`);
const { tx, clientAccountID } = WebAuth.readChallengeTx(challenge.transaction, signingKey, Networks.TESTNET, HOME, new URL(authUrl).host);
if (clientAccountID !== kp.publicKey()) throw new Error("the challenge is for another account");
tx.sign(kp);
const { token } = await json(authUrl, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ transaction: tx.toEnvelope().toXDR("base64") }),
});
const auth = { authorization: `Bearer ${token}` };
console.log(`authenticated with ${HOME} (SEP-10) as ${kp.publicKey()}`);

let started = { id: args.id };
if (!args.id) {
  started = await json(`${sep24}/transactions/withdraw/interactive`, {
    method: "POST",
    headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ asset_code: code, ...(issuer ? { asset_issuer: issuer } : {}), account: kp.publicKey(), amount }),
  });
  console.log(`withdrawal ${started.id} opened (SEP-24). Fill the form in a browser:\n${started.url}\n`);
}

const deadline = Date.now() + Number(process.env.TIMEOUT_SECS ?? 600) * 1000;
let paid;
let last;
while (Date.now() < deadline) {
  const { transaction: t } = await json(`${sep24}/transaction?id=${started.id}`, { headers: auth });
  if (t.status !== last) console.log(`status: ${(last = t.status)}`);
  if (t.status === "completed") {
    console.log(JSON.stringify({ id: t.id, amount_in: t.amount_in, amount_out: t.amount_out, payment: paid, anchor_tx: t.stellar_transaction_id }));
    process.exit(0);
  }
  if (["error", "expired", "refunded"].includes(t.status)) throw new Error(`the anchor ended with ${t.status}: ${t.message ?? ""}`);
  if (t.status === "pending_user_transfer_start" && !paid && t.withdraw_anchor_account) {
    if (!(Number(t.amount_in ?? amount) <= Number(max))) {
      throw new Error(`the anchor asks for ${t.amount_in}, more than ${max}; to pay it: --id ${started.id} --max ${t.amount_in}`);
    }
    const memo = t.withdraw_memo_type === "text" ? Memo.text(t.withdraw_memo)
      : t.withdraw_memo_type === "id" ? Memo.id(t.withdraw_memo)
      : t.withdraw_memo_type === "hash" ? Memo.hash(Buffer.from(t.withdraw_memo, "base64").toString("hex"))
      : Memo.none();
    const payment = new TransactionBuilder(await horizon.loadAccount(kp.publicKey()), { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
      .addOperation(Operation.payment({ destination: t.withdraw_anchor_account, asset, amount: String(t.amount_in ?? amount) }))
      .addMemo(memo)
      .setTimeout(60)
      .build();
    payment.sign(kp);
    paid = (await horizon.submitTransaction(payment)).hash;
    console.log(`payment sent to the anchor: ${paid}`);
  }
  await new Promise((r) => setTimeout(r, 4000));
}
console.log("timed out waiting; run again to open a new withdrawal");
process.exit(1);
