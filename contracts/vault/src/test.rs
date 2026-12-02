//! Testes de integração: Registro (nativo) + verificador real (WASM gerado por
//! `ctg build verifier`, com a chave embutida) + Cofre + SAC de teste.
//! As provas em `test_fixtures/` vêm de `scripts/prove-heir.sh` (plano 1,
//! partes 60/40; destinos são endereços C fixos, que recebem pela SAC sem trustline).
extern crate std;

use crate::{recipient_hash, Proof, Vault, VaultClient, VaultError};
use heranca_types::PlanConfig;
use trigger::Trigger;
use ark_bls12_381::{Fq, Fq2};
use ark_serialize::CanonicalSerialize;
use core::str::FromStr;
use registry::{Registry, RegistryClient};
use serde_json::Value;
use soroban_sdk::{
    crypto::bls12_381::{Bls12381G1Affine as G1Affine, Bls12381G2Affine as G2Affine, G1_SERIALIZED_SIZE, G2_SERIALIZED_SIZE},
    testutils::{Address as _, IssuerFlags, StellarAssetContract},
    token::{StellarAssetClient, TokenClient},
    Address, Env, String as SString, U256,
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
    // decimal → 32 bytes big-endian (multiplica por 10 e soma, byte a byte)
    let mut buf = [0u8; 32];
    for d in s.trim().bytes() {
        let mut carry = (d - b'0') as u32;
        for byte in buf.iter_mut().rev() {
            let v = *byte as u32 * 10 + carry;
            *byte = v as u8;
            carry = v >> 8;
        }
        assert_eq!(carry, 0, "número maior que 256 bits");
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

const DEPOSIT: i128 = 1_000_0000000; // 1.000 unidades com 7 casas

/// Plano no modo ZK com a raiz das fixtures. Os testes deste crate chamam
/// `vault.release` direto com a autorização do Gatilho simulada; o ciclo real
/// (carência, guardiões, execute) é testado no crate `trigger`.
fn zk_config(env: &Env, asset: &Address) -> PlanConfig {
    PlanConfig {
        asset: asset.clone(),
        beneficiaries_root: dec_u256(env, ROOT),
        estate: None,
        guardians: soroban_sdk::vec![env, Address::generate(env), Address::generate(env)],
        threshold: 2,
        inactivity_secs: 60,
        grace_secs: 60,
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
    // o que o `ctg wire` faz: fecha os ciclos com o Gatilho
    registry.set_trigger(&trigger);
    vault.set_trigger(&trigger);

    let plan_id = registry.create_plan(&owner, &zk_config(&env, &sac.address()));
    assert_eq!(plan_id, 1, "as provas de teste foram geradas para o plano 1");
    vault.deposit(&plan_id, &owner, &DEPOSIT);

    let h0 = claim_fixture(&env, H0_PROOF, H0_PUBLIC, H0_TO);
    let h1 = claim_fixture(&env, H1_PROOF, H1_PUBLIC, H1_TO);
    let token = TokenClient::new(&env, &sac.address());
    Setup { env, vault, registry, token, sac, owner, trigger, plan_id, h0, h1 }
}

/// Ok(valor pago) | Err(Some(erro do contrato)) | Err(None) (falha do host, ex.: transferência)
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
    // Front-running: alguém copia a prova do mempool e troca o destino.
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
    // Trocar o nullifier para driblar o controle de replay invalida a prova.
    let s = setup();
    s.vault.release(&s.plan_id);
    assert_eq!(claim(&s, &s.h0), Ok(600_0000000));
    let forged = Claim { nullifier: U256::from_u32(&s.env, 7), ..claim_fixture(&s.env, H0_PROOF, H0_PUBLIC, H0_TO) };
    assert_eq!(claim(&s, &forged), Err(Some(VaultError::InvalidProof)));
}

#[test]
fn proof_from_another_plan_is_rejected() {
    // Plano 2 com a MESMA raiz: a prova do plano 1 não vale lá (nullifier e plan_id amarrados).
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
    // Prova de outro herdeiro com os sinais do herdeiro 0.
    let s = setup();
    s.vault.release(&s.plan_id);
    let mixed = Claim { proof: claim_fixture(&s.env, H1_PROOF, H1_PUBLIC, H1_TO).proof, ..claim_fixture(&s.env, H0_PROOF, H0_PUBLIC, H0_TO) };
    assert_eq!(claim(&s, &mixed), Err(Some(VaultError::InvalidProof)));
}

#[test]
fn only_trigger_can_release() {
    let s = setup();
    s.env.mock_auths(&[]); // sem autorizações simuladas
    assert!(s.vault.try_release(&s.plan_id).is_err());
    assert!(!s.vault.plan_state(&s.plan_id).released);
    // e quem autorizou o release nos outros testes foi o endereço do Gatilho:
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
    let cfg = PlanConfig { estate: Some(estate.clone()), ..zk_config(&s.env, &s.token.address) };
    let plan = s.registry.create_plan(&s.owner, &cfg);
    StellarAssetClient::new(&s.env, &s.token.address).mint(&s.owner, &DEPOSIT);
    s.vault.deposit(&plan, &s.owner, &DEPOSIT);
    assert_eq!(s.vault.try_claim_estate(&plan), Err(Ok(VaultError::NotReleased)));
    s.vault.release(&plan);

    let c = &s.h0;
    assert_eq!(
        s.vault.try_claim_zk(&plan, &c.recipient, &c.bps, &c.nullifier, &c.proof),
        Err(Ok(VaultError::EstateMode))
    );
    assert_eq!(s.vault.claim_estate(&plan), DEPOSIT);
    assert_eq!(s.token.balance(&estate), DEPOSIT);
    assert_eq!(s.vault.try_claim_estate(&plan), Err(Ok(VaultError::NothingToClaim)));
    // e o plano ZK não aceita claim_estate
    s.vault.release(&s.plan_id);
    assert_eq!(s.vault.try_claim_estate(&s.plan_id), Err(Ok(VaultError::NotEstateMode)));
}

#[test]
fn failed_payout_reverts_atomically() {
    // Se a transferência ao destino falhar, a transação inteira reverte: o
    // nullifier não fica gravado e o herdeiro pode reclamar de novo depois.
    // Aqui a falha vem de um saldo desautorizado pelo emissor; em testnet o
    // mesmo vale para uma conta G sem trustline (erro 13 da SAC).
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

/// Módulo r do corpo escalar do BLS12-381.
fn fr_modulus(env: &Env) -> U256 {
    dec_u256(env, "52435875175126190479447740508185965837690552500527637822603658699938581184513")
}

#[test]
fn non_canonical_nullifier_cannot_double_claim() {
    // nullifier + r representa o mesmo elemento do corpo: a prova continua
    // válida, mas a chave de armazenamento seria outra. Sem a checagem de
    // forma canônica, o herdeiro de 40% reclamaria duas vezes (80%).
    let s = setup();
    s.vault.release(&s.plan_id);
    assert_eq!(claim(&s, &s.h1), Ok(400_0000000));
    let alias = Claim { nullifier: s.h1.nullifier.add(&fr_modulus(&s.env)), ..claim_fixture(&s.env, H1_PROOF, H1_PUBLIC, H1_TO) };
    assert_eq!(claim(&s, &alias), Err(Some(VaultError::NonCanonicalNullifier)));
    assert_eq!(s.token.balance(&s.h1.recipient), 400_0000000);
}

#[test]
fn bump_renews_vault_and_registry_ttls() {
    // O ambiente de teste da SDK não bloqueia acesso a entradas expiradas, então
    // medimos o TTL direto: depois de ~150 dias parado, `bump` devolve o TTL
    // cheio à instância do Cofre, ao estado do plano e ao plano no Registro.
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
    s.vault.bump(&s.plan_id); // linha de base: tudo com TTL cheio
    let fresh = ttls(&s.env);
    s.env.ledger().with_mut(|l| l.sequence_number += 2_600_000); // ~150 dias
    let stale = ttls(&s.env);
    assert!(stale.0 < fresh.0 && stale.1 < fresh.1 && stale.2 < fresh.2);

    // Uma chamada de usuário (depósito) não paga o aluguel da instância do
    // contrato: o TTL da instância continua baixo.
    StellarAssetClient::new(&s.env, &s.token.address).mint(&s.owner, &1);
    s.vault.deposit(&s.plan_id, &s.owner, &1);
    assert_eq!(ttls(&s.env).0, stale.0, "deposit não deve renovar a instância");

    s.vault.bump(&s.plan_id);
    assert_eq!(ttls(&s.env), fresh);
}
