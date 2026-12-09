

    /**
 * Struct: Proof
 */
export interface Proof {
  a: Uint8Array;
  b: Uint8Array;
  c: Uint8Array;
}

/**
 * Error Enum: Groth16Error
 */
export const Groth16Error = {
  0 : { message: "MalformedVerifyingKey" },
  1 : { message: "AdminNotSet" }
}

export interface Groth16Error {
  message: string;
}

/**
 * Struct: VerificationKey
 */
export interface VerificationKey {
  alpha: Uint8Array;
  beta: Uint8Array;
  delta: Uint8Array;
  gamma: Uint8Array;
  ic: Array<Uint8Array>;
}
    
    