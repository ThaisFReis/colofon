//! pool-tool: off-chain tool for the shielded pool (circuits `note_withdraw`
//! and `note_exit`, contract `contracts/pool`).
//!
//! Uses `soroban-poseidon` (BLS12-381) over Soroban's test `Env`, the same
//! code and versions the pool contract runs on-chain.
//!
//!   pool-tool keygen   --out <heir-key.json>
//!       The heir runs this on their own device. Keeps `sk`; sends only `pk` to the owner.
//!   pool-tool notes    --plan-id <u64> --unit <base units per whole token>
//!                      --heirs <pk:amount,pk:amount,...> --out <notes.json>
//!       The owner splits each heir's amount (whole tokens) into notes of
//!       1, 10, 100, 1000 and 10000 tokens, one random secret per note.
//!   pool-tool kit      --notes <notes.json> --heir <i> --out <kit.json>
//!       What the heir receives (their notes' secrets and pk, never sk).
//!   pool-tool deposits --notes <notes.json> [--tree <tree.json>]
//!       Commitments grouped by denomination in a shuffled order, for
//!       `pool.deposit(from, denom, commitments)`. With --tree, also appends
//!       them to a local copy of the pool trees (used by the tests and the demo).
//!   pool-tool withdraw-input --kit <kit.json> --key <heir-key.json> --note <i>
//!                      --tree <tree.json> --released <released.json>
//!                      --recipient <G...|C...> --out <input.json>
//!                      [--tamper <signal>] [--sk-override <decimal>] [--plan-override <u64>]
//!   pool-tool exit-input --kit <kit.json> --note <i> --tree <tree.json> --out <input.json>
//!                      [--tamper <signal>]
//!   pool-tool released-leaf --plan-id <u64>
//!       Poseidon(4, plan_id), to map the pool's released tree back to plan ids.
//!   pool-tool vectors
//!       Golden values shared with the contract tests.
//!
//! tree.json:     { "<denom in base units>": ["<commitment>", ...] } in on-chain insertion order.
//! released.json: ["<plan_id>" | "0", ...] in on-chain release order; "0" is a frozen slot.
//!
//! WARNING: notes.json, kit.json, heir-key.json and input.json hold secrets
//! (written with 0600 permissions). Keep them out of git.

use num_bigint::BigUint;
use serde_json::{json, Map, Value};
use soroban_poseidon::poseidon_hash;
use soroban_sdk::{crypto::bls12_381::Fr as Bls, vec, xdr::ToXdr, Address, Bytes, Env, String as SString, U256};
use std::{collections::HashMap, fs, io::Read};

pub const NOTE_DEPTH: usize = 16;
pub const RELEASED_DEPTH: usize = 8;
pub const DENOMS: [u64; 5] = [10_000, 1_000, 100, 10, 1];

const LEAF_TAG: u32 = 1;
const NULLIFIER_TAG: u32 = 2;
const PK_TAG: u32 = 3;
const RELEASED_TAG: u32 = 4;

pub fn env() -> Env {
    let env = Env::default();
    env.cost_estimate().budget().reset_unlimited();
    env
}

pub fn h2(env: &Env, a: &U256, b: &U256) -> U256 {
    poseidon_hash::<3, Bls>(env, &vec![env, a.clone(), b.clone()])
}

fn h5(env: &Env, a: &U256, b: &U256, c: &U256, d: &U256, e: &U256) -> U256 {
    poseidon_hash::<6, Bls>(env, &vec![env, a.clone(), b.clone(), c.clone(), d.clone(), e.clone()])
}

fn u(env: &Env, v: u128) -> U256 {
    U256::from_u128(env, v)
}

pub fn pk_of(env: &Env, sk: &U256) -> U256 {
    h2(env, &u(env, PK_TAG as u128), sk)
}

pub fn note_leaf(env: &Env, secret: &U256, plan_id: u64, denom: u128, pk: &U256) -> U256 {
    h5(env, &u(env, LEAF_TAG as u128), secret, &u(env, plan_id as u128), &u(env, denom), pk)
}

pub fn nullifier(env: &Env, secret: &U256) -> U256 {
    h2(env, &u(env, NULLIFIER_TAG as u128), secret)
}

