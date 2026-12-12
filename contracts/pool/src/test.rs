//! Integration tests: Registry + Trigger + Vault (native) + the two pool
//! verifiers (WASM built from the keys `ctg zk build --embed-vk` generated) +
//! test SAC. The proofs in `test_fixtures/` come from `scripts/pool-fixtures.sh`
//! (see the scenario in its header). Recipients are fixed C addresses, which
//! receive through the SAC without a trustline.
extern crate std;

use crate::{Pool, PoolClient, PoolError, Proof};
use ark_bls12_381::{Fq, Fq2};
use ark_serialize::CanonicalSerialize;
use core::str::FromStr;
use heranca_types::{Destination, PlanConfig};
use registry::{Registry, RegistryClient};
use serde_json::Value;
use soroban_sdk::{
    crypto::bls12_381::{
        Bls12381G1Affine as G1Affine, Bls12381G2Affine as G2Affine, G1_SERIALIZED_SIZE,
        G2_SERIALIZED_SIZE,
    },
    testutils::{Address as _, IssuerFlags, Ledger as _, StellarAssetContract},
    token::{StellarAssetClient, TokenClient},
    Address, BytesN, Env, String as SString, Vec, U256,
};
use trigger::{Trigger, TriggerClient};
use vault::{Vault, VaultClient};

mod note_verifier_wasm {
    soroban_sdk::contractimport!(
        file = "../note_verifier/target/wasm32v1-none/release/note_verifier.wasm"
    );
}
mod exit_verifier_wasm {
    soroban_sdk::contractimport!(
        file = "../exit_verifier/target/wasm32v1-none/release/exit_verifier.wasm"
    );
}

const UNIT: i128 = 10_000_000; // 7 decimals
const D100: i128 = 100 * UNIT;
const D10: i128 = 10 * UNIT;
const DELAY: u64 = 600;
const WINDOW: u64 = 3_600;

const DEPOSITS: [&str; 3] = [
    include_str!("../test_fixtures/deposits_1.json"),
    include_str!("../test_fixtures/deposits_2.json"),
    include_str!("../test_fixtures/deposits_3.json"),
];
const R1: &str = include_str!("../test_fixtures/r1.txt");
const R2: &str = include_str!("../test_fixtures/r2.txt");

macro_rules! fixture {
    ($name:literal) => {
        (
            include_str!(concat!("../test_fixtures/", $name, "/proof.json")),
            include_str!(concat!("../test_fixtures/", $name, "/public.json")),
        )
    };
}

fn dec_u256(env: &Env, s: &str) -> U256 {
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

fn proof_of(env: &Env, proof: &str) -> Proof {
    let p: Value = serde_json::from_str(proof).unwrap();
    Proof {
        a: g1(env, &p["pi_a"]),
        b: g2(env, &p["pi_b"]),
        c: g1(env, &p["pi_c"]),
    }
}

fn signals(env: &Env, public: &str) -> std::vec::Vec<U256> {
    let s: Value = serde_json::from_str(public).unwrap();
    s.as_array()
        .unwrap()
        .iter()
        .map(|v| dec_u256(env, v.as_str().unwrap()))
        .collect()
}

fn addr(env: &Env, s: &str) -> Address {
    Address::from_string(&SString::from_str(env, s.trim()))
}

#[derive(Clone)]
struct W {
    recipient: Address,
    denom: i128,
    note_root: U256,
    released_root: U256,
    nullifier: U256,
    proof: Proof,
}

fn withdrawal(env: &Env, (proof, public): (&str, &str), to: &str) -> W {
    let s = signals(env, public);
    W {
        recipient: addr(env, to),
        note_root: s[0].clone(),
        released_root: s[1].clone(),
        denom: s[2].to_u128().unwrap() as i128,
        nullifier: s[3].clone(),
        proof: proof_of(env, proof),
    }
}

#[derive(Clone)]
struct E {
    plan_id: u64,
    denom: i128,
    note_root: U256,
    nullifier: U256,
    proof: Proof,
}

fn exit_of(env: &Env, (proof, public): (&str, &str)) -> E {
    let s = signals(env, public);
    E {
        note_root: s[0].clone(),
        denom: s[1].to_u128().unwrap() as i128,
        plan_id: s[2].to_u128().unwrap() as u64,
        nullifier: s[3].clone(),
        proof: proof_of(env, proof),
    }
}

struct Setup<'a> {
    env: Env,
    pool: PoolClient<'a>,
    trigger: TriggerClient<'a>,
    token: TokenClient<'a>,
    sac: StellarAssetContract,
    owners: [Address; 3],
    guardians: [Address; 2],
    compliance: Address,
    court: Address,
}

