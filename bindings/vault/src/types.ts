

    /**
 * Struct: Links
 */
export interface Links {
  registry: string;
  /**
   * Gravado pelo `ctg wire` depois do deploy do Gatilho (fecha o ciclo).
   */
  trigger: string | null;
  verifier: string;
}

/**
 * Union: DataKey
 */
 export type DataKey =
  { tag: "Admin"; values: void } |
  { tag: "Links"; values: void } |
  { tag: "Plan"; values: readonly [bigint] } |
  { tag: "Nullifier"; values: readonly [bigint, bigint] };

/**
 * Event: Released
 */
export interface ReleasedEvent {
  name: "Released";
  data: {
    plan_id: bigint;
    frozen?: bigint;
  };
}

/**
 * Struct: PlanVault
 */
export interface PlanVault {
  /**
   * Saldo atual do plano no cofre.
   */
  balance: bigint;
  /**
   * Total congelado no `release`; base de cálculo das partes.
   */
  frozen: bigint;
  /**
   * Soma já paga aos herdeiros.
   */
  paid: bigint;
  released: boolean;
}

/**
 * Event: ClaimedZk
 */
export interface ClaimedZkEvent {
  name: "ClaimedZk";
  data: {
    plan_id: bigint;
    nullifier?: bigint;
    recipient?: string;
    amount?: bigint;
  };
}

/**
 * Event: Deposited
 */
export interface DepositedEvent {
  name: "Deposited";
  data: {
    plan_id: bigint;
    from?: string;
    amount?: bigint;
  };
}

/**
 * Event: Withdrawn
 */
export interface WithdrawnEvent {
  name: "Withdrawn";
  data: {
    plan_id: bigint;
    amount?: bigint;
  };
}

/**
 * Códigos na faixa 100+ para não colidir com os erros da SAC (1–13) nem
 * com os de outros contratos do protocolo quando o erro se propaga numa chamada entre contratos.
 */
export const VaultError = {
  101 : { message: "AdminNotSet" },
  102 : { message: "NotLinked" },
  103 : { message: "AlreadyLinked" },
  104 : { message: "InvalidAmount" },
  105 : { message: "InsufficientBalance" },
  106 : { message: "AlreadyReleased" },
  107 : { message: "NotReleased" },
  108 : { message: "InvalidShare" },
  109 : { message: "NullifierUsed" },
  110 : { message: "InvalidProof" },
  111 : { message: "SharesExceeded" },
  112 : { message: "NonCanonicalNullifier" },
  113 : { message: "EstateMode" },
  114 : { message: "NotEstateMode" },
  115 : { message: "NothingToClaim" }
}

export interface VaultError {
  message: string;
}

/**
 * Event: ClaimedEstate
 */
export interface ClaimedEstateEvent {
  name: "ClaimedEstate";
  data: {
    plan_id: bigint;
    estate?: string;
    amount?: bigint;
  };
}

/**
 * Struct: Plan
 */
export interface Plan {
  config: PlanConfig;
  owner: string;
}

/**
 * Mesmo formato do `Proof` do verificador gerado pelo `ctg zk init`.
 */
export interface Proof {
  a: Uint8Array;
  b: Uint8Array;
  c: Uint8Array;
}

/**
 * Enum: PlanState
 */
export enum PlanState {
  /**
   * Enum Case: Active
   */
  Active = 0,
  /**
   * Enum Case: Grace
   */
  Grace = 1,
  /**
   * Enum Case: Executed
   */
  Executed = 2,
  /**
   * Enum Case: Revoked
   */
  Revoked = 3
}

/**
 * Parâmetros de um plano, escolhidos pelo titular.
 */
export interface PlanConfig {
  /**
   * Ativo do Cofre (endereço da SAC). Imutável depois da criação.
   */
  asset: string;
  /**
   * Raiz da árvore de herdeiros (modo ZK). Ignorada no modo espólio.
   */
  beneficiaries_root: bigint;
  /**
   * Conta do espólio (inventariante + herdeiros). `Some` = modo espólio:
   * o Cofre paga tudo a ela e o `claim_zk` fica desligado.
   */
  estate: string | null;
  /**
   * Duração da carência, em que o titular ainda pode cancelar.
   */
  grace_secs: bigint;
  /**
   * Quem confirma o óbito (1 a 10, sem repetição, sem o titular).
   */
  guardians: Array<string>;
  /**
   * Tempo sem check-in até a carência poder ser aberta.
   */
  inactivity_secs: bigint;
  /**
   * Confirmações exigidas (1..=guardiões).
   */
  threshold: number;
}

/**
 * Struct: PlanStatus
 */
export interface PlanStatus {
  confirmations: Array<string>;
  grace_started: bigint;
  last_check_in: bigint;
  state: PlanState;
}
    export type ContractEvent = ReleasedEvent | ClaimedZkEvent | DepositedEvent | WithdrawnEvent | ClaimedEstateEvent;
    