import { Event } from "@nostr/tools";
import { validateZapRequest } from "@nostr/tools/nip57";
import { Hono } from "hono";
import { nwc } from "npm:@getalby/sdk";
import { logger } from "../src/logger.ts";
import { BASE_URL } from "./constants.ts";
import { DB } from "./db/db.ts";
import { getLnurlMetadata } from "./well-known/lnurlp.ts";

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function createLnurlApp(db: DB) {
  const hono = new Hono();

  hono.get("/:username/callback", async (c) => {
    try {
      const username = c.req.param("username");
      const amount = c.req.query("amount");
      const comment = c.req.query("comment") || "";
      const payerData = c.req.query("payerdata") ? JSON.parse(c.req.query("payerdata") || "") : null;
      const nostr = c.req.query("nostr") ? decodeURIComponent(c.req.query("nostr") || "") : null;

      logger.debug("LNURLp callback", { username, amount, comment, payer_data: payerData, nostr });

      if (!amount) {
        throw new Error("No amount provided");
      }

      let zapRequest: Event | undefined
      if (nostr) {
        const zapValidationError = validateZapRequest(nostr)
        if (zapValidationError) {
          throw new Error(zapValidationError);
        }
        zapRequest = JSON.parse(nostr)
      }

      // LUD-06: the invoice must commit to sha256(metadata), where metadata is the exact
      // string from the payRequest response (LUD-18: metadata + payerdata as sent).
      // NIP-57: for zaps, to sha256(zap request JSON) as received.
      // The comment travels in the NWC metadata below, not in the invoice.
      const description = nostr ?? getLnurlMetadata(username) + (c.req.query("payerdata") || "");
      const description_hash = await sha256Hex(description);

      const user = await db.findUser(username);

      const nwcClient = new nwc.NWCClient({
        nostrWalletConnectUrl: user.connectionSecret,
      });

      const transaction = await nwcClient.makeInvoice({
        amount: Math.floor(+amount / 1000) * 1000,
        description,
        description_hash,
        metadata: {
          comment: comment || undefined,
          // TODO: payer_data can be improved using nostr worker
          payer_data: payerData || undefined,
          nostr: zapRequest || undefined,
        }
      });

      await db.createInvoice(user.id, transaction);

      return c.json({
        verify: `${BASE_URL}/lnurlp/${username}/verify/${transaction.payment_hash}`,
        routes: [],
        pr: transaction.invoice,
      });
    } catch (error) {
      return c.json({ status: "ERROR", reason: "" + error });
    }
  });

  hono.get("/:username/verify/:payment_hash", async (c) => {
    try {
      const username = c.req.param("username");
      const paymentHash = c.req.param("payment_hash");

      logger.debug("LNURLp verify", { username, payment_hash: paymentHash });

      const invoice = await db.findInvoice(paymentHash);

      return c.json({
        settled: !!invoice.settledAt,
        preimage: invoice.preimage,
        pr: invoice.paymentRequest,
      });
    } catch (error) {
      return c.json({ status: "ERROR", reason: "" + error });
    }
  });

  return hono;
}
