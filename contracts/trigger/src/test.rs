//! Testes de integração: Registro + Gatilho + Cofre + SAC no mesmo Env, com
//! as chamadas reais entre contratos (create_plan → register, execute → release,
//! update_plan → state). Planos no modo espólio, para não depender de provas ZK
//! (o `claim_zk` é testado no crate `vault`).
extern crate std;

use crate::{Trigger, TriggerClient, TriggerError};
use heranca_types::{PlanConfig, PlanState};
use registry::{Registry, RegistryClient, RegistryError};
use soroban_sdk::{
    testutils::{Address as _, Ledger as _, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    vec, Address, Env, IntoVal, U256,
};
use vault::{Vault, VaultClient, VaultError};

const DEPOSIT: i128 = 1_000_0000000;
const INACTIVITY: u64 = 90 * 86_400;
const GRACE: u64 = 30 * 86_400;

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
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|l| l.timestamp = 1_800_000_000);
    let admin = Address::generate(&env);
    let owner = Address::generate(&env);
    let guardians = [Address::generate(&env), Address::generate(&env), Address::generate(&env)];
    let estate = Address::generate(&env);
    let verifier = Address::generate(&env); // não usado no modo espólio

    let sac = env.register_stellar_asset_contract_v2(admin.clone());
    StellarAssetClient::new(&env, &sac.address()).mint(&owner, &DEPOSIT);

    // Ordem do caatinga.config.ts: registry → vault(registry, verifier) → trigger(registry, vault)
    let registry_id = env.register(Registry, (admin.clone(),));
    let vault_id = env.register(Vault, (admin.clone(), registry_id.clone(), verifier));
    let trigger_id = env.register(Trigger, (admin.clone(), registry_id.clone(), vault_id.clone()));
    let registry = RegistryClient::new(&env, &registry_id);
    let vault = VaultClient::new(&env, &vault_id);
    // ctg wire (postDeploy)
    registry.set_trigger(&trigger_id);
    vault.set_trigger(&trigger_id);

    let cfg = config(&env, &sac.address(), &guardians, &estate);
    let plan = registry.create_plan(&owner, &cfg);
    vault.deposit(&plan, &owner, &DEPOSIT);

    S {
        trigger: TriggerClient::new(&env, &trigger_id),
        token: TokenClient::new(&env, &sac.address()),
        env, registry, vault, owner, guardians, estate, plan,
    }
}

fn config(env: &Env, asset: &Address, g: &[Address; 3], estate: &Address) -> PlanConfig {
    PlanConfig {
        asset: asset.clone(),
        beneficiaries_root: U256::from_u32(env, 0),
        estate: Some(estate.clone()),
        guardians: vec![env, g[0].clone(), g[1].clone(), g[2].clone()],
        threshold: 2,
        inactivity_secs: INACTIVITY,
        grace_secs: GRACE,
    }
}

fn advance(s: &S, secs: u64) {
    s.env.ledger().with_mut(|l| l.timestamp += secs);
}

fn state(s: &S) -> PlanState {
    s.trigger.state(&s.plan).state
}

/// Leva o plano até a carência aberta.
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
    s.trigger.start_grace(&s.plan); // idempotente: o keeper pode repetir
    assert_eq!(state(&s), PlanState::Grace);
}

#[test]
fn check_in_during_grace_cancels_and_clears_confirmations() {
    // Titular internado, viagem, celular perdido: ele volta e cancela tudo.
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
    // e a contagem de inatividade recomeça do check-in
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
        "confirmar fora da carência"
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
    // Só a assinatura de outra conta: a do guardião não está presente.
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
    assert!(matches!(res, Err(Err(_))), "esperava falha de autorização do host, veio {res:?}");
}

#[test]
fn only_the_registry_can_register_a_plan() {
    let s = setup();
    s.env.mock_auths(&[]);
    let res = s.trigger.try_register(&99, &s.owner);
    assert!(matches!(res, Err(Err(_))), "esperava falha de autorização do host, veio {res:?}");
}

#[test]
fn only_the_trigger_can_release_the_vault() {
    // Autorização entre contratos: o Cofre só aceita release vindo do Gatilho.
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
    assert!(matches!(res, Err(Err(_))), "esperava falha de autorização do host, veio {res:?}");
    assert!(!s.vault.plan_state(&s.plan).released);
}

#[test]
fn execute_release_works_without_any_signature() {
    // O Gatilho autoriza o Cofre por ser o chamador direto: nenhuma conta
    // precisa assinar o execute (o keeper ou qualquer pessoa pode enviar).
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
    // Registro pergunta ao Gatilho (chamada entre contratos) antes de mudar.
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
    let zk_zero_root = PlanConfig { estate: None, ..base.clone() };
    assert_eq!(bad(zk_zero_root), Err(Ok(RegistryError::InvalidRoot)));
    // raiz >= r (módulo do BLS12-381) seria reduzida no Fr e divergiria do circuito
    let r = U256::from_be_bytes(&s.env, &soroban_sdk::Bytes::from_array(&s.env, &[
        0x73, 0xed, 0xa7, 0x53, 0x29, 0x9d, 0x7d, 0x48, 0x33, 0x39, 0xd8, 0x08, 0x09, 0xa1, 0xd8, 0x05,
        0x53, 0xbd, 0xa4, 0x02, 0xff, 0xfe, 0x5b, 0xfe, 0xff, 0xff, 0xff, 0xff, 0x00, 0x00, 0x00, 0x01,
    ]));
    let non_canonical = PlanConfig { estate: None, beneficiaries_root: r, ..base.clone() };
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
