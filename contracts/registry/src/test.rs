//! Registry tests on its own, with a mock Trigger: who may change what, and when.
//! The real Registry + Trigger + Vault interplay is tested in the `trigger` crate.
extern crate std;

use crate::{Registry, RegistryClient, RegistryError};
use heranca_types::{Destination, PlanConfig, PlanState, PlanStatus};
use soroban_sdk::{
    contract, contractimpl, contracttype,
    testutils::{Address as _, MockAuth, MockAuthInvoke},
    vec, Address, BytesN, Env, IntoVal, U256, Vec,
};

#[contracttype]
enum MockKey {
    State,
    Registered(u64),
}

#[contract]
struct MockTrigger;

#[contractimpl]
impl MockTrigger {
    pub fn register(env: Env, plan_id: u64, owner: Address) {
        env.storage().instance().set(&MockKey::Registered(plan_id), &owner);
    }
    pub fn state(env: Env, _plan_id: u64) -> PlanStatus {
        let state: u32 = env.storage().instance().get(&MockKey::State).unwrap_or(0);
        PlanStatus {
            state: match state { 0 => PlanState::Active, 1 => PlanState::Grace, 2 => PlanState::Executed, _ => PlanState::Revoked },
            last_check_in: 0,
            grace_started: 0,
            confirmations: Vec::new(&env),
        }
    }
    pub fn estate_of(_env: Env, _plan_id: u64) -> Option<(Address, BytesN<32>)> {
        None
    }
    pub fn set_state(env: Env, state: u32) {
        env.storage().instance().set(&MockKey::State, &state);
    }
}

struct S<'a> {
    env: Env,
    registry: RegistryClient<'a>,
    trigger: Address,
    admin: Address,
    owner: Address,
    guardians: Vec<Address>,
    asset: Address,
}

fn setup<'a>() -> S<'a> {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let owner = Address::generate(&env);
    let guardians = vec![&env, Address::generate(&env), Address::generate(&env), Address::generate(&env)];
    let asset = Address::generate(&env);
    let registry_id = env.register(Registry, (admin.clone(),));
    let trigger = env.register(MockTrigger, ());
    let registry = RegistryClient::new(&env, &registry_id);
    registry.set_trigger(&trigger);
    S { env, registry, trigger, admin, owner, guardians, asset }
}

fn config(s: &S) -> PlanConfig {
    PlanConfig {
        asset: s.asset.clone(),
        destination: Destination::Designated,
        guardians: s.guardians.clone(),
        threshold: 2,
        inactivity_secs: 90 * 86_400,
        grace_secs: 30 * 86_400,
        challenge_secs: 7 * 86_400,
        claim_window_secs: 180 * 86_400,
    }
}

#[test]
fn create_plan_assigns_sequential_ids_and_registers_in_the_trigger() {
    let s = setup();
    assert_eq!(s.registry.create_plan(&s.owner, &config(&s)), 1);
    assert_eq!(s.registry.create_plan(&s.owner, &config(&s)), 2);
    let owner_of: Address = s.env.as_contract(&s.trigger, || {
        s.env.storage().instance().get(&MockKey::Registered(2)).unwrap()
    });
    assert_eq!(owner_of, s.owner);
    assert_eq!(s.registry.get_plan(&2).owner, s.owner);
}

#[test]
fn set_trigger_is_idempotent_but_not_rewritable() {
    let s = setup();
    s.registry.set_trigger(&s.trigger); // same address: fine
    let other = Address::generate(&s.env);
    assert_eq!(s.registry.try_set_trigger(&other), Err(Ok(RegistryError::AlreadyLinked)));
    assert_eq!(s.registry.trigger(), s.trigger);
}

