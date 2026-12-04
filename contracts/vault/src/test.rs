//! Integration tests: Registry (native) + real verifier (WASM built by
//! `ctg build verifier`, with the embedded key) + Vault + test SAC.
//! The proofs in `test_fixtures/` come from `scripts/prove-heir.sh` (plan 1,
//! shares 60/40; recipients are fixed C addresses, which receive through the SAC without a trustline).
extern crate std;

use crate::{recipient_hash, Proof, Vault, VaultClient, VaultError};
use heranca_types::{Destination, PlanConfig};
use trigger::{Trigger, TriggerClient};
use ark_bls12_381::{Fq, Fq2};
use ark_serialize::CanonicalSerialize;
use core::str::FromStr;
use registry::{Registry, RegistryClient};
use serde_json::Value;
use soroban_sdk::{
    crypto::bls12_381::{Bls12381G1Affine as G1Affine, Bls12381G2Affine as G2Affine, G1_SERIALIZED_SIZE, G2_SERIALIZED_SIZE},
    testutils::{Address as _, EnvTestConfig, IssuerFlags, Ledger as _, StellarAssetContract},
    token::{StellarAssetClient, TokenClient},
    Address, BytesN, Env, String as SString, U256,
};

mod verifier_wasm {
    soroban_sdk::contractimport!(file = "../verifier/target/wasm32v1-none/release/verifier.wasm");
}

const ROOT: &str = include_str!("../test_fixtures/root.txt");
const H0_PROOF: &str = include_str!("../test_fixtures/heir0/proof.json");
const H0_PUBLIC: &str = include_str!("../test_fixtures/heir0/public.json");
const H0_TO: &str = include_str!("../test_fixtures/heir0/recipient.txt");
const H1_PROOF: &str = include_str!("../test_fixtures/heir1/proof.json");
const H1_PUBLIC: &str = include_str!("../test_fixtures/heir1/public.json");
const H1_TO: &str = include_str!("../test_fixtures/heir1/recipient.txt");

fn dec_u256(env: &Env, s: &str) -> U256 {
    // decimal → 32 bytes big-endian (multiply by 10 and add, byte by byte)
    let mut buf = [0u8; 32];
    for d in s.trim().bytes() {
        let mut carry = (d - b'0') as u32;
        for byte in buf.iter_mut().rev() {
            let v = *byte as u32 * 10 + carry;
            *byte = v as u8;
            carry = v >> 8;
        }
        assert_eq!(carry, 0, "number larger than 256 bits");
    }
    U256::from_be_bytes(env, &soroban_sdk::Bytes::from_array(env, &buf))
}

fn g1(env: &Env, p: &Value) -> G1Affine {
    let pt = ark_bls12_381::G1Affine::new(
        Fq::from_str(p[0].as_str().unwrap()).unwrap(),
        Fq::from_str(p[1].as_str().unwrap()).unwrap(),
    );
    let mut buf = [0u8; G1_SERIALIZED_SIZE];
    pt.serialize_uncompressed(&mut buf[..]).unwrap();
    G1Affine::from_array(env, &buf)
}

fn g2(env: &Env, p: &Value) -> G2Affine {
    let f = |v: &Value| Fq::from_str(v.as_str().unwrap()).unwrap();
    let pt = ark_bls12_381::G2Affine::new(
        Fq2::new(f(&p[0][0]), f(&p[0][1])),
        Fq2::new(f(&p[1][0]), f(&p[1][1])),
    );
    let mut buf = [0u8; G2_SERIALIZED_SIZE];
    pt.serialize_uncompressed(&mut buf[..]).unwrap();
    G2Affine::from_array(env, &buf)
}

struct Claim {
    proof: Proof,
    bps: u32,
    nullifier: U256,
    recipient: Address,
}

