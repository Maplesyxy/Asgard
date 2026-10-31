/**
 * Live eval using the key Asgard already holds.
 *
 * Runs as a real Electron app (not ELECTRON_RUN_AS_NODE) so `safeStorage`
 * has the app context it needs, reads the one encrypted row the app wrote,
 * decrypts it exactly as `SettingsStore.key()` does, and hands it to the eval
 * child's environment only. The value is never printed, never written to
 * disk, and is gone when the child exits. The app database is opened
 * read-only; the eval itself only ever uses in-memory stores.
 *
 * macOS will prompt because this binary is not signed as Asgard.app and the
 * keychain item was created by it. Allow once.
 */
const { app, safeStorage } = require("electron");
const { spawn } = require("node:child_process");
const { join } = require("node:path");

// Same identity the app runs under, so the keychain service name
// ("asgard Safe Storage") and the userData path resolve to the app's own.
app.setName("asgard");
app.dock?.hide();

app.whenReady().then(() => {
  let key = "";
  try {
    const Database = require("better-sqlite3");
    const db = new Database(join(app.getPath("userData"), "asgard.sqlite"), {
      readonly: true,
    });
    const row = db
      .prepare("SELECT value FROM settings WHERE key='key:anthropic'")
      .get();
    db.close();
    if (!row) {
      console.error("No Anthropic key is stored in Asgard's settings.");
      app.exit(2);
      return;
    }
    if (!safeStorage.isEncryptionAvailable()) {
      console.error("safeStorage is not available in this context.");
      app.exit(2);
      return;
    }
    key = safeStorage.decryptString(Buffer.from(row.value, "base64"));
  } catch (e) {
    console.error(
      "Could not read the stored key:",
      e instanceof Error ? e.message : String(e),
    );
    app.exit(2);
    return;
  }
  if (!key.trim()) {
    console.error("The stored key decrypted to nothing.");
    app.exit(2);
    return;
  }
  console.log("stored key read: ok");
  const args = process.argv.slice(2);
  if (!args.includes("--live")) args.push("--live");
  const child = spawn("node", ["scripts/eval.mjs", ...args], {
    cwd: process.cwd(),
    stdio: "inherit",
    env: { ...process.env, ANTHROPIC_API_KEY: key, ELECTRON_RUN_AS_NODE: "" },
  });
  key = "";
  child.on("exit", (code) => app.exit(code ?? 1));
  child.on("error", (e) => {
    console.error("eval failed to start:", e.message);
    app.exit(1);
  });
});
