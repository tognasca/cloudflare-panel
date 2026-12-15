import { createHmac } from "node:crypto";

const maxAttempts = 5;

export function webhookSettings(enabled, env = process.env) {
  if (!enabled) return null;
  const url = new URL(env.CFP_INCIDENT_WEBHOOK_URL ?? "");
  const secret = env.CFP_INCIDENT_WEBHOOK_SECRET ?? "";
  if (url.protocol !== "https:" || url.username || url.password || url.hash || Buffer.byteLength(secret) < 32) {
    throw new Error("O webhook exige URL HTTPS e segredo de pelo menos 32 bytes");
  }
  return { url, secret };
}

export async function dispatchIncidentWebhook({ incidents, state, settings, persist, now = Date.now(), send = fetch }) {
  const records = state.records;
  const retained = new Set();
  const pending = [];
  for (const incident of incidents) {
    const transitions = [["incident.opened", incident.openedAt], ["incident.closed", incident.closedAt]];
    for (const [type, occurredAt] of transitions) {
      if (!occurredAt) continue;
      const id = `${incident.id}:${type}`;
      retained.add(id);
      const record = records[id];
      // Avoid historical replay, but keep retrying an opening that was already attempted.
      if (!record && Date.parse(occurredAt) < Date.parse(state.enabledAt) &&
          (type === "incident.closed" || incident.closedAt)) continue;
      if (type === "incident.closed") {
        const opening = records[`${incident.id}:incident.opened`];
        const openingEligible = opening || Date.parse(incident.openedAt) >= Date.parse(state.enabledAt);
        if (openingEligible && !opening?.delivered && (opening?.attempts ?? 0) < maxAttempts) continue;
      }
      if (!record?.delivered && (record?.attempts ?? 0) < maxAttempts && (record?.retryAt ?? 0) <= now) {
        pending.push({ id, type, occurredAt, incident });
      }
    }
  }
  for (const id of Object.keys(records)) {
    if (!retained.has(id)) delete records[id];
  }
  // A receiver can rate-limit globally. Continue collecting incidents during that time.
  const event = pending.sort((a, b) => a.occurredAt.localeCompare(b.occurredAt))[0];
  if (!event || now < (state.pauseUntil ?? 0)) {
    await persist(state);
    return null;
  }
  const { id, type, occurredAt, incident } = event;
  const attempts = (records[id]?.attempts ?? 0) + 1;
  const record = { attempts, delivered: false, retryAt: now + 60_000 * 2 ** (attempts - 1) };
  records[id] = record;
  await persist(state);

  const timestamp = String(Math.floor(now / 1000));
  const body = JSON.stringify({
    id, type, occurredAt, incident: { id: incident.id, cause: incident.cause, affected: incident.affected },
  });
  const signature = createHmac("sha256", settings.secret).update(`${timestamp}.${body}`).digest("hex");
  let result = "retry_pending";
  try {
    const response = await send(settings.url, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": id,
        "X-CFP-Timestamp": timestamp,
        "X-CFP-Signature": `sha256=${signature}`,
      },
      body,
    });
    await response.body?.cancel();
    if (response.ok) {
      record.delivered = true;
      result = "delivered";
    } else if (response.status === 429) {
      const header = response.headers.get("Retry-After");
      const until = header && /^\d+$/.test(header) ? now + Number(header) * 1000 : Date.parse(header ?? "");
      state.pauseUntil = Math.max(now + 60_000, Math.min(now + 86_400_000, until || 0));
      record.retryAt = Math.max(record.retryAt, state.pauseUntil);
    }
  } catch {
    // The receiver may have accepted the POST. Retries reuse the event's idempotency key.
  }
  if (!record.delivered && attempts >= maxAttempts) result = "attempts_exhausted";
  await persist(state);
  return { action: "incident_webhook", id, attempts, result };
}