fn config(env: &Env, asset: &Address, guardians: &[Address; 2]) -> PlanConfig {
    PlanConfig {
        asset: asset.clone(),
        destination: Destination::Designated,
        guardians: soroban_sdk::vec![env, guardians[0].clone(), guardians[1].clone()],
        threshold: 2,
        inactivity_secs: 60,
        grace_secs: 60,
        challenge_secs: 60,
        claim_window_secs: WINDOW,
    }
}

/// Three plans (ids 1, 2, 3) registered, and every fixture note deposited in
/// the order the fixtures were generated. Nothing executed or released yet.
fn setup<'a>() -> Setup<'a> {
    setup_with(false)
}

/// `issuer_clawback`: the issuer enables clawback before the pool's balance exists.
fn setup_with<'a>(issuer_clawback: bool) -> Setup<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    env.ledger().set_timestamp(1_000);

    let admin = Address::generate(&env);
    let compliance = Address::generate(&env);
    let owners = [
        Address::generate(&env),
        Address::generate(&env),
        Address::generate(&env),
    ];
    let guardians = [Address::generate(&env), Address::generate(&env)];

    let sac = env.register_stellar_asset_contract_v2(admin.clone());
    if issuer_clawback {
        sac.issuer().set_flag(IssuerFlags::RevocableFlag);
        sac.issuer().set_flag(IssuerFlags::ClawbackEnabledFlag);
    }
    for o in &owners {
        StellarAssetClient::new(&env, &sac.address()).mint(o, &(1_000 * UNIT));
    }

    let registry_id = env.register(Registry, (admin.clone(),));
    let v1_verifier = env.register(note_verifier_wasm::WASM, (admin.clone(),)); // unused by the pool
    let vault_id = env.register(Vault, (admin.clone(), registry_id.clone(), v1_verifier));
    let trigger_id = env.register(
        Trigger,
        (admin.clone(), registry_id.clone(), vault_id.clone()),
    );
    let registry = RegistryClient::new(&env, &registry_id);
    registry.set_trigger(&trigger_id);
    VaultClient::new(&env, &vault_id).set_trigger(&trigger_id);

    let note_verifier = env.register(note_verifier_wasm::WASM, (admin.clone(),));
    let exit_verifier = env.register(exit_verifier_wasm::WASM, (admin.clone(),));
    let pool_id = env.register(
        Pool,
        (
            admin.clone(),
            compliance.clone(),
            sac.address(),
            registry_id.clone(),
            trigger_id.clone(),
            note_verifier,
            exit_verifier,
            UNIT,
            DELAY,
        ),
    );
    let pool = PoolClient::new(&env, &pool_id);

    for (i, o) in owners.iter().enumerate() {
        let id = registry.create_plan(o, &config(&env, &sac.address(), &guardians));
        assert_eq!(
            id,
            i as u64 + 1,
            "the fixtures were generated for plans 1, 2, 3"
        );
        deposit_fixture(&env, &pool, o, DEPOSITS[i]);
    }

    let token = TokenClient::new(&env, &sac.address());
    let trigger = TriggerClient::new(&env, &trigger_id);
    Setup {
        court: Address::generate(&env),
        env,
        pool,
        trigger,
        token,
        sac,
        owners,
        guardians,
        compliance,
    }
}