pub fn released_leaf(env: &Env, plan_id: u64) -> U256 {
    h2(env, &u(env, RELEASED_TAG as u128), &u(env, plan_id as u128))
}

/// sha256(Address XDR), first 31 bytes as a big-endian integer. Same as
/// `recipient_hash` in the Vault and in the pool contract.
pub fn recipient_hash(env: &Env, recipient: &str) -> U256 {
    let addr = Address::from_string(&SString::from_str(env, recipient));
    let digest = env.crypto().sha256(&addr.to_xdr(env)).to_array();
    let mut buf = [0u8; 32];
    buf[1..].copy_from_slice(&digest[..31]);
    U256::from_be_bytes(env, &Bytes::from_array(env, &buf))
}

pub fn to_dec(v: &U256) -> String {
    let b = v.to_be_bytes();
    let raw: Vec<u8> = (0..b.len()).map(|i| b.get(i).unwrap()).collect();
    BigUint::from_bytes_be(&raw).to_str_radix(10)
}

pub fn from_dec(env: &Env, s: &str) -> U256 {
    let n: BigUint = s.parse().expect("decimal number");
    let raw = n.to_bytes_be();
    assert!(raw.len() <= 32);
    let mut buf = [0u8; 32];
    buf[32 - raw.len()..].copy_from_slice(&raw);
    U256::from_be_bytes(env, &Bytes::from_array(env, &buf))
}

fn write_private(path: &str, content: &str) {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    let mut f = fs::OpenOptions::new().write(true).create(true).truncate(true).mode(0o600).open(path).unwrap();
    f.write_all(content.as_bytes()).unwrap();
}

fn random_bytes<const N: usize>() -> [u8; N] {
    let mut buf = [0u8; N];
    fs::File::open("/dev/urandom").unwrap().read_exact(&mut buf).unwrap();
    buf
}

/// 31 random bytes: always below the BLS12-381 modulus.
pub fn random_field(env: &Env) -> U256 {
    let mut buf = [0u8; 32];
    buf[1..].copy_from_slice(&random_bytes::<31>());
    U256::from_be_bytes(env, &Bytes::from_array(env, &buf))
}

/// Hash of an empty subtree at each level: zeros[0] = 0 (empty leaf).
pub fn zeros(env: &Env, depth: usize) -> Vec<U256> {
    let mut z = std::vec![u(env, 0)];
    for i in 0..depth {
        z.push(h2(env, &z[i], &z[i]));
    }
    z
}

/// Sparse tree over the leaves in insertion order. levels[k] holds only the
/// non-empty prefix of level k; missing right siblings are `zeros[k]`.
pub struct Tree {
    pub levels: Vec<Vec<U256>>,
    pub zeros: Vec<U256>,
    pub depth: usize,
}

impl Tree {
    pub fn new(env: &Env, leaves: &[U256], depth: usize) -> Tree {
        assert!(leaves.len() <= 1usize << depth, "tree full");
        let zeros = zeros(env, depth);
        let mut levels = std::vec![leaves.to_vec()];
        for k in 0..depth {
            let prev = &levels[k];
            let next: Vec<U256> = prev
                .chunks(2)
                .map(|p| h2(env, &p[0], p.get(1).unwrap_or(&zeros[k])))
                .collect();
            levels.push(next);
        }
        Tree { levels, zeros, depth }
    }

    pub fn root(&self) -> U256 {
        self.levels[self.depth].first().cloned().unwrap_or_else(|| self.zeros[self.depth].clone())
    }

    /// (siblings, index bits) from the leaf up.
    pub fn path(&self, mut pos: usize) -> (Vec<U256>, Vec<u32>) {
        let mut sib = Vec::new();
        let mut bits = Vec::new();
        for k in 0..self.depth {
            sib.push(self.levels[k].get(pos ^ 1).cloned().unwrap_or_else(|| self.zeros[k].clone()));
            bits.push((pos & 1) as u32);
            pos >>= 1;
        }
        (sib, bits)
    }
}

/// Greedy split of a whole-token amount into the pool denominations.
pub fn split(amount: u64) -> Vec<u64> {
    let mut rest = amount;
    let mut out = Vec::new();
    for d in DENOMS {
        while rest >= d {
            out.push(d);
            rest -= d;
        }
    }
    out
}