fn claim_fixture(env: &Env, proof: &str, public: &str, to: &str) -> Claim {
    let p: Value = serde_json::from_str(proof).unwrap();
    let s: Value = serde_json::from_str(public).unwrap();
    Claim {
        proof: Proof { a: g1(env, &p["pi_a"]), b: g2(env, &p["pi_b"]), c: g1(env, &p["pi_c"]) },
        bps: s[1].as_str().unwrap().parse().unwrap(),
        nullifier: dec_u256(env, s[3].as_str().unwrap()),
        recipient: Address::from_string(&SString::from_str(env, to.trim())),
    }
}

struct Setup<'a> {
    env: Env,
    vault: VaultClient<'a>,
    registry: RegistryClient<'a>,
    token: TokenClient<'a>,
    sac: StellarAssetContract,
    owner: Address,
    trigger: Address,
    plan_id: u64,
    h0: Claim,
    h1: Claim,
}

const DEPOSIT: i128 = 1_000_0000000; // 1,000 units with 7 decimals

/// Plan in ZK mode with the fixtures' root. The tests in this crate call
/// `vault.release` directly with the Trigger's authorization mocked; the real lifecycle
/// (grace, guardians, execute) is tested in the `trigger` crate.
fn zk_config(env: &Env, asset: &Address) -> PlanConfig {
    PlanConfig {
        asset: asset.clone(),
        destination: Destination::Heirs(dec_u256(env, ROOT)),
        guardians: soroban_sdk::vec![env, Address::generate(env), Address::generate(env)],
        threshold: 2,
        inactivity_secs: 60,
        grace_secs: 60,
        challenge_secs: 60,
        claim_window_secs: 3_600,
    }
}

fn setup<'a>() -> Setup<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();

    let admin = Address::generate(&env);
    let owner = Address::generate(&env);

    let sac = env.register_stellar_asset_contract_v2(admin.clone());
    StellarAssetClient::new(&env, &sac.address()).mint(&owner, &DEPOSIT);

    let registry_id = env.register(Registry, (admin.clone(),));
    let verifier_id = env.register(verifier_wasm::WASM, (admin.clone(),));
    let vault_id = env.register(Vault, (admin.clone(), registry_id.clone(), verifier_id.clone()));
    let trigger = env.register(Trigger, (admin.clone(), registry_id.clone(), vault_id.clone()));

    let registry = RegistryClient::new(&env, &registry_id);
    let vault = VaultClient::new(&env, &vault_id);
    // what `ctg wire` does: closes the cycles with the Trigger
    registry.set_trigger(&trigger);
    vault.set_trigger(&trigger);

    let plan_id = registry.create_plan(&owner, &zk_config(&env, &sac.address()));
    assert_eq!(plan_id, 1, "the test proofs were generated for plan 1");
    vault.deposit(&plan_id, &owner, &DEPOSIT);

    let h0 = claim_fixture(&env, H0_PROOF, H0_PUBLIC, H0_TO);
    let h1 = claim_fixture(&env, H1_PROOF, H1_PUBLIC, H1_TO);
    let token = TokenClient::new(&env, &sac.address());
    Setup { env, vault, registry, token, sac, owner, trigger, plan_id, h0, h1 }
}

/// Ok(amount paid) | Err(Some(contract error)) | Err(None) (host failure, e.g. transfer)
fn claim(s: &Setup, c: &Claim) -> Result<i128, Option<VaultError>> {
    match s.vault.try_claim_zk(&s.plan_id, &c.recipient, &c.bps, &c.nullifier, &c.proof) {
        Ok(Ok(v)) => Ok(v),
        Err(Ok(e)) => Err(Some(e)),
        _ => Err(None),
    }
}

#[test]
fn recipient_hash_matches_fixture_public_signal() {
    let s = setup();
    let public: Value = serde_json::from_str(H0_PUBLIC).unwrap();
    assert_eq!(
        recipient_hash(&s.env, &s.h0.recipient),
        dec_u256(&s.env, public[4].as_str().unwrap())
    );
}

