import { randomBytes, scryptSync } from "node:crypto";

const password = randomBytes(24).toString("base64url");
const salt = randomBytes(16);
const hash = scryptSync(password, salt, 64);
console.log(`Senha do administrador: ${password}`);
console.log(`PANEL_LOCAL_ADMIN_HASH=scrypt:${salt.toString("hex")}:${hash.toString("hex")}`);
