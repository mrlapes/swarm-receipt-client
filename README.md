# Swarm Receipt Client

Records what agents did and what each job cost, by client, agent or job.

**Free beta.** Each customer gets a monthly allowance of free calls (10,000 at launch), shared across all Swarm apps. Every successful call uses one, including a check that finds nothing. When the allowance runs out, calls stop until the next calendar month (UTC). Nothing is charged during the beta.

## Get a free access key

1. Open the Issues tab of this GitHub repository and create a new issue titled "Access key request".
2. Say which Swarm apps you want to try and give your Rocket username, or another contact you are happy to make public.
3. You will be sent an access key, a channel name and a provider key privately. Keys are sent by hand, so allow some time.

One access key works in all the Swarm apps. Issues are public: never post an access key, password or wallet details in one.

## Set up

Node 24 or newer. Start a dedicated local Intercom SC-Bridge peer. Enter SC_TOKEN from your local peer, SWARM_CHANNEL and SWARM_ACCOUNT_KEY from your provider, and SWARM_MAX_TNK in AgentHub. Set SWARM_MAX_TNK to 0 during the free beta. Keep credentials outside this folder. Start the service before connecting MCP. Use only one account per install.

For standalone use set the same environment variables, run node client.mjs start, then connect an MCP client to node client.mjs mcp. Check node client.mjs health. Run node client.mjs stop to stop. This client cannot sign or send payments.

If your provider runs an invite-only channel, also set SWARM_INVITE and, if supplied, SWARM_WELCOME (base64 text, or @ followed by a file path). Set SWARM_PROVIDER_PEER to the provider's peer public key so replies from any other peer are ignored. Set SWARM_REQUIRE_VERIFIED=1 on channels where Intercom signs messages. SWARM_MAX_TNK is a per-call ceiling, not a total budget: the provider refuses any call whose list price is above it before running or charging it, and the client adds a warning if a reply ever reports a charge above it. swarmreceipt_bundle_rates shows how many free calls you have left, without using one.

What leaves this PC: the client only opens connections to 127.0.0.1 (your Intercom bridge and its own control port), which is why its declared network permission is 127.0.0.1. Your Intercom peer then forwards requests to the provider, so tool arguments and results do travel over the network to the provider and are stored there. Do not put credentials or secrets in them.

Your account key is used only to open a short-lived session with the provider; calls then travel under a session key held in memory, so recorded traffic cannot be read later from the account key alone. If your provider gives you a new account key, update SWARM_ACCOUNT_KEY and restart the client before the old key's deadline.

Licensed under the Apache License 2.0; see LICENSE. The Swarm name is not licensed for use by others.