#[test]
fn heirs_claim_their_shares_after_release() {
    let s = setup();
    s.vault.release(&s.plan_id);

    assert_eq!(claim(&s, &s.h0), Ok(600_0000000));
    assert_eq!(claim(&s, &s.h1), Ok(400_0000000));
    assert_eq!(s.token.balance(&s.h0.recipient), 600_0000000);
    assert_eq!(s.token.balance(&s.h1.recipient), 400_0000000);

    let st = s.vault.plan_state(&s.plan_id);
    assert_eq!((st.frozen, st.paid, st.balance), (DEPOSIT, DEPOSIT, 0));
    assert!(s.vault.is_nullifier_used(&s.plan_id, &s.h0.nullifier));
}

#[test]
fn partial_claim_leaves_the_rest_claimable() {
    let s = setup();
    s.vault.release(&s.plan_id);
    assert_eq!(claim(&s, &s.h1), Ok(400_0000000));
    let st = s.vault.plan_state(&s.plan_id);
    assert_eq!((st.paid, st.balance), (400_0000000, 600_0000000));
    assert!(!s.vault.is_nullifier_used(&s.plan_id, &s.h0.nullifier));
}

#[test]
fn claim_before_release_is_rejected() {
    let s = setup();
    assert_eq!(claim(&s, &s.h0), Err(Some(VaultError::NotReleased)));
}

#[test]
fn replayed_proof_is_rejected() {
    let s = setup();
    s.vault.release(&s.plan_id);
    assert_eq!(claim(&s, &s.h0), Ok(600_0000000));
    assert_eq!(claim(&s, &s.h0), Err(Some(VaultError::NullifierUsed)));
    assert_eq!(s.token.balance(&s.h0.recipient), 600_0000000);
}

#[test]
fn proof_with_swapped_recipient_is_rejected() {
    // Front-running: someone copies the proof from the mempool and swaps the recipient.
    let s = setup();
    s.vault.release(&s.plan_id);
    let attacker = Address::generate(&s.env);
    let stolen = Claim { recipient: attacker.clone(), ..claim_fixture(&s.env, H0_PROOF, H0_PUBLIC, H0_TO) };
    assert_eq!(claim(&s, &stolen), Err(Some(VaultError::InvalidProof)));
    assert_eq!(s.token.balance(&attacker), 0);
}

#[test]
fn proof_with_inflated_share_is_rejected() {
    let s = setup();
    s.vault.release(&s.plan_id);
    let greedy = Claim { bps: 10_000, ..claim_fixture(&s.env, H0_PROOF, H0_PUBLIC, H0_TO) };
    assert_eq!(claim(&s, &greedy), Err(Some(VaultError::InvalidProof)));
}

#[test]
fn proof_with_forged_nullifier_is_rejected() {
    // Changing the nullifier to get around the replay check invalidates the proof.
    let s = setup();
    s.vault.release(&s.plan_id);
    assert_eq!(claim(&s, &s.h0), Ok(600_0000000));
    let forged = Claim { nullifier: U256::from_u32(&s.env, 7), ..claim_fixture(&s.env, H0_PROOF, H0_PUBLIC, H0_TO) };
    assert_eq!(claim(&s, &forged), Err(Some(VaultError::InvalidProof)));
}

#[test]
fn proof_from_another_plan_is_rejected() {
    // Plan 2 with the SAME root: plan 1's proof is not valid there (nullifier and plan_id are bound).
    let s = setup();
    let plan2 = s.registry.create_plan(&s.owner, &zk_config(&s.env, &s.token.address));
    StellarAssetClient::new(&s.env, &s.token.address).mint(&s.owner, &DEPOSIT);
    s.vault.deposit(&plan2, &s.owner, &DEPOSIT);
    s.vault.release(&plan2);
    let c = &s.h0;
    let res = s.vault.try_claim_zk(&plan2, &c.recipient, &c.bps, &c.nullifier, &c.proof);
    assert_eq!(res, Err(Ok(VaultError::InvalidProof)));
}

