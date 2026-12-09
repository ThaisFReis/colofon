# Heir proof generator

The **offline option**. The app builds the heir's proof in the browser from the kit, with no terminal. Use this tool
instead if you prefer the secret never to touch a web page, or if your kit is sealed to your own key.
It turns the kit into `proof.json` and `public.json`, which the heir screen takes under "advanced".
Everything runs on your computer. **Testnet only:** the circuit keys come from a single-party
development ceremony, so they must not protect real money.

You need [Node.js](https://nodejs.org/) 22 or newer and this repository (`git clone`, or the
"Download ZIP" button on GitHub).

```sh
cd tools/prove
npm ci
node prove.mjs /path/to/your-kit.txt --out ~/my-proof
```

If your kit is sealed to your key, add `--key /path/to/your-key.pem`.

Then open the app, go to the heir screen, choose the plan number and load `proof.json` and
`public.json` together. The proof pays only the account written in your kit.

Keep the kit private: it holds your secret. Never upload it to the app, send it by message or paste
it into a website.

## Circuit files

| File | What it is |
| --- | --- |
| `circuit/heir_membership.wasm` | witness generator compiled from `circuits/heir_membership/main.circom` |
| `circuit/heir_membership.zkey` | Groth16 proving key, BLS12-381 (development ceremony) |
| `circuit/verification_key.json` | matches the key embedded in the testnet verifier contract |

The circuit includes Poseidon code under its own license, see
`circuits/heir_membership/LICENSE-poseidon255`. `snarkjs` (GPL-3.0) is installed from npm and is not
redistributed here.
