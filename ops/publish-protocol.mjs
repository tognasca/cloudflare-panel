import { createHmac, timingSafeEqual } from "node:crypto";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export function parsePublication(value) {
  const { name, image, hostname, port, containerPort, healthPath, postgres } = value ?? {};
  if (typeof name !== "string" || !/^[a-z][a-z0-9-]{1,39}$/.test(name) ||
      typeof image !== "string" || image.length > 255 || !/^[a-z0-9][a-z0-9./:_-]*@sha256:[a-f0-9]{64}$/.test(image) ||
      typeof hostname !== "string" || hostname.length > 253 ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(hostname) ||
      ![port, containerPort].every(number => Number.isInteger(number) && number >= 1024 && number <= 65535) ||
      typeof healthPath !== "string" || healthPath.length > 128 || !/^\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]*$/.test(healthPath) ||
      typeof postgres !== "boolean") throw new Error("Parâmetros de publicação inválidos");
  return { name, image, hostname, port, containerPort, healthPath, postgres };
}

export function signPublication(job, key) {
  if (Buffer.byteLength(key ?? "") < 32) throw new Error("Chave de publicação ausente");
  const body = JSON.stringify(job);
  return { body, signature: createHmac("sha256", key).update(body).digest("hex") };
}

export function verifyPublication(envelope, key) {
  if (typeof envelope?.body !== "string" || !/^[a-f0-9]{64}$/.test(envelope.signature ?? "")) {
    throw new Error("Solicitação inválida");
  }
  const { signature } = signPublication(JSON.parse(envelope.body), key);
  if (!timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(envelope.signature, "hex"))) {
    throw new Error("Assinatura inválida");
  }
  return JSON.parse(envelope.body);
}

export async function savePublicationJson(path, data) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, JSON.stringify(data), { mode: 0o600 });
  await rename(temporary, path);
}
