//! Vault: holds each plan's funds (via the Stellar Asset Contract) and pays
//! the heirs after the Trigger releases the plan.
//!
//! Where the money goes is `config.destination`. `claim_zk` pays whoever presents a Groth16 proof (circuit
//! `heir_membership`) that they know the secret of a leaf of the tree whose root
//! is in the Registry. The contract itself builds the public signals from
//! on-chain state, so the proof is only valid for:
//!   - the root stored in this plan;
//!   - this `plan_id` (the nullifier depends on it);
//!   - the given `recipient` (sha256 of the address XDR, 31 bytes), which
//!     is also inside the leaf.
//!
//! For `Trust` and `Designated`, `claim_zk` is disabled and `claim_estate` pays
//! the frozen total to the account the Trigger reports in `estate_of`. For
//! `Heirs`, `sweep` sends what was not claimed to that account after the window.
#![no_std]
use heranca_types::{Destination, Plan, Proof, RegistryClient, TriggerClient, VerifierClient};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype,
    crypto::bls12_381::Bls12381Fr as Fr,
    token::TokenClient,
    vec,
    xdr::ToXdr,
    Address, Bytes, BytesN, Env, Vec, U256,
};

pub const BPS_TOTAL: u32 = 10_000;
// TTL: see the comment in the Registry. User calls only renew the
// plan state and the nullifiers; the instance and the code only in `bump`.
const TTL_THRESHOLD: u32 = 518_400; // ~30 days
const TTL_EXTEND: u32 = 3_110_400; // ~180 days

/// Codes in the 100+ range so they do not clash with the SAC errors (1–13) or
/// with those of the protocol's other contracts when an error propagates through a cross-contract call.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum VaultError {
    AdminNotSet = 101,
    NotLinked = 102,
    AlreadyLinked = 103,
    InvalidAmount = 104,
    InsufficientBalance = 105,
    AlreadyReleased = 106,
    NotReleased = 107,
    InvalidShare = 108,
    NullifierUsed = 109,
    InvalidProof = 110,
    SharesExceeded = 111,
    NonCanonicalNullifier = 112,
    EstateMode = 113,
    NotEstateMode = 114,
    NothingToClaim = 115,
    EstateNotReady = 116,
    ClaimWindowClosed = 117,
    ClaimWindowOpen = 118,
    NotHeirsMode = 119,
}

// ---- State ----

#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct Links {
    pub registry: Address,
    pub verifier: Address,
    /// Stored by `ctg wire` after the Trigger is deployed (closes the cycle).
    pub trigger: Option<Address>,
}

#[derive(Clone, Debug, Default, Eq, PartialEq)]
#[contracttype]
pub struct PlanVault {
    /// Current balance of the plan in the vault.
    pub balance: i128,
    /// Total frozen at `release`; the base for computing shares.
    pub frozen: i128,
    /// Amount already paid to the heirs.
    pub paid: i128,
    pub released: bool,
    pub released_at: u64,
    /// The unclaimed rest already went to the estate; heirs can no longer claim.
    pub swept: bool,
}

#[derive(Clone)]
#[contracttype]
pub enum DataKey {
    Admin,
    Links,
    Plan(u64),
    Nullifier(u64, U256),
}

// ---- Events ----

#[contractevent(topics = ["deposited"])]
pub struct Deposited {
    #[topic]
    pub plan_id: u64,
    pub from: Address,
    pub amount: i128,
}

#[contractevent(topics = ["withdrawn"])]
pub struct Withdrawn {
    #[topic]
    pub plan_id: u64,
    pub amount: i128,
}

#[contractevent(topics = ["released"])]
pub struct Released {
    #[topic]
    pub plan_id: u64,
    pub frozen: i128,
}

#[contractevent(topics = ["claimed_zk"])]
pub struct ClaimedZk {
    #[topic]
    pub plan_id: u64,
    pub nullifier: U256,
    pub recipient: Address,
    pub amount: i128,
}

#[contractevent(topics = ["claimed_estate"])]
pub struct ClaimedEstate {
    #[topic]
    pub plan_id: u64,
    pub estate: Address,
    pub amount: i128,
}

#[contractevent(topics = ["swept"])]
pub struct Swept {
    #[topic]
    pub plan_id: u64,
    pub estate: Address,
    pub amount: i128,
}

#[contract]
pub struct Vault;

