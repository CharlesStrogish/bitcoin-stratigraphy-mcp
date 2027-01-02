// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import { createHash, randomUUID } from "node:crypto";
import type { pool as databasePool } from "@workspace/db";
import type Stripe from "stripe";
import {
  SCANNER_CREDIT_SATS,
  SCANNER_CREDITS,
} from "../lib/scanner-credits";
import {
  PASS_PREFIX,
  PASS_USAGE,
  universalPassToken,
  verifyPassToken,
  universalPassStore,
  type UniversalPassStore,
} from "../lib/universal-pass";

export type FiatOrderStatus =
  "checkout" | "paid" | "paying" | "ready" | "delivered" | "failed";
type Order = {
  id: string;
  owner_hash: string;
  status: FiatOrderStatus;
  session_id: string | null;
  invoice: string | null;
  payment_hash: string | null;
  macaroon: string | null;
  valid_until: number | null;
  reserved_sats: number;
  created_at: Date;
};
export const fiatOwnerHash = (owner: string) =>
  createHash("sha256").update(owner).digest("hex");

export function validFiatSession(
  session: Stripe.Checkout.Session,
  order: Pick<Order, "id" | "session_id">,
  livemode: boolean,
) {
  return (
    session.livemode === livemode &&
    session.id === order.session_id &&
    session.mode === "payment" &&
    session.status === "complete" &&
    session.payment_status === "paid" &&
    session.amount_total === 50_000 &&
    session.currency === "usd" &&
    session.metadata?.fiat_order_id === order.id &&
    session.metadata?.fiat_product === "scanner-100-v1"
  );
}

export class FiatMint {
  constructor(
    private readonly options: {
      pool: typeof databasePool;
      stripe: () => Promise<{ stripe: Stripe; livemode: boolean }>;
      priceId: () => string | undefined;
      origin: () => string;
      secret: () => string | undefined;
      /** Live purchases always qualify; test-mode ones need explicit operator opt-in. */
      allowIssue: (livemode: boolean) => boolean;
      passes?: UniversalPassStore;
    },
  ) {}

  async checkout(owner: string): Promise<string> {
    const { stripe, livemode } = await this.options.stripe();
    const priceId = this.options.priceId();
    if (!priceId || !this.options.secret())
      throw new Error("Fiat mint configuration unavailable");
    const price = await stripe.prices.retrieve(priceId);
    if (
      price.livemode !== livemode ||
      !price.active ||
      price.type !== "one_time" ||
      price.currency !== "usd" ||
      price.unit_amount !== 50_000
    )
      throw new Error(
        "Expected an active fixed USD 500 price in the configured Stripe mode",
      );
    const hash = fiatOwnerHash(owner);
    await this.options.pool.query(
      "INSERT INTO fiat_mint_orders(id,owner_hash) VALUES($1,$2) ON CONFLICT(owner_hash) DO NOTHING",
      [randomUUID(), hash],
    );
    const {
      rows: [order],
    } = await this.options.pool.query<Order>(
      "SELECT * FROM fiat_mint_orders WHERE owner_hash=$1",
      [hash],
    );
    if (!order || order.status !== "checkout")
      throw new Error("Recover the existing purchase first");
    if (
      !order.session_id &&
      Date.now() - new Date(order.created_at).getTime() > 23 * 3600_000
    )
      throw new Error(
        "Checkout creation outcome needs operator reconciliation",
      );
    // A crash between Stripe creation and our DB update recovers the same session.
    const session = order.session_id
      ? await stripe.checkout.sessions.retrieve(order.session_id)
      : await stripe.checkout.sessions.create(
          {
            mode: "payment",
            allowed_payment_method_types: ["card"],
            line_items: [{ price: priceId, quantity: 1 }],
            success_url: `${this.options.origin()}/developers?fiat=return`,
            cancel_url: `${this.options.origin()}/developers?fiat=cancelled`,
            metadata: {
              fiat_order_id: order.id,
              fiat_product: "scanner-100-v1",
            },
          },
          { idempotencyKey: `fiat-mint-checkout-${order.id}` },
        );
    if (
      session.livemode !== livemode ||
      !session.url?.startsWith("https://checkout.stripe.com/")
    )
      throw new Error(
        "Stripe Checkout session is unavailable; recover the original purchase",
      );
    await this.options.pool.query(
      "UPDATE fiat_mint_orders SET session_id=$1 WHERE id=$2 AND session_id IS NULL",
      [session.id, order.id],
    );
    return session.url;
  }

  /** Local-only safety check; an existing payable/paid session must be recovered. */
  async canOfferNativeFallback(owner: string): Promise<boolean> {
    const { rows: [order] } = await this.options.pool.query<Order>(
      "SELECT * FROM fiat_mint_orders WHERE owner_hash=$1",
      [fiatOwnerHash(owner)],
    );
    return !order || (order.status === "checkout" && !order.session_id);
  }

