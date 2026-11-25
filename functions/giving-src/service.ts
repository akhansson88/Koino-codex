import type Stripe from "stripe";
import { type Attempt, type AttemptInput, type MonthlyAmountInput, attemptResult, GivingError, givingMetadata, invalidRequest, isAttemptId, stableIdTime, stripeUrl, unavailable } from "./domain";
import {
  accountMetadata, assertCustomer, assertSession, assertTestObject, blocksMonthly, checkoutState, customerSubscriptions, donationHistory,
  hashId, invoiceSummary, monthlyAmountCandidate, objectId, owns, paymentSummary, subscriptionSummary,
} from "./provider";
import {
  type DonorStore, type Observation, cancelUnstartedCheckout, finishMonthlyAmount, markCheckoutStarted, markMonthlyAmountStarted,
  recordAttempt, recordObservation, releaseUnstartedMonthlyAmount, rememberCustomer, reserveAttempt, reserveCustomer, reserveMonthlyAmount, sameMonthlyAmount,
} from "./store";

type Options = { stripe: Stripe; store: DonorStore; origin: string; recipientName: string; monthlyProduct: string; now?: () => number };

function monthlyAmountMarker(donorId: string, input: MonthlyAmountInput) {
  return hashId(JSON.stringify([donorId, input.requestId, input.expectedVersion, input.amountSek]));
}

function monthlyAmountApplied(subscription: Stripe.Subscription, donorId: string, input: MonthlyAmountInput) {
  return subscription.metadata.koino_monthly_change === monthlyAmountMarker(donorId, input) &&
    !subscription.items.has_more && subscription.items.data.length === 1 &&
    subscription.items.data[0]?.price.unit_amount === input.amountSek * 100;
}

export class GivingService {
  constructor(private readonly options: Options) {}

  private get stripe() { return this.options.stripe; }
  private get store() { return this.options.store; }
  private now() { return (this.options.now ?? Date.now)(); }

  private monthlySummary(subscription: Stripe.Subscription, editable: boolean) {
    return {
      ...subscriptionSummary(subscription),
      amountChangeVersion: editable ? monthlyAmountCandidate(subscription, this.now())?.version ?? null : null,
    };
  }

  private async customer(donorId: string) {
    const reservation = await reserveCustomer(this.store, donorId, this.now());
    if (reservation.stripeId) return assertCustomer(await this.stripe.customers.retrieve(reservation.stripeId), donorId);
    stableIdTime(this.now(), reservation.reservedAt);
    const customer = assertCustomer(await this.stripe.customers.create({ metadata: accountMetadata(donorId) }, {
      idempotencyKey: `giving-customer-${reservation.reservationId}`,
    }), donorId);
    await rememberCustomer(this.store, donorId, reservation, customer.id);
    return customer;
  }

  private async resolveSession(donorId: string, customerId: string, attempt: Attempt, session: Stripe.Checkout.Session, observation?: Observation) {
    assertSession(session, donorId, customerId, attempt);
    let refund = 0;
    let failed = false;
    let processing = false;
    const invoiceId = objectId(session.invoice);
    const paymentId = objectId(session.payment_intent);
    if (session.status === "complete" && invoiceId && attempt.frequency === "monthly") {
      const invoice = await this.stripe.invoices.retrieve(invoiceId);
      if (objectId(invoice.customer) !== customerId || invoice.currency !== "sek" ||
          objectId(invoice.parent?.subscription_details?.subscription) !== objectId(session.subscription) || !objectId(session.subscription)) unavailable();
      ({ refunded: refund, failed, processing } = await invoiceSummary(this.stripe, invoice));
    } else if (session.status === "complete" && paymentId) {
      ({ refunded: refund, failed, processing } = await paymentSummary(this.stripe, paymentId));
    }
    if (!processing && observation?.type === "checkout.session.async_payment_failed" && session.payment_status === "unpaid") failed = true;
    return recordAttempt(this.store, donorId, attempt.attemptId, checkoutState(session, refund, failed), session.id, observation);
  }

