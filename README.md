# Swarm Receipt Client

Records what agents did and what each job cost, by client, agent or job.

**Free beta.** You get 10,000 free calls a month to begin with, shared across all Swarm apps. Every successful call uses one, including a check that finds nothing. When they run out, calls stop until the next calendar month (UTC). Nothing is charged during the beta.

Your free account is created automatically the first time you start a Swarm app. Places are limited, so sign-up may be closed at times.

## Set up

You need Node 24 or newer, and [Intercom](https://github.com/Trac-Systems/intercom) running on the same computer.

1. Choose a long random token. It protects Intercom's local connection, and stays on your computer.
2. Start Intercom from its folder with these options (replace `YOUR_TOKEN`):

   ```
   npm start -- --peer-store-name swarm-user --sc-bridge 1 --sc-bridge-token YOUR_TOKEN --sidechannel-welcome-required 0
   ```

   The last option is needed because Swarm uses an open channel. It applies to every channel this Intercom peer joins, so use a separate peer for Swarm.
3. In AgentHub, install the app from `github:mrlapes/swarm-receipt-client` and enter the same token as `SC_TOKEN`. Leave the other settings empty.
4. Start the app. It signs you up, then your agent can use its tools.

Other Swarm apps on the same computer share the same account. Your account key is saved in the `.swarm-account` folder in your home folder. **Back that folder up:** without it you lose access to your account.

Without AgentHub, set `SC_TOKEN`, run `node client.mjs start`, then connect an MCP client to `node client.mjs mcp`. `node client.mjs health` checks it and `node client.mjs stop` stops it.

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
