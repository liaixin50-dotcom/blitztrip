/**
 * RedNote Login Helper — refreshes expired cookies
 * Run: node login.js
 * Opens a browser window — scan the QR code with your Xiaohongshu app
 */
const { AuthManager } = require("./rednote-mcp/dist/auth/authManager");

async function login() {
  console.log("Opening browser for RedNote login...");
  console.log("Scan the QR code with your Xiaohongshu app within 60 seconds.\n");

  const auth = new AuthManager();
  try {
    await auth.login({ timeout: 30 });
    console.log("\nLogin successful! Cookies saved to ~/.mcp/rednote/cookies.json");
  } catch (e) {
    console.error(`\nLogin failed: ${e.message}`);
    process.exit(1);
  } finally {
    await auth.cleanup();
  }
}

login();