  /** Webhook hints never authorize funding: re-read the exact session from Stripe. */
  async acceptSession(sessionId: string) {
    const { stripe, livemode } = await this.options.stripe();
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    const id = session.metadata?.fiat_order_id;
    if (!id) return;
    // A webhook can arrive before the session-creation HTTP response is persisted.
    const {
      rows: [order],
    } = await this.options.pool.query<Order>(
      "SELECT * FROM fiat_mint_orders WHERE id=$1 AND (session_id=$2 OR session_id IS NULL)",
      [id, sessionId],
    );
    if (!order || order.status !== "checkout") return;
    order.session_id ??= sessionId;
    if (!validFiatSession(session, order, livemode)) return;
    const items = await stripe.checkout.sessions.listLineItems(sessionId, {
      limit: 2,
    });
    if (
      items.has_more ||
      items.data.length !== 1 ||
      items.data[0]?.quantity !== 1 ||
      items.data[0]?.price?.id !== this.options.priceId() ||
      items.data[0]?.price?.livemode !== livemode
    )
      return;
    await this.options.pool.query(
      "UPDATE fiat_mint_orders SET status='paid',session_id=$2 WHERE id=$1 AND status='checkout' AND (session_id=$2 OR session_id IS NULL)",
      [order.id, sessionId],
    );
  }

  async status(owner: string): Promise<FiatOrderStatus | "none"> {
    const {
      rows: [order],
    } = await this.options.pool.query<Order>(
      "SELECT * FROM fiat_mint_orders WHERE owner_hash=$1",
      [fiatOwnerHash(owner)],
    );
    if (order?.status === "checkout" && order.session_id) {
      // Recovery also works when webhook delivery is delayed or the preview is private.
      await this.acceptSession(order.session_id);
      const {
        rows: [updated],
      } = await this.options.pool.query<Order>(
        "SELECT * FROM fiat_mint_orders WHERE id=$1",
        [order.id],
      );
      return updated?.status ?? "none";
    }
    return order?.status ?? "none";
  }

  /**
   * The verified card payment is the funding evidence: issue the $500 pass
   * directly. Idempotent per Checkout Session, so webhook retries, the worker
   * and both webhook endpoints all converge on one pass.
   */
  async fulfill(id: string) {
    const secret = this.options.secret();
    if (!secret) return;
    const { stripe, livemode } = await this.options.stripe();
    if (!this.options.allowIssue(livemode)) return;
    const {
      rows: [order],
    } = await this.options.pool.query<Order>("SELECT * FROM fiat_mint_orders WHERE id=$1", [id]);
    // "paying" rows are earlier purchases stranded on Lightning funding.
    if (!order?.session_id || !["paid", "paying"].includes(order.status)) return;
    let session: Stripe.Checkout.Session;
    try {
      session = await stripe.checkout.sessions.retrieve(order.session_id);
    } catch (error) {
      if ((error as { code?: string }).code === "resource_missing") return;
      throw error;
    }
    if (!validFiatSession(session, order, livemode)) return;
    const items = await stripe.checkout.sessions.listLineItems(order.session_id, { limit: 2 });
    if (
      items.has_more ||
      items.data.length !== 1 ||
      items.data[0]?.quantity !== 1 ||
      items.data[0]?.price?.id !== this.options.priceId() ||
      items.data[0]?.price?.livemode !== livemode
    )
      return;
    const pass = await (this.options.passes ?? universalPassStore()).issue({
      sourceKey: `stripe:${order.session_id}`,
      tier: "enterprise_500",
    });
    await this.options.pool.query(
      "UPDATE fiat_mint_orders SET status='ready',macaroon=$1,valid_until=$2 WHERE id=$3 AND status IN ('paid','paying')",
      [universalPassToken(pass.passId, secret), Math.floor(pass.expiresAt.getTime() / 1000), id],
    );
  }

  async drain() {
    const { rows } = await this.options.pool.query<{ id: string }>(
      "SELECT id FROM fiat_mint_orders WHERE status IN ('paid','paying') ORDER BY (status='paying') DESC,created_at LIMIT 10",
    );
    for (const row of rows) await this.fulfill(row.id);
  }

  async claim(owner: string) {
    // Atomic one-time disclosure. The bearer is never in status, URLs, cookies, or logs.
    const {
      rows: [order],
    } = await this.options.pool.query<Order>(
      `UPDATE fiat_mint_orders SET status='delivered' WHERE owner_hash=$1 AND status='ready'
       AND valid_until > $2 RETURNING *`,
      [fiatOwnerHash(owner), Math.floor(Date.now() / 1000)],
    );
    if (!order?.macaroon) return null;
    if (order.macaroon.startsWith(PASS_PREFIX)) {
      const passId = verifyPassToken(order.macaroon, this.options.secret());
      const pass = passId ? await (this.options.passes ?? universalPassStore()).get(passId) : null;
      if (!pass) return null;
      return {
        pass: order.macaroon,
        balance_micro_usd: pass.remainingMicroUsd,
        expires_at: pass.expiresAt.toISOString(),
        usage: PASS_USAGE,
      };
    }
    // Scanner credentials funded before the Universal Pass stay claimable.
    return {
      macaroon: order.macaroon,
      credits: SCANNER_CREDITS,
      amount_sats: SCANNER_CREDIT_SATS,
      valid_until: order.valid_until!,
      scope: "/api/scanner" as const,
    };
  }
}
