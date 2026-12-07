//! Registry: stores the inheritance plans (who the owner is and the rules).
//!
//! The plan state (active, grace, executed) lives in the Trigger and the money
//! in the Vault. The Registry only stores configuration, and only accepts changes
//! while the Trigger says the plan is active.
#![no_std]
use heranca_types::{Destination, Plan, PlanConfig, PlanState, TriggerClient};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, Address, BytesN, Env, U256,
};

/// Modulus of the BLS12-381 scalar field (r), big-endian.
const FR_MODULUS_BE: [u8; 32] = [
    0x73, 0xed, 0xa7, 0x53, 0x29, 0x9d, 0x7d, 0x48, 0x33, 0x39, 0xd8, 0x08, 0x09, 0xa1, 0xd8, 0x05,
    0x53, 0xbd, 0xa4, 0x02, 0xff, 0xfe, 0x5b, 0xfe, 0xff, 0xff, 0xff, 0xff, 0x00, 0x00, 0x00, 0x01,
];

pub const MAX_GUARDIANS: u32 = 10;

// TTL: the network maximum is ~180 days, less than the life of an inheritance plan.
// User calls only renew the entries of their own plan (small and cheap).
// The contract code and instance, whose rent is proportional to the WASM size,
// are only renewed in `bump`, which the keeper calls: this way an heir never
// pays the contract's rent. An archived entry does not disappear: it must be
// restored (for a fee) before its next use.
pub const TTL_THRESHOLD: u32 = 518_400; // ~30 days
pub const TTL_EXTEND: u32 = 3_110_400; // ~180 days

/// Codes in the 200+ range so they do not clash with the SAC errors (1–13) or with
/// those of the protocol's other contracts when an error propagates across contracts.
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

    /// Called by `ctg wire` (postDeploy): closes the Registry ↔ Trigger cycle.
    /// Idempotent with the same address; changing it once stored is refused.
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

    /// Creates the plan and registers it in the Trigger (state `Active`). The plan is a
    /// unilateral act of the owner: heirs and guardians sign nothing.
    pub fn create_plan(env: Env, owner: Address, config: PlanConfig) -> Result<u64, RegistryError> {
        owner.require_auth();
        validate(&env, &owner, &config)?;
        let trigger = Self::trigger(env.clone())?;

        let id: u64 = env.storage().instance().get(&DataKey::NextId).unwrap_or(1);
        env.storage().instance().set(&DataKey::NextId, &(id + 1));

        let estate_mode = !matches!(config.destination, Destination::Heirs(_));
        let asset = config.asset.clone();
        save(&env, id, &Plan { owner: owner.clone(), config });
        TriggerClient::new(&env, &trigger).register(&id, &owner);

        PlanCreated { plan_id: id, owner, asset, estate_mode }.publish(&env);
        Ok(id)
    }

    /// The owner changes heirs, guardians, periods or destination while the plan
    /// is active (asks the Trigger). The asset does not change: the Vault already holds a balance in it.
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

    /// Read by the Trigger and the Vault on every operation; renews the plan's TTL.
    pub fn get_plan(env: Env, plan_id: u64) -> Result<Plan, RegistryError> {
        let key = DataKey::Plan(plan_id);
        let plan = env.storage().persistent().get(&key).ok_or(RegistryError::PlanNotFound)?;
        env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
        Ok(plan)
    }

    /// Renews the TTL of the plan, the instance and the code. No authorization: it only
    /// extends the life of the data. The caller (the keeper) pays the rent.
    pub fn bump(env: Env, plan_id: u64) -> Result<(), RegistryError> {
        Self::get_plan(env.clone(), plan_id)?;
        bump_instance(&env);
        Ok(())
    }

    /// Required by `ctg upgrade`: replaces the WASM keeping the contractId.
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
        // The owner does not confirm their own death; a duplicate guardian would count as two votes.
        if &g == owner || c.guardians.iter().skip(i + 1).any(|o| o == g) {
            return Err(RegistryError::InvalidGuardians);
        }
    }
    if c.threshold == 0 || c.threshold > n {
        return Err(RegistryError::InvalidThreshold);
    }
    if c.inactivity_secs == 0 || c.grace_secs == 0 || c.challenge_secs == 0 || c.claim_window_secs == 0 {
        return Err(RegistryError::InvalidPeriod);
    }
    if let Destination::Heirs(root) = &c.destination {
        // ZK mode: the root must be canonical (< r) and nonzero.
        let modulus = U256::from_be_bytes(env, &BytesN::from_array(env, &FR_MODULUS_BE).into());
        if *root >= modulus || *root == U256::from_u32(env, 0) {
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

#[cfg(test)]
mod test;
