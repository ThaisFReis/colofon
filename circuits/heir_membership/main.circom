pragma circom 2.1.6;

// Heir proof: the beneficiary proves they know the secret of a leaf of the
// Merkle tree committed in the plan, without revealing the position or the
// other heirs. Compiled with `-p bls12381` by `ctg zk build`.
//
// Hash: Poseidon with BLS12-381 scalar field parameters
// (poseidon255.circom, MIT, github.com/jmagan/poseidon-bls12381-circom @ d4f60a7).
// The same parameters are in the `soroban-poseidon` crate (BlsScalar), so the
// contract and the off-chain tool compute exactly the same values.
//
// Domain separation:
//   leaf      = Poseidon(1, secret, bps, recipient_hash)
//   nullifier = Poseidon(2, secret, plan_id)
//   node      = Poseidon(left, right)
// Empty leaves are 0.
//
// The recipient is part of the leaf: the owner fixes each heir's address when
// creating the plan. A leaked secret (e.g. written in a will that became public in
// probate) is not enough to get paid: only the heir's own address works.

include "./poseidon255.circom";

// Forces b to be 0 or 1.
template AssertBit() {
    signal input b;
    b * (b - 1) === 0;
}

template HeirMembership(DEPTH) {
    // Private
    signal input secret;
    signal input path_elements[DEPTH];
    signal input path_indices[DEPTH];   // 0 = current node on the left, 1 = on the right

    // Public (order = declaration order; the contract depends on it)
    signal input root;
    signal input bps;
    signal input plan_id;
    signal input nullifier;
    signal input recipient_hash;

    // Leaf (includes the recipient fixed by the owner)
    component leaf = Poseidon255(4);
    leaf.in[0] <== 1;
    leaf.in[1] <== secret;
    leaf.in[2] <== bps;
    leaf.in[3] <== recipient_hash;

    // Merkle path
    component bits[DEPTH];
    component node[DEPTH];
    signal cur[DEPTH + 1];
    signal left[DEPTH];
    signal right[DEPTH];
    cur[0] <== leaf.out;

    for (var i = 0; i < DEPTH; i++) {
        bits[i] = AssertBit();
        bits[i].b <== path_indices[i];

        // index 0: (cur, sibling); index 1: (sibling, cur)
        left[i]  <== cur[i] + path_indices[i] * (path_elements[i] - cur[i]);
        right[i] <== path_elements[i] + path_indices[i] * (cur[i] - path_elements[i]);

        node[i] = Poseidon255(2);
        node[i].in[0] <== left[i];
        node[i].in[1] <== right[i];
        cur[i + 1] <== node[i].out;
    }
    root === cur[DEPTH];

    // Nullifier bound to the plan
    component nf = Poseidon255(3);
    nf.in[0] <== 2;
    nf.in[1] <== secret;
    nf.in[2] <== plan_id;
    nullifier === nf.out;
}

// Depth 8 = up to 256 leaves. The on-chain cost does not depend on the
// depth, only on the number of public signals (5).
component main {public [root, bps, plan_id, nullifier, recipient_hash]} = HeirMembership(8);
