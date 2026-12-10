# Dispatch: use Desynced from your phone

Dispatch serves the desktop chat interface **from the computer running Desynced**. On a phone, open the sidebar to switch chats or tap the context circle beside Send to see the model, token usage and recent activity. Prompts enter the same agent engine, project, conversation, approval queue and change history used by the desktop app. No cloud relay is included.

## Connect

1. Configure a project, provider API key and model on the desktop first.
2. Open **Settings → Dispatch** and enable it. The default port is `43821`; choose a different unused port before enabling if needed.
3. Connect your phone to the same trusted Wi-Fi. Open the displayed LAN address in the phone's browser. `127.0.0.1` and `localhost` refer to the device you are using, so those addresses cannot reach the computer from your phone.
4. Click **Generate code** on the desktop and enter the six-digit code on your phone. It expires after two minutes, works once, and locks after five incorrect attempts.
5. Select an existing chat or create one using a desktop-configured project and provider. Send prompts, follow responses, approve or deny tools, stop the agent, and open file diffs.

Existing chats retain their provider/model, selected skills and VM target. New phone chats start as host-workspace chats with no optional skills selected; use the desktop to configure those details. The desktop permission mode applies to every run, including Bypass Permissions if you selected it there. You cannot change providers, credentials, VM configuration or permission policy through the phone API. File diffs are viewable on the phone; accept/revert controls remain on the desktop.

## Away from home

Put the computer and phone on the same **private VPN**, then open `http://<computer-private-VPN-IPv4>:43821` on the phone (substitute your configured port). Dispatch supports local/private IPv4 addresses, including the shared-address range commonly used by private VPNs. It does not accept arbitrary public domain names, provide a public tunnel, configure your router or make the machine reachable from mobile data automatically.

Keep Desynced open, the computer awake and the VPN connected. Closing or restarting Desynced stops Dispatch. Windows Firewall may ask to allow inbound traffic: use your trusted private network, and allow the selected TCP port through your private VPN's firewall if required. Ordinary local agent use does not require enabling Dispatch.

## Pairing and access

- Dispatch starts **off** on every app launch. Enabling binds to IPv4 network interfaces; the native settings panel controls the listener and pairing.
- A paired device can read chats/diffs and request work in your registered projects. Pair only devices you control. Desktop approval policy and workspace/VM execution boundaries continue to apply.
- Authentication uses a random session token in an HttpOnly, SameSite=Strict cookie. The server keeps only its SHA-256 hash in memory. Device sessions expire after seven days and are lost on app restart.
- Revoke an individual device in Settings. Turning Dispatch off revokes all devices and closes the listener. Agent tasks already running continue on the desktop; use Stop agent to cancel them.
- HTTP access is intended for a trusted LAN or an encrypted private VPN. Dispatch does not add TLS itself. Do not forward its port to the public internet or use it over untrusted public Wi-Fi without a private VPN.
- API mutations require a matching browser Origin. Host validation rejects arbitrary domain names to reduce DNS rebinding exposure. No permissive CORS is enabled; responses use a restrictive CSP and no-store caching.
- Provider keys remain in the desktop OS credential store. The remote provider list excludes keys and endpoint configuration. The phone transcript excludes screenshot payloads/tool arguments and shows the latest 60 user/assistant messages. Approval cards display the pending tool's arguments for your decision.

## Validation

Loopback HTTP integration tests exercise pairing, expiry, attempt limits, authentication, cross-origin rejection, Host rejection, revocation, listener shutdown, existing-project chat creation, persisted diffs and the real approval queue. UI tests cover enabling/pairing plus the phone prompt/diff flow and escaping untrusted output. A successful Windows CI job also builds and installs the app. These checks do not substitute for testing your particular phone, LAN, VPN or Hyper-V guest; no live external provider account is used by the automated suite.