  private async recoverSession(donorId: string, customerId: string, attempt: Attempt) {
    let match: Stripe.Checkout.Session | undefined;
    for await (const session of this.stripe.checkout.sessions.list({ customer: customerId, created: { gte: Math.floor(attempt.reservedAt / 1000) - 30 }, limit: 25 })) {
      assertTestObject(session);
      if (objectId(session.customer) !== customerId) unavailable();
      if (!owns(session.metadata, donorId) || session.metadata?.koino_attempt !== attempt.attemptId) continue;
      if (match) unavailable();
      assertSession(session, donorId, customerId, attempt);
      match = session;
    }
    return match;
  }

  private async refresh(donorId: string, customerId: string | undefined, attempt: Attempt, cancel = false) {
    if (!attempt.sessionId && !attempt.creationStarted && cancel) attempt = await cancelUnstartedCheckout(this.store, donorId, attempt.attemptId);
    if (!attempt.sessionId && !attempt.creationStarted) return { attempt, checkoutUrl: null };
    if (!customerId) unavailable();
    let session = attempt.sessionId ? await this.stripe.checkout.sessions.retrieve(attempt.sessionId) : await this.recoverSession(donorId, customerId, attempt);
    if (!session) return { attempt, checkoutUrl: null };
    assertSession(session, donorId, customerId, attempt);
    if (cancel && session.status === "open") {
      try {
        session = await this.stripe.checkout.sessions.expire(session.id);
      } catch (error) {
        // A payment might complete while the customer asks to expire the session.
        session = await this.stripe.checkout.sessions.retrieve(session.id);
        if (session.status === "open") throw error;
      }
    }
    const updated = await this.resolveSession(donorId, customerId, attempt, session);
    return { attempt: updated, checkoutUrl: updated.state === "pending" && session.status === "open" ? stripeUrl(session.url, "checkout.stripe.com") : null };
  }

  async checkout(uid: string, input: AttemptInput) {
    const donorId = hashId(uid);
    const donor = await this.store.read(donorId);
    const previous = donor.activeAttempt ? donor.attempts?.[donor.activeAttempt] : undefined;
    if (previous?.creationStarted && previous.attemptId !== input.attemptId) await this.refresh(donorId, donor.customer?.stripeId, previous);
    const attempt = await reserveAttempt(this.store, donorId, input, this.now());
    if (attempt.state !== "pending") return { attemptId: attempt.attemptId, checkoutUrl: null };
    if (attempt.creationStarted) {
      const { customer } = await this.store.read(donorId);
      const resumed = await this.refresh(donorId, customer?.stripeId, attempt);
      if (resumed.attempt.sessionId) return { attemptId: attempt.attemptId, checkoutUrl: resumed.checkoutUrl };
    }

    stableIdTime(this.now(), attempt.reservedAt);
    const customer = await this.customer(donorId);
    const monthly = attempt.frequency === "monthly";
    if (monthly) {
      const subscriptions = await customerSubscriptions(this.stripe, customer.id);
      if (subscriptions.some(subscription => blocksMonthly(subscription) &&
          (!owns(subscription.metadata, donorId) || subscription.metadata.koino_attempt !== attempt.attemptId))) {
        await recordAttempt(this.store, donorId, attempt.attemptId, "failed");
        throw new GivingError("monthly_exists", 409);
      }
    }

    const started = await markCheckoutStarted(this.store, donorId, attempt.attemptId, monthly ? this.options.monthlyProduct : undefined);
    if (started.state !== "pending") return { attemptId: attempt.attemptId, checkoutUrl: null };
    if (started.sessionId) {
      const { checkoutUrl } = await this.refresh(donorId, customer.id, started);
      return { attemptId: attempt.attemptId, checkoutUrl };
    }
    const metadata = accountMetadata(donorId, attempt.attemptId);
    const returnUrl = `${this.options.origin}/api/donations/return`;
    const session = await this.stripe.checkout.sessions.create({
      mode: monthly ? "subscription" : "payment",
      customer: customer.id,
      client_reference_id: attempt.attemptId,
      adaptive_pricing: { enabled: false },
      integration_identifier: "koino-giving-sandbox-yrmflpla",
      line_items: [{ quantity: 1, price_data: {
        currency: "sek", unit_amount: attempt.amountSek * 100,
        // A legacy unresolved reservation can only retry with its original parameters.
        ...(started.monthlyProduct ? { product: started.monthlyProduct } : {
          product_data: { name: monthly ? "KOINO Monthly Giving / Månadsgåva" : "KOINO Giving / Gåva" },
        }),
        ...(monthly ? { recurring: { interval: "month" } } : {}),
      } }],
      metadata,
      ...(monthly ? { subscription_data: { metadata } } : {
        payment_intent_data: { metadata }, invoice_creation: { enabled: true },
      }),
      success_url: `${returnUrl}?result=success&attemptId=${attempt.attemptId}`,
      cancel_url: `${returnUrl}?result=cancel&attemptId=${attempt.attemptId}`,
    }, { idempotencyKey: `giving-session-${donorId}-${attempt.attemptId}` });
    assertSession(session, donorId, customer.id, attempt);
    await recordAttempt(this.store, donorId, attempt.attemptId, "pending", session.id);
    // A retry can return the original Checkout object, including a URL that has since expired.
    const { checkoutUrl } = await this.refresh(donorId, customer.id, { ...attempt, sessionId: session.id });
    return { attemptId: attempt.attemptId, checkoutUrl };
  }