fn deposit_fixture(env: &Env, pool: &PoolClient, from: &Address, json: &str) {
    let v: Value = serde_json::from_str(json).unwrap();
    for (denom, list) in v.as_object().unwrap() {
        let mut cs = Vec::new(env);
        for c in list.as_array().unwrap() {
            cs.push_back(dec_u256(env, c.as_str().unwrap()));
        }
        pool.deposit(from, &denom.parse::<i128>().unwrap(), &cs);
    }
}

impl Setup<'_> {
    /// Full Trigger cycle: inactivity, grace, two guardians, execute.
    fn execute(&self, plan_id: u64) {
        let now = self.env.ledger().timestamp();
        self.env.ledger().set_timestamp(now + 61);
        self.trigger.start_grace(&plan_id);
        self.trigger.confirm_death(&plan_id, &self.guardians[0]);
        self.trigger.confirm_death(&plan_id, &self.guardians[1]);
        self.env.ledger().set_timestamp(now + 122);
        self.trigger.execute(&plan_id);
    }

    fn release(&self, plan_id: u64) {
        self.execute(plan_id);
        self.pool.mark_released(&plan_id);
    }

    /// Plans 1 and 2 released, in this order (the fixtures' released tree).
    fn release_1_and_2(&self) {
        self.release(1);
        self.release(2);
    }

    fn designate_estate(&self, plan_id: u64, account: &Address) {
        let doc = BytesN::from_array(&self.env, &[7; 32]);
        self.trigger
            .propose_estate(&plan_id, &self.guardians[0], account, &doc);
        self.trigger
            .approve_estate(&plan_id, &self.guardians[1], account, &doc);
        let now = self.env.ledger().timestamp();
        self.env.ledger().set_timestamp(now + 61);
    }

    fn withdraw(&self, w: &W) -> Result<(), Option<PoolError>> {
        match self.pool.try_withdraw(
            &w.recipient,
            &w.denom,
            &w.note_root,
            &w.released_root,
            &w.nullifier,
            &w.proof,
        ) {
            Ok(Ok(())) => Ok(()),
            Err(Ok(e)) => Err(Some(e)),
            _ => Err(None),
        }
    }

    fn exit(&self, e: &E) -> Result<Address, Option<PoolError>> {
        match self
            .pool
            .try_exit(&e.plan_id, &e.denom, &e.note_root, &e.nullifier, &e.proof)
        {
            Ok(Ok(a)) => Ok(a),
            Err(Ok(err)) => Err(Some(err)),
            _ => Err(None),
        }
    }

    fn clawback(&self, e: &E) -> Result<(), Option<PoolError>> {
        match self.pool.try_clawback(
            &e.plan_id,
            &e.denom,
            &e.note_root,
            &e.nullifier,
            &e.proof,
            &self.court,
            &order(&self.env),
        ) {
            Ok(Ok(())) => Ok(()),
            Err(Ok(err)) => Err(Some(err)),
            _ => Err(None),
        }
    }

    fn pool_balance(&self) -> i128 {
        self.token.balance(&self.pool.address)
    }
}

fn order(env: &Env) -> BytesN<32> {
    BytesN::from_array(env, &[9; 32])
}

/// Modulus r of the BLS12-381 scalar field.
fn fr_modulus(env: &Env) -> U256 {
    dec_u256(
        env,
        "52435875175126190479447740508185965837690552500527637822603658699938581184513",
    )
}

// ---- Deposits ----

#[test]
fn deposits_take_the_exact_amount_and_record_no_plan() {
    let s = setup();
    // Fixtures: 3 notes of 100 and 3 of 10... minus what the scenario holds:
    // plan 1 = 100 + 10 + 100, plan 2 = 10, plan 3 = 10.
    assert_eq!(s.pool_balance(), 2 * D100 + 3 * D10);
    assert_eq!(s.token.balance(&s.owners[0]), 1_000 * UNIT - 2 * D100 - D10);
    let (n100, spent100, _) = s.pool.note_tree(&D100);
    let (n10, _, _) = s.pool.note_tree(&D10);
    assert_eq!((n100, spent100, n10), (2, 0, 3));
    assert_eq!(s.pool.note_leaves(&D10, &0, &10).len(), 3);
}

