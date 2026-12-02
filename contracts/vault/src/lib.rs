//! Cofre: guarda os fundos de cada plano (via Stellar Asset Contract) e paga
//! os herdeiros depois que o Gatilho libera o plano.
//!
//! `claim_zk` paga quem apresentar uma prova Groth16 (circuito
//! `heir_membership`) de que conhece o segredo de uma folha da árvore cuja raiz
//! está no Registro. O próprio contrato monta os sinais públicos a partir do
//! estado on-chain, então a prova só vale para:
//!   - a raiz gravada neste plano;
//!   - este `plan_id` (o nullifier depende dele);
//!   - o `recipient` informado (sha256 do XDR do endereço, 31 bytes), que
//!     também está dentro da folha.
//!
//! No modo espólio (`config.estate = Some`), o `claim_zk` fica desligado e
//! `claim_estate` paga o total congelado à conta do espólio.
#![no_std]
use heranca_types::{Plan, Proof, RegistryClient, VerifierClient};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype,
    crypto::bls12_381::Bls12381Fr as Fr,
    token::TokenClient,
    vec,
    xdr::ToXdr,
    Address, Bytes, BytesN, Env, Vec, U256,
};

pub const BPS_TOTAL: u32 = 10_000;
// TTL: ver o comentário no Registro. As chamadas dos usuários renovam só o
// estado do plano e os nullifiers; a instância e o código só em `bump`.
const TTL_THRESHOLD: u32 = 518_400; // ~30 dias
const TTL_EXTEND: u32 = 3_110_400; // ~180 dias

/// Códigos na faixa 100+ para não colidir com os erros da SAC (1–13) nem
/// com os de outros contratos do protocolo quando o erro se propaga numa chamada entre contratos.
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
}

// ---- Estado ----

#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct Links {
    pub registry: Address,
    pub verifier: Address,
    /// Gravado pelo `ctg wire` depois do deploy do Gatilho (fecha o ciclo).
    pub trigger: Option<Address>,
}

#[derive(Clone, Debug, Default, Eq, PartialEq)]
#[contracttype]
pub struct PlanVault {
    /// Saldo atual do plano no cofre.
    pub balance: i128,
    /// Total congelado no `release`; base de cálculo das partes.
    pub frozen: i128,
    /// Soma já paga aos herdeiros.
    pub paid: i128,
    pub released: bool,
}

#[derive(Clone)]
#[contracttype]
pub enum DataKey {
    Admin,
    Links,
    Plan(u64),
    Nullifier(u64, U256),
}

// ---- Eventos ----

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

#[contract]
pub struct Vault;

