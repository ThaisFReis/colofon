pragma circom 2.1.6;

// Prova de herdeiro: o beneficiário prova que conhece o segredo de uma folha
// da árvore de Merkle comprometida no plano, sem revelar a posição nem os
// outros herdeiros. Compilado com `-p bls12381` pelo `ctg zk build`.
//
// Hash: Poseidon com parâmetros do corpo escalar do BLS12-381
// (poseidon255.circom, MIT, github.com/jmagan/poseidon-bls12381-circom @ d4f60a7).
// Os mesmos parâmetros estão no crate `soroban-poseidon` (BlsScalar), então o
// contrato e a ferramenta off-chain calculam exatamente os mesmos valores.
//
// Separação de domínio:
//   folha     = Poseidon(1, secret, bps, recipient_hash)
//   nullifier = Poseidon(2, secret, plan_id)
//   nó        = Poseidon(esq, dir)
// Folhas vazias valem 0.
//
// O destino entra na folha: o titular fixa o endereço de cada herdeiro ao criar
// o plano. Um segredo vazado (ex.: escrito num testamento que virou público no
// inventário) não basta para receber: só o endereço do próprio herdeiro serve.

include "./poseidon255.circom";

// Força b a ser 0 ou 1.
template AssertBit() {
    signal input b;
    b * (b - 1) === 0;
}

template HeirMembership(DEPTH) {
    // Privados
    signal input secret;
    signal input path_elements[DEPTH];
    signal input path_indices[DEPTH];   // 0 = nó atual à esquerda, 1 = à direita

    // Públicos (ordem = ordem de declaração; o contrato depende dela)
    signal input root;
    signal input bps;
    signal input plan_id;
    signal input nullifier;
    signal input recipient_hash;

    // Folha (inclui o destino fixado pelo titular)
    component leaf = Poseidon255(4);
    leaf.in[0] <== 1;
    leaf.in[1] <== secret;
    leaf.in[2] <== bps;
    leaf.in[3] <== recipient_hash;

    // Caminho de Merkle
    component bits[DEPTH];
    component node[DEPTH];
    signal cur[DEPTH + 1];
    signal left[DEPTH];
    signal right[DEPTH];
    cur[0] <== leaf.out;

    for (var i = 0; i < DEPTH; i++) {
        bits[i] = AssertBit();
        bits[i].b <== path_indices[i];

        // índice 0: (cur, irmão); índice 1: (irmão, cur)
        left[i]  <== cur[i] + path_indices[i] * (path_elements[i] - cur[i]);
        right[i] <== path_elements[i] + path_indices[i] * (cur[i] - path_elements[i]);

        node[i] = Poseidon255(2);
        node[i].in[0] <== left[i];
        node[i].in[1] <== right[i];
        cur[i + 1] <== node[i].out;
    }
    root === cur[DEPTH];

    // Nullifier amarrado ao plano
    component nf = Poseidon255(3);
    nf.in[0] <== 2;
    nf.in[1] <== secret;
    nf.in[2] <== plan_id;
    nullifier === nf.out;
}

// Profundidade 8 = até 256 folhas. O custo on-chain não depende da
// profundidade, só do número de sinais públicos (5).
component main {public [root, bps, plan_id, nullifier, recipient_hash]} = HeirMembership(8);
