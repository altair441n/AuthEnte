<p align="center">
  <img src="./src/logo.png" alt="AuthEnte" width="96" height="96" />
</p>

<h1 align="center">AuthEnte</h1>

<p align="center">
  <sub>Authentic · Ente Auth</sub>
</p>

<p align="center">
  简体中文 | <a href="./README.en.md">English</a>
</p>

免 CLI 的 Ente Auth 只读云同步 [uTools](https://www.u-tools.cn/) 验证器插件，直连 Ente 官方或自建服务器，主密码不以明文上传，通过官方 SRP-6a 与 libsodium 端到端加密协议在本机解密并实时生成 TOTP / HOTP / Steam 动态验证码，支持拼音首字母秒搜、一键复制与直接输入。

## 功能概览

- **直连 Ente 服务器端到端同步**：支持 Ente 官方节点（`api.ente.com`）与自建 Ente 服务器；支持 SRP-6a（4096-bit）密码登录、邮箱 OTP 登录与账号 2FA（TOTP）校验，并通过 `/authenticator/entity/diff` 增量同步及自动校准服务端时钟偏移；自动继承系统代理、uTools 代理与 `HTTP_PROXY` / `HTTPS_PROXY` 环境变量代理。
- **本机解密与只读安全**：所有加解密均在本机通过 `libsodium`（Argon2id + XChaCha20-Poly1305 + XSalsa20-Poly1305）完成；严格只读，绝不向云端写入或修改数据。登录凭据经主密码本地 AES-256-GCM 封装后随 `utools.db` 跨设备同步，原始密文缓存仅存于本机目录，支持秒开与离线出码。
- **实时动态码与离线品牌图标**：
  - 左侧列表实时展示服务品牌图标（内置 3,400+ 离线品牌矢量图标，含四色 Google / Microsoft 等官方多色图标，纯本地渲染无额外联网）、动态验证码与等宽倒计时进度条，支持「全部 / 置顶」切换与 Ente 自定义标签筛选。
  - 右侧详情卡片高亮展示当前验证码、剩余秒数、下一组验证码预览、一键复制与直接输入，支持点击账号快捷复制及按需显隐 OTP 密钥。
- **全键盘流操作与安全细节**：
  - `↵` 复制当前验证码、`Cmd/Ctrl + Shift + V` 直接输入（不经剪贴板）、`Cmd/Ctrl + Shift + C` 复制下一组验证码、`Cmd/Ctrl + U` 复制账号、`Cmd/Ctrl + E` 显隐密钥、`Cmd/Ctrl + R` 同步、`Cmd/Ctrl + L` 锁定（6 项快捷键均可在「设置 → 快捷键」自定义并随 uTools 同步）。
  - 支持中文拼音与首字母搜索、最近 3 条常用自动排前、复制后自动清空剪贴板（默认 30 秒）、自动锁定超时、离窗即锁与本机 PIN 码快捷解锁（连续输错 5 次自动清除）。

## 快捷触发方式

| 触发词 / 选中内容 | 对应功能 | 执行方式 |
| --- | --- | --- |
| `AuthEnte` / `Ente Auth 验证器` / `2FA` | 打开全部验证码 | 打开窗口 |
| 选中文字（1–60 字符，不含换行）→ `Ente Auth 快查` | 按选中文本检索验证码 | 打开窗口并填入搜索词 |

## 安装与环境要求

在 uTools 插件应用市场搜索 `AuthEnte` 安装即可使用。

运行依赖：

- [uTools](https://www.u-tools.cn/)（推荐 8.0 及以上）
- Ente 账号（官方或自建 Ente 服务器）

## 本地开发与打包

本地开发与运行单元测试需要 Node.js 18+。

```bash
git clone https://github.com/altair441n/AuthEnte.git
cd AuthEnte
npm ci
npm test
npm run check
npm run pack
```

## 开源鸣谢

- [Ente](https://github.com/ente/ente)：开源端到端加密云服务与 Ente Auth 协议规范
- [libsodium.js](https://github.com/jedisct1/libsodium.js)：本机 Argon2id、XChaCha20-Poly1305、XSalsa20-Poly1305 与 SealedBox 加解密实现
- [Simple Icons](https://github.com/simple-icons/simple-icons)：离线品牌矢量图标集（CC0 1.0）
- [pinyin-match](https://github.com/xmflswood/pinyin-match)：中文拼音与首字母检索支持

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
