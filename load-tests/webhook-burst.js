import { check } from "k6";
import crypto from "k6/crypto";
import http from "k6/http";
import { Counter, Rate } from "k6/metrics";

/**
 * Razorpay Signed Webhook Burst Test: 500 deliveries / minute.
 * Targets ONLY local app or staging — NEVER production.
 */

const lostConfirmations = new Counter("lost_confirmations");
const webhookFailureRate = new Rate("webhook_failures");

export const options = {
  scenarios: {
    webhook_500_per_min: {
      executor: "constant-arrival-rate",
      rate: 500,
      timeUnit: "1m",
      duration: "1m",
      preAllocatedVUs: 30,
      maxVUs: 100,
    },
  },
  thresholds: {
    lost_confirmations: ["count==0"],
    webhook_failures: ["rate==0"],
    "http_req_duration{kind:webhook}": ["p(95)<300"],
  },
};

function assertSafeBaseUrl(url) {
  if (!url) {
    throw new Error("BASE_URL is required (e.g. http://localhost:3000)");
  }
  const lower = url.toLowerCase();
  const isLocal = lower.includes("localhost") || lower.includes("127.0.0.1");
  if (!isLocal && __ENV.ALLOW_STAGING !== "1") {
    throw new Error(
      "Safety block: set ALLOW_STAGING=1 explicitly for staging; never target production.",
    );
  }
}

export function setup() {
  const baseUrl = (__ENV.BASE_URL || "").replace(/\/+$/, "");
  assertSafeBaseUrl(baseUrl);

  const webhookSecret = __ENV.RAZORPAY_WEBHOOK_SECRET || "";
  if (!webhookSecret) {
    throw new Error("RAZORPAY_WEBHOOK_SECRET test secret is required");
  }

  return { baseUrl, webhookSecret };
}

export default function (data) {
  // Intentionally send both fresh and repeated event IDs (modulo 250) to stress idempotent dedupe
  const logicalSeq = __ITER % 250;
  const eventId = `evt_k6_loadtest_${logicalSeq}`;
  const orderId = `order_k6_${logicalSeq}`;
  const paymentId = `pay_k6_${logicalSeq}`;

  const body = JSON.stringify({
    event: "payment.captured",
    payload: {
      payment: {
        entity: {
          id: paymentId,
          order_id: orderId,
          amount: 20000,
          currency: "INR",
          method: "upi",
        },
      },
    },
  });

  const signature = crypto.hmac("sha256", data.webhookSecret, body, "hex");

  const res = http.post(`${data.baseUrl}/api/webhooks/razorpay`, body, {
    headers: {
      "Content-Type": "application/json",
      "X-Razorpay-Signature": signature,
      "X-Razorpay-Event-Id": eventId,
    },
    tags: { kind: "webhook" },
  });

  const ok = check(res, {
    "status is 200": (r) => r.status === 200,
    "body ok true": (r) => {
      try {
        return r.json()?.ok === true;
      } catch {
        return false;
      }
    },
  });

  if (!ok) {
    lostConfirmations.add(1);
    webhookFailureRate.add(1);
  } else {
    webhookFailureRate.add(0);
  }
}
