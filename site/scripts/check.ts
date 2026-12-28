// Drives the site in a real browser: node scripts/check.ts <url> [screenshot folder] [part of a check's name]
// SENDS NO TRANSACTIONS. The wallet is a stand-in that rejects every eth_sendTransaction, and raw
// transactions to the RPC are blocked. Everything else, including gas estimates, uses the live testnet.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { chromium, type Page } from "playwright-core";
import { encodeAbiParameters, type Hex } from "viem";

const base = process.argv[2] ?? "http://localhost:5173";
const shots = process.argv[3];
const only = process.argv[4]; // runs only the checks whose name contains this text
if (shots) mkdirSync(shots, { recursive: true });
const FUNDED = "0xE62a558366366B0F447f3fdFBd20de67E04EE129"; // only used as `from` in gas estimates
const MINER = { short: "−4.49e19", exact: "−44860625292409432104" };

const browser = await chromium.launch({ channel: "chrome" });
let sendAttempts = 0;

async function open(path: string, { wallet = false, mobile = false, chain = "0x4c18" } = {}): Promise<Page> {
  const context = await browser.newContext({ viewport: mobile ? { width: 375, height: 800 } : { width: 1280, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  page.on("pageerror", (e) => { console.error(`page error on ${path}:`, e.message); process.exitCode = 1; });
  page.on("console", (m) => { if (/Content Security Policy/i.test(m.text())) { console.error("CSP:", m.text()); process.exitCode = 1; } });
  await context.route("https://rpc.testnet.qms.finance/**", (route) =>
    /eth_send/.test(route.request().postData() ?? "") ? route.abort() : route.continue());
  await page.exposeFunction("countSend", () => { sendAttempts++; });
  if (wallet) await page.addInitScript(({ account, chain }) => {
    (window as any).ethereum = {
      on() {},
      async request({ method, params }: { method: string; params?: any }) {
        if (method === "eth_accounts" || method === "eth_requestAccounts") return [account];
        if (method === "eth_chainId") return chain;
        if (method === "wallet_switchEthereumChain") {
          if (!(window as any).added) throw Object.assign(new Error("Unrecognized chain"), { code: 4902 });
          chain = params[0].chainId; return null;
        }
        if (method === "wallet_addEthereumChain") { (window as any).added = params[0]; chain = params[0].chainId; return null; }
        if (method === "eth_sendTransaction") {
          (window as any).lastTx = params[0]; await (window as any).countSend();
          throw Object.assign(new Error("User rejected the request."), { code: 4001 });
        }
        throw Object.assign(new Error(`unsupported ${method}`), { code: 4200 });
      },
    };
  }, { account: FUNDED, chain });
  await page.goto(`${base}/#${path}`);
  return page;
}
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true }); };
const has = (page: Page, text: string | RegExp, timeout = 60_000) => page.getByText(text).first().waitFor({ timeout });

const LOGS = "**/api/v2/addresses/0xbbe0786558743304beee161a3936e9856b82ff52/logs*";
/** Shows job 0 as if its deadlines were elsewhere. The chain still has the real, finalized job. */
async function openJob0(commitIn: number, revealIn: number, commitHash?: Hex) {
  const page = await open("/", { wallet: true });
  await page.route(LOGS, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const now = Math.floor(Date.now() / 1000);
    const word = (v: number) => v.toString(16).padStart(64, "0");
    body.items = body.items.filter((l: any) => l.decoded?.method_call.startsWith("JobPosted") || (commitHash && l.decoded?.method_call.startsWith("Committed")));
    for (const l of body.items) {
      if (l.decoded.method_call.startsWith("JobPosted"))
        l.data = l.data.slice(0, 2 + 64 * 3) + word(now + commitIn) + word(now + revealIn) + l.data.slice(2 + 64 * 5);
      else l.data = encodeAbiParameters([{ type: "uint64" }, { type: "bytes32" }], [1n, commitHash!]);
    }
    await route.fulfill({ response, json: body });
  });
  await page.goto(`${base}/#/jobs/0`);
  return page;
}