#[test]
fn malformed_proof_point_is_rejected() {
    // Another heir's proof with heir 0's signals.
    let s = setup();
    s.vault.release(&s.plan_id);
    let mixed = Claim { proof: claim_fixture(&s.env, H1_PROOF, H1_PUBLIC, H1_TO).proof, ..claim_fixture(&s.env, H0_PROOF, H0_PUBLIC, H0_TO) };
    assert_eq!(claim(&s, &mixed), Err(Some(VaultError::InvalidProof)));
}

#[test]
fn only_trigger_can_release() {
    let s = setup();
    s.env.mock_auths(&[]); // no mocked authorizations
    assert!(s.vault.try_release(&s.plan_id).is_err());
    assert!(!s.vault.plan_state(&s.plan_id).released);
    // and what authorized release in the other tests was the Trigger's address:
    s.env.mock_all_auths();
    s.vault.release(&s.plan_id);
    assert_eq!(s.env.auths()[0].0, s.trigger);
}

#[test]
fn owner_can_withdraw_before_release_but_not_after() {
    let s = setup();
    s.vault.withdraw(&s.plan_id, &100_0000000);
    assert_eq!(s.token.balance(&s.owner), 100_0000000);
    s.vault.release(&s.plan_id);
    assert_eq!(s.vault.try_withdraw(&s.plan_id, &1), Err(Ok(VaultError::AlreadyReleased)));
    assert_eq!(s.vault.plan_state(&s.plan_id).frozen, 900_0000000);
}

#[test]
fn set_trigger_is_idempotent_but_not_rewritable() {
    let s = setup();
    s.vault.set_trigger(&s.trigger);
    let other = Address::generate(&s.env);
    assert_eq!(s.vault.try_set_trigger(&other), Err(Ok(VaultError::AlreadyLinked)));
    assert_eq!(s.vault.links().trigger, Some(s.trigger.clone()));
}

#[test]
fn estate_mode_pays_the_estate_account_and_disables_zk() {
    let s = setup();
    let estate = Address::generate(&s.env);
    let cfg = PlanConfig { destination: Destination::Trust(estate.clone()), ..zk_config(&s.env, &s.token.address) };
    let plan = s.registry.create_plan(&s.owner, &cfg);
    StellarAssetClient::new(&s.env, &s.token.address).mint(&s.owner, &DEPOSIT);
    s.vault.deposit(&plan, &s.owner, &DEPOSIT);
    assert_eq!(s.vault.try_claim_estate(&plan), Err(Ok(VaultError::NotReleased)));
    execute(&s, plan);

    let c = &s.h0;
    assert_eq!(
        s.vault.try_claim_zk(&plan, &c.recipient, &c.bps, &c.nullifier, &c.proof),
        Err(Ok(VaultError::EstateMode))
    );
    assert_eq!(s.vault.claim_estate(&plan), DEPOSIT);
    assert_eq!(s.token.balance(&estate), DEPOSIT);
    assert_eq!(s.vault.try_claim_estate(&plan), Err(Ok(VaultError::NothingToClaim)));
    // and the ZK plan does not accept claim_estate
    s.vault.release(&s.plan_id);
    assert_eq!(s.vault.try_claim_estate(&s.plan_id), Err(Ok(VaultError::NotEstateMode)));
}

#[test]
fn failed_payout_reverts_atomically() {
    // If the transfer to the recipient fails, the whole transaction reverts: the
    // nullifier is not stored and the heir can claim again later.
    // Here the failure comes from a balance deauthorized by the issuer; on testnet the
    // same holds for a G account without a trustline (SAC error 13).
    let s = setup();
    s.vault.release(&s.plan_id);
    s.sac.issuer().set_flag(IssuerFlags::RevocableFlag);
    let sac_admin = StellarAssetClient::new(&s.env, &s.token.address);
    sac_admin.set_authorized(&s.h0.recipient, &false);

    assert_eq!(claim(&s, &s.h0), Err(None));
    assert!(!s.vault.is_nullifier_used(&s.plan_id, &s.h0.nullifier));
    assert_eq!(s.vault.plan_state(&s.plan_id).paid, 0);

    sac_admin.set_authorized(&s.h0.recipient, &true);
    assert_eq!(claim(&s, &s.h0), Ok(600_0000000));
}

