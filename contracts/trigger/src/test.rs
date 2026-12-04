//! Integration tests: Registry + Trigger + Vault + SAC in the same Env, with
//! the real cross-contract calls (create_plan → register, execute → release,
//! update_plan → state). Plans in estate mode, so they do not depend on ZK proofs
//! (`claim_zk` is tested in the `vault` crate).
extern crate std;

use crate::{Trigger, TriggerClient, TriggerError};
use heranca_types::{Destination, PlanConfig, PlanState};
use registry::{Registry, RegistryClient, RegistryError};
use soroban_sdk::{
    testutils::{Address as _, Events as _, Ledger as _, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    vec, Address, BytesN, Env, IntoVal, U256,
};
use vault::{Vault, VaultClient, VaultError};

const DEPOSIT: i128 = 1_000_0000000;
const INACTIVITY: u64 = 90 * 86_400;
const GRACE: u64 = 30 * 86_400;
const CHALLENGE: u64 = 7 * 86_400;
const CLAIM_WINDOW: u64 = 180 * 86_400;

struct S<'a> {
    env: Env,
    registry: RegistryClient<'a>,
    trigger: TriggerClient<'a>,
    vault: VaultClient<'a>,
    token: TokenClient<'a>,
    owner: Address,
    guardians: [Address; 3],
    estate: Address,
    plan: u64,
}

fn setup<'a>() -> S<'a> {
    setup_with(false)
}

/// `trust`: fixed destination; otherwise the guardians designate it.
fn setup_with<'a>(trust: bool) -> S<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|l| l.timestamp = 1_800_000_000);
    let admin = Address::generate(&env);
    let owner = Address::generate(&env);
    let guardians = [Address::generate(&env), Address::generate(&env), Address::generate(&env)];
    let estate = Address::generate(&env);
    let verifier = Address::generate(&env); // not used in estate mode

    let sac = env.register_stellar_asset_contract_v2(admin.clone());
    StellarAssetClient::new(&env, &sac.address()).mint(&owner, &DEPOSIT);

    // Order from caatinga.config.ts: registry → vault(registry, verifier) → trigger(registry, vault)
    let registry_id = env.register(Registry, (admin.clone(),));
    let vault_id = env.register(Vault, (admin.clone(), registry_id.clone(), verifier));
    let trigger_id = env.register(Trigger, (admin.clone(), registry_id.clone(), vault_id.clone()));
    let registry = RegistryClient::new(&env, &registry_id);
    let vault = VaultClient::new(&env, &vault_id);
    // ctg wire (postDeploy)
    registry.set_trigger(&trigger_id);
    vault.set_trigger(&trigger_id);

    let destination = if trust { Destination::Trust(estate.clone()) } else { Destination::Designated };
    let cfg = config(&env, &sac.address(), &guardians, destination);
    let plan = registry.create_plan(&owner, &cfg);
    vault.deposit(&plan, &owner, &DEPOSIT);

    S {
        trigger: TriggerClient::new(&env, &trigger_id),
        token: TokenClient::new(&env, &sac.address()),
        env, registry, vault, owner, guardians, estate, plan,
    }
}

fn config(env: &Env, asset: &Address, g: &[Address; 3], destination: Destination) -> PlanConfig {
    PlanConfig {
        asset: asset.clone(),
        destination,
        guardians: vec![env, g[0].clone(), g[1].clone(), g[2].clone()],
        threshold: 2,
        inactivity_secs: INACTIVITY,
        grace_secs: GRACE,
        challenge_secs: CHALLENGE,
        claim_window_secs: CLAIM_WINDOW,
    }
}

fn advance(s: &S, secs: u64) {
    s.env.ledger().with_mut(|l| l.timestamp += secs);
}

fn state(s: &S) -> PlanState {
    s.trigger.state(&s.plan).state
}

/// Brings the plan to an open grace period.
fn to_grace(s: &S) {
    advance(s, INACTIVITY);
    s.trigger.start_grace(&s.plan);
}

