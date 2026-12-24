// The real website, app, staff portal and server on this computer, with
// synthetic data, in one command:
//   node web/ux-preview/start.mjs            a fresh preview database each time
//   node web/ux-preview/start.mjs --keep     keep the one from last time
//   … --as-production                        the real limits (5 new requests per
//                                            15 minutes) and codes never on screen
// Needs PostgreSQL on localhost and `npm install` done in backend/ and web/.
// Only a local server and a database named nasaem_ux_preview are ever touched.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const keep = process.argv.includes("--keep");
const home = path.join(os.tmpdir(), "nasaem-ux-preview");
const DB = "nasaem_ux_preview";
const server = new URL(process.env.PREVIEW_POSTGRES || "postgresql://postgres:password@localhost:5432/postgres");
if (!["localhost", "127.0.0.1"].includes(server.hostname)) throw new Error("the preview uses a local PostgreSQL only");
const databaseUrl = Object.assign(new URL(server), { pathname: `/${DB}`, search: "?schema=public" }).toString();
const stop = (message) => { console.error(`\n✗ ${message}`); process.exit(1); };

for (const part of ["backend", "web"]) if (!existsSync(path.join(root, part, "node_modules"))) stop(`run «npm install» in ${part}/ first`);
for (const port of [5000, 3000, 8081]) await new Promise((resolve) => {
  const probe = net.connect(port, "127.0.0.1");
  probe.once("connect", () => stop(`port ${port} is in use; close what is using it and try again`));
  probe.once("error", resolve);
});

mkdirSync(path.join(home, "uploads"), { recursive: true });
// The administrator's password is made here, for this computer only.
const secretFile = path.join(home, "preview.json");
const secrets = keep && existsSync(secretFile) ? JSON.parse(readFileSync(secretFile, "utf8")) : { password: `Preview-${randomBytes(6).toString("hex")}`, jwt: randomBytes(32).toString("hex"), attestation: randomBytes(32).toString("hex") };
writeFileSync(secretFile, JSON.stringify(secrets), { mode: 0o600 });

const env = {
  ...process.env, DATABASE_URL: databaseUrl, NODE_ENV: process.argv.includes("--as-production") ? "production" : "development", DEPLOYMENT_ENVIRONMENT: "staging", QA_OTP_INBOX: "true",
  JWT_SECRET: secrets.jwt, ENVIRONMENT_ATTESTATION_KEY: secrets.attestation, SEED_ADMIN_PASSWORD: secrets.password, QA_TEST_ACCOUNTS_PASSWORD: secrets.password,
  CORS_ORIGIN: "http://localhost:3000,http://localhost:8081", UPLOAD_ROOT: path.join(home, "uploads"), PORT: "5000", PUBLIC_INTAKE_SCOPE: "ALL",
  API_RATE_LIMIT: "5000", API_SESSION_RATE_LIMIT: "8000", PUBLIC_CONTACT_RATE_LIMIT: "80",
};
// Nothing leaves this computer: no message, mail or provider account is used.
for (const name of Object.keys(env)) if (/^(WHATSAPP|SMTP|RESEND|GOOGLE|TRIP|ANTHROPIC|FCM|FIREBASE|TWILIO|SMS)_/.test(name)) delete env[name];

const children = [];
const run = (label, command, args, options = {}) => {
  process.stdout.write(`… ${label}\n`);
  const done = spawnSync(command, args, { cwd: path.join(root, "backend"), env, encoding: "utf8", ...options });
  if (done.status !== 0) { for (const child of children) try { process.kill(-child.pid); } catch { /* closed */ } stop(`${label}: ${(done.stderr || done.stdout || String(done.error)).trim().split("\n").slice(-8).join("\n")}`); }
};
const sql = (text) => run(text, "npx", ["prisma", "db", "execute", "--stdin", "--url", server.toString()], { input: text });
if (!keep) { sql(`DROP DATABASE IF EXISTS "${DB}"`); sql(`CREATE DATABASE "${DB}"`); }
run("tables", "npx", ["prisma", "migrate", "deploy"]);
if (!keep) { run("starting data", "node", ["prisma/seed.js"]); run("the eight services", "node", ["src/scripts/setup-qa-services.js", "--apply"]); }

const start = (cwd, command, args, extra = {}) => {
  const child = spawn(command, args, { cwd: path.join(root, cwd), env: { ...env, ...extra }, stdio: ["ignore", "ignore", "inherit"], detached: true });
  child.once("exit", (code) => { if (code) finish(code); });
  children.push(child);
};
function finish(code = 0) {
  for (const child of children) try { process.kill(-child.pid); } catch { /* already closed */ }
  process.exit(code);
}
process.on("SIGINT", () => finish());
process.on("SIGTERM", () => finish());
start("backend", "node", ["src/server.js"]);
start("web/e2e/support", "node", ["mobile-www-server.mjs"]);

const up = async (url) => { for (let i = 0; i < 120; i += 1) { if (await fetch(url).then((r) => r.ok, () => false)) return; await new Promise((r) => setTimeout(r, 1000)); } finish(1); };
// The server and its data first: the website's pages are built from them.
await Promise.all(["http://localhost:5000/api/health", "http://localhost:8081/index.html"].map(up));
if (!keep) run("example prices, accounts, sailings and flights (all named TEST)", "node", [path.join(root, "web/ux-preview/fixtures.mjs")], { env: { ...env, PREVIEW_ADMIN_PASSWORD: secrets.password } });
// The built website, as visitors get it (no development tools on the page).
const webEnv = { ...env, PORT: "3000", NODE_ENV: "production", NEXT_PUBLIC_API_URL: "http://localhost:5000/api" };
// Answers saved by an earlier build belong to a database that is gone.
rmSync(path.join(root, "web/.next/cache/fetch-cache"), { recursive: true, force: true });
run("building the website (about a minute)", "npx", ["next", "build"], { cwd: path.join(root, "web"), env: webEnv });
start("web", "npx", ["next", "start", "-p", "3000"], webEnv);
await up("http://localhost:3000/healthz");

console.log(`
المعاينة جاهزة (بيانات تجريبية على هذا الجهاز فقط)
  الموقع            http://localhost:3000
  التطبيق           http://localhost:8081      (اجعل نافذة المتصفح بعرض هاتف)
  لوحة الموظفين     http://localhost:3000/admin/login
                    admin@nasaem-platform.local  /  ${secrets.password}
  رموز التحقق       http://localhost:3000/admin/qa-otp
  للإيقاف           Ctrl+C
`);
