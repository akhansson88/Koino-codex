import Stripe from "stripe";
import { GivingError, invalidRequest } from "./domain";

export function sandboxWebhook(rawBody: unknown, signature: string | undefined, secret: string, sandboxAccount: string) {
  if (!signature || !Buffer.isBuffer(rawBody) || rawBody.byteLength > 131_072) invalidRequest();
  let event: Stripe.Event;
  try {
    event = Stripe.webhooks.constructEvent(rawBody, signature, secret);
  } catch {
    throw new GivingError("invalid_signature", 400);
  }
  const connectedAccount = "account" in event ? event.account : undefined;
  const accountContext = "context" in event ? event.context : undefined;
  if (event.livemode !== false || (connectedAccount && connectedAccount !== sandboxAccount) ||
      (accountContext && accountContext !== sandboxAccount) || !/^evt_[A-Za-z0-9]+$/.test(event.id) || event.id.trim() !== event.id) invalidRequest();
  return event;
}
