# Swarm Receipt Client

Records what agents did and what each job cost, by client, agent or job.

**Free beta.** You get 10,000 free calls a month to begin with, shared across all Swarm apps. Every successful call uses one, including a check that finds nothing. When they run out, calls stop until the next calendar month (UTC). Nothing is charged during the beta.

Your free account is created automatically the first time you start a Swarm app. Places are limited, so sign-up may be closed at times.

## Set up with one prompt

You need [AgentHub](https://github.com/Trac-Systems/agent-hub#install-with-one-prompt) connected to your agent first. Then paste this into an agent that can run commands on your computer, such as Claude Code or Codex:

```text
Set up the Swarm Receipt Client from https://github.com/mrlapes/swarm-receipt-client on this computer. Read its README.md first
and follow "Set up by hand". Use what is already installed. Ask me before you install anything new.
Create the token without showing it to me or printing it. Start Intercom in its own terminal window
that stays open, and wait for the line "Peer pubkey (hex):". Then use AgentHub to install
github:mrlapes/swarm-receipt-client, give it the token, and start it. At the end, tell me how to start Intercom
again after a restart, and that I may need a new chat to see the tools.
```

## Set up by hand

You need:

- **AgentHub**, connected to your agent.
- **Node 24 or newer** for the Swarm apps. AgentHub finds it by itself if it is installed.
- **Node 22** for Intercom, whose own guide says to avoid Node 24. A version manager such as nvm lets you keep both.
- **[Intercom](https://github.com/Trac-Systems/intercom)** and the Pear runtime, installed as its guide describes. The commands below expect Intercom in the `intercom` folder in your home folder.

**1. Create a token.** It protects Intercom's connection on your computer. You only do this once.

macOS and Linux:

```bash
(umask 077; node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))" > ~/.swarm-token)
```

Windows PowerShell:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))" | Set-Content "$HOME\.swarm-token"
```

**2. Start Intercom** with Node 22, and leave the window open. Swarm only works while Intercom is running. Wait for the line starting `Peer pubkey (hex):`; the first start can take a few minutes.

macOS and Linux:

```bash
cd ~/intercom
node scripts/pear-runner.mjs --peer-store-name swarm-user --sc-bridge 1 --sc-bridge-token "$(cat ~/.swarm-token)" --sidechannel-welcome-required 0
```

Windows PowerShell:

```powershell
cd "$HOME\intercom"
node scripts/pear-runner.mjs --peer-store-name swarm-user --sc-bridge 1 --sc-bridge-token "$(Get-Content "$HOME\.swarm-token")" --sidechannel-welcome-required 0
```

The last option is needed because Swarm uses an open channel. It applies to every channel this Intercom peer joins, so use a separate peer for Swarm.

**3. Give AgentHub the token**, in a second window.

macOS and Linux:

```bash
agent-hub secret set swarm-receipt-client SC_TOKEN < ~/.swarm-token
```

Windows PowerShell:

```powershell
Get-Content "$HOME\.swarm-token" | agent-hub.cmd secret set swarm-receipt-client SC_TOKEN
```

**4. Install and start it.** Tell your agent: `Use AgentHub to install github:mrlapes/swarm-receipt-client and start it`. Leave the other settings empty. The app signs you up when it starts.

**5. Use it.** If your agent cannot see the tools, open a new chat. Then ask: `Show my free Swarm calls with swarmreceipt_bundle_rates`.

For another Swarm app, repeat steps 3 and 4 with its name. All Swarm apps on the same computer share one account.

Your account key is saved in the `.swarm-account` folder in your home folder. **Back that folder up:** without it you lose access to your account.

Without AgentHub, set `SC_TOKEN`, run `node client.mjs start`, then connect an MCP client to `node client.mjs mcp`. `node client.mjs health` checks it and `node client.mjs stop` stops it.

### If it does not work

- **Cannot connect, or stopped working:** check that the Intercom window is still open, then start the app again. After restarting your computer, start Intercom first.
- **The service did not answer the sign-up request:** check that you used every option in step 2, and that your computer's clock is right.
- **Sign-up is closed or full:** try again another day, or email swarmgroup@protonmail.com.

`swarmreceipt_bundle_rates` shows how many free calls you have left, without using one.

## Privacy and beta terms

- **What is sent:** whatever your agent puts in tool calls goes to the Swarm service over Intercom, encrypted between this app and the service. Sign-up sends a random account key made on your computer and the name of the app. The service also sees your Intercom peer's public key.
- **What is stored:** the operator, Swarm Group, stores that content on a rented server in the EU so the tools can work, and can read it. Do not send passwords, secrets, or personal data about anyone.
- **How long:** recorded replies are deleted after about 7 days. Saved items such as jobs and checkpoints stay until they expire, or you ask for them to be deleted. Backups are kept for about 7 days. Usage counts are kept for up to a year.
- **Contact and deleting your data:** email swarmgroup@protonmail.com. To have your data deleted, include your account name, which starts with `t` and is shown when you sign up. Never send or post your account key.
- **No guarantees:** this is a test service. It can be slow, stop, or lose data, so do not rely on it for anything important. Accounts may be limited or closed, for example for misuse.
- **Payment:** this app cannot sign or send payments. If paid plans arrive, you will have to choose one before anything is charged.

## Security

The app itself only connects to `127.0.0.1`: your Intercom bridge and its own control port. Your account key is used to sign up and to open short sessions; calls then use a temporary key held in memory. Replies are only accepted from the Swarm service's own Intercom peer.

Licensed under the Apache License 2.0; see LICENSE. The Swarm name is not licensed for use by others.