  async verify(uid: string, attemptId: string, cancel: boolean) {
    const donorId = hashId(uid);
    const donor = await this.store.read(donorId);
    const attempt = donor.attempts?.[attemptId];
    if (!attempt) throw new GivingError("not_found", 404);
    return attemptResult((await this.refresh(donorId, donor.customer?.stripeId, attempt, cancel)).attempt);
  }

  async status(uid: string) {
    const donorId = hashId(uid);
    const donor = await this.store.read(donorId);
    const customerId = donor.customer?.stripeId;
    const pending = donor.activeAttempt ? donor.attempts?.[donor.activeAttempt] : undefined;
    const latest = pending ? (await this.refresh(donorId, customerId, pending)).attempt : undefined;
    const pendingAttempt = latest?.state === "pending" ? { attemptId: latest.attemptId, amountSek: latest.amountSek, frequency: latest.frequency } : null;
    const recipientName = this.options.recipientName;
    if (!customerId) return { recipientName, pendingAttempt, canStartMonthly: !pendingAttempt, subscription: null, history: [], hasBillingPortal: false };

    assertCustomer(await this.stripe.customers.retrieve(customerId), donorId);
    const [allSubscriptions, history] = await Promise.all([
      customerSubscriptions(this.stripe, customerId),
      donationHistory(this.stripe, donorId, customerId, donor.attempts ?? {}),
    ]);
    const blockingSubscriptions = allSubscriptions.filter(blocksMonthly);
    const ownedSubscriptions = allSubscriptions.filter(subscription => owns(subscription.metadata, donorId));
    const subscription = ownedSubscriptions.find(blocksMonthly) ?? ownedSubscriptions[0];
    return {
      recipientName, pendingAttempt,
      canStartMonthly: !pendingAttempt && !blockingSubscriptions.length,
      subscription: subscription ? this.monthlySummary(subscription, blockingSubscriptions.length === 1) : null,
      history, hasBillingPortal: Boolean(subscription || history.some(row => row.status !== "failed")),
    };
  }

