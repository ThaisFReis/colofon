

    /**
 * Union: DataKey
 */
 export type DataKey =
  { tag: "Admin"; values: void } |
  { tag: "Registry"; values: void } |
  { tag: "Vault"; values: void } |
  { tag: "Status"; values: readonly [bigint] };

/**
 * Event: Revoked
 */
export interface RevokedEvent {
  name: "Revoked";
  data: {
    plan_id: bigint;
  };
}

/**
 * Event: Executed
 */
export interface ExecutedEvent {
  name: "Executed";
  data: {
    plan_id: bigint;
    at?: bigint;
  };
}

/**
 * Event: CheckedIn
 */
export interface CheckedInEvent {
  name: "CheckedIn";
  data: {
    plan_id: bigint;
    at?: bigint;
  };
}

/**
 * Faixa 300+ (Cofre 100+, Registro 200+, SAC 1–13).
 */
export const TriggerError = {
  301 : { message: "AdminNotSet" },
  302 : { message: "PlanNotFound" },
  303 : { message: "AlreadyRegistered" },
  304 : { message: "WrongState" },
  305 : { message: "TooEarly" },
  306 : { message: "NotGuardian" },
  307 : { message: "AlreadyConfirmed" },
  308 : { message: "ThresholdNotMet" }
}

export interface TriggerError {
  message: string;
}

/**
 * Event: GraceStarted
 */
export interface GraceStartedEvent {
  name: "GraceStarted";
  data: {
    plan_id: bigint;
    at?: bigint;
    ends_at?: bigint;
  };
}

/**
 * Event: DeathConfirmed
 */
export interface DeathConfirmedEvent {
  name: "DeathConfirmed";
  data: {
    plan_id: bigint;
    guardian?: string;
    confirmations?: number;
    threshold?: number;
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
    export type ContractEvent = RevokedEvent | ExecutedEvent | CheckedInEvent | GraceStartedEvent | DeathConfirmedEvent;
    