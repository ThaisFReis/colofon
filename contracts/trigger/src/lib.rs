//! Gatilho: decide quando um plano pode ser executado.
//!
//! Ciclo: Active → (inatividade vence) Grace → (carência vence + maioria dos
//! guardiões) Executed. Qualquer check-in do titular durante a carência volta
//! para Active e apaga as confirmações; o titular pode revogar enquanto ativo
//! ou em carência. Só o Gatilho autoriza o Cofre a liberar (`vault.release`).
//!
//! `start_grace`, `execute` e `bump` não exigem assinatura: qualquer pessoa (em
//! geral o keeper) pode chamá-las, e o contrato só aceita quando as regras do
//! plano permitem. Nenhuma ação crítica depende de um operador.
#![no_std]
use heranca_types::{PlanState, PlanStatus, RegistryClient, VaultClient};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, vec, Address, BytesN, Env,
};

// TTL: ver o comentário no Registro (instância e código só em `bump`).
const TTL_THRESHOLD: u32 = 518_400; // ~30 dias
const TTL_EXTEND: u32 = 3_110_400; // ~180 dias

/// Faixa 300+ (Cofre 100+, Registro 200+, SAC 1–13).
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum TriggerError {
    AdminNotSet = 301,
    PlanNotFound = 302,
    AlreadyRegistered = 303,
    WrongState = 304,
    TooEarly = 305,
    NotGuardian = 306,
    AlreadyConfirmed = 307,
    ThresholdNotMet = 308,
}

#[derive(Clone)]
#[contracttype]
pub enum DataKey {
    Admin,
    Registry,
    Vault,
    Status(u64),
}

#[contractevent(topics = ["checked_in"])]
pub struct CheckedIn {
    #[topic]
    pub plan_id: u64,
    pub at: u64,
}

#[contractevent(topics = ["grace_started"])]
pub struct GraceStarted {
    #[topic]
    pub plan_id: u64,
    pub at: u64,
    pub ends_at: u64,
}

#[contractevent(topics = ["death_confirmed"])]
pub struct DeathConfirmed {
    #[topic]
    pub plan_id: u64,
    pub guardian: Address,
    pub confirmations: u32,
    pub threshold: u32,
}

#[contractevent(topics = ["executed"])]
pub struct Executed {
    #[topic]
    pub plan_id: u64,
    pub at: u64,
}

#[contractevent(topics = ["revoked"])]
pub struct Revoked {
    #[topic]
    pub plan_id: u64,
}

#[contract]
pub struct Trigger;

