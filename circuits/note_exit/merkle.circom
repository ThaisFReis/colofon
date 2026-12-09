pragma circom 2.1.6;

// Merkle root from a leaf and its path, shared by the pool circuits.
// Same construction as circuits/heir_membership: node = Poseidon(left, right),
// index bit 0 = current node on the left, 1 = on the right.

include "../heir_membership/poseidon255.circom";

template PoolAssertBit() {
    signal input b;
    b * (b - 1) === 0;
}

template MerkleRoot(DEPTH) {
    signal input leaf;
    signal input path[DEPTH];
    signal input index[DEPTH];
    signal output root;

    component bits[DEPTH];
    component node[DEPTH];
    signal cur[DEPTH + 1];
    signal left[DEPTH];
    signal right[DEPTH];
    cur[0] <== leaf;

    for (var i = 0; i < DEPTH; i++) {
        bits[i] = PoolAssertBit();
        bits[i].b <== index[i];

        left[i]  <== cur[i] + index[i] * (path[i] - cur[i]);
        right[i] <== path[i] + index[i] * (cur[i] - path[i]);

        node[i] = Poseidon255(2);
        node[i].in[0] <== left[i];
        node[i].in[1] <== right[i];
        cur[i + 1] <== node[i].out;
    }
    root <== cur[DEPTH];
}