#[test]
fn deposit_rejects_bad_input() {
    let s = setup();
    let o = &s.owners[0];
    let one = soroban_sdk::vec![&s.env, U256::from_u32(&s.env, 5)];
    assert_eq!(
        s.pool.try_deposit(o, &(7 * UNIT), &one),
        Err(Ok(PoolError::InvalidDenomination))
    );
    assert_eq!(
        s.pool.try_deposit(o, &D10, &Vec::new(&s.env)),
        Err(Ok(PoolError::InvalidBatch))
    );
    let zero = soroban_sdk::vec![&s.env, U256::from_u32(&s.env, 0)];
    assert_eq!(
        s.pool.try_deposit(o, &D10, &zero),
        Err(Ok(PoolError::InvalidCommitment))
    );
    let big = soroban_sdk::vec![&s.env, fr_modulus(&s.env)];
    assert_eq!(
        s.pool.try_deposit(o, &D10, &big),
        Err(Ok(PoolError::InvalidCommitment))
    );
    let mut nine = Vec::new(&s.env);
    for i in 1..=9u32 {
        nine.push_back(U256::from_u32(&s.env, i));
    }
    assert_eq!(
        s.pool.try_deposit(o, &D10, &nine),
        Err(Ok(PoolError::InvalidBatch))
    );
}

#[test]
fn on_chain_roots_match_the_off_chain_tool() {
    // The proofs were built against roots the tool computed; the contract
    // must have reached the same values by appending the same leaves.
    let s = setup();
    let e = exit_of(&s.env, fixture!("e_d10"));
    assert_eq!(s.pool.note_tree(&D10).2, e.note_root);
    s.release_1_and_2();
    let w = withdrawal(&s.env, fixture!("w_a100"), R1);
    assert_eq!(s.pool.note_tree(&D100).2, w.note_root);
    assert_eq!(s.pool.released_root(), w.released_root);
}

// ---- Release ----

#[test]
fn mark_released_needs_an_executed_plan_once() {
    let s = setup();
    assert_eq!(
        s.pool.try_mark_released(&3),
        Err(Ok(PoolError::PlanNotExecuted))
    );
    assert_eq!(
        s.pool.try_mark_released(&99),
        Err(Ok(PoolError::UnknownPlan))
    );
    s.release(1);
    assert_eq!(
        s.pool.try_mark_released(&1),
        Err(Ok(PoolError::AlreadyReleased))
    );
}

// ---- Heir withdrawals ----

#[test]
fn heir_withdraws_one_note_to_a_fresh_address() {
    let s = setup();
    s.release_1_and_2();
    let w = withdrawal(&s.env, fixture!("w_a100"), R1);
    let before = s.pool_balance();
    assert_eq!(s.withdraw(&w), Ok(()));
    assert_eq!(s.token.balance(&w.recipient), D100);
    assert_eq!(s.pool_balance(), before - D100);
    assert!(s.pool.is_spent(&w.nullifier));
    assert_eq!(s.pool.note_tree(&D100).1, 1);
}

#[test]
fn replayed_withdrawal_is_rejected() {
    let s = setup();
    s.release_1_and_2();
    let w = withdrawal(&s.env, fixture!("w_a100"), R1);
    s.withdraw(&w).unwrap();
    assert_eq!(s.withdraw(&w), Err(Some(PoolError::NullifierUsed)));
}

#[test]
fn non_canonical_nullifier_cannot_double_spend() {
    let s = setup();
    s.release_1_and_2();
    let w = withdrawal(&s.env, fixture!("w_a100"), R1);
    let aliased = W {
        nullifier: w.nullifier.add(&fr_modulus(&s.env)),
        ..w.clone()
    };
    assert_eq!(
        s.withdraw(&aliased),
        Err(Some(PoolError::NonCanonicalNullifier))
    );
    s.withdraw(&w).unwrap();
}

