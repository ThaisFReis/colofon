//! Trigger: decides when a plan can be executed.
//!
//! Lifecycle: Active → (inactivity expires) Grace → (grace expires + majority of
//! guardians) Executed. Any check-in by the owner during grace goes back
//! to Active and clears the confirmations; the owner can revoke while active
//! or in grace. Only the Trigger authorizes the Vault to release (`vault.release`).
//!
//! After execution the guardians designate the estate account: one proposes it
//! with the hash of the document that appoints its controller, the others approve
//! that exact account, and it only counts after a contest window. Once the window
//! passes the designation is final. `Trust` plans skip this: the account is fixed.
//!
//! `start_grace`, `execute` and `bump` require no signature: anyone (usually
//! the keeper) can call them, and the contract only accepts when the plan's
//! rules allow it. No critical action depends on an operator.
#![no_std]
use heranca_types::{Destination, Plan, PlanState, PlanStatus, RegistryClient, VaultClient};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, vec, Address, BytesN, Env,
    Vec,
};

// TTL: see the comment in the Registry (instance and code only in `bump`).
const TTL_THRESHOLD: u32 = 518_400; // ~30 days
const TTL_EXTEND: u32 = 3_110_400; // ~180 days

/// Range 300+ (Vault 100+, Registry 200+, SAC 1–13).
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
    FixedDestination = 309,
    NoProposal = 310,
    EstateAlreadyFinal = 311,
    ProposalMismatch = 312,
}

#[derive(Clone)]
#[contracttype]
pub enum DataKey {
    Admin,
    Registry,
    Vault,
    Status(u64),
    Estate(u64),
}

/// Estate account under designation.
#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct EstateProposal {
    pub account: Address,
    /// sha256 of the appointing document. The document never goes on-chain.
    pub doc_hash: BytesN<32>,
    pub approvals: Vec<Address>,
    /// 0 while the threshold is not met; otherwise when the contest window ends.
    pub ready_at: u64,
}

#[contractevent(topics = ["estate_proposed"])]
pub struct EstateProposed {
    #[topic]
    pub plan_id: u64,
    pub guardian: Address,
    pub account: Address,
    pub doc_hash: BytesN<32>,
}

#[contractevent(topics = ["estate_approved"])]
pub struct EstateApproved {
    #[topic]
    pub plan_id: u64,
    pub guardian: Address,
    pub approvals: u32,
    pub threshold: u32,
    pub ready_at: u64,
}

