pragma circom 2.1.6;

// Shielded pool, exit path: proves knowledge of a note's secret without the
// heir's spend key. The plan is public here, and the pool contract, not the
// caller, decides where the money goes:
//   plan active or revoked                   -> only to the owner, who signs;
//   plan released, claim window over, estate
//   account final                            -> only to the estate account;
//   plan or note frozen by a court order,
//   after the clawback delay                 -> only to the account in the order.
// The nullifier is the same as in note_withdraw, so a note leaves once, by
// whichever path comes first.
//
// The heir's pk is a private input: the kit carries it, sk is not needed.

include "../heir_membership/poseidon255.circom";
include "./merkle.circom";

template NoteExit(NOTE_DEPTH) {
    // Private
    signal input secret;
    signal input pk;
    signal input note_path[NOTE_DEPTH];
    signal input note_index[NOTE_DEPTH];

    // Public (order = declaration order; the pool contract depends on it)
    signal input note_root;
    signal input denom;
    signal input plan_id;
    signal input nullifier;

    component leaf = Poseidon255(5);
    leaf.in[0] <== 1;
    leaf.in[1] <== secret;
    leaf.in[2] <== plan_id;
    leaf.in[3] <== denom;
    leaf.in[4] <== pk;

    component notes = MerkleRoot(NOTE_DEPTH);
    notes.leaf <== leaf.out;
    for (var i = 0; i < NOTE_DEPTH; i++) {
        notes.path[i] <== note_path[i];
        notes.index[i] <== note_index[i];
    }
    note_root === notes.root;

    component nf = Poseidon255(2);
    nf.in[0] <== 2;
    nf.in[1] <== secret;
    nullifier === nf.out;
}

component main {public [note_root, denom, plan_id, nullifier]} = NoteExit(16);
