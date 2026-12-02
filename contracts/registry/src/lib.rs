//! Registro: guarda os planos de herança (quem é o titular e as regras).
//!
//! O estado do plano (ativo, carência, executado) fica no Gatilho e o dinheiro
//! no Cofre. O Registro só guarda configuração, e só aceita mudanças enquanto o
//! Gatilho diz que o plano está ativo.
#![no_std]
use heranca_types::{Plan, PlanConfig, PlanState, TriggerClient};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, Address, BytesN, Env, U256,
};

/// Módulo do corpo escalar do BLS12-381 (r), big-endian.
const FR_MODULUS_BE: [u8; 32] = [
    0x73, 0xed, 0xa7, 0x53, 0x29, 0x9d, 0x7d, 0x48, 0x33, 0x39, 0xd8, 0x08, 0x09, 0xa1, 0xd8, 0x05,
    0x53, 0xbd, 0xa4, 0x02, 0xff, 0xfe, 0x5b, 0xfe, 0xff, 0xff, 0xff, 0xff, 0x00, 0x00, 0x00, 0x01,
];

pub const MAX_GUARDIANS: u32 = 10;

// TTL: o máximo da rede é ~180 dias, menos que a vida de um plano de herança.
// As chamadas dos usuários renovam só as entradas do próprio plano (pequenas e
// baratas). O código e a instância do contrato, cujo aluguel é proporcional ao
// tamanho do WASM, só são renovados em `bump`, que o keeper chama: assim um
// herdeiro nunca paga o aluguel do contrato. Entrada arquivada não some:
// precisa ser restaurada (com taxa) antes do próximo uso.
pub const TTL_THRESHOLD: u32 = 518_400; // ~30 dias
pub const TTL_EXTEND: u32 = 3_110_400; // ~180 dias

/// Códigos na faixa 200+ para não colidir com os erros da SAC (1–13) nem com os
/// de outros contratos do protocolo quando o erro se propaga entre contratos.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum RegistryError {
    AdminNotSet = 201,
    PlanNotFound = 202,
    InvalidRoot = 203,
    NotLinked = 204,
    AlreadyLinked = 205,
    InvalidGuardians = 206,
    InvalidThreshold = 207,
    InvalidPeriod = 208,
    PlanNotActive = 209,
    AssetChange = 210,
}

#[derive(Clone)]
#[contracttype]
pub enum DataKey {
    Admin,
    Trigger,
    NextId,
    Plan(u64),
}

#[contractevent(topics = ["plan_created"])]
pub struct PlanCreated {
    #[topic]
    pub plan_id: u64,
    pub owner: Address,
    pub asset: Address,
    pub estate_mode: bool,
}

#[contractevent(topics = ["plan_updated"])]
pub struct PlanUpdated {
    #[topic]
    pub plan_id: u64,
}

#[contract]
pub struct Registry;