#[test]
fn full_lifecycle_pays_the_estate() {
    let s = setup();
    assert_eq!(state(&s), PlanState::Active);
    to_grace(&s);
    assert_eq!(state(&s), PlanState::Grace);
    s.trigger.confirm_death(&s.plan, &s.guardians[0]);
    s.trigger.confirm_death(&s.plan, &s.guardians[2]);
    advance(&s, GRACE);
    s.trigger.execute(&s.plan);

    assert_eq!(state(&s), PlanState::Executed);
    assert!(s.vault.plan_state(&s.plan).released);
    designate(&s);
    assert_eq!(s.vault.claim_estate(&s.plan), DEPOSIT);
    assert_eq!(s.token.balance(&s.estate), DEPOSIT);
}

#[test]
fn grace_cannot_start_before_inactivity_expires() {
    let s = setup();
    advance(&s, INACTIVITY - 1);
    assert_eq!(s.trigger.try_start_grace(&s.plan), Err(Ok(TriggerError::TooEarly)));
    advance(&s, 1);
    s.trigger.start_grace(&s.plan);
    s.trigger.start_grace(&s.plan); // idempotent: the keeper may repeat it
    assert_eq!(state(&s), PlanState::Grace);
}

#[test]
fn check_in_during_grace_cancels_and_clears_confirmations() {
    // Owner in hospital, traveling, lost phone: they come back and cancel everything.
    let s = setup();
    to_grace(&s);
    s.trigger.confirm_death(&s.plan, &s.guardians[0]);
    s.trigger.confirm_death(&s.plan, &s.guardians[1]);
    s.trigger.check_in(&s.plan);

    let st = s.trigger.state(&s.plan);
    assert_eq!(st.state, PlanState::Active);
    assert_eq!(st.confirmations.len(), 0);
    advance(&s, GRACE);
    assert_eq!(s.trigger.try_execute(&s.plan), Err(Ok(TriggerError::WrongState)));
    // and the inactivity countdown restarts from the check-in
    assert_eq!(s.trigger.try_start_grace(&s.plan), Err(Ok(TriggerError::TooEarly)));
}

#[test]
fn execute_requires_grace_elapsed_and_threshold() {
    let s = setup();
    to_grace(&s);
    s.trigger.confirm_death(&s.plan, &s.guardians[0]);
    assert_eq!(s.trigger.try_execute(&s.plan), Err(Ok(TriggerError::TooEarly)));
    advance(&s, GRACE);
    assert_eq!(s.trigger.try_execute(&s.plan), Err(Ok(TriggerError::ThresholdNotMet)));
    s.trigger.confirm_death(&s.plan, &s.guardians[1]);
    s.trigger.execute(&s.plan);
    assert_eq!(s.trigger.try_execute(&s.plan), Err(Ok(TriggerError::WrongState)));
}

#[test]
fn guardian_rules() {
    let s = setup();
    assert_eq!(
        s.trigger.try_confirm_death(&s.plan, &s.guardians[0]),
        Err(Ok(TriggerError::WrongState)),
        "confirm outside grace"
    );
    to_grace(&s);
    let stranger = Address::generate(&s.env);
    assert_eq!(s.trigger.try_confirm_death(&s.plan, &stranger), Err(Ok(TriggerError::NotGuardian)));
    s.trigger.confirm_death(&s.plan, &s.guardians[0]);
    assert_eq!(
        s.trigger.try_confirm_death(&s.plan, &s.guardians[0]),
        Err(Ok(TriggerError::AlreadyConfirmed))
    );
}

#[test]
fn confirm_death_requires_the_guardian_signature() {
    let s = setup();
    to_grace(&s);
    // Only another account's signature: the guardian's is not present.
    let other = Address::generate(&s.env);
    s.env.mock_auths(&[MockAuth {
        address: &other,
        invoke: &MockAuthInvoke {
            contract: &s.trigger.address,
            fn_name: "confirm_death",
            args: (s.plan, s.guardians[0].clone()).into_val(&s.env),
            sub_invokes: &[],
        },
    }]);
    let res = s.trigger.try_confirm_death(&s.plan, &s.guardians[0]);
    assert!(matches!(res, Err(Err(_))), "expected a host authorization failure, got {res:?}");
}

#[test]
fn only_the_registry_can_register_a_plan() {
    let s = setup();
    s.env.mock_auths(&[]);
    let res = s.trigger.try_register(&99, &s.owner);
    assert!(matches!(res, Err(Err(_))), "expected a host authorization failure, got {res:?}");
}