#[contractimpl]
impl Vault {
    /// Registro e verificador chegam pelo construtor (`deployArgs` no
    /// `caatinga.config.ts`); o Gatilho, que depende do Cofre, chega depois
    /// por `set_trigger` no `ctg wire`.
    pub fn __constructor(env: Env, admin: Address, registry: Address, verifier: Address) {
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::Links, &Links { registry, verifier, trigger: None });
    }

    pub fn admin(env: Env) -> Result<Address, VaultError> {
        env.storage().instance().get(&DataKey::Admin).ok_or(VaultError::AdminNotSet)
    }

    /// Chamado pelo `ctg wire` (postDeploy). Idempotente com o mesmo endereço;
    /// trocar o Gatilho depois de gravado é recusado.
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

    /// Renova o TTL da instância, do estado do plano no Cofre e do plano no
    /// Registro. Sem autorização: o keeper chama periodicamente.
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

    /// Saque do titular enquanto o plano não foi liberado.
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

    /// Só o Gatilho libera. Congela o saldo como base das partes; nenhum
    /// valor sai aqui, os herdeiros reclamam depois.
    pub fn release(env: Env, plan_id: u64) -> Result<(), VaultError> {
        Self::links(env.clone())?.trigger.ok_or(VaultError::NotLinked)?.require_auth();
        Self::plan(&env, plan_id)?;
        let mut st = Self::state(&env, plan_id);
        if st.released {
            return Err(VaultError::AlreadyReleased);
        }
        st.released = true;
        st.frozen = st.balance;
        Self::save(&env, plan_id, &st);
        Released { plan_id, frozen: st.frozen }.publish(&env);
        Ok(())
    }

    /// Pagamento por prova de herdeiro. Não exige assinatura: a prova é a
    /// autorização e o destino está amarrado a ela, então um relayer pode
    /// enviar a transação por um herdeiro sem XLM.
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
        if plan.config.estate.is_some() {
            return Err(VaultError::EstateMode);
        }
        let mut st = Self::state(&env, plan_id);
        if !st.released {
            return Err(VaultError::NotReleased);
        }
        if bps == 0 || bps > BPS_TOTAL {
            return Err(VaultError::InvalidShare);
        }
        // O nullifier é a chave anti-replay: precisa estar na forma canônica
        // (< r). Senão `nullifier + r` passaria na prova (Fr reduz módulo r) com
        // outra chave de armazenamento, permitindo reclamar duas vezes.
        let nf_fr = Fr::from_u256(nullifier.clone());
        if nf_fr.to_u256() != nullifier {
            return Err(VaultError::NonCanonicalNullifier);
        }
        let nf_key = DataKey::Nullifier(plan_id, nullifier.clone());
        if env.storage().persistent().has(&nf_key) {
            return Err(VaultError::NullifierUsed);
        }

        // Ordem = ordem de declaração no circuito.
        let signals: Vec<Fr> = vec![
            &env,
            Fr::from_u256(plan.config.beneficiaries_root.clone()),
            Fr::from_u256(U256::from_u32(&env, bps)),
            Fr::from_u256(U256::from_u128(&env, plan_id as u128)),
            nf_fr,
            Fr::from_u256(recipient_hash(&env, &recipient)),
        ];
        if !VerifierClient::new(&env, &links.verifier).verify_proof_embedded(&proof, &signals) {
            return Err(VaultError::InvalidProof);
        }

        // Partes não são verificáveis on-chain no modo ZK (a lista é secreta):
        // o teto garante que a soma paga nunca passa do total congelado.
        let amount = st.frozen * bps as i128 / BPS_TOTAL as i128;
        if st.paid + amount > st.frozen {
            return Err(VaultError::SharesExceeded);
        }

        // Efeitos antes da chamada externa.
        st.paid += amount;
        st.balance -= amount;
        Self::save(&env, plan_id, &st);
        env.storage().persistent().set(&nf_key, &true);
        env.storage().persistent().extend_ttl(&nf_key, TTL_THRESHOLD, TTL_EXTEND);

        TokenClient::new(&env, &plan.config.asset).transfer(&env.current_contract_address(), &recipient, &amount);
        ClaimedZk { plan_id, nullifier, recipient, amount }.publish(&env);
        Ok(amount)
    }

    /// Modo espólio: paga o total congelado à conta do espólio (inventariante
    /// + herdeiros), que faz a partilha conforme o inventário. Sem assinatura:
    /// o destino é fixo no plano.
    pub fn claim_estate(env: Env, plan_id: u64) -> Result<i128, VaultError> {
        let plan = Self::plan(&env, plan_id)?;
        let estate = plan.config.estate.clone().ok_or(VaultError::NotEstateMode)?;
        let mut st = Self::state(&env, plan_id);
        if !st.released {
            return Err(VaultError::NotReleased);
        }
        let amount = st.frozen - st.paid;
        if amount <= 0 {
            return Err(VaultError::NothingToClaim);
        }
        st.paid += amount;
        st.balance -= amount;
        Self::save(&env, plan_id, &st);
        TokenClient::new(&env, &plan.config.asset).transfer(&env.current_contract_address(), &estate, &amount);
        ClaimedEstate { plan_id, estate, amount }.publish(&env);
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

    fn state(env: &Env, plan_id: u64) -> PlanVault {
        env.storage().persistent().get(&DataKey::Plan(plan_id)).unwrap_or_default()
    }

    fn save(env: &Env, plan_id: u64, st: &PlanVault) {
        let key = DataKey::Plan(plan_id);
        env.storage().persistent().set(&key, st);
        env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
    }
}

/// sha256(XDR do endereço), primeiros 31 bytes como inteiro big-endian.
/// Igual ao `recipient_hash` de `tools/heir-tree`; cabe no corpo do BLS12-381.
pub fn recipient_hash(env: &Env, recipient: &Address) -> U256 {
    let digest = env.crypto().sha256(&recipient.clone().to_xdr(env)).to_array();
    let mut buf = [0u8; 32];
    buf[1..].copy_from_slice(&digest[..31]);
    U256::from_be_bytes(env, &Bytes::from_array(env, &buf))
}

#[cfg(test)]
mod test;