#[test]
fn proof_with_swapped_recipient_is_rejected() {
    // Copying a proof from the mempool and changing the payee breaks it.
    let s = setup();
    s.release_1_and_2();
    let w = withdrawal(&s.env, fixture!("w_a100"), R1);
    let stolen = W {
        recipient: Address::generate(&s.env),
        ..w.clone()
    };
    assert_eq!(s.withdraw(&stolen), Err(Some(PoolError::InvalidProof)));
    s.withdraw(&w).unwrap();
}

#[test]
fn invalid_proof_is_rejected() {
    let s = setup();
    s.release_1_and_2();
    let w = withdrawal(&s.env, fixture!("w_a100"), R1);
    let bad = W {
        proof: Proof {
            a: w.proof.c.clone(),
            b: w.proof.b.clone(),
            c: w.proof.a.clone(),
        },
        ..w.clone()
    };
    assert_eq!(s.withdraw(&bad), Err(Some(PoolError::InvalidProof)));
    // A valid proof for another denomination's tree is not valid here.
    let other_denom = W {
        denom: D10,
        ..w.clone()
    };
    assert_eq!(s.withdraw(&other_denom), Err(Some(PoolError::UnknownRoot)));
    assert!(!s.pool.is_spent(&w.nullifier));
}

#[test]
fn old_root_in_history_is_accepted_and_unknown_root_is_not() {
    let s = setup();
    s.release_1_and_2();
    // Built when only plan 1's notes were deposited and only plan 1 was released.
    let old = withdrawal(&s.env, fixture!("w_a10_old"), R1);
    assert_ne!(old.note_root, s.pool.note_tree(&D10).2);
    assert_ne!(old.released_root, s.pool.released_root());
    let forged = W {
        note_root: U256::from_u32(&s.env, 1234),
        ..old.clone()
    };
    assert_eq!(s.withdraw(&forged), Err(Some(PoolError::UnknownRoot)));
    assert_eq!(s.withdraw(&old), Ok(()));
    assert_eq!(s.token.balance(&old.recipient), D10);
}

#[test]
fn note_of_a_plan_not_released_cannot_be_withdrawn() {
    let s = setup();
    s.release(2);
    s.execute(1); // executed but not marked: still not in the released tree
    let w = withdrawal(&s.env, fixture!("w_a100"), R1);
    assert_eq!(s.withdraw(&w), Err(Some(PoolError::UnknownRoot)));
}

// ---- Exit (safety path) ----

#[test]
fn owner_recovers_a_note_while_the_plan_is_not_executed() {
    let s = setup();
    let e = exit_of(&s.env, fixture!("e_d10"));
    let before = s.token.balance(&s.owners[2]);
    assert_eq!(s.exit(&e), Ok(s.owners[2].clone()));
    assert_eq!(
        s.env.auths()[0].0,
        s.owners[2],
        "the owner must sign the exit"
    );
    assert_eq!(s.token.balance(&s.owners[2]), before + D10);
}

#[test]
fn exit_after_execution_goes_only_to_the_estate_after_the_window() {
    let s = setup();
    s.release_1_and_2();
    let e = exit_of(&s.env, fixture!("e_b100"));
    assert_eq!(s.exit(&e), Err(Some(PoolError::ClaimWindowOpen)));
    let now = s.env.ledger().timestamp();
    s.env.ledger().set_timestamp(now + WINDOW);
    assert_eq!(s.exit(&e), Err(Some(PoolError::EstateNotReady)));
    let estate = Address::generate(&s.env);
    s.designate_estate(1, &estate);
    assert_eq!(s.exit(&e), Ok(estate.clone()));
    assert_eq!(s.token.balance(&estate), D100);
}

#[test]
fn executed_plan_must_be_marked_before_exit() {
    let s = setup();
    s.execute(1);
    let e = exit_of(&s.env, fixture!("e_b100"));
    assert_eq!(s.exit(&e), Err(Some(PoolError::NotReleased)));
}

