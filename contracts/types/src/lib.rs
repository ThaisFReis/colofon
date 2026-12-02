//! Tipos e interfaces compartilhados entre os contratos do protocolo.
//!
//! Os contratos não importam uns aos outros (dois `#[contract]` no mesmo WASM
//! colidem nas funções exportadas). Em vez disso, este crate define as structs
//! que cruzam a fronteira e os clientes (`#[contractclient]`) de cada contrato,
//! para que uma mudança de campo quebre a compilação, não a execução.
#![no_std]
use soroban_sdk::{
    contractclient, contracttype,
    crypto::bls12_381::{Bls12381G1Affine as G1Affine, Bls12381G2Affine as G2Affine},
    Address, Env, U256, Vec,
};

/// Parâmetros de um plano, escolhidos pelo titular.
#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct PlanConfig {
    /// Ativo do Cofre (endereço da SAC). Imutável depois da criação.
    pub asset: Address,
    /// Raiz da árvore de herdeiros (modo ZK). Ignorada no modo espólio.
    pub beneficiaries_root: U256,
    /// Conta do espólio (inventariante + herdeiros). `Some` = modo espólio:
    /// o Cofre paga tudo a ela e o `claim_zk` fica desligado.
    pub estate: Option<Address>,
    /// Quem confirma o óbito (1 a 10, sem repetição, sem o titular).
    pub guardians: Vec<Address>,
    /// Confirmações exigidas (1..=guardiões).
    pub threshold: u32,
    /// Tempo sem check-in até a carência poder ser aberta.
    pub inactivity_secs: u64,
    /// Duração da carência, em que o titular ainda pode cancelar.
    pub grace_secs: u64,
}

#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct Plan {
    pub owner: Address,
    pub config: PlanConfig,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[contracttype]
pub enum PlanState {
    Active = 0,
    Grace = 1,
    Executed = 2,
    Revoked = 3,
}

#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct PlanStatus {
    pub state: PlanState,
    pub last_check_in: u64,
    pub grace_started: u64,
    pub confirmations: Vec<Address>,
}

/// Mesmo formato do `Proof` do verificador gerado pelo `ctg zk init`.
#[derive(Clone)]
#[contracttype]
pub struct Proof {
    pub a: G1Affine,
    pub b: G2Affine,
    pub c: G1Affine,
}

#[contractclient(name = "RegistryClient")]
pub trait RegistryInterface {
    fn get_plan(env: Env, plan_id: u64) -> Plan;
}

#[contractclient(name = "TriggerClient")]
pub trait TriggerInterface {
    fn register(env: Env, plan_id: u64, owner: Address);
    fn state(env: Env, plan_id: u64) -> PlanStatus;
}

#[contractclient(name = "VaultClient")]
pub trait VaultInterface {
    fn release(env: Env, plan_id: u64);
}

#[contractclient(name = "VerifierClient")]
pub trait VerifierInterface {
    /// Verifica com a chave embutida por `ctg zk build --embed-vk`.
    fn verify_proof_embedded(env: Env, proof: Proof, pub_signals: Vec<soroban_sdk::crypto::bls12_381::Bls12381Fr>) -> bool;
}