fn read_json(path: &str) -> Value {
    serde_json::from_str(&fs::read_to_string(path).unwrap_or_else(|e| panic!("{path}: {e}"))).unwrap()
}

fn tree_for(env: &Env, tree: &Value, denom: &str) -> Vec<U256> {
    tree.get(denom)
        .and_then(Value::as_array)
        .map(|a| a.iter().map(|c| from_dec(env, c.as_str().unwrap())).collect())
        .unwrap_or_default()
}

fn released_leaves(env: &Env, released: &Value) -> Vec<U256> {
    released
        .as_array()
        .unwrap()
        .iter()
        .map(|p| match p.as_str().unwrap() {
            "0" => u(env, 0),
            id => released_leaf(env, id.parse().unwrap()),
        })
        .collect()
}

fn dec_list(v: &[U256]) -> Vec<String> {
    v.iter().map(to_dec).collect()
}

fn tamper(input: &mut Value, field: &str) {
    // Adds 1 to the chosen signal, to generate invalid cases.
    let v: BigUint = input[field].as_str().unwrap().parse().unwrap();
    input[field] = json!((v + 1u32).to_str_radix(10));
}

fn args() -> (String, HashMap<String, String>) {
    let mut it = std::env::args().skip(1);
    let cmd = it.next().unwrap_or_default();
    let mut map = HashMap::new();
    while let Some(k) = it.next() {
        let v = it.next().unwrap_or_else(|| panic!("missing value for {k}"));
        map.insert(k.trim_start_matches("--").to_string(), v);
    }
    (cmd, map)
}

