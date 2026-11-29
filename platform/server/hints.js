// @ts-check
// Install hints per OS (docs/12 §Troubleshooting): `brew` means nothing on Windows, so say the right thing.

/** @type {Record<string, { brew: string, winget: string, url: string }>} */
const TOOLS = {
  cloudflared: { brew: "cloudflared", winget: "Cloudflare.cloudflared", url: "https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/" },
  ngrok: { brew: "ngrok", winget: "ngrok.ngrok", url: "https://ngrok.com/download" },
};

/** The command (or page) that installs `tool` on `platform`.
 * @param {string} tool @param {string} [platform] @returns {string} */
export function installHint(tool, platform = process.platform) {
  const t = TOOLS[tool];
  if (!t) return `install ${tool}`;
  if (platform === "darwin") return `brew install ${t.brew}`;
  if (platform === "win32") return `winget install --id ${t.winget}`;
  return t.url;
}
