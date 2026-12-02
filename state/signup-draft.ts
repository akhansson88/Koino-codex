export type SignupDraft = {
  fullName: string;
  nickname: string;
  language?: string;
};

let draft: SignupDraft | undefined;
let pending: Promise<unknown> | undefined;

/** Survives the auth-state switch from the signup form to the verify screen. */
export function setSignupDraft(value: SignupDraft | undefined) {
  draft = value;
}

export function getSignupDraft(): SignupDraft | undefined {
  return draft;
}

export function setSignupPending(value: Promise<unknown> | undefined) {
  pending = value;
}

export function getSignupPending(): Promise<unknown> | undefined {
  return pending;
}