/// Modulus r of the BLS12-381 scalar field.
fn fr_modulus(env: &Env) -> U256 {
    dec_u256(env, "52435875175126190479447740508185965837690552500527637822603658699938581184513")
}

#[test]
fn non_canonical_nullifier_cannot_double_claim() {
    // nullifier + r represents the same field element: the proof stays
    // valid, but the storage key would be different. Without the canonical-form
    // check, the 40% heir would claim twice (80%).
    let s = setup();
    s.vault.release(&s.plan_id);
    assert_eq!(claim(&s, &s.h1), Ok(400_0000000));
    let alias = Claim { nullifier: s.h1.nullifier.add(&fr_modulus(&s.env)), ..claim_fixture(&s.env, H1_PROOF, H1_PUBLIC, H1_TO) };
    assert_eq!(claim(&s, &alias), Err(Some(VaultError::NonCanonicalNullifier)));
    assert_eq!(s.token.balance(&s.h1.recipient), 400_0000000);
}

#[test]
fn bump_renews_vault_and_registry_ttls() {
    // The SDK test environment does not block access to expired entries, so
    // we measure the TTL directly: after ~150 idle days, `bump` restores the full
    // TTL to the Vault instance, the plan state and the plan in the Registry.
    use soroban_sdk::testutils::{storage::{Instance as _, Persistent as _}, Ledger as _};
    let s = setup();
    let vault = s.vault.address.clone();
    let reg = s.registry.address.clone();
    let ttls = |env: &Env| {
        let vi = env.as_contract(&vault, || env.storage().instance().get_ttl());
        let vp = env.as_contract(&vault, || env.storage().persistent().get_ttl(&crate::DataKey::Plan(1)));
        let rp = env.as_contract(&reg, || env.storage().persistent().get_ttl(&registry::DataKey::Plan(1)));
        (vi, vp, rp)
    };
    s.vault.bump(&s.plan_id); // baseline: everything at full TTL
    let fresh = ttls(&s.env);
    s.env.ledger().with_mut(|l| l.sequence_number += 2_600_000); // ~150 days
    let stale = ttls(&s.env);
    assert!(stale.0 < fresh.0 && stale.1 < fresh.1 && stale.2 < fresh.2);

    // A user call (deposit) does not pay the rent of the contract
    // instance: the instance TTL stays low.
    StellarAssetClient::new(&s.env, &s.token.address).mint(&s.owner, &1);
    s.vault.deposit(&s.plan_id, &s.owner, &1);
    assert_eq!(ttls(&s.env).0, stale.0, "deposit must not renew the instance");

    s.vault.bump(&s.plan_id);
    assert_eq!(ttls(&s.env), fresh);
}

// ---- Sweep of unclaimed shares ----

fn advance(s: &Setup, secs: u64) {
    s.env.ledger().with_mut(|l| l.timestamp += secs);
}

/// Real lifecycle through the Trigger (`estate_of` requires an executed plan).
fn execute(s: &Setup, plan: u64) {
    let trigger = TriggerClient::new(&s.env, &s.trigger);
    let guardians = s.registry.get_plan(&plan).config.guardians;
    advance(s, 60);
    trigger.start_grace(&plan);
    for g in guardians.iter() {
        trigger.confirm_death(&plan, &g);
    }
    advance(s, 60);
    trigger.execute(&plan);
}

fn designate(s: &Setup, estate: &Address) {
    let trigger = TriggerClient::new(&s.env, &s.trigger);
    let doc = BytesN::from_array(&s.env, &[7; 32]);
    let guardians = s.registry.get_plan(&s.plan_id).config.guardians;
    trigger.propose_estate(&s.plan_id, &guardians.get(0).unwrap(), estate, &doc);
    trigger.approve_estate(&s.plan_id, &guardians.get(1).unwrap(), estate, &doc);
    advance(s, 60);
}

