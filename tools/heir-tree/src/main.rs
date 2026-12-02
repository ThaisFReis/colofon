//! heir-tree: ferramenta off-chain do circuito `heir_membership`.
//!
//! Usa `soroban-poseidon` (BLS12-381) sobre o `Env` de testes da Soroban, ou
//! seja, o mesmo código das funções de host que o contrato usa on-chain.
//!
//!   heir-tree plan  --plan-id <u64> --heirs <bps:ENDEREÇO,bps:ENDEREÇO,...> --out <plan.json>
//!   heir-tree input --plan <plan.json> --heir <i> --out <input.json>
//!                   [--recipient <G...|C...>]   (outro destino: simula segredo vazado)
//!                   [--tamper root|bps|nullifier|recipient_hash]
//!
//! A folha inclui o destino do herdeiro: Poseidon(1, secret, bps, recipient_hash).
//! ATENÇÃO: `plan.json` guarda os segredos dos herdeiros (gravado com permissão 0600).

use num_bigint::BigUint;
use serde_json::{json, Value};
use soroban_poseidon::poseidon_hash;
use soroban_sdk::{crypto::bls12_381::Fr as Bls, vec, xdr::ToXdr, Address, Bytes, Env, String as SString, U256};
use std::{collections::HashMap, fs, io::Read};

const DEPTH: usize = 8;
const LEAF_TAG: u32 = 1;
const NULLIFIER_TAG: u32 = 2;

fn env() -> Env {
    let env = Env::default();
    env.cost_estimate().budget().reset_unlimited();
    env
}

fn h2(env: &Env, a: &U256, b: &U256) -> U256 {
    poseidon_hash::<3, Bls>(env, &vec![env, a.clone(), b.clone()])
}

fn h3(env: &Env, a: &U256, b: &U256, c: &U256) -> U256 {
    poseidon_hash::<4, Bls>(env, &vec![env, a.clone(), b.clone(), c.clone()])
}

fn h4(env: &Env, a: &U256, b: &U256, c: &U256, d: &U256) -> U256 {
    poseidon_hash::<5, Bls>(env, &vec![env, a.clone(), b.clone(), c.clone(), d.clone()])
}

pub fn leaf(env: &Env, secret: &U256, bps: u32, recipient_hash: &U256) -> U256 {
    h4(env, &U256::from_u32(env, LEAF_TAG), secret, &U256::from_u32(env, bps), recipient_hash)
}

pub fn nullifier(env: &Env, secret: &U256, plan_id: u64) -> U256 {
    h3(env, &U256::from_u32(env, NULLIFIER_TAG), secret, &U256::from_u128(env, plan_id as u128))
}

/// sha256(XDR do Address), primeiros 31 bytes como inteiro big-endian:
/// cabe no corpo do BLS12-381 e é exatamente o que o Cofre recalcula on-chain.
pub fn recipient_hash(env: &Env, recipient: &str) -> U256 {
    let addr = Address::from_string(&SString::from_str(env, recipient));
    let digest = env.crypto().sha256(&addr.to_xdr(env)).to_array();
    let mut buf = [0u8; 32];
    buf[1..].copy_from_slice(&digest[..31]);
    U256::from_be_bytes(env, &Bytes::from_array(env, &buf))
}

fn to_dec(u: &U256) -> String {
    let b = u.to_be_bytes();
    let v: Vec<u8> = (0..b.len()).map(|i| b.get(i).unwrap()).collect();
    BigUint::from_bytes_be(&v).to_str_radix(10)
}

fn from_dec(env: &Env, s: &str) -> U256 {
    let n: BigUint = s.parse().expect("número decimal");
    let raw = n.to_bytes_be();
    assert!(raw.len() <= 32);
    let mut buf = [0u8; 32];
    buf[32 - raw.len()..].copy_from_slice(&raw);
    U256::from_be_bytes(env, &Bytes::from_array(env, &buf))
}