#[test]
fn only_the_trigger_can_release_the_vault() {
    // Cross-contract authorization: the Vault only accepts release coming from the Trigger.
    let s = setup();
    let attacker = Address::generate(&s.env);
    s.env.mock_auths(&[MockAuth {
        address: &attacker,
        invoke: &MockAuthInvoke {
            contract: &s.vault.address,
            fn_name: "release",
            args: (s.plan,).into_val(&s.env),
            sub_invokes: &[],
        },
    }]);
    let res = s.vault.try_release(&s.plan);
    assert!(matches!(res, Err(Err(_))), "expected a host authorization failure, got {res:?}");
    assert!(!s.vault.plan_state(&s.plan).released);
}

#[test]
fn execute_release_works_without_any_signature() {
    // The Trigger authorizes the Vault by being the direct caller: no account
    // needs to sign execute (the keeper or anyone can submit it).
    let s = setup();
    to_grace(&s);
    s.trigger.confirm_death(&s.plan, &s.guardians[0]);
    s.trigger.confirm_death(&s.plan, &s.guardians[1]);
    advance(&s, GRACE);
    s.env.mock_auths(&[]);
    s.trigger.execute(&s.plan);
    assert!(s.vault.plan_state(&s.plan).released);
}

#[test]
fn revoke_lets_the_owner_withdraw_and_blocks_execution() {
    let s = setup();
    to_grace(&s);
    s.trigger.confirm_death(&s.plan, &s.guardians[0]);
    s.trigger.confirm_death(&s.plan, &s.guardians[1]);
    s.trigger.revoke(&s.plan);
    advance(&s, GRACE);
    assert_eq!(s.trigger.try_execute(&s.plan), Err(Ok(TriggerError::WrongState)));
    s.vault.withdraw(&s.plan, &DEPOSIT);
    assert_eq!(s.token.balance(&s.owner), DEPOSIT);
}

#[test]
fn update_plan_only_while_active() {
    // The Registry asks the Trigger (cross-contract call) before changing.
    let s = setup();
    let mut cfg = s.registry.get_plan(&s.plan).config;
    cfg.threshold = 3;
    s.registry.update_plan(&s.plan, &cfg);
    assert_eq!(s.registry.get_plan(&s.plan).config.threshold, 3);

    to_grace(&s);
    cfg.threshold = 1;
    assert_eq!(s.registry.try_update_plan(&s.plan, &cfg), Err(Ok(RegistryError::PlanNotActive)));

    let other_asset = Address::generate(&s.env);
    s.trigger.check_in(&s.plan);
    let moved = PlanConfig { asset: other_asset, ..cfg };
    assert_eq!(s.registry.try_update_plan(&s.plan, &moved), Err(Ok(RegistryError::AssetChange)));
}

#[test]
fn plan_validation() {
    let s = setup();
    let base = s.registry.get_plan(&s.plan).config;
    let bad = |c: PlanConfig| s.registry.try_create_plan(&s.owner, &c);

    let owner_as_guardian = PlanConfig { guardians: vec![&s.env, s.owner.clone(), s.guardians[0].clone()], ..base.clone() };
    assert_eq!(bad(owner_as_guardian), Err(Ok(RegistryError::InvalidGuardians)));
    let duplicate = PlanConfig { guardians: vec![&s.env, s.guardians[0].clone(), s.guardians[0].clone()], threshold: 1, ..base.clone() };
    assert_eq!(bad(duplicate), Err(Ok(RegistryError::InvalidGuardians)));
    assert_eq!(bad(PlanConfig { threshold: 4, ..base.clone() }), Err(Ok(RegistryError::InvalidThreshold)));
    assert_eq!(bad(PlanConfig { threshold: 0, ..base.clone() }), Err(Ok(RegistryError::InvalidThreshold)));
    assert_eq!(bad(PlanConfig { grace_secs: 0, ..base.clone() }), Err(Ok(RegistryError::InvalidPeriod)));
    assert_eq!(bad(PlanConfig { challenge_secs: 0, ..base.clone() }), Err(Ok(RegistryError::InvalidPeriod)));
    assert_eq!(bad(PlanConfig { claim_window_secs: 0, ..base.clone() }), Err(Ok(RegistryError::InvalidPeriod)));
    let zk_zero_root = PlanConfig { destination: Destination::Heirs(U256::from_u32(&s.env, 0)), ..base.clone() };
    assert_eq!(bad(zk_zero_root), Err(Ok(RegistryError::InvalidRoot)));
    // root >= r (BLS12-381 modulus) would be reduced in Fr and diverge from the circuit
    let r = U256::from_be_bytes(&s.env, &soroban_sdk::Bytes::from_array(&s.env, &[
        0x73, 0xed, 0xa7, 0x53, 0x29, 0x9d, 0x7d, 0x48, 0x33, 0x39, 0xd8, 0x08, 0x09, 0xa1, 0xd8, 0x05,
        0x53, 0xbd, 0xa4, 0x02, 0xff, 0xfe, 0x5b, 0xfe, 0xff, 0xff, 0xff, 0xff, 0x00, 0x00, 0x00, 0x01,
    ]));
    let non_canonical = PlanConfig { destination: Destination::Heirs(r), ..base.clone() };
    assert_eq!(bad(non_canonical), Err(Ok(RegistryError::InvalidRoot)));
}

