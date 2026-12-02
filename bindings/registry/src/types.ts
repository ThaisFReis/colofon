

    /**
 * Union: DataKey
 */
 export type DataKey =
  { tag: "Admin"; values: void } |
  { tag: "Trigger"; values: void } |
  { tag: "NextId"; values: void } |
  { tag: "Plan"; values: readonly [bigint] };

/**
 * Event: PlanCreated
 */
export interface PlanCreatedEvent {
  name: "PlanCreated";
  data: {
    plan_id: bigint;
    owner?: string;
    asset?: string;
    estate_mode?: boolean;
  };
}

/**
 * Event: PlanUpdated
 */
export interface PlanUpdatedEvent {
  name: "PlanUpdated";
  data: {
    plan_id: bigint;
  };
}

/**
 * Códigos na faixa 200+ para não colidir com os erros da SAC (1–13) nem com os
 * de outros contratos do protocolo quando o erro se propaga entre contratos.
 */
export const RegistryError = {
  201 : { message: "AdminNotSet" },
  202 : { message: "PlanNotFound" },
  203 : { message: "InvalidRoot" },
  204 : { message: "NotLinked" },
  205 : { message: "AlreadyLinked" },
  206 : { message: "InvalidGuardians" },
  207 : { message: "InvalidThreshold" },
  208 : { message: "InvalidPeriod" },
  209 : { message: "PlanNotActive" },
  210 : { message: "AssetChange" }
}

export interface RegistryError {
  message: string;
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
    export type ContractEvent = PlanCreatedEvent | PlanUpdatedEvent;
    