/// Grava com permissão 0600: plan.json e input.json contêm segredos.
fn write_private(path: &str, content: &str) {
    use std::os::unix::fs::OpenOptionsExt;
    use std::io::Write;
    let mut f = fs::OpenOptions::new().write(true).create(true).truncate(true).mode(0o600).open(path).unwrap();
    f.write_all(content.as_bytes()).unwrap();
}

fn random_secret(env: &Env) -> U256 {
    // 31 bytes aleatórios < módulo do BLS12-381.
    let mut buf = [0u8; 32];
    fs::File::open("/dev/urandom").unwrap().read_exact(&mut buf[1..]).unwrap();
    U256::from_be_bytes(env, &Bytes::from_array(env, &buf))
}

/// Níveis da árvore: levels[0] = folhas (2^DEPTH), levels[DEPTH] = [raiz].
fn build_levels(env: &Env, leaves: &[U256]) -> Vec<Vec<U256>> {
    let size = 1usize << DEPTH;
    assert!(leaves.len() <= size, "no máximo {size} herdeiros");
    let mut level: Vec<U256> = leaves.to_vec();
    level.resize(size, U256::from_u32(env, 0));
    let mut levels = vec_std(level);
    for _ in 0..DEPTH {
        let prev = levels.last().unwrap();
        let next: Vec<U256> = prev.chunks(2).map(|p| h2(env, &p[0], &p[1])).collect();
        levels.push(next);
    }
    levels
}

fn vec_std(first: Vec<U256>) -> Vec<Vec<U256>> {
    let mut v = Vec::new();
    v.push(first);
    v
}

fn args() -> (String, HashMap<String, String>) {
    let mut it = std::env::args().skip(1);
    let cmd = it.next().unwrap_or_default();
    let mut map = HashMap::new();
    while let Some(k) = it.next() {
        let v = it.next().unwrap_or_else(|| panic!("falta valor para {k}"));
        map.insert(k.trim_start_matches("--").to_string(), v);
    }
    (cmd, map)
}