  async changeMonthlyAmount(uid: string, input: MonthlyAmountInput) {
    const donorId = hashId(uid);
    const donor = await this.store.read(donorId);
    const customerId = donor.customer?.stripeId;
    if (!customerId) throw new GivingError("amount_change_unavailable", 409);
    assertCustomer(await this.stripe.customers.retrieve(customerId), donorId);
    const subscriptions = (await customerSubscriptions(this.stripe, customerId)).filter(blocksMonthly);
    const subscription = subscriptions[0];
    if (subscriptions.length !== 1 || !subscription || !owns(subscription.metadata, donorId)) {
      throw new GivingError("amount_change_unavailable", 409);
    }

    const previous = donor.monthlyAmountChange;
    if (previous?.requestId === input.requestId && !sameMonthlyAmount(previous, input)) invalidRequest();
    if (previous && monthlyAmountApplied(subscription, donorId, previous)) {
      await finishMonthlyAmount(this.store, donorId, previous);
      if (sameMonthlyAmount(previous, input)) return this.monthlySummary(subscription, true);
    }

    const candidate = monthlyAmountCandidate(subscription, this.now());
    if (!candidate) throw new GivingError("amount_change_unavailable", 409);
    if (candidate.version !== input.expectedVersion) throw new GivingError("amount_change_stale", 409);
    if (candidate.item.price.unit_amount === input.amountSek * 100) invalidRequest();

    const change = await reserveMonthlyAmount(this.store, donorId, input, this.now());
    if (change.applied) throw new GivingError("amount_change_stale", 409);
    // Check Stripe again after taking the donor lock, including when a retry
    // follows an ambiguous provider response.
    const current = await this.stripe.subscriptions.retrieve(subscription.id);
    assertTestObject(current);
    if (current.id !== subscription.id || objectId(current.customer) !== customerId || !owns(current.metadata, donorId)) unavailable();
    if (monthlyAmountApplied(current, donorId, change)) {
      await finishMonthlyAmount(this.store, donorId, change);
      return this.monthlySummary(current, true);
    }
    const latest = monthlyAmountCandidate(current, this.now());
    if (!latest || latest.version !== change.expectedVersion) {
      await releaseUnstartedMonthlyAmount(this.store, donorId, change);
      throw new GivingError("amount_change_stale", 409);
    }
    stableIdTime(this.now(), change.reservedAt);
    const monthlyProduct = this.options.monthlyProduct;
    await markMonthlyAmountStarted(this.store, donorId, change, monthlyProduct);

    const marker = monthlyAmountMarker(donorId, change);
    const updated = await this.stripe.subscriptions.update(current.id, {
      items: [{
        id: latest.item.id,
        quantity: 1,
        price_data: {
          currency: "sek",
          product: monthlyProduct,
          unit_amount: change.amountSek * 100,
          recurring: { interval: "month", interval_count: 1 },
          tax_behavior: latest.item.price.tax_behavior ?? undefined,
        },
      }],
      billing_cycle_anchor: "unchanged",
      proration_behavior: "none",
      metadata: { koino_monthly_change: marker },
    }, { idempotencyKey: `giving-monthly-amount-${hashId(JSON.stringify([marker, monthlyProduct]))}` });
    assertTestObject(updated);
    const updatedItem = updated.items.data[0];
    if (updated.id !== current.id || objectId(updated.customer) !== customerId || !owns(updated.metadata, donorId) ||
        !monthlyAmountApplied(updated, donorId, change) || !updatedItem || updatedItem.id !== latest.item.id ||
        objectId(updatedItem.price.product) !== monthlyProduct ||
        updatedItem.current_period_end !== latest.item.current_period_end || updated.billing_cycle_anchor !== current.billing_cycle_anchor) unavailable();
    const summary = this.monthlySummary(updated, true);
    await finishMonthlyAmount(this.store, donorId, change);
    return summary;
  }