#[contractimpl]
impl Vault {
    /// Registry and verifier come in through the constructor (`deployArgs` in
    /// `caatinga.config.ts`); the Trigger, which depends on the Vault, comes later
    /// through `set_trigger` in `ctg wire`.
    pub fn __constructor(env: Env, admin: Address, registry: Address, verifier: Address) {
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::Links, &Links { registry, verifier, trigger: None });
    }

    pub fn admin(env: Env) -> Result<Address, VaultError> {
        env.storage().instance().get(&DataKey::Admin).ok_or(VaultError::AdminNotSet)
    }

    /// Called by `ctg wire` (postDeploy). Idempotent with the same address;
    /// changing the Trigger once stored is refused.
    pub fn set_trigger(env: Env, trigger: Address) -> Result<(), VaultError> {
        Self::admin(env.clone())?.require_auth();
        let mut links = Self::links(env.clone())?;
        match &links.trigger {
            Some(cur) if *cur == trigger => return Ok(()),
            Some(_) => return Err(VaultError::AlreadyLinked),
            None => {}
        }
        links.trigger = Some(trigger);
        env.storage().instance().set(&DataKey::Links, &links);
        Ok(())
    }

    pub fn links(env: Env) -> Result<Links, VaultError> {
        env.storage().instance().get(&DataKey::Links).ok_or(VaultError::NotLinked)
    }

    /// Renews the TTL of the instance, the plan state in the Vault and the plan in
    /// the Registry. No authorization: the keeper calls it periodically.
    pub fn bump(env: Env, plan_id: u64) -> Result<(), VaultError> {
        Self::plan(&env, plan_id)?;
        env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
        let key = DataKey::Plan(plan_id);
        if env.storage().persistent().has(&key) {
            env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
        }
        Ok(())
    }

    pub fn deposit(env: Env, plan_id: u64, from: Address, amount: i128) -> Result<(), VaultError> {
        from.require_auth();
        if amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }
        let plan = Self::plan(&env, plan_id)?;
        let mut st = Self::state(&env, plan_id);
        if st.released {
            return Err(VaultError::AlreadyReleased);
        }
        st.balance += amount;
        Self::save(&env, plan_id, &st);
        TokenClient::new(&env, &plan.config.asset).transfer(&from, &env.current_contract_address(), &amount);
        Deposited { plan_id, from, amount }.publish(&env);
        Ok(())
    }

    /// Owner withdrawal while the plan has not been released.
    pub fn withdraw(env: Env, plan_id: u64, amount: i128) -> Result<(), VaultError> {
        let plan = Self::plan(&env, plan_id)?;
        plan.owner.require_auth();
        if amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }
        let mut st = Self::state(&env, plan_id);
        if st.released {
            return Err(VaultError::AlreadyReleased);
        }
        if amount > st.balance {
            return Err(VaultError::InsufficientBalance);
        }
        st.balance -= amount;
        Self::save(&env, plan_id, &st);
        TokenClient::new(&env, &plan.config.asset).transfer(&env.current_contract_address(), &plan.owner, &amount);
        Withdrawn { plan_id, amount }.publish(&env);
        Ok(())
    }

    /// Only the Trigger releases. Freezes the balance as the base for shares; no
    /// funds leave here, the heirs claim later.
    pub fn release(env: Env, plan_id: u64) -> Result<(), VaultError> {
        Self::links(env.clone())?.trigger.ok_or(VaultError::NotLinked)?.require_auth();
        Self::plan(&env, plan_id)?;
        let mut st = Self::state(&env, plan_id);
        if st.released {
            return Err(VaultError::AlreadyReleased);
        }
        st.released = true;
        st.frozen = st.balance;
        st.released_at = env.ledger().timestamp();
        Self::save(&env, plan_id, &st);
        Released { plan_id, frozen: st.frozen }.publish(&env);
        Ok(())
    }

    /// Payment by heir proof. Requires no signature: the proof is the
    /// authorization and the destination is bound to it, so a relayer can
    /// submit the transaction for an heir without XLM.
    pub fn claim_zk(
        env: Env,
        plan_id: u64,
        recipient: Address,
        bps: u32,
        nullifier: U256,
        proof: Proof,
    ) -> Result<i128, VaultError> {
        let links = Self::links(env.clone())?;
        let plan = Self::plan(&env, plan_id)?;
        let Destination::Heirs(root) = &plan.config.destination else {
            return Err(VaultError::EstateMode);
        };
        let mut st = Self::state(&env, plan_id);
        if !st.released {
            return Err(VaultError::NotReleased);
        }
        if st.swept {
            return Err(VaultError::ClaimWindowClosed);
        }
        if bps == 0 || bps > BPS_TOTAL {
            return Err(VaultError::InvalidShare);
        }
        // The nullifier is the anti-replay key: it must be in canonical form
        // (< r). Otherwise `nullifier + r` would pass the proof (Fr reduces mod r) with
        // a different storage key, allowing a double claim.
        let nf_fr = Fr::from_u256(nullifier.clone());
        if nf_fr.to_u256() != nullifier {
            return Err(VaultError::NonCanonicalNullifier);
        }
        let nf_key = DataKey::Nullifier(plan_id, nullifier.clone());
        if env.storage().persistent().has(&nf_key) {
            return Err(VaultError::NullifierUsed);
        }

        // Order = declaration order in the circuit.
        let signals: Vec<Fr> = vec![
            &env,
            Fr::from_u256(root.clone()),
            Fr::from_u256(U256::from_u32(&env, bps)),
            Fr::from_u256(U256::from_u128(&env, plan_id as u128)),
            nf_fr,
            Fr::from_u256(recipient_hash(&env, &recipient)),
        ];
        if !VerifierClient::new(&env, &links.verifier).verify_proof_embedded(&proof, &signals) {
            return Err(VaultError::InvalidProof);
        }

        // Shares cannot be checked on-chain in ZK mode (the list is secret):
        // the cap ensures the total paid never exceeds the frozen total.
        let amount = st.frozen * bps as i128 / BPS_TOTAL as i128;
        if st.paid + amount > st.frozen {
            return Err(VaultError::SharesExceeded);
        }

        // Effects before the external call.
        st.paid += amount;
        st.balance -= amount;
        Self::save(&env, plan_id, &st);
        env.storage().persistent().set(&nf_key, &true);
        env.storage().persistent().extend_ttl(&nf_key, TTL_THRESHOLD, TTL_EXTEND);

        TokenClient::new(&env, &plan.config.asset).transfer(&env.current_contract_address(), &recipient, &amount);
        ClaimedZk { plan_id, nullifier, recipient, amount }.publish(&env);
        Ok(amount)
    }

    /// Estate plans: pays the frozen total to the estate account, which splits it
    /// according to the probate inventory. No signature: the destination comes from
    /// the Trigger (fixed trust account, or designated by the guardians).
    pub fn claim_estate(env: Env, plan_id: u64) -> Result<i128, VaultError> {
        let plan = Self::plan(&env, plan_id)?;
        if matches!(plan.config.destination, Destination::Heirs(_)) {
            return Err(VaultError::NotEstateMode);
        }
        let mut st = Self::state(&env, plan_id);
        if !st.released {
            return Err(VaultError::NotReleased);
        }
        let (estate, amount) = Self::pay_estate(&env, plan_id, &plan, &mut st)?;
        ClaimedEstate { plan_id, estate, amount }.publish(&env);
        Ok(amount)
    }

    /// Heir plans: after the claim window, sends what was not claimed to the
    /// designated estate account, so a lost secret does not lock a share forever.
    /// No signature: anyone (usually the keeper) can call it.
    pub fn sweep(env: Env, plan_id: u64) -> Result<i128, VaultError> {
        let plan = Self::plan(&env, plan_id)?;
        if !matches!(plan.config.destination, Destination::Heirs(_)) {
            return Err(VaultError::NotHeirsMode);
        }
        let mut st = Self::state(&env, plan_id);
        if !st.released {
            return Err(VaultError::NotReleased);
        }
        if env.ledger().timestamp() < st.released_at.saturating_add(plan.config.claim_window_secs) {
            return Err(VaultError::ClaimWindowOpen);
        }
        st.swept = true;
        let (estate, amount) = Self::pay_estate(&env, plan_id, &plan, &mut st)?;
        Swept { plan_id, estate, amount }.publish(&env);
        Ok(amount)
    }

    pub fn plan_state(env: Env, plan_id: u64) -> PlanVault {
        Self::state(&env, plan_id)
    }

    pub fn is_nullifier_used(env: Env, plan_id: u64, nullifier: U256) -> bool {
        env.storage().persistent().has(&DataKey::Nullifier(plan_id, nullifier))
    }

    pub fn upgrade(env: Env, new_wasm_hash: BytesN<32>) -> Result<(), VaultError> {
        Self::admin(env.clone())?.require_auth();
        env.deployer().update_current_contract_wasm(new_wasm_hash);
        Ok(())
    }
}