#[test]
fn sweep_sends_unclaimed_shares_to_the_estate_after_the_window() {
    let s = setup();
    let estate = Address::generate(&s.env);
    execute(&s, s.plan_id);
    designate(&s, &estate);
    assert_eq!(claim(&s, &s.h1), Ok(400_0000000));
    advance(&s, 3_600);
    assert_eq!(s.vault.sweep(&s.plan_id), 600_0000000);
    assert_eq!(s.token.balance(&estate), 600_0000000);
    let st = s.vault.plan_state(&s.plan_id);
    assert_eq!((st.balance, st.paid, st.swept), (0, DEPOSIT, true));
}

#[test]
fn claim_zk_after_sweep_is_rejected() {
    let s = setup();
    let estate = Address::generate(&s.env);
    execute(&s, s.plan_id);
    designate(&s, &estate);
    advance(&s, 3_600);
    s.vault.sweep(&s.plan_id);
    assert_eq!(claim(&s, &s.h0), Err(Some(VaultError::ClaimWindowClosed)));
}

#[test]
fn sweep_before_window_or_without_estate_is_rejected() {
    let s = setup();
    assert_eq!(s.vault.try_sweep(&s.plan_id), Err(Ok(VaultError::NotReleased)));
    execute(&s, s.plan_id);
    assert_eq!(s.vault.try_sweep(&s.plan_id), Err(Ok(VaultError::ClaimWindowOpen)));
    advance(&s, 3_600);
    assert_eq!(s.vault.try_sweep(&s.plan_id), Err(Ok(VaultError::EstateNotReady)));
    // the failed sweep did not close the window for the heirs
    assert_eq!(claim(&s, &s.h0), Ok(600_0000000));
    // heir plans are never paid whole to the estate
    assert_eq!(s.vault.try_claim_estate(&s.plan_id), Err(Ok(VaultError::NotEstateMode)));
}

#[test]
fn sweep_is_only_for_heir_plans() {
    let s = setup();
    let cfg = PlanConfig { destination: Destination::Designated, ..zk_config(&s.env, &s.token.address) };
    let plan = s.registry.create_plan(&s.owner, &cfg);
    assert_eq!(s.vault.try_sweep(&plan), Err(Ok(VaultError::NotHeirsMode)));
}

// ---- Rounding and the payout cap, for arbitrary shares ----

/// Accepts every proof, so that shares and nullifiers can be anything. Only for
/// testing the Vault's arithmetic; the real verifier is used everywhere above.
mod accept_all {
    use crate::Proof;
    use soroban_sdk::{contract, contractimpl, crypto::bls12_381::Bls12381Fr, Env, Vec};

    #[contract]
    pub struct AcceptAll;

    #[contractimpl]
    impl AcceptAll {
        pub fn verify_proof_embedded(_env: Env, _proof: Proof, _signals: Vec<Bls12381Fr>) -> bool {
            true
        }
    }
}

/// xorshift64*: fixed seed, so a failure reproduces.
fn next(seed: &mut u64) -> u64 {
    *seed ^= *seed >> 12;
    *seed ^= *seed << 25;
    *seed ^= *seed >> 27;
    seed.wrapping_mul(0x2545_F491_4F6C_DD1D)
}