#[contractimpl]
impl Registry {
    pub fn __constructor(env: Env, admin: Address) {
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::NextId, &1u64);
    }

    pub fn admin(env: Env) -> Result<Address, RegistryError> {
        env.storage().instance().get(&DataKey::Admin).ok_or(RegistryError::AdminNotSet)
    }

    /// Chamado pelo `ctg wire` (postDeploy): fecha o ciclo Registro ↔ Gatilho.
    /// Idempotente com o mesmo endereço; trocar depois de gravado é recusado.
    pub fn set_trigger(env: Env, trigger: Address) -> Result<(), RegistryError> {
        Self::admin(env.clone())?.require_auth();
        if let Some(cur) = env.storage().instance().get::<_, Address>(&DataKey::Trigger) {
            return if cur == trigger { Ok(()) } else { Err(RegistryError::AlreadyLinked) };
        }
        env.storage().instance().set(&DataKey::Trigger, &trigger);
        bump_instance(&env);
        Ok(())
    }

    pub fn trigger(env: Env) -> Result<Address, RegistryError> {
        env.storage().instance().get(&DataKey::Trigger).ok_or(RegistryError::NotLinked)
    }

    /// Cria o plano e o registra no Gatilho (estado `Active`). O plano é um
    /// ato unilateral do titular: herdeiros e guardiões não assinam nada.
    pub fn create_plan(env: Env, owner: Address, config: PlanConfig) -> Result<u64, RegistryError> {
        owner.require_auth();
        validate(&env, &owner, &config)?;
        let trigger = Self::trigger(env.clone())?;

        let id: u64 = env.storage().instance().get(&DataKey::NextId).unwrap_or(1);
        env.storage().instance().set(&DataKey::NextId, &(id + 1));

        let estate_mode = config.estate.is_some();
        let asset = config.asset.clone();
        save(&env, id, &Plan { owner: owner.clone(), config });
        TriggerClient::new(&env, &trigger).register(&id, &owner);

        PlanCreated { plan_id: id, owner, asset, estate_mode }.publish(&env);
        Ok(id)
    }

    /// O titular muda herdeiros, guardiões, prazos ou destino enquanto o plano
    /// está ativo (pergunta ao Gatilho). O ativo não muda: o Cofre já tem saldo nele.
    pub fn update_plan(env: Env, plan_id: u64, config: PlanConfig) -> Result<(), RegistryError> {
        let plan = Self::get_plan(env.clone(), plan_id)?;
        plan.owner.require_auth();
        if config.asset != plan.config.asset {
            return Err(RegistryError::AssetChange);
        }
        validate(&env, &plan.owner, &config)?;
        let status = TriggerClient::new(&env, &Self::trigger(env.clone())?).state(&plan_id);
        if status.state != PlanState::Active {
            return Err(RegistryError::PlanNotActive);
        }
        save(&env, plan_id, &Plan { owner: plan.owner, config });
        PlanUpdated { plan_id }.publish(&env);
        Ok(())
    }

    /// Lido pelo Gatilho e pelo Cofre a cada operação; renova o TTL do plano.
    pub fn get_plan(env: Env, plan_id: u64) -> Result<Plan, RegistryError> {
        let key = DataKey::Plan(plan_id);
        let plan = env.storage().persistent().get(&key).ok_or(RegistryError::PlanNotFound)?;
        env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
        Ok(plan)
    }

    /// Renova o TTL do plano, da instância e do código. Sem autorização: só
    /// prolonga a vida dos dados. Quem chama (o keeper) paga o aluguel.
    pub fn bump(env: Env, plan_id: u64) -> Result<(), RegistryError> {
        Self::get_plan(env.clone(), plan_id)?;
        bump_instance(&env);
        Ok(())
    }

    /// Exigido pelo `ctg upgrade`: troca o WASM mantendo o contractId.
    pub fn upgrade(env: Env, new_wasm_hash: BytesN<32>) -> Result<(), RegistryError> {
        Self::admin(env.clone())?.require_auth();
        env.deployer().update_current_contract_wasm(new_wasm_hash);
        Ok(())
    }
}

fn validate(env: &Env, owner: &Address, c: &PlanConfig) -> Result<(), RegistryError> {
    let n = c.guardians.len();
    if n == 0 || n > MAX_GUARDIANS {
        return Err(RegistryError::InvalidGuardians);
    }
    for (i, g) in c.guardians.iter().enumerate() {
        // O titular não confirma a própria morte; guardião repetido valeria dois votos.
        if &g == owner || c.guardians.iter().skip(i + 1).any(|o| o == g) {
            return Err(RegistryError::InvalidGuardians);
        }
    }
    if c.threshold == 0 || c.threshold > n {
        return Err(RegistryError::InvalidThreshold);
    }
    if c.inactivity_secs == 0 || c.grace_secs == 0 {
        return Err(RegistryError::InvalidPeriod);
    }
    if c.estate.is_none() {
        // Modo ZK: a raiz precisa ser canônica (< r) e diferente de zero.
        let modulus = U256::from_be_bytes(env, &BytesN::from_array(env, &FR_MODULUS_BE).into());
        if c.beneficiaries_root >= modulus || c.beneficiaries_root == U256::from_u32(env, 0) {
            return Err(RegistryError::InvalidRoot);
        }
    }
    Ok(())
}

fn save(env: &Env, id: u64, plan: &Plan) {
    let key = DataKey::Plan(id);
    env.storage().persistent().set(&key, plan);
    env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
}

fn bump_instance(env: &Env) {
    env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
}
