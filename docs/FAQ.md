# Frequently asked questions

[Home](../README.md) · [Getting started](GETTING-STARTED.md)

**Is it free?** Yes. The Community Edition source is MIT-licensed and does not require a commercial activation key. Network access for dependency installation, your own hardware and third-party services are your responsibility.

**Is this the same as commercial LabTech Pro?** No. It is a separate open-source edition. Commercial license issuance, customer management, inventory management, updater and packaged commercial executable are excluded.

**Can I install it without programming experience?** You can follow the [installation instructions](GETTING-STARTED.md). Node.js and npm are required. There is no verified Windows installer yet.

**Does it need internet?** Installing npm dependencies requires access to the registry. Daily local preview workflows do not require an internet connection.

**Can I host it publicly or access it from another computer?** No. It is intentionally loopback-only. Do not bypass this restriction with network forwarding, tunnels or a reverse proxy.

**Where is my data?** The source-based application creates `db/lab.db`; SQLite sidecar files and local snapshots may also exist. Read [privacy and backups](PRIVACY-AND-BACKUPS.md).

**Can I use real patient records?** No, not in this development preview. It requires independent review for clinical suitability, privacy, security and appropriate operating procedures before any clinical deployment.

**Can I import my existing commercial database?** No. Keep the commercial and Community Edition installations separate. No import or migration path between the two has been validated.

## Troubleshooting

| Problem | What to check |
| --- | --- |
| `node` or `npm` not recognized | Install Node.js 24 LTS and reopen your terminal. |
| npm installation fails | Ensure you are in the directory containing `package.json` and have registry connectivity. Retry `npm ci`. Do not delete the lockfile to bypass an error. |
| Browser cannot connect | Keep `npm start` running and use the exact loopback URL printed by the server. |
| Port 3000 is already occupied | Stop the unrelated local process yourself or use an unused local port as shown below. |
| Empty catalogue | Configure a fictional demo test from Admin → Manage Tests. |
| Report not available | Check result completion and authorized clinical review requirements. |
| Admin sign-in problem | Check the actual installation and account. Do not use other people's credentials or reset a database. |

For another local port:

PowerShell:
```powershell
$env:PORT = "3001"
npm start
```

macOS/Linux:
```sh
PORT=3001 npm start
```

Open `http://localhost:3001`. Use [support](../SUPPORT.md) for unresolved problems, with sanitized information only.