/// Property: whatever the deposit and the shares (adding up to less than, exactly
/// or more than 100%), the Vault never pays more than was deposited, its books
/// match the token balances, and with exactly 100% the rounding remainder is below
/// one stroop per heir.
#[test]
fn payouts_never_exceed_the_deposit_for_any_shares() {
    let mut seed = 0x00C0_10F0_u64;
    for case in 0..200 {
        // no ledger snapshot per case under test_snapshots/
        let env = Env::new_with_config(EnvTestConfig { capture_snapshot_at_drop: false });
        env.mock_all_auths();
        env.cost_estimate().budget().reset_unlimited();
        let admin = Address::generate(&env);
        let owner = Address::generate(&env);
        // Tiny deposits (everything rounds) up to the classic asset maximum.
        let deposit: i128 = match case % 4 {
            0 => 1 + (next(&mut seed) % 20) as i128,
            1 => 1 + (next(&mut seed) % 10_000_000_000) as i128,
            2 => i64::MAX as i128,
            _ => 1 + (next(&mut seed) % i64::MAX as u64) as i128,
        };
        let sac = env.register_stellar_asset_contract_v2(admin.clone());
        StellarAssetClient::new(&env, &sac.address()).mint(&owner, &deposit);
        let registry_id = env.register(Registry, (admin.clone(),));
        let verifier_id = env.register(accept_all::AcceptAll, ());
        let vault_id = env.register(Vault, (admin.clone(), registry_id.clone(), verifier_id));
        let trigger = env.register(Trigger, (admin.clone(), registry_id.clone(), vault_id.clone()));
        let registry = RegistryClient::new(&env, &registry_id);
        let vault = VaultClient::new(&env, &vault_id);
        registry.set_trigger(&trigger);
        vault.set_trigger(&trigger);
        let plan = registry.create_plan(&owner, &zk_config(&env, &sac.address()));
        vault.deposit(&plan, &owner, &deposit);
        vault.release(&plan);

        let heirs = 1 + (next(&mut seed) % 8) as usize;
        let mut shares: std::vec::Vec<u32> = std::vec::Vec::new();
        if case % 2 == 0 {
            // exactly 10,000 bps
            let mut left = 10_000u32;
            for i in 0..heirs {
                let after = (heirs - i - 1) as u32;
                let bps = if after == 0 { left } else { 1 + (next(&mut seed) % (left - after) as u64) as u32 };
                shares.push(bps);
                left -= bps;
            }
        } else {
            // anything, usually not 100%
            for _ in 0..heirs {
                shares.push(1 + (next(&mut seed) % 10_000) as u32);
            }
        }

        let infinity = |len: usize| {
            let mut b = std::vec![0u8; len];
            b[0] = 0x40;
            b
        };
        let proof = Proof {
            a: G1Affine::from_array(&env, &infinity(G1_SERIALIZED_SIZE).try_into().unwrap()),
            b: G2Affine::from_array(&env, &infinity(G2_SERIALIZED_SIZE).try_into().unwrap()),
            c: G1Affine::from_array(&env, &infinity(G1_SERIALIZED_SIZE).try_into().unwrap()),
        };
        let token = TokenClient::new(&env, &sac.address());
        let mut received: i128 = 0;
        for (i, bps) in shares.iter().enumerate() {
            let heir = Address::from_string(&SString::from_str(&env, H0_TO.trim()));
            let before = token.balance(&heir);
            let result = vault.try_claim_zk(&plan, &heir, bps, &U256::from_u32(&env, 1 + i as u32), &proof);
            let expected = deposit * *bps as i128 / 10_000;
            let st = vault.plan_state(&plan);
            match result {
                Ok(Ok(paid)) => {
                    assert_eq!(paid, expected, "case {case}");
                    assert_eq!(token.balance(&heir) - before, paid, "case {case}");
                    received += paid;
                }
                Err(Ok(VaultError::SharesExceeded)) => assert!(received + expected > deposit, "case {case}"),
                other => panic!("case {case}: unexpected {other:?}"),
            }
            assert!(st.paid <= st.frozen && st.frozen == deposit, "case {case}");
            assert_eq!(st.paid, received, "case {case}");
            assert_eq!(st.balance, token.balance(&vault_id), "case {case}");
        }
        if case % 2 == 0 {
            assert!(deposit - received < heirs as i128, "case {case}: remainder {}", deposit - received);
        }
    }
}
