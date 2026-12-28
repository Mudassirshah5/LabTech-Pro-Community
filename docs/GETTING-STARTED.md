# Getting started

[Home](../README.md) · [User guide](USER-GUIDE.md) · [FAQ](FAQ.md)

This is a source-based development preview. Use a fresh directory and synthetic information only. No commercial activation key is required.

## 1. Install the prerequisites

- Install Node.js 24 LTS from [nodejs.org](https://nodejs.org/). npm comes with Node.js.
- Install Git from [git-scm.com](https://git-scm.com/) if you want to clone the project or contribute.
- Use a trusted local OS account. Do not use a shared or public computer.

Open Terminal on macOS/Linux, or PowerShell on Windows. Check the prerequisites:

```sh
node --version
npm --version
git --version
```

Node.js 22.13 or newer is declared in the package. Node.js 24 LTS is the recommended and CI-tested major version. If using the source ZIP, Git is optional for running the application.

## 2. Get the source

**Option A — Git**

```sh
git clone https://github.com/mustafa-shah-tech/LabTech-Pro-Community.git
cd LabTech-Pro-Community
```

**Option B — ZIP**

Open the [repository](https://github.com/mustafa-shah-tech/LabTech-Pro-Community), select **Code → Download ZIP**, extract it to a new folder and open a terminal in the extracted folder containing `package.json`.

## 3. Run the application

```sh
npm ci
npm start
```

The dependency installation requires internet access to the npm registry. After this, the application runs locally. Leave the terminal open while you use it. Open [http://localhost:3000](http://localhost:3000) in your browser.

## 4. First-time setup

1. Select **Admin**.
2. Create the first administrator account using a unique strong password. Do not reuse a real laboratory account.
3. Sign in and open **Manage Tests**.
4. Create a test called **Demo Panel A**, with a sample price and a parameter called **Demo Value**. Use a non-clinical dummy value and leave clinical reference fields blank.
5. Open **New Entry**, select your demo panel and enter a fictional patient such as **Demo Patient A**.
6. Record a fictional payment and explore result entry. Final report availability depends on the authorized review workflow.

See the [user guide](USER-GUIDE.md) for the workflow and limits. Do not enter a real test reference range or patient record.

## 5. Stop and restart

Press Ctrl+C in the terminal to stop the local server. To restart, return to the same project folder and run `npm start`. Keep the preview database separate from any other installation.

## Configuration and problems

The default server binds to `127.0.0.1:3000`. A different free port may be used, but the server must remain loopback-only. See [FAQ and troubleshooting](FAQ.md). Never use a LAN address, public tunnel, port forwarding or internet hosting for this preview.

[Privacy and backups](PRIVACY-AND-BACKUPS.md) explains the local data boundary.