const checks: Record<string, () => Promise<void>> = {
  async "block 223800 loads, matches and can be solved"() {
    const page = await open("/blocks/223800", { wallet: true });
    await page.getByRole("button", { name: "Check it in this browser" }).click();
    await has(page, "Recomputed from the matrix, matches the published value");
    assert.equal(await page.locator("#miner-energy").textContent(), MINER.short);
    assert.equal(await page.locator("#miner-energy").getAttribute("title"), MINER.exact);
    await page.getByLabel("Seconds").fill("6");
    await page.getByRole("button", { name: "Solve in browser" }).click();
    await has(page, /below the start so far/);
    await shot(page, "block-solving");
    await page.locator("#result").waitFor();
    await page.getByRole("button", { name: "Submit to BestKnownBoard" }).click();
    await has(page, "You rejected the request in your wallet. Nothing was sent.");
    await shot(page, "block-solved");
  },
  async "20 submissions are valid, from the build and rechecked in the browser"() {
    const page = await open("/blocks");
    await page.locator("#submissions tr[data-valid]").nth(19).waitFor();
    const blocks = Object.keys(JSON.parse(readFileSync(new URL("../../deployments/qms-testnet-bestknown.json", import.meta.url), "utf8")).submissions);
    const valid = async () => new Set(await page.locator("#submissions tr[data-valid]").evaluateAll((r) => r.map((x) => x.getAttribute("data-block"))));
    assert.equal(blocks.length, 20);
    for (const b of blocks) assert.ok((await valid()).has(b), `block ${b}`);
    await page.locator("#recent tr[data-block] .mono").nth(9).waitFor();
    await shot(page, "blocks");
    await page.getByRole("button", { name: /Recheck in this browser/ }).click();
    await page.getByRole("button", { name: /Checking/ }).waitFor();
    await page.getByRole("button", { name: /Recheck in this browser/ }).waitFor({ timeout: 300_000 });
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("qms-checked-v1") ?? "{}"));
    for (const b of blocks) assert.ok(stored[b]?.best && stored[b].where === "browser", `block ${b} in the browser`);
    for (const b of blocks) assert.ok((await valid()).has(b), `block ${b} after the recheck`);
  },
  async "job 0 is finalized, with its tour"() {
    const page = await open("/jobs");
    const card = page.locator("[data-job='0']");
    await card.getByText("Finalized").waitFor();
    await card.getByText("−65553").waitFor();
    assert.equal(await card.locator("polygon").count(), 1);
    await shot(page, "jobs");
    await card.click();
    await has(page, "This job is finalized");
    await has(page, /Tour length/);
    await shot(page, "job-0");
  },
  async "a missing block and a dead RPC give clear errors"() {
    const page = await open("/blocks/999999999");
    await has(page, "Block 999999999 was not found, or it has no QUBO.");
    const other = await open("/");
    await other.route("https://rpc.testnet.qms.finance/**", (route) => route.abort());
    await other.reload();
    await has(other, /RPC is not answering/);
    await other.getByRole("button", { name: "Add QMS testnet" }).click();
    await has(other, /No browser wallet found/);
  },
  async "posting each template passes the live gas estimate"() {
    const page = await open("/jobs/new", { wallet: true, chain: "0x1" });
    await page.locator("form").getByRole("button", { name: "Switch to QMS testnet" }).click();
    for (const kind of ["TSP", "Max-Cut", "Portfolio"]) {
      await page.getByRole("radio", { name: kind }).check();
      if (kind !== "Portfolio") await page.getByLabel(/Cities|Vertices/).fill(kind === "TSP" ? "13" : "172");
      await shot(page, `post-${kind}`);
      const before = sendAttempts;
      await page.getByRole("button", { name: /Post job with/ }).click();
      await page.waitForFunction(() => (window as any).lastTx, undefined, { timeout: 60_000 });
      await has(page, "You rejected the request in your wallet. Nothing was sent.");
      const tx = await page.evaluate(() => { const t = (window as any).lastTx; (window as any).lastTx = null; return { gas: Number(t.gas), value: t.value, to: t.to }; });
      console.log(`  ${kind}: gas limit ${tx.gas}`);
      assert.ok(tx.gas <= 16_777_216);
      assert.ok(sendAttempts > before);
    }
    const added = await page.evaluate(() => (window as any).added);
    assert.deepEqual([added.chainId, added.rpcUrls[0], added.blockExplorerUrls[0], added.nativeCurrency.symbol, added.nativeCurrency.decimals],
      ["0x4c18", "https://rpc.testnet.qms.finance", "https://testnet.qmsscan.io", "QMS", 18]);
  },
  async "solve, back up, commit and reveal stop at the contract's own checks"() {
    const page = await openJob0(3600, 7200);
    await page.getByLabel("Seconds").fill("2");
    await page.getByRole("button", { name: "Solve in browser" }).click();
    await has(page, /confirmed by the contract/);
    await has(page, "−65553");
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download backup file" }).click()]);
    const text = readFileSync(await download.path(), "utf8");
    const secret = JSON.parse(text);
    assert.ok((await page.evaluate(() => JSON.stringify(localStorage))).includes(secret.salt.slice(2)));
    assert.ok(await page.getByRole("button", { name: /Commit with/ }).isDisabled());
    await page.getByLabel(/I have the file/).check();
    await shot(page, "commit");
    await page.getByRole("button", { name: /Commit with/ }).click();
    await has(page, "The commit phase is over.");

    const reveal = await openJob0(-60, 7200, secret.hash);
    await has(reveal, /does not have the salt/);
    assert.ok(await reveal.getByRole("button", { name: "Reveal", exact: true }).isDisabled());
    await reveal.locator("input[type=file]").setInputFiles({ name: "x.json", mimeType: "application/json", buffer: Buffer.from(text.replace(/"bits": "\d+"/, '"bits": "5"')) });
    await has(reveal, /does not match your commitment/);
    await reveal.locator("input[type=file]").setInputFiles({ name: "b.json", mimeType: "application/json", buffer: Buffer.from(text) });
    await has(reveal, /salt for your commitment is ready/);
    await shot(reveal, "reveal");
    await reveal.getByRole("button", { name: "Reveal", exact: true }).click();
    await has(reveal, "The reveal phase is not open.");

    const ended = await openJob0(-120, -60);
    await ended.getByRole("button", { name: "Finalize job" }).click();
    await has(ended, "This job is already finalized.");
  },
  async "the MetaMask note shows until a wallet is connected, and the footer links to the roadmap"() {
    const page = await open("/");
    await has(page, /MetaMask may show a warning for this new domain/);
    assert.match(await page.locator("footer").getByRole("link", { name: "Roadmap" }).getAttribute("href") ?? "", /ROADMAP\.md$/);
    const connected = await open("/", { wallet: true });
    await connected.locator(".account").waitFor();
    assert.equal(await connected.getByText(/MetaMask may show a warning/).count(), 0);
  },
  async "nothing is wider than a phone screen"() {
    await Promise.all(["/", "/jobs", "/jobs/0", "/jobs/new", "/blocks", "/blocks/223943"].map(async (path) => {
      const page = await open(path, { mobile: true });
      await page.waitForTimeout(5000);
      const [content, screen] = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
      assert.ok(content <= screen, `${path}: ${content} > ${screen}`);
      await shot(page, `mobile${path.replaceAll("/", "-")}`);
    }));
    await shot(await open("/"), "home");
  },
};

const failed: string[] = [];
await Promise.all(Object.entries(checks).filter(([name]) => !only || name.includes(only)).map(async ([name, check]) => {
  const began = Date.now();
  try { await check(); console.log(`ok   ${name} (${Math.round((Date.now() - began) / 1000)}s)`); }
  catch (error) { failed.push(name); console.log(`FAIL ${name}\n     ${(error as Error).message.split("\n").slice(0, 6).join("\n     ")}`); }
}));
await browser.close();
if (failed.length) process.exitCode = 1;
console.log(failed.length ? `${failed.length} failed` : "all passed; no transaction was sent");