fn main() {
    let (cmd, a) = args();
    let env = env();
    match cmd.as_str() {
        "plan" => {
            let plan_id: u64 = a["plan-id"].parse().unwrap();
            let heirs: Vec<(u32, String)> = a["heirs"]
                .split(',')
                .map(|h| {
                    let (b, r) = h.trim().split_once(':').expect("formato bps:ENDEREÇO");
                    (b.parse().unwrap(), r.to_string())
                })
                .collect();
            assert_eq!(heirs.iter().map(|h| h.0).sum::<u32>(), 10_000, "a soma dos bps precisa ser 10000");
            let secrets: Vec<U256> = heirs.iter().map(|_| random_secret(&env)).collect();
            let leaves: Vec<U256> = secrets
                .iter()
                .zip(&heirs)
                .map(|(s, (b, r))| leaf(&env, s, *b, &recipient_hash(&env, r)))
                .collect();
            let levels = build_levels(&env, &leaves);
            let root = &levels[DEPTH][0];
            let heirs_json: Vec<Value> = secrets
                .iter()
                .zip(&heirs)
                .map(|(s, (b, r))| json!({ "secret": to_dec(s), "bps": b, "recipient": r }))
                .collect();
            let out = json!({
                "plan_id": plan_id.to_string(),
                "depth": DEPTH,
                "root": to_dec(root),
                "heirs": heirs_json,
            });
            write_private(&a["out"], &serde_json::to_string_pretty(&out).unwrap());
            println!("raiz {}", to_dec(root));
        }
        "input" => {
            let plan: Value = serde_json::from_str(&fs::read_to_string(&a["plan"]).unwrap()).unwrap();
            let idx: usize = a["heir"].parse().unwrap();
            let plan_id: u64 = plan["plan_id"].as_str().unwrap().parse().unwrap();
            let heirs = plan["heirs"].as_array().unwrap();
            let leaves: Vec<U256> = heirs
                .iter()
                .map(|h| {
                    let s = from_dec(&env, h["secret"].as_str().unwrap());
                    let rh = recipient_hash(&env, h["recipient"].as_str().unwrap());
                    leaf(&env, &s, h["bps"].as_u64().unwrap() as u32, &rh)
                })
                .collect();
            let levels = build_levels(&env, &leaves);
            let heir = &heirs[idx];
            let secret = from_dec(&env, heir["secret"].as_str().unwrap());
            // Destino da prova: o do plano, ou outro (para simular segredo vazado).
            let recipient = a.get("recipient").map(|s| s.as_str()).unwrap_or(heir["recipient"].as_str().unwrap());

            let mut elements = Vec::new();
            let mut indices = Vec::new();
            let mut pos = idx;
            for lvl in 0..DEPTH {
                elements.push(to_dec(&levels[lvl][pos ^ 1]));
                indices.push((pos & 1).to_string());
                pos >>= 1;
            }
            let mut input = json!({
                "secret": to_dec(&secret),
                "path_elements": elements,
                "path_indices": indices,
                "root": to_dec(&levels[DEPTH][0]),
                "bps": heir["bps"].as_u64().unwrap().to_string(),
                "plan_id": plan_id.to_string(),
                "nullifier": to_dec(&nullifier(&env, &secret, plan_id)),
                "recipient_hash": to_dec(&recipient_hash(&env, recipient)),
            });
            if let Some(field) = a.get("tamper") {
                // Soma 1 ao sinal público escolhido, para gerar casos inválidos.
                let v: BigUint = input[field.as_str()].as_str().unwrap().parse().unwrap();
                input[field.as_str()] = json!((v + 1u32).to_str_radix(10));
            }
            write_private(&a["out"], &serde_json::to_string_pretty(&input).unwrap());
            println!("input do herdeiro {idx} (destino {recipient}) gravado em {}", a["out"]);
        }
        _ => {
            eprintln!("uso: heir-tree plan|input ... (veja o cabeçalho de src/main.rs)");
            std::process::exit(2);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Sanidade: o Poseidon BLS12-381 roda no Env de testes. A compatibilidade com o
    // circuito é provada ponta a ponta pelo `ctg zk prove` (o witness exige a mesma raiz).
    #[test]
    fn poseidon_bls_runs() {
        let env = env();
        let h = h2(&env, &U256::from_u32(&env, 1), &U256::from_u32(&env, 2));
        assert_ne!(to_dec(&h), "0");
    }

    const H0: &str = "CBRTX7AUVEFDVW6WHUYME6TMSMX5UWAJPSYL5VS556ZLBLOV3GWLWQ37";
    const H1: &str = "CBRSDBTE4LJD4ZWQW4RROI4UGJ2ZNL4P42TNAFM3O7CDGZPLLKY5DST6";

    #[test]
    fn path_recomputes_root() {
        let env = env();
        let secrets: Vec<U256> = (0..3).map(|_| random_secret(&env)).collect();
        let bps = [5000u32, 3000, 2000];
        let rh = recipient_hash(&env, H0);
        let leaves: Vec<U256> = secrets.iter().zip(&bps).map(|(s, b)| leaf(&env, s, *b, &rh)).collect();
        let levels = build_levels(&env, &leaves);
        for idx in 0..3 {
            let mut cur = leaves[idx].clone();
            let mut pos = idx;
            for lvl in 0..DEPTH {
                let sib = &levels[lvl][pos ^ 1];
                cur = if pos & 1 == 0 { h2(&env, &cur, sib) } else { h2(&env, sib, &cur) };
                pos >>= 1;
            }
            assert_eq!(cur, levels[DEPTH][0]);
        }
    }

    #[test]
    fn leaked_secret_with_other_recipient_is_not_a_leaf() {
        // Quem tem o segredo mas não o endereço do herdeiro gera outra folha,
        // que não está na árvore: não há prova possível para esse destino.
        let env = env();
        let s = random_secret(&env);
        let real = leaf(&env, &s, 6000, &recipient_hash(&env, H0));
        let stolen = leaf(&env, &s, 6000, &recipient_hash(&env, H1));
        assert_ne!(real, stolen);
        let levels = build_levels(&env, &[real]);
        assert!(!levels[0].contains(&stolen));
    }
}
