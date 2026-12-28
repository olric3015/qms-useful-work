import "@fontsource-variable/instrument-sans/wght.css";
import "@fontsource/ibm-plex-mono/latin-400.css";
import "@fontsource/ibm-plex-mono/latin-500.css";
import "./style.css";
import { signal } from "@preact/signals";
import { render } from "preact";
import { useEffect } from "preact/hooks";
import { Ext, Notice } from "./components/ui.tsx";
import { loadChecked } from "./lib/blocks.ts";
import { FAUCET, GITHUB, rpcDown, startClock } from "./lib/chain.ts";
import { short } from "./lib/format.ts";
import { account, connect, switchNetwork, walletError, watchWallet, wrongChain } from "./lib/wallet.ts";
import { BlockDetail } from "./pages/BlockDetail.tsx";
import { Blocks } from "./pages/Blocks.tsx";
import { Home } from "./pages/Home.tsx";
import { JobDetail } from "./pages/JobDetail.tsx";
import { Jobs } from "./pages/Jobs.tsx";
import { PostJob } from "./pages/PostJob.tsx";

const route = signal(location.hash.slice(1) || "/");
addEventListener("hashchange", () => { route.value = location.hash.slice(1) || "/"; scrollTo(0, 0); });

function page(path: string) {
  const [, section, id] = path.split("/");
  if (!section) return { title: "", view: <Home /> };
  if (section === "jobs" && !id) return { title: "Job board", view: <Jobs /> };
  if (section === "jobs" && id === "new") return { title: "Post a job", view: <PostJob /> };
  if (section === "jobs" && /^\d+$/.test(id)) return { title: `Job ${id}`, view: <JobDetail key={id} id={id} /> };
  if (section === "blocks" && !id) return { title: "Best known", view: <Blocks /> };
  if (section === "blocks" && /^\d{1,15}$/.test(id)) return { title: `Block ${id}`, view: <BlockDetail key={id} block={Number(id)} /> };
  return { title: "Not found", view: <><h1>Page not found</h1><p><a href="#/">Go to the home page</a></p></> };
}

function Wallet() {
  if (!account.value) return <button type="button" class="quiet" onClick={connect}>Connect wallet</button>;
  if (wrongChain.value) return <button type="button" class="primary" onClick={switchNetwork}>Switch to QMS testnet</button>;
  return <span class="account mono" title={account.value}>{short(account.value)}</span>;
}

function App() {
  const path = route.value;
  const { title, view } = page(path);
  useEffect(() => { document.title = title ? `${title} · QMS Useful Work` : "QMS Useful Work"; }, [title]);
  const current = (prefix: string) => (path.startsWith(prefix) ? "page" : undefined);
  return (
    <>
      <p class="testnet">Testnet only. The contracts have not been audited, so do not use real value.</p>
      <header class="top">
        <a class="brand" href="#/"><img src="/icon.svg" alt="" width="24" height="24" />QMS Useful Work</a>
        <nav aria-label="Main">
          <a href="#/jobs" aria-current={current("/jobs")}>Job board</a>
          <a href="#/blocks" aria-current={current("/blocks")}>Best known</a>
        </nav>
        <Wallet />
      </header>
      {!account.value && (
        <p class="wallet-note">
          MetaMask may show a warning for this new domain. It has been reported to MetaMask as a false positive. The site
          only calls the verified contracts <a href="#/">listed on the home page</a> and never asks for token approvals.
        </p>
      )}
      <main>
        {walletError.value && <Notice tone="error">{walletError.value}</Notice>}
        {rpcDown.value && <Notice tone="error">The QMS testnet RPC is not answering. Lists still work, but transactions and job solving may not.</Notice>}
        {view}
      </main>
      <footer>
        <span>QMS testnet, chain 19480</span>
        <Ext href={GITHUB}>GitHub</Ext><Ext href={`${GITHUB}/blob/main/ROADMAP.md`}>Roadmap</Ext><Ext href={FAUCET}>Faucet</Ext><Ext href="https://testnet.qmsscan.io">Explorer</Ext>
      </footer>
    </>
  );
}

loadChecked();
startClock();
watchWallet();
render(<App />, document.getElementById("app")!);