#[contractimpl]
impl Trigger {
    /// Registro e Cofre chegam pelo construtor (`deployArgs` com
    /// `${contracts.<nome>.contractId}` no `caatinga.config.ts`).
    pub fn __constructor(env: Env, admin: Address, registry: Address, vault: Address) {
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::Registry, &registry);
        env.storage().instance().set(&DataKey::Vault, &vault);
    }

    /// Versão do código. Sobe a cada `ctg upgrade` do Gatilho (o ID não muda).
    pub fn version(_env: Env) -> u32 {
        2
    }

    pub fn admin(env: Env) -> Result<Address, TriggerError> {
        env.storage().instance().get(&DataKey::Admin).ok_or(TriggerError::AdminNotSet)
    }

    pub fn registry(env: Env) -> Address {
        env.storage().instance().get(&DataKey::Registry).unwrap()
    }

    pub fn vault(env: Env) -> Address {
        env.storage().instance().get(&DataKey::Vault).unwrap()
    }

    /// Só o Registro registra (chamado dentro de `create_plan`).
    pub fn register(env: Env, plan_id: u64, owner: Address) -> Result<(), TriggerError> {
        Self::registry(env.clone()).require_auth();
        let _ = owner;
        let key = DataKey::Status(plan_id);
        if env.storage().persistent().has(&key) {
            return Err(TriggerError::AlreadyRegistered);
        }
        let now = env.ledger().timestamp();
        save(&env, plan_id, &PlanStatus {
            state: PlanState::Active,
            last_check_in: now,
            grace_started: 0,
            confirmations: vec![&env],
        });
        CheckedIn { plan_id, at: now }.publish(&env);
        Ok(())
    }

    /// Prova de vida do titular. Na carência, cancela a contagem e apaga as
    /// confirmações dos guardiões.
    pub fn check_in(env: Env, plan_id: u64) -> Result<(), TriggerError> {
        let plan = RegistryClient::new(&env, &Self::registry(env.clone())).get_plan(&plan_id);
        plan.owner.require_auth();
        let mut st = load(&env, plan_id)?;
        if st.state != PlanState::Active && st.state != PlanState::Grace {
            return Err(TriggerError::WrongState);
        }
        let now = env.ledger().timestamp();
        st.state = PlanState::Active;
        st.last_check_in = now;
        st.grace_started = 0;
        st.confirmations = vec![&env];
        save(&env, plan_id, &st);
        CheckedIn { plan_id, at: now }.publish(&env);
        Ok(())
    }

    /// Abre a carência quando o prazo de inatividade venceu. Qualquer pessoa
    /// pode chamar; repetir com o plano já em carência não muda nada.
    pub fn start_grace(env: Env, plan_id: u64) -> Result<(), TriggerError> {
        let plan = RegistryClient::new(&env, &Self::registry(env.clone())).get_plan(&plan_id);
        let mut st = load(&env, plan_id)?;
        match st.state {
            PlanState::Grace => return Ok(()),
            PlanState::Active => {}
            _ => return Err(TriggerError::WrongState),
        }
        let now = env.ledger().timestamp();
        if now < st.last_check_in.saturating_add(plan.config.inactivity_secs) {
            return Err(TriggerError::TooEarly);
        }
        st.state = PlanState::Grace;
        st.grace_started = now;
        save(&env, plan_id, &st);
        GraceStarted { plan_id, at: now, ends_at: now.saturating_add(plan.config.grace_secs) }.publish(&env);
        Ok(())
    }

    /// Um guardião confirma o óbito. Só vale durante a carência.
    pub fn confirm_death(env: Env, plan_id: u64, guardian: Address) -> Result<(), TriggerError> {
        guardian.require_auth();
        let plan = RegistryClient::new(&env, &Self::registry(env.clone())).get_plan(&plan_id);
        let mut st = load(&env, plan_id)?;
        if st.state != PlanState::Grace {
            return Err(TriggerError::WrongState);
        }
        if !plan.config.guardians.contains(&guardian) {
            return Err(TriggerError::NotGuardian);
        }
        if st.confirmations.contains(&guardian) {
            return Err(TriggerError::AlreadyConfirmed);
        }
        st.confirmations.push_back(guardian.clone());
        save(&env, plan_id, &st);
        DeathConfirmed {
            plan_id,
            guardian,
            confirmations: st.confirmations.len(),
            threshold: plan.config.threshold,
        }
        .publish(&env);
        Ok(())
    }

    /// Executa o plano: carência vencida + maioria dos guardiões. Marca
    /// `Executed` antes de chamar o Cofre. Qualquer pessoa pode chamar.
    pub fn execute(env: Env, plan_id: u64) -> Result<(), TriggerError> {
        let plan = RegistryClient::new(&env, &Self::registry(env.clone())).get_plan(&plan_id);
        let mut st = load(&env, plan_id)?;
        if st.state != PlanState::Grace {
            return Err(TriggerError::WrongState);
        }
        let now = env.ledger().timestamp();
        if now < st.grace_started.saturating_add(plan.config.grace_secs) {
            return Err(TriggerError::TooEarly);
        }
        // Conta só quem ainda é guardião: o titular pode ter trocado a lista.
        let valid = st.confirmations.iter().filter(|g| plan.config.guardians.contains(g)).count() as u32;
        if valid < plan.config.threshold {
            return Err(TriggerError::ThresholdNotMet);
        }
        st.state = PlanState::Executed;
        save(&env, plan_id, &st);
        VaultClient::new(&env, &Self::vault(env.clone())).release(&plan_id);
        Executed { plan_id, at: now }.publish(&env);
        Ok(())
    }

    /// O titular encerra o plano (ativo ou em carência). Depois disso o Cofre
    /// nunca libera, e o titular saca o saldo com `vault.withdraw`.
    pub fn revoke(env: Env, plan_id: u64) -> Result<(), TriggerError> {
        let plan = RegistryClient::new(&env, &Self::registry(env.clone())).get_plan(&plan_id);
        plan.owner.require_auth();
        let mut st = load(&env, plan_id)?;
        if st.state != PlanState::Active && st.state != PlanState::Grace {
            return Err(TriggerError::WrongState);
        }
        st.state = PlanState::Revoked;
        save(&env, plan_id, &st);
        Revoked { plan_id }.publish(&env);
        Ok(())
    }

    pub fn state(env: Env, plan_id: u64) -> Result<PlanStatus, TriggerError> {
        load(&env, plan_id)
    }

    /// Renova o TTL do estado do plano, da instância e do código. Sem
    /// autorização; quem chama (o keeper) paga o aluguel do contrato.
    pub fn bump(env: Env, plan_id: u64) -> Result<(), TriggerError> {
        let st = load(&env, plan_id)?;
        save(&env, plan_id, &st);
        env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
        Ok(())
    }

    pub fn upgrade(env: Env, new_wasm_hash: BytesN<32>) -> Result<(), TriggerError> {
        Self::admin(env.clone())?.require_auth();
        env.deployer().update_current_contract_wasm(new_wasm_hash);
        Ok(())
    }
}

fn load(env: &Env, plan_id: u64) -> Result<PlanStatus, TriggerError> {
    env.storage().persistent().get(&DataKey::Status(plan_id)).ok_or(TriggerError::PlanNotFound)
}

fn save(env: &Env, plan_id: u64, st: &PlanStatus) {
    let key = DataKey::Status(plan_id);
    env.storage().persistent().set(&key, st);
    env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
}

#[cfg(test)]
mod test;