#[test]
fn only_the_admin_can_link_the_trigger() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let stranger = Address::generate(&env);
    let registry_id = env.register(Registry, (admin.clone(),));
    let registry = RegistryClient::new(&env, &registry_id);
    let trigger = Address::generate(&env);
    // Only a stranger authorizes: the call must not go through.
    env.mock_auths(&[MockAuth {
        address: &stranger,
        invoke: &MockAuthInvoke { contract: &registry_id, fn_name: "set_trigger", args: (trigger.clone(),).into_val(&env), sub_invokes: &[] },
    }]);
    assert!(registry.try_set_trigger(&trigger).is_err());
    assert_eq!(registry.try_trigger(), Err(Ok(RegistryError::NotLinked)));
}

#[test]
fn update_plan_works_only_while_active() {
    let s = setup();
    let id = s.registry.create_plan(&s.owner, &config(&s));
    let mut changed = config(&s);
    changed.threshold = 3;
    s.registry.update_plan(&id, &changed);
    assert_eq!(s.registry.get_plan(&id).config.threshold, 3);

    for state in [1u32, 2, 3] {
        s.env.as_contract(&s.trigger, || s.env.storage().instance().set(&MockKey::State, &state));
        assert_eq!(s.registry.try_update_plan(&id, &changed), Err(Ok(RegistryError::PlanNotActive)), "state {state}");
    }
}

#[test]
fn update_plan_needs_the_owner_and_cannot_change_the_asset() {
    let s = setup();
    let id = s.registry.create_plan(&s.owner, &config(&s));
    let mut other_asset = config(&s);
    other_asset.asset = Address::generate(&s.env);
    assert_eq!(s.registry.try_update_plan(&id, &other_asset), Err(Ok(RegistryError::AssetChange)));

    // A stranger's authorization is not the owner's.
    let stranger = Address::generate(&s.env);
    let changed = config(&s);
    s.env.mock_auths(&[MockAuth {
        address: &stranger,
        invoke: &MockAuthInvoke { contract: &s.registry.address, fn_name: "update_plan", args: (id, changed.clone()).into_val(&s.env), sub_invokes: &[] },
    }]);
    assert!(s.registry.try_update_plan(&id, &changed).is_err());
    let _ = &s.admin;
}

#[test]
fn invalid_guardians_threshold_periods_and_root_are_rejected() {
    let s = setup();
    let mut c = config(&s);
    c.guardians = Vec::new(&s.env);
    assert_eq!(s.registry.try_create_plan(&s.owner, &c), Err(Ok(RegistryError::InvalidGuardians)));

    let mut c = config(&s);
    c.guardians = vec![&s.env, s.owner.clone(), s.guardians.get(0).unwrap()]; // the owner cannot be a guardian
    assert_eq!(s.registry.try_create_plan(&s.owner, &c), Err(Ok(RegistryError::InvalidGuardians)));

    let mut c = config(&s);
    let g = s.guardians.get(0).unwrap();
    c.guardians = vec![&s.env, g.clone(), g]; // duplicate guardian = two votes
    assert_eq!(s.registry.try_create_plan(&s.owner, &c), Err(Ok(RegistryError::InvalidGuardians)));

    let mut c = config(&s);
    c.threshold = 4;
    assert_eq!(s.registry.try_create_plan(&s.owner, &c), Err(Ok(RegistryError::InvalidThreshold)));
    c.threshold = 0;
    assert_eq!(s.registry.try_create_plan(&s.owner, &c), Err(Ok(RegistryError::InvalidThreshold)));

    let mut c = config(&s);
    c.grace_secs = 0;
    assert_eq!(s.registry.try_create_plan(&s.owner, &c), Err(Ok(RegistryError::InvalidPeriod)));

    let mut c = config(&s);
    c.destination = Destination::Heirs(U256::from_u32(&s.env, 0));
    assert_eq!(s.registry.try_create_plan(&s.owner, &c), Err(Ok(RegistryError::InvalidRoot)));
}

#[test]
fn unknown_plan_is_not_found() {
    let s = setup();
    assert_eq!(s.registry.try_get_plan(&999), Err(Ok(RegistryError::PlanNotFound)));
}
