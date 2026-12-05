# Owner tools · phase 3

Implements T7 (deposit/withdraw), T8 (edit), and T9 (close) from the Colofon wireframes. Entry points are in the owner's dashboard; direct routes are `#tela=cofre&plano=<id>`, `#tela=editar&plano=<id>` and `#tela=encerrar&plano=<id>`. All new copy is available in Portuguese and English. The landing is unchanged.

## Behavior

- T7 shows the vault balance, owner account, asset issuer, and wallet balance. Withdrawals use the contract's fixed owner destination, with no editable recipient. The amount must be positive and within the vault balance, using exact integer arithmetic and the selected language's decimal separator. Withdrawals are enabled in Active and Revoked; the UI blocks them during Grace until the owner checks in. The Vault contract itself only checks that release has not happened, so this grace restriction is an interface rule from the wireframes. Deposits are available in Active and Grace, and blocked after revocation or execution.
- T8 is available only to the owner while Active. It edits guardians, quorum, periods, and the estate/trust destination. The asset is immutable. Periods are loaded in whole days, hours, minutes, or seconds without rounding short testnet plans, and serialized as exact `u64` values. A review precedes signing and shows the new check-in deadline, calculated from the last check-in, since editing does not perform a check-in.
- Existing private plans stay private. Their root and claim window are preserved unless changed explicitly. A replacement public root must be canonical and nonzero. The owner must acknowledge generating and delivering the new kits and executor package before signing. Tree generation and material delivery remain external to this editor, as in the current CLI-based private-plan flow; the screen does not generate kits or collect secrets. Conversion between private mode and estate/trust mode is not exposed here.
- T9 requires typing `ENCERRAR` (Portuguese) or `CLOSE` (English). Closing is permanent; it only calls `trigger.revoke`. It never submits a withdrawal automatically. Once revoked, the owner can open T7 to withdraw the unreleased balance.
- Before owner operations, the app rereads the plan and checks the current state and ownership. An edit also compares the current configuration with the one originally reviewed, refusing stale changes. The contract remains authoritative at simulation and execution.
- The existing transaction journal covers `withdraw`, `update_plan`, and `revoke`. Receipt recovery uses Vault for withdrawals, Registry for edits, and Trigger for closure, returning to the matching screen.

## Local verification

Use Node 24+ in `app/`:

```sh
npm test
npm run build
npm run test:ui
npm run dev -- --port 5175
```

Initially based on `a0f6ddf` (PR #3), this branch was rebased onto `origin/main` at `1197285`, which includes PR #4 and the Caatinga client. The normal build, owner-rule tests and SSR checks passed again after the rebase. No other worktree was changed; the package manifest and lockfile are unchanged from the new base.

Local checks:

- TypeScript and the normal production build passed using the official installed Freighter dependency, not the preview declaration.
- 12 new owner-rule tests cover state/role restrictions, exact withdrawal arguments, canonical root replacement, material confirmation, stale edits, exact periods, and typed closure.
- 14 HTML rendering tests cover existing and new screens, including English, immutable asset display, revoked-plan withdrawal navigation and disabled confirmation controls. These are SSR tests, not visual or click tests.
- The existing claim test that spawns the CLI encountered `spawnSync EPERM` in this environment. Running the CLI separately and comparing its proof-point output and nullifier against the app parser passed. No change was made to that test or the claim implementation.
- The production build retains the existing large-chunk warning for the Stellar SDK.

No new transactions were sent, and no live Freighter, mobile/keyboard or browser visual QA was performed for these screens. The new screens are created; final acceptance still needs those checks on the final reviewed revision.