#[test]
fn a_note_leaves_once_by_either_path() {
    let s = setup();
    s.release_1_and_2();
    s.withdraw(&withdrawal(&s.env, fixture!("w_a100"), R1))
        .unwrap();
    let now = s.env.ledger().timestamp();
    s.env.ledger().set_timestamp(now + WINDOW);
    s.designate_estate(1, &Address::generate(&s.env));
    let e = exit_of(&s.env, fixture!("e_a100"));
    assert_eq!(s.exit(&e), Err(Some(PoolError::NullifierUsed)));
    // And the other way round: B's note leaves by exit, then the heir is refused.
    s.exit(&exit_of(&s.env, fixture!("e_b100"))).unwrap();
    assert_eq!(
        s.withdraw(&withdrawal(&s.env, fixture!("w_b100"), R2)),
        Err(Some(PoolError::NullifierUsed))
    );
}

// ---- Court orders ----

#[test]
fn freezing_a_released_plan_blocks_its_notes_and_not_the_others() {
    let s = setup();
    s.release_1_and_2();
    s.pool.freeze_plan(&1, &order(&s.env));
    assert_eq!(
        s.env.auths()[0].0,
        s.compliance,
        "only compliance signs a freeze"
    );
    // B's proof used a released root that still had plan 1: forgotten.
    assert_eq!(
        s.withdraw(&withdrawal(&s.env, fixture!("w_b100"), R2)),
        Err(Some(PoolError::UnknownRoot))
    );
    // Plan 2's heir proves against the new root (plan 1's slot is 0).
    let c = withdrawal(&s.env, fixture!("w_c10_after_freeze"), R2);
    assert_eq!(c.released_root, s.pool.released_root());
    assert_eq!(s.withdraw(&c), Ok(()));
    // The safety path is closed too.
    assert_eq!(
        s.exit(&exit_of(&s.env, fixture!("e_b100"))),
        Err(Some(PoolError::PlanFrozen))
    );
}

#[test]
fn unfreezing_restores_the_plan() {
    let s = setup();
    s.release_1_and_2();
    s.pool.freeze_plan(&1, &order(&s.env));
    s.pool.unfreeze_plan(&1, &order(&s.env));
    assert_eq!(
        s.withdraw(&withdrawal(&s.env, fixture!("w_b100"), R2)),
        Ok(())
    );
    assert_eq!(
        s.pool.try_unfreeze_plan(&1, &order(&s.env)),
        Err(Ok(PoolError::NotFrozen))
    );
}

#[test]
fn a_plan_frozen_before_execution_cannot_be_marked() {
    let s = setup();
    s.pool.freeze_plan(&1, &order(&s.env));
    s.execute(1);
    assert_eq!(s.pool.try_mark_released(&1), Err(Ok(PoolError::PlanFrozen)));
    // ...and the owner cannot pull the notes out while frozen either.
    let s2 = setup();
    s2.pool.freeze_plan(&3, &order(&s2.env));
    assert_eq!(
        s2.exit(&exit_of(&s2.env, fixture!("e_d10"))),
        Err(Some(PoolError::PlanFrozen))
    );
}

#[test]
fn freezing_a_note_blocks_withdraw_and_exit() {
    let s = setup();
    s.release_1_and_2();
    let w = withdrawal(&s.env, fixture!("w_a100"), R1);
    s.pool.freeze_note(&w.nullifier, &order(&s.env));
    assert_eq!(s.withdraw(&w), Err(Some(PoolError::NoteFrozen)));
    let now = s.env.ledger().timestamp();
    s.env.ledger().set_timestamp(now + WINDOW);
    s.designate_estate(1, &Address::generate(&s.env));
    assert_eq!(
        s.exit(&exit_of(&s.env, fixture!("e_a100"))),
        Err(Some(PoolError::NoteFrozen))
    );
    s.pool.unfreeze_note(&w.nullifier, &order(&s.env));
    assert_eq!(s.withdraw(&w), Ok(()));
}