fn main() {
    let (cmd, a) = args();
    let env = env();
    match cmd.as_str() {
        "keygen" => {
            let sk = random_field(&env);
            let pk = pk_of(&env, &sk);
            write_private(&a["out"], &serde_json::to_string_pretty(&json!({ "sk": to_dec(&sk), "pk": to_dec(&pk) })).unwrap());
            println!("pk {}", to_dec(&pk));
        }
        "notes" => {
            let plan_id: u64 = a["plan-id"].parse().unwrap();
            let unit: u128 = a["unit"].parse().unwrap();
            let mut heirs = Vec::new();
            for h in a["heirs"].split(',') {
                let (pk, amount) = h.trim().split_once(':').expect("format pk:amount");
                let amount: u64 = amount.parse().expect("amount in whole tokens");
                assert!(amount > 0, "amount must be positive");
                let pk_v = from_dec(&env, pk);
                let notes: Vec<Value> = split(amount)
                    .into_iter()
                    .map(|d| {
                        let secret = random_field(&env);
                        let denom = d as u128 * unit;
                        json!({
                            "secret": to_dec(&secret),
                            "denom": denom.to_string(),
                            "commitment": to_dec(&note_leaf(&env, &secret, plan_id, denom, &pk_v)),
                            "nullifier": to_dec(&nullifier(&env, &secret)),
                        })
                    })
                    .collect();
                heirs.push(json!({ "pk": pk, "amount": amount.to_string(), "notes": notes }));
            }
            let out = json!({ "plan_id": plan_id.to_string(), "unit": unit.to_string(), "heirs": heirs });
            write_private(&a["out"], &serde_json::to_string_pretty(&out).unwrap());
            let n: usize = out["heirs"].as_array().unwrap().iter().map(|h| h["notes"].as_array().unwrap().len()).sum();
            println!("{n} notes for plan {plan_id} written to {}", a["out"]);
        }
        "kit" => {
            let notes = read_json(&a["notes"]);
            let i: usize = a["heir"].parse().unwrap();
            let heir = &notes["heirs"][i];
            let kit_notes: Vec<Value> = heir["notes"]
                .as_array()
                .unwrap()
                .iter()
                .map(|n| json!({ "secret": n["secret"], "denom": n["denom"] }))
                .collect();
            let kit = json!({ "plan_id": notes["plan_id"], "pk": heir["pk"], "notes": kit_notes });
            write_private(&a["out"], &serde_json::to_string_pretty(&kit).unwrap());
            println!("kit for heir {i} ({} notes) written to {}", kit_notes.len(), a["out"]);
        }
        "deposits" => {
            let notes = read_json(&a["notes"]);
            let mut by_denom: Vec<(String, Vec<String>)> = Vec::new();
            for heir in notes["heirs"].as_array().unwrap() {
                for n in heir["notes"].as_array().unwrap() {
                    let d = n["denom"].as_str().unwrap().to_string();
                    let c = n["commitment"].as_str().unwrap().to_string();
                    match by_denom.iter_mut().find(|(k, _)| *k == d) {
                        Some((_, v)) => v.push(c),
                        None => by_denom.push((d, std::vec![c])),
                    }
                }
            }
            // Shuffle within each denomination so the order does not reveal which
            // notes belong to the same heir (Fisher-Yates over /dev/urandom).
            for (_, v) in by_denom.iter_mut() {
                for i in (1..v.len()).rev() {
                    let r = u64::from_le_bytes(random_bytes::<8>()) as usize % (i + 1);
                    v.swap(i, r);
                }
            }
            let mut deposits = Map::new();
            for (d, v) in &by_denom {
                deposits.insert(d.clone(), json!(v));
            }
            if let Some(path) = a.get("tree") {
                let mut tree = fs::read_to_string(path).ok().map(|s| serde_json::from_str::<Value>(&s).unwrap()).unwrap_or(json!({}));
                for (d, v) in &by_denom {
                    let entry = tree.as_object_mut().unwrap().entry(d.clone()).or_insert(json!([]));
                    entry.as_array_mut().unwrap().extend(v.iter().map(|c| json!(c)));
                }
                fs::write(path, serde_json::to_string_pretty(&tree).unwrap()).unwrap();
            }
            println!("{}", serde_json::to_string_pretty(&Value::Object(deposits)).unwrap());
        }
        "withdraw-input" => {
            let kit = read_json(&a["kit"]);
            let key = read_json(&a["key"]);
            let i: usize = a["note"].parse().unwrap();
            let note = &kit["notes"][i];
            let plan_id: u64 = a.get("plan-override").map(|s| s.as_str()).unwrap_or(kit["plan_id"].as_str().unwrap()).parse().unwrap();
            let secret = from_dec(&env, note["secret"].as_str().unwrap());
            let denom_s = note["denom"].as_str().unwrap();
            let denom: u128 = denom_s.parse().unwrap();
            let sk = from_dec(&env, a.get("sk-override").map(|s| s.as_str()).unwrap_or(key["sk"].as_str().unwrap()));
            // The commitment in the tree is the real one (with the real pk and plan).
            let real_pk = from_dec(&env, kit["pk"].as_str().unwrap());
            let real_plan: u64 = kit["plan_id"].as_str().unwrap().parse().unwrap();
            let commitment = note_leaf(&env, &secret, real_plan, denom, &real_pk);

            let leaves = tree_for(&env, &read_json(&a["tree"]), denom_s);
            let pos = leaves.iter().position(|l| *l == commitment).expect("note not found in the tree");
            let notes = Tree::new(&env, &leaves, NOTE_DEPTH);
            let (n_sib, n_bits) = notes.path(pos);

            let rel = released_leaves(&env, &read_json(&a["released"]));
            let target = released_leaf(&env, plan_id);
            let rpos = rel.iter().position(|l| *l == target).unwrap_or(0);
            let released = Tree::new(&env, &rel, RELEASED_DEPTH);
            let (r_sib, r_bits) = released.path(rpos);

            let mut input = json!({
                "secret": to_dec(&secret),
                "sk": to_dec(&sk),
                "plan_id": plan_id.to_string(),
                "note_path": dec_list(&n_sib),
                "note_index": n_bits.iter().map(|b| b.to_string()).collect::<Vec<_>>(),
                "released_path": dec_list(&r_sib),
                "released_index": r_bits.iter().map(|b| b.to_string()).collect::<Vec<_>>(),
                "note_root": to_dec(&notes.root()),
                "released_root": to_dec(&released.root()),
                "denom": denom.to_string(),
                "nullifier": to_dec(&nullifier(&env, &secret)),
                "recipient_hash": to_dec(&recipient_hash(&env, &a["recipient"])),
            });
            if let Some(f) = a.get("tamper") {
                tamper(&mut input, f);
            }
            write_private(&a["out"], &serde_json::to_string_pretty(&input).unwrap());
            println!("withdraw input for note {i} written to {}", a["out"]);
        }
        "exit-input" => {
            let kit = read_json(&a["kit"]);
            let i: usize = a["note"].parse().unwrap();
            let note = &kit["notes"][i];
            let plan_id: u64 = kit["plan_id"].as_str().unwrap().parse().unwrap();
            let secret = from_dec(&env, note["secret"].as_str().unwrap());
            let denom_s = note["denom"].as_str().unwrap();
            let denom: u128 = denom_s.parse().unwrap();
            let pk = from_dec(&env, kit["pk"].as_str().unwrap());
            let commitment = note_leaf(&env, &secret, plan_id, denom, &pk);
            let leaves = tree_for(&env, &read_json(&a["tree"]), denom_s);
            let pos = leaves.iter().position(|l| *l == commitment).expect("note not found in the tree");
            let notes = Tree::new(&env, &leaves, NOTE_DEPTH);
            let (n_sib, n_bits) = notes.path(pos);
            let mut input = json!({
                "secret": to_dec(&secret),
                "pk": to_dec(&pk),
                "note_path": dec_list(&n_sib),
                "note_index": n_bits.iter().map(|b| b.to_string()).collect::<Vec<_>>(),
                "note_root": to_dec(&notes.root()),
                "denom": denom.to_string(),
                "plan_id": plan_id.to_string(),
                "nullifier": to_dec(&nullifier(&env, &secret)),
            });
            if let Some(f) = a.get("tamper") {
                tamper(&mut input, f);
            }
            write_private(&a["out"], &serde_json::to_string_pretty(&input).unwrap());
            println!("exit input for note {i} written to {}", a["out"]);
        }
        "released-leaf" => {
            let plan_id: u64 = a["plan-id"].parse().unwrap();
            println!("{}", to_dec(&released_leaf(&env, plan_id)));
        }
        "vectors" => {
            let one = u(&env, 1);
            let two = u(&env, 2);
            println!("h2(1,2)                 {}", to_dec(&h2(&env, &one, &two)));
            println!("note_leaf(7,9,10,11)    {}", to_dec(&note_leaf(&env, &u(&env, 7), 9, 10, &u(&env, 11))));
            println!("released_leaf(9)        {}", to_dec(&released_leaf(&env, 9)));
            println!("zeros[16]               {}", to_dec(&zeros(&env, NOTE_DEPTH)[NOTE_DEPTH]));
            println!("zeros[8]                {}", to_dec(&zeros(&env, RELEASED_DEPTH)[RELEASED_DEPTH]));
        }
        _ => {
            eprintln!("usage: pool-tool keygen|notes|kit|deposits|withdraw-input|exit-input|released-leaf|vectors (see src/main.rs)");
            std::process::exit(2);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn split_uses_the_fewest_notes() {
        assert_eq!(split(600), std::vec![100; 6]);
        assert_eq!(split(12_345), std::vec![10_000, 1_000, 1_000, 100, 100, 100, 10, 10, 10, 10, 1, 1, 1, 1, 1]);
        assert_eq!(split(1).iter().sum::<u64>(), 1);
    }

    #[test]
    fn sparse_tree_matches_a_full_tree() {
        let env = env();
        let leaves: Vec<U256> = (1..=5).map(|i| u(&env, i)).collect();
        let sparse = Tree::new(&env, &leaves, 4);
        let mut full = leaves.clone();
        full.resize(16, u(&env, 0));
        let mut level = full;
        while level.len() > 1 {
            level = level.chunks(2).map(|p| h2(&env, &p[0], &p[1])).collect();
        }
        assert_eq!(sparse.root(), level[0]);
        for pos in 0..5 {
            let (sib, bits) = sparse.path(pos);
            let mut cur = leaves[pos].clone();
            for (s, b) in sib.iter().zip(&bits) {
                cur = if *b == 0 { h2(&env, &cur, s) } else { h2(&env, s, &cur) };
            }
            assert_eq!(cur, sparse.root());
        }
    }

    #[test]
    fn leaked_kit_without_sk_gives_another_pk() {
        let env = env();
        let sk = random_field(&env);
        let other = random_field(&env);
        assert_ne!(pk_of(&env, &sk), pk_of(&env, &other));
    }
}