#[contractevent(topics = ["estate_contested"])]
pub struct EstateContested {
    #[topic]
    pub plan_id: u64,
    pub guardian: Address,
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
    /// Registry and Vault come in through the constructor (`deployArgs` with
    /// `${contracts.<name>.contractId}` in `caatinga.config.ts`).
    pub fn __constructor(env: Env, admin: Address, registry: Address, vault: Address) {
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::Registry, &registry);
        env.storage().instance().set(&DataKey::Vault, &vault);
    }

    /// Code version. Goes up on every `ctg upgrade` of the Trigger (the ID does not change).
    pub fn version(_env: Env) -> u32 {
        3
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

    /// Only the Registry registers (called inside `create_plan`).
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

    /// Owner's proof of life. During grace, cancels the countdown and clears the
    /// guardians' confirmations.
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

    /// Opens the grace period once the inactivity period has expired. Anyone
    /// can call it; repeating it with the plan already in grace changes nothing.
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

    /// A guardian confirms the death. Only valid during grace.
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

    /// Executes the plan: grace expired + majority of guardians. Marks
    /// `Executed` before calling the Vault. Anyone can call it.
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
        // Only count current guardians: the owner may have changed the list.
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

    /// The owner ends the plan (active or in grace). After that the Vault
    /// never releases, and the owner withdraws the balance with `vault.withdraw`.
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

    /// A guardian proposes the estate account. Replaces any proposal that is not
    /// final yet; the proposer counts as the first approval.
    pub fn propose_estate(
        env: Env,
        plan_id: u64,
        guardian: Address,
        account: Address,
        doc_hash: BytesN<32>,
    ) -> Result<(), TriggerError> {
        let plan = Self::designating_guardian(&env, plan_id, &guardian)?;
        if load_estate(&env, plan_id).is_some_and(|p| is_final(&env, &p)) {
            return Err(TriggerError::EstateAlreadyFinal);
        }
        let mut proposal = EstateProposal {
            account: account.clone(),
            doc_hash: doc_hash.clone(),
            approvals: vec![&env],
            ready_at: 0,
        };
        EstateProposed { plan_id, guardian: guardian.clone(), account, doc_hash }.publish(&env);
        add_approval(&env, plan_id, &plan, &mut proposal, guardian);
        Ok(())
    }

    /// Another guardian approves. The account and hash are part of what the
    /// guardian signs, so a proposal swapped in the meantime does not get the vote.
    pub fn approve_estate(
        env: Env,
        plan_id: u64,
        guardian: Address,
        account: Address,
        doc_hash: BytesN<32>,
    ) -> Result<(), TriggerError> {
        let plan = Self::designating_guardian(&env, plan_id, &guardian)?;
        let mut proposal = load_estate(&env, plan_id).ok_or(TriggerError::NoProposal)?;
        if is_final(&env, &proposal) {
            return Err(TriggerError::EstateAlreadyFinal);
        }
        if proposal.account != account || proposal.doc_hash != doc_hash {
            return Err(TriggerError::ProposalMismatch);
        }
        if proposal.approvals.contains(&guardian) {
            return Err(TriggerError::AlreadyConfirmed);
        }
        add_approval(&env, plan_id, &plan, &mut proposal, guardian);
        Ok(())
    }

    /// Any guardian drops a proposal that is not final yet; it starts over.
    pub fn contest_estate(env: Env, plan_id: u64, guardian: Address) -> Result<(), TriggerError> {
        Self::designating_guardian(&env, plan_id, &guardian)?;
        let proposal = load_estate(&env, plan_id).ok_or(TriggerError::NoProposal)?;
        if is_final(&env, &proposal) {
            return Err(TriggerError::EstateAlreadyFinal);
        }
        env.storage().persistent().remove(&DataKey::Estate(plan_id));
        EstateContested { plan_id, guardian }.publish(&env);
        Ok(())
    }

    /// Account the Vault may pay as the estate, with the document hash (zeros for
    /// `Trust`). `None` until the plan is executed and the designation is final.
    pub fn estate_of(env: Env, plan_id: u64) -> Option<(Address, BytesN<32>)> {
        if load(&env, plan_id).ok()?.state != PlanState::Executed {
            return None;
        }
        let plan = RegistryClient::new(&env, &Self::registry(env.clone())).get_plan(&plan_id);
        if let Destination::Trust(account) = plan.config.destination {
            return Some((account, BytesN::from_array(&env, &[0; 32])));
        }
        load_estate(&env, plan_id)
            .filter(|p| is_final(&env, p))
            .map(|p| (p.account, p.doc_hash))
    }

    /// Proposal in progress or final, if any.
    pub fn estate_proposal(env: Env, plan_id: u64) -> Option<EstateProposal> {
        load_estate(&env, plan_id)
    }

    pub fn state(env: Env, plan_id: u64) -> Result<PlanStatus, TriggerError> {
        load(&env, plan_id)
    }

    /// Renews the TTL of the plan state, the instance and the code. No
    /// authorization; the caller (the keeper) pays the contract's rent.
    pub fn bump(env: Env, plan_id: u64) -> Result<(), TriggerError> {
        let st = load(&env, plan_id)?;
        save(&env, plan_id, &st);
        if let Some(proposal) = load_estate(&env, plan_id) {
            save_estate(&env, plan_id, &proposal);
        }
        env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
        Ok(())
    }

    pub fn upgrade(env: Env, new_wasm_hash: BytesN<32>) -> Result<(), TriggerError> {
        Self::admin(env.clone())?.require_auth();
        env.deployer().update_current_contract_wasm(new_wasm_hash);
        Ok(())
    }
}

impl Trigger {
    /// Common checks for designation calls: signature, executed plan, destination
    /// that needs designating, and a guardian of the plan.
    fn designating_guardian(env: &Env, plan_id: u64, guardian: &Address) -> Result<Plan, TriggerError> {
        guardian.require_auth();
        let plan = RegistryClient::new(env, &Self::registry(env.clone())).get_plan(&plan_id);
        if load(env, plan_id)?.state != PlanState::Executed {
            return Err(TriggerError::WrongState);
        }
        if matches!(plan.config.destination, Destination::Trust(_)) {
            return Err(TriggerError::FixedDestination);
        }
        if !plan.config.guardians.contains(guardian) {
            return Err(TriggerError::NotGuardian);
        }
        Ok(plan)
    }
}

fn add_approval(env: &Env, plan_id: u64, plan: &Plan, proposal: &mut EstateProposal, guardian: Address) {
    proposal.approvals.push_back(guardian.clone());
    let approvals = proposal.approvals.len();
    if proposal.ready_at == 0 && approvals >= plan.config.threshold {
        proposal.ready_at = env.ledger().timestamp().saturating_add(plan.config.challenge_secs);
    }
    save_estate(env, plan_id, proposal);
    EstateApproved {
        plan_id,
        guardian,
        approvals,
        threshold: plan.config.threshold,
        ready_at: proposal.ready_at,
    }
    .publish(env);
}

fn is_final(env: &Env, p: &EstateProposal) -> bool {
    p.ready_at != 0 && env.ledger().timestamp() >= p.ready_at
}

fn load_estate(env: &Env, plan_id: u64) -> Option<EstateProposal> {
    env.storage().persistent().get(&DataKey::Estate(plan_id))
}

fn save_estate(env: &Env, plan_id: u64, p: &EstateProposal) {
    let key = DataKey::Estate(plan_id);
    env.storage().persistent().set(&key, p);
    env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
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