#[test]
fn clawback_moves_a_frozen_note_after_the_delay() {
    let s = setup();
    s.release_1_and_2();
    let e = exit_of(&s.env, fixture!("e_b100"));
    assert_eq!(s.clawback(&e), Err(Some(PoolError::NotFrozen)));
    s.pool.freeze_plan(&1, &order(&s.env));
    assert_eq!(s.clawback(&e), Err(Some(PoolError::ClawbackTooEarly)));
    let now = s.env.ledger().timestamp();
    s.env.ledger().set_timestamp(now + DELAY);
    assert_eq!(s.clawback(&e), Ok(()));
    assert_eq!(
        s.env.auths()[0].0,
        s.compliance,
        "only compliance signs a clawback"
    );
    assert_eq!(s.token.balance(&s.court), D100);
    // The note is spent for good, even after the plan is unfrozen.
    s.pool.unfreeze_plan(&1, &order(&s.env));
    assert_eq!(
        s.withdraw(&withdrawal(&s.env, fixture!("w_b100"), R2)),
        Err(Some(PoolError::NullifierUsed))
    );
}

#[test]
fn clawback_of_a_frozen_note_needs_a_valid_exit_proof() {
    let s = setup();
    let e = exit_of(&s.env, fixture!("e_d10"));
    s.pool.freeze_note(&e.nullifier, &order(&s.env));
    let now = s.env.ledger().timestamp();
    s.env.ledger().set_timestamp(now + DELAY);
    let forged = E {
        plan_id: 1,
        ..e.clone()
    };
    assert_eq!(s.clawback(&forged), Err(Some(PoolError::InvalidProof)));
    assert_eq!(s.clawback(&e), Ok(()));
}

#[test]
fn admin_is_not_compliance() {
    // Without mocked auths, the admin's signature does not satisfy `compliance`.
    let s = setup();
    s.env.set_auths(&[]);
    let admin = s.pool.admin();
    assert_ne!(admin, s.compliance);
    assert!(s.pool.try_freeze_plan(&1, &order(&s.env)).is_err());
    assert!(s.pool.try_pause(&order(&s.env)).is_err());
    assert!(!s.pool.paused());
}

#[test]
fn pause_stops_deposits_withdrawals_exits_and_releases() {
    let s = setup();
    s.execute(1);
    s.pool.pause(&order(&s.env));
    let one = soroban_sdk::vec![&s.env, U256::from_u32(&s.env, 5)];
    assert_eq!(
        s.pool.try_deposit(&s.owners[0], &D10, &one),
        Err(Ok(PoolError::Paused))
    );
    assert_eq!(s.pool.try_mark_released(&1), Err(Ok(PoolError::Paused)));
    assert_eq!(
        s.exit(&exit_of(&s.env, fixture!("e_d10"))),
        Err(Some(PoolError::Paused))
    );
    s.pool.unpause(&order(&s.env));
    s.pool.mark_released(&1);
    assert_eq!(
        s.exit(&exit_of(&s.env, fixture!("e_d10"))),
        Ok(s.owners[2].clone())
    );
}

// ---- Issuer actions on the pool's balance (T21–T23) ----

#[test]
fn issuer_freeze_reverts_the_withdrawal_and_the_heir_retries_later() {
    let s = setup();
    s.release_1_and_2();
    s.sac.issuer().set_flag(IssuerFlags::RevocableFlag);
    let sac_admin = StellarAssetClient::new(&s.env, &s.token.address);
    sac_admin.set_authorized(&s.pool.address, &false);
    let w = withdrawal(&s.env, fixture!("w_a100"), R1);
    assert!(s.withdraw(&w).is_err());
    assert!(
        !s.pool.is_spent(&w.nullifier),
        "a failed transfer must not burn the note"
    );
    sac_admin.set_authorized(&s.pool.address, &true);
    assert_eq!(s.withdraw(&w), Ok(()));
}

