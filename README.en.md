<p align="center">
  <img src="./src/logo.png" alt="AuthEnte" width="96" height="96" />
</p>

<h1 align="center">AuthEnte</h1>

<p align="center">
  <sub>Authentic · Ente Auth</sub>
</p>

<p align="center">
  <a href="./README.md">简体中文</a> | English
</p>

A zero-CLI, read-only Ente Auth authenticator plugin for [uTools](https://www.u-tools.cn/). Connects directly to official (`api.ente.com`) or self-hosted Ente servers using SRP-6a and libsodium end-to-end encryption to decrypt and generate TOTP / HOTP / Steam codes locally with instant search and keyboard-first copy.

## Features

- **Direct Ente Cloud & Self-Hosted Sync**: Supports SRP-6a (4096-bit) login, Email OTP, and account TOTP 2FA, incremental `/authenticator/entity/diff` sync with server clock-offset compensation, plus system / uTools / `HTTP(S)_PROXY` proxy support.
- **Local End-to-End Decryption**: Powered by `libsodium` (Argon2id, secretbox, sealedbox, XChaCha20-Poly1305 secretstream). Strictly read-only—never mutates remote vault data.
- **Live Dual-Pane Lookup & Offline Brand Icons**: Bundles 3,400+ offline brand vector icons (including multi-color Google / Microsoft / Slack), real-time codes and countdown bars, next-code preview, pinyin search, pinned & top-3 recent ranking, Ente tag filtering, and customizable keyboard shortcuts.
- **Security Controls**: Auto-lock timeout, lock-on-hide, clipboard auto-clear (default 30s), and optional device-local PIN unlock (auto-wiped after 5 failed attempts).

## Development

Requires Node.js 18+.

```bash
npm ci
npm test
npm run check
npm run pack
```

## Acknowledgements

- [Ente](https://github.com/ente/ente) — Open-source end-to-end encrypted Ente Auth protocol and server
- [libsodium.js](https://github.com/jedisct1/libsodium.js) — Local Argon2id, XChaCha20-Poly1305, XSalsa20-Poly1305, and SealedBox cryptography
- [Simple Icons](https://github.com/simple-icons/simple-icons) — Offline brand SVG icons (CC0 1.0)
- [pinyin-match](https://github.com/xmflswood/pinyin-match) — Chinese pinyin and initial search matching

## License

[MIT](./LICENSE)