#[test]
fn vault_refuses_withdraw_after_execution() {
    let s = setup();
    to_grace(&s);
    s.trigger.confirm_death(&s.plan, &s.guardians[0]);
    s.trigger.confirm_death(&s.plan, &s.guardians[1]);
    advance(&s, GRACE);
    s.trigger.execute(&s.plan);
    assert_eq!(s.vault.try_withdraw(&s.plan, &1), Err(Ok(VaultError::AlreadyReleased)));
}

// ---- Estate designation ----

fn execute(s: &S) {
    to_grace(s);
    s.trigger.confirm_death(&s.plan, &s.guardians[0]);
    s.trigger.confirm_death(&s.plan, &s.guardians[1]);
    advance(s, GRACE);
    s.trigger.execute(&s.plan);
}

fn doc(s: &S, byte: u8) -> BytesN<32> {
    BytesN::from_array(&s.env, &[byte; 32])
}

/// Two approvals for `s.estate` and the contest window elapsed.
fn designate(s: &S) {
    let d = doc(s, 7);
    s.trigger.propose_estate(&s.plan, &s.guardians[0], &s.estate, &d);
    s.trigger.approve_estate(&s.plan, &s.guardians[1], &s.estate, &d);
    advance(s, CHALLENGE);
}

#[test]
fn designated_estate_pays_after_threshold_and_challenge_window() {
    let s = setup();
    execute(&s);
    designate(&s);
    assert_eq!(s.trigger.estate_of(&s.plan), Some((s.estate.clone(), doc(&s, 7))));
    assert_eq!(s.vault.claim_estate(&s.plan), DEPOSIT);
    assert_eq!(s.token.balance(&s.estate), DEPOSIT);
}

#[test]
fn estate_not_ready_before_window_or_without_threshold() {
    let s = setup();
    execute(&s);
    let d = doc(&s, 7);
    assert_eq!(s.vault.try_claim_estate(&s.plan), Err(Ok(VaultError::EstateNotReady)));
    s.trigger.propose_estate(&s.plan, &s.guardians[0], &s.estate, &d);
    advance(&s, CHALLENGE);
    assert_eq!(s.trigger.estate_of(&s.plan), None, "one approval is below the threshold");
    s.trigger.approve_estate(&s.plan, &s.guardians[1], &s.estate, &d);
    advance(&s, CHALLENGE - 1);
    assert_eq!(s.vault.try_claim_estate(&s.plan), Err(Ok(VaultError::EstateNotReady)));
    advance(&s, 1);
    assert_eq!(s.vault.claim_estate(&s.plan), DEPOSIT);
}

#[test]
fn designation_only_after_execution() {
    let s = setup();
    to_grace(&s);
    assert_eq!(
        s.trigger.try_propose_estate(&s.plan, &s.guardians[0], &s.estate, &doc(&s, 7)),
        Err(Ok(TriggerError::WrongState))
    );
}