  async portal(uid: string) {
    const donorId = hashId(uid);
    const donor = await this.store.read(donorId);
    if (!donor.customer?.stripeId) throw new GivingError("not_found", 404);
    const customer = assertCustomer(await this.stripe.customers.retrieve(donor.customer.stripeId), donorId);
    const session = await this.stripe.billingPortal.sessions.create({
      customer: customer.id,
      return_url: `${this.options.origin}/api/donations/return?result=portal`,
    });
    assertTestObject(session);
    if (session.customer !== customer.id) unavailable();
    return { portalUrl: stripeUrl(session.url, "billing.stripe.com") };
  }

  async observe(event: Stripe.Event) {
    assertTestObject(event);
    const observation = (objectId: string) => ({ eventId: event.id, type: event.type, objectId, receivedAt: this.now() });
    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.expired":
      case "checkout.session.async_payment_succeeded":
      case "checkout.session.async_payment_failed": {
        const session = event.data.object;
        const donorId = session.metadata?.koino_donor;
        const attemptId = session.metadata?.koino_attempt;
        if (session.metadata?.koino_environment !== givingMetadata || !donorId || !/^[0-9a-f]{64}$/.test(donorId) || !isAttemptId(attemptId)) return;
        await this.observeAttempt(donorId, attemptId, session.id, observation(session.id));
        return;
      }
      case "customer.subscription.created":
      case "customer.subscription.updated":
      case "customer.subscription.deleted":
      case "customer.subscription.paused":
      case "customer.subscription.resumed": {
        const subscription = await this.stripe.subscriptions.retrieve(event.data.object.id);
        assertTestObject(subscription);
        await this.observeCustomer(objectId(subscription.customer), observation(subscription.id));
        return;
      }
      case "invoice.paid":
      case "invoice.payment_failed":
      case "invoice.voided": {
        const invoice = await this.stripe.invoices.retrieve(event.data.object.id);
        assertTestObject(invoice);
        await this.observeCustomer(objectId(invoice.customer), observation(invoice.id));
        return;
      }
      case "charge.refunded": {
        const charge = await this.stripe.charges.retrieve(event.data.object.id);
        assertTestObject(charge);
        const observedCharge = observation(charge.id);
        const donorId = await this.observeCustomer(objectId(charge.customer), observedCharge, false);
        if (!donorId) return;
        const attemptId = charge.metadata.koino_attempt;
        if (!isAttemptId(attemptId) || !owns(charge.metadata, donorId)) {
          await recordObservation(this.store, donorId, observedCharge);
          return;
        }
        const donor = await this.store.read(donorId);
        const sessionId = donor.attempts?.[attemptId]?.sessionId;
        if (sessionId) await this.observeAttempt(donorId, attemptId, sessionId, observedCharge);
        else await recordObservation(this.store, donorId, observedCharge);
        return;
      }
    }
  }

  private async observeAttempt(donorId: string, attemptId: string, sessionId: string, observation: Observation) {
    const donor = await this.store.read(donorId);
    const attempt = donor.attempts?.[attemptId];
    if (!attempt?.creationStarted || !donor.customer?.stripeId || donor.events?.[observation.eventId]) return;
    const session = await this.stripe.checkout.sessions.retrieve(sessionId);
    await this.resolveSession(donorId, donor.customer.stripeId, attempt, session, observation);
  }

  private async observeCustomer(customerId: string | undefined, observation: Observation, persist = true) {
    if (!customerId) return;
    const customer = await this.stripe.customers.retrieve(customerId);
    if (customer.deleted) return;
    assertTestObject(customer);
    const donorId = customer.metadata.koino_donor;
    if (customer.metadata.koino_environment !== givingMetadata || !donorId || !/^[0-9a-f]{64}$/.test(donorId)) return;
    const donor = await this.store.read(donorId);
    if (donor.customer?.stripeId !== customerId || donor.events?.[observation.eventId]) return;
    // Billing state is read from Stripe on /status. A stale snapshot from a
    // webhook cannot overwrite a more recent renewal, cancellation or refund.
    if (persist) await recordObservation(this.store, donorId, observation);
    return donorId;
  }
}
