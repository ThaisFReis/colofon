// Creates a Nido passkey-shaped smart account on testnet and prints its C address (nothing else on stdout).
// The admin key is a software P-256 key, as in e2e.mjs; the fee payer is a throwaway account funded by Friendbot.
// usage: node make-account.mjs
import { Keypair } from "@stellar/stellar-sdk";
import { createNidoAccount, fund, newP256 } from "./lib.mjs";
const payer = Keypair.random();
await fund(payer);
const acct = await createNidoAccount(payer, newP256());
console.log(acct.address);