#[test]
fn contest_cancels_the_proposal_and_requires_a_new_one() {
    let s = setup();
    execute(&s);
    let d = doc(&s, 7);
    s.trigger.propose_estate(&s.plan, &s.guardians[0], &s.estate, &d);
    s.trigger.approve_estate(&s.plan, &s.guardians[1], &s.estate, &d);
    s.trigger.contest_estate(&s.plan, &s.guardians[2]);
    advance(&s, CHALLENGE);
    assert_eq!(s.trigger.estate_of(&s.plan), None);
    assert_eq!(
        s.trigger.try_approve_estate(&s.plan, &s.guardians[2], &s.estate, &d),
        Err(Ok(TriggerError::NoProposal))
    );
    designate(&s);
    assert!(s.trigger.estate_of(&s.plan).is_some());
}

#[test]
fn new_proposal_resets_approvals() {
    let s = setup();
    execute(&s);
    let other = Address::generate(&s.env);
    let d = doc(&s, 7);
    s.trigger.propose_estate(&s.plan, &s.guardians[0], &s.estate, &d);
    s.trigger.approve_estate(&s.plan, &s.guardians[1], &s.estate, &d);
    s.trigger.propose_estate(&s.plan, &s.guardians[2], &other, &d);
    let p = s.trigger.estate_proposal(&s.plan).unwrap();
    assert_eq!((p.account, p.approvals.len(), p.ready_at), (other, 1, 0));
}

#[test]
fn approval_does_not_carry_over_to_a_swapped_proposal() {
    // A guardian swaps the account right before another one's approval lands.
    let s = setup();
    execute(&s);
    let attacker = Address::generate(&s.env);
    let d = doc(&s, 7);
    s.trigger.propose_estate(&s.plan, &s.guardians[0], &s.estate, &d);
    s.trigger.propose_estate(&s.plan, &s.guardians[2], &attacker, &d);
    assert_eq!(
        s.trigger.try_approve_estate(&s.plan, &s.guardians[1], &s.estate, &d),
        Err(Ok(TriggerError::ProposalMismatch))
    );
}

#[test]
fn final_designation_cannot_be_replaced_or_contested() {
    let s = setup();
    execute(&s);
    designate(&s);
    let other = Address::generate(&s.env);
    assert_eq!(
        s.trigger.try_propose_estate(&s.plan, &s.guardians[2], &other, &doc(&s, 8)),
        Err(Ok(TriggerError::EstateAlreadyFinal))
    );
    assert_eq!(
        s.trigger.try_contest_estate(&s.plan, &s.guardians[2]),
        Err(Ok(TriggerError::EstateAlreadyFinal))
    );
}

#[test]
fn only_current_guardians_count_for_designation() {
    let s = setup();
    execute(&s);
    let stranger = Address::generate(&s.env);
    let d = doc(&s, 7);
    assert_eq!(
        s.trigger.try_propose_estate(&s.plan, &stranger, &s.estate, &d),
        Err(Ok(TriggerError::NotGuardian))
    );
    s.trigger.propose_estate(&s.plan, &s.guardians[0], &s.estate, &d);
    assert_eq!(
        s.trigger.try_approve_estate(&s.plan, &s.guardians[0], &s.estate, &d),
        Err(Ok(TriggerError::AlreadyConfirmed))
    );
}

#[test]
fn trust_destination_pays_right_after_execution() {
    let s = setup_with(true);
    assert_eq!(s.trigger.estate_of(&s.plan), None, "not before execution");
    execute(&s);
    assert_eq!(
        s.trigger.try_propose_estate(&s.plan, &s.guardians[0], &s.estate, &doc(&s, 7)),
        Err(Ok(TriggerError::FixedDestination))
    );
    assert_eq!(s.vault.claim_estate(&s.plan), DEPOSIT);
    assert_eq!(s.token.balance(&s.estate), DEPOSIT);
}

#[test]
fn doc_hash_is_recorded_in_the_event() {
    let s = setup();
    execute(&s);
    s.trigger.propose_estate(&s.plan, &s.guardians[0], &s.estate, &doc(&s, 42));
    let events = std::format!("{:?}", s.env.events().all().filter_by_contract(&s.trigger.address));
    assert!(events.contains("estate_proposed"), "{events}");
    assert!(events.contains(&"2a".repeat(32)) || events.contains(&std::vec!["42"; 32].join(", ")), "{events}");
}
