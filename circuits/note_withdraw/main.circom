pragma circom 2.1.6;

// Shielded pool, heir path: the heir proves they own a note of the pool whose
// plan has been released, without revealing which note, which plan or the
// heir's other notes. Compiled with `-p bls12381` by `ctg zk build`.
//
// Two secrets protect each note:
//   secret  chosen by the owner for each note (in the heir's kit);
//   sk      the heir's spend key, generated on the heir's own device. The owner
//           only ever receives pk = Poseidon(3, sk).
// A leaked kit (for example a will that became public in probate) holds no sk,
// so it cannot pay anyone. Neither can the owner or the executor after release.
//
// Domain separation (Poseidon over the BLS12-381 scalar field, same parameters
// as the `soroban-poseidon` crate):
//   note leaf     = Poseidon(1, secret, plan_id, denom, pk)
//   nullifier     = Poseidon(2, secret)
//   pk            = Poseidon(3, sk)
//   released leaf = Poseidon(4, plan_id)
//   node          = Poseidon(left, right)
// Empty leaves are 0. A frozen plan has its released leaf set back to 0.

include "../heir_membership/poseidon255.circom";
include "../note_exit/merkle.circom";

template NoteWithdraw(NOTE_DEPTH, RELEASED_DEPTH) {
    // Private
    signal input secret;
    signal input sk;
    signal input plan_id;
    signal input note_path[NOTE_DEPTH];
    signal input note_index[NOTE_DEPTH];        // 0 = current node on the left
    signal input released_path[RELEASED_DEPTH];
    signal input released_index[RELEASED_DEPTH];

    // Public (order = declaration order; the pool contract depends on it)
    signal input note_root;
    signal input released_root;
    signal input denom;
    signal input nullifier;
    signal input recipient_hash;

    component pk = Poseidon255(2);
    pk.in[0] <== 3;
    pk.in[1] <== sk;

    component leaf = Poseidon255(5);
    leaf.in[0] <== 1;
    leaf.in[1] <== secret;
    leaf.in[2] <== plan_id;
    leaf.in[3] <== denom;
    leaf.in[4] <== pk.out;

    component notes = MerkleRoot(NOTE_DEPTH);
    notes.leaf <== leaf.out;
    for (var i = 0; i < NOTE_DEPTH; i++) {
        notes.path[i] <== note_path[i];
        notes.index[i] <== note_index[i];
    }
    note_root === notes.root;

    // The note's plan is in the tree of released (and not frozen) plans.
    component rleaf = Poseidon255(2);
    rleaf.in[0] <== 4;
    rleaf.in[1] <== plan_id;

    component released = MerkleRoot(RELEASED_DEPTH);
    released.leaf <== rleaf.out;
    for (var i = 0; i < RELEASED_DEPTH; i++) {
        released.path[i] <== released_path[i];
        released.index[i] <== released_index[i];
    }
    released_root === released.root;

    component nf = Poseidon255(2);
    nf.in[0] <== 2;
    nf.in[1] <== secret;
    nullifier === nf.out;

    // recipient_hash is bound by the verification key as a public input; the
    // square is a constraint that uses it, so no optimizer can drop it.
    signal recipient_square;
    recipient_square <== recipient_hash * recipient_hash;
}

// 2^16 notes per denomination, 2^8 released plans.
component main {public [note_root, released_root, denom, nullifier, recipient_hash]} = NoteWithdraw(16, 8);