impl Vault {
    fn plan(env: &Env, plan_id: u64) -> Result<Plan, VaultError> {
        let links = Self::links(env.clone())?;
        Ok(RegistryClient::new(env, &links.registry).get_plan(&plan_id))
    }

    /// Sends `frozen - paid` to the account the Trigger reports for the estate.
    fn pay_estate(env: &Env, plan_id: u64, plan: &Plan, st: &mut PlanVault) -> Result<(Address, i128), VaultError> {
        let trigger = Self::links(env.clone())?.trigger.ok_or(VaultError::NotLinked)?;
        let (estate, _) = TriggerClient::new(env, &trigger)
            .estate_of(&plan_id)
            .ok_or(VaultError::EstateNotReady)?;
        let amount = st.frozen - st.paid;
        if amount <= 0 {
            return Err(VaultError::NothingToClaim);
        }
        st.paid += amount;
        st.balance -= amount;
        Self::save(env, plan_id, st);
        TokenClient::new(env, &plan.config.asset).transfer(&env.current_contract_address(), &estate, &amount);
        Ok((estate, amount))
    }

    fn state(env: &Env, plan_id: u64) -> PlanVault {
        env.storage().persistent().get(&DataKey::Plan(plan_id)).unwrap_or_default()
    }

    fn save(env: &Env, plan_id: u64, st: &PlanVault) {
        let key = DataKey::Plan(plan_id);
        env.storage().persistent().set(&key, st);
        env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
    }
}

/// sha256(address XDR), first 31 bytes as a big-endian integer.
/// Same as `recipient_hash` in `tools/heir-tree`; fits in the BLS12-381 field.
pub fn recipient_hash(env: &Env, recipient: &Address) -> U256 {
    let digest = env.crypto().sha256(&recipient.clone().to_xdr(env)).to_array();
    let mut buf = [0u8; 32];
    buf[1..].copy_from_slice(&digest[..31]);
    U256::from_be_bytes(env, &Bytes::from_array(env, &buf))
}

#[cfg(test)]
mod test;