#[test]
fn issuer_clawback_leaves_notes_unbacked_with_an_explicit_error() {
    // An issuer with clawback takes the whole pool balance: the deploy
    // script refuses such assets, and if one slips through the pool fails
    // with its own error instead of a SAC error.
    let s = setup_with(true);
    s.release_1_and_2();
    let sac_admin = StellarAssetClient::new(&s.env, &s.token.address);
    sac_admin.clawback(&s.pool.address, &s.pool_balance());
    let w = withdrawal(&s.env, fixture!("w_a100"), R1);
    assert_eq!(s.withdraw(&w), Err(Some(PoolError::InsufficientBalance)));
    assert!(!s.pool.is_spent(&w.nullifier));
}

#[test]
fn spends_never_exceed_notes_per_denomination() {
    let s = setup();
    s.release_1_and_2();
    s.withdraw(&withdrawal(&s.env, fixture!("w_a100"), R1))
        .unwrap();
    s.withdraw(&withdrawal(&s.env, fixture!("w_b100"), R2))
        .unwrap();
    let (n, spent, _) = s.pool.note_tree(&D100);
    assert_eq!((n, spent), (2, 2));
    assert_eq!(s.pool_balance(), 3 * D10);
}

#[test]
fn privileged_operations_require_the_assigned_role() {
    use soroban_sdk::{
        testutils::{MockAuth, MockAuthInvoke},
        IntoVal,
    };

    let s = setup();
    let admin = s.pool.admin();
    let order = order(&s.env);
    let plan_id = 1u64;
    let nullifier = U256::from_u32(&s.env, 1);
    let next = Address::generate(&s.env);
    let wasm = s
        .env
        .deployer()
        .upload_contract_wasm(note_verifier_wasm::WASM);
    s.pool.freeze_plan(&plan_id, &order);
    s.pool.pause(&order);

    macro_rules! denied {
        ($method:ident, $name:literal, $signer:expr, $($arg:expr),+) => {{
            s.env.set_auths(&[]);
            assert!(s.pool.$method($(&$arg),+).is_err(), "{} without authorization", $name);
            let args = ($($arg.clone(),)+).into_val(&s.env);
            let auth = MockAuthInvoke {
                contract: &s.pool.address, fn_name: $name, args, sub_invokes: &[],
            };
            let entries = [MockAuth { address: &$signer, invoke: &auth }];
            let client = s.pool.mock_auths(&entries);
            assert!(client.$method($(&$arg),+).is_err(), "{} with the other role", $name);
        }};
    }

    denied!(try_unfreeze_plan, "unfreeze_plan", admin, plan_id, order);
    denied!(try_freeze_note, "freeze_note", admin, nullifier, order);
    denied!(try_set_compliance, "set_compliance", admin, next);
    denied!(try_unpause, "unpause", admin, order);
    denied!(try_upgrade, "upgrade", s.compliance, wasm);
}

#[test]
fn exit_and_clawback_reject_non_canonical_nullifiers() {
    let s = setup();
    let e = exit_of(&s.env, fixture!("e_d10"));
    let alias = E {
        nullifier: e.nullifier.add(&fr_modulus(&s.env)),
        ..e.clone()
    };
    assert_eq!(s.exit(&alias), Err(Some(PoolError::NonCanonicalNullifier)));
    s.pool.freeze_plan(&e.plan_id, &order(&s.env));
    s.env
        .ledger()
        .set_timestamp(s.env.ledger().timestamp() + DELAY);
    assert_eq!(
        s.clawback(&alias),
        Err(Some(PoolError::NonCanonicalNullifier))
    );
    assert_eq!(s.clawback(&e), Ok(()));
}

#[test]
fn exhausted_denomination_rejects_an_otherwise_valid_note() {
    let s = setup();
    s.release_1_and_2();
    // Reach the counter guard independently of the proof and replay guards.
    s.env.as_contract(&s.pool.address, || {
        let mut tree = Pool::tree(&s.env, D100);
        tree.spent = tree.next_index;
        Pool::save_tree(&s.env, D100, &tree);
    });
    let balance = s.pool_balance();
    let w = withdrawal(&s.env, fixture!("w_a100"), R1);
    assert_eq!(s.withdraw(&w), Err(Some(PoolError::PoolInvariant)));
    assert_eq!(s.pool_balance(), balance);
}
