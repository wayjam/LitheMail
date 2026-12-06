import { pbkdf2Sync, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

let adminEmail = "admin@example.com";
try {
  const wrangler = JSON.parse(readFileSync("wrangler.jsonc", "utf8"));
  if (typeof wrangler?.vars?.ADMIN_EMAIL === "string" && wrangler.vars.ADMIN_EMAIL.trim()) {
    adminEmail = wrangler.vars.ADMIN_EMAIL.trim();
  }
} catch {
  // Fall back to default placeholder email.
}

const salt = randomBytes(16);
const password = randomBytes(18).toString("base64url");
const setupToken = randomBytes(24).toString("base64url");
const digest = pbkdf2Sync(password, salt, 100_000, 32, "sha256");
const vars = [
  `ADMIN_PASSWORD_HASH=pbkdf2-sha256:100000:${salt.toString("hex")}:${digest.toString("hex")}`,
  `SETUP_TOKEN=${setupToken}`,
  `NOTIFICATION_SECRET=${randomBytes(32).toString("hex")}`,
  "PUBLIC_URL=http://127.0.0.1:8787",
];

try {
  writeFileSync(".dev.vars", `${vars.join("\n")}\n`, { flag: "wx", mode: 0o600 });
} catch (error) {
  if (error.code !== "EEXIST") throw error;
  process.exitCode = 1;
  console.error(".dev.vars already exists. Keep your existing setup credentials.");
}
if (!process.exitCode) {
  console.log(`Local admin: ${adminEmail}`);
  console.log(`Initial password: ${password}`);
  console.log(`Setup token: ${setupToken}`);
}
