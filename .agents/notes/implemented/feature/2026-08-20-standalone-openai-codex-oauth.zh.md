# Agent Note: 独立 OpenAI Codex OAuth 提供方

Status: implemented

[English](2026-08-20-standalone-openai-codex-oauth.md) | 中文

## Problem

pi-ai catalog 包含由 ChatGPT 订阅支持的 `openai-codex` 提供方，但通用 `dsh-llm-pi-ai` 插件只持有 API key 引用。它的 `Models` 集合没有持久 OAuth 凭据存储或登录操作，因此 Models 目录会正确隐藏这个仅 OAuth 路由。通过 `apiKeyEnv` 提供复制的 access token 只能工作到 token 过期，且无法安全轮换 refresh token。

官方 Codex app-server 集成不能承担该职责。它持有完整 agent runtime 与工具 loop，而 Harness 主 LLM 必须保留 Harness 的请求组装、工具执行、会话记录、回放、取消和流式事件。

## Decision

`@deepseek-ai/dsh-llm-openai-codex` 是可选 Profile Bundle 与专用 LLM 提供方。它只注册 `openai-codex`，把 `gpt-5.4` 设为 bundle 默认模型，并复用 `PiAiAdapter` 完成完整请求与响应路径。`PiAiAdapter` 接受可选的应用自有 pi-ai `CredentialStore`；每份不可变 `Models` 快照都取得同一个 store 实例，而通用插件仍不提供 store，保留原有 API key 行为与 OAuth 目录隐藏规则。

本包提供进程级 `dsh-openai-codex-auth` 命令，支持浏览器或 device-code 登录、状态、退出和从 pi 兼容 `openai-codex` 条目显式一次性导入。登录使用 pi-ai 的提供方自有 OAuth 实现。运行时代码不会发现或读取 `~/.pi/agent/auth.json` 或 `~/.codex/auth.json`。

## Credential persistence

提供方默认把一条带版本号的标准 OAuth 凭据存到 `$DSH_HOME/openai-codex/auth.json`。在 POSIX 上，文件 mode 为 `0600`，所在目录为 `0700`。读取会拒绝符号链接、非普通文件、其他账户持有的文件、过宽的 POSIX 权限、错误 JSON、不支持的版本和字段不完整的凭据，且诊断信息不会包含 token 值。Node 在 Windows 上不公开可比较的 mode bit 或 `getuid()`，因此该平台依赖部署的 `$DSH_HOME` ACL，而不声称执行仅所有者检查。

每次凭据修改都会在进程内串行，并使用共享 atomic-write 文件锁。操作在取得锁后重新读取文档，在 pi-ai 刷新回调交换轮换 token 时保持锁所有权，再通过同目录原子 rename 提交完整文档。交互式 OAuth 交换发生在登录提交之前，因此并发登录与退出遵循最后提交者生效。回调或写入失败时，最后一份完整凭据保持不变。状态与诊断不公开 access token 或 refresh token。

## Alternatives considered

**运行时使用 Pi Coding Agent 的 `ModelRuntime` 与认证文件。** 该方式在本地证明了提供方路径与带锁刷新，但会安装一个庞大且无关的应用依赖，并要求先通过 pi 登录。它也会把另一个应用的状态变成 Harness 运行时可用性的组成部分。

**读取 Codex CLI 的 `~/.codex/auth.json`。** 那是另一个产品的私有磁盘格式与锁协议。两个进程刷新同一轮换 token 时可能覆盖赢家，格式变化也会在没有 API 变化的情况下破坏 Harness。显式 pi 导入是单向且经过格式验证的；运行时不存在共享所有权。

**把 Codex app-server 包装成 `LlmAdapter`。** app-server 执行自己的工具、权限与 agent loop，并公开终端答案而非 Harness 流式约定。把它当作原始模型会绕过模型可见记录与工具所有权；它继续作为 subagent 提供方。

**向 `.credentials.yaml` 添加 OAuth 字段。** 凭据 seam 解析扁平命名字符串，不负责结构化过期时间或事务刷新。OAuth 持久化由能够持有读取—刷新—写入锁的提供方负责。

## Consequences

Profile 可以把 ChatGPT 订阅作为主模型，不需要 DeepSeek 或 OpenAI API key，运行时也不需要 Pi Coding Agent 或 Codex CLI。现有通用 pi-ai 路由与 API key 配置保持不变。可选 bundle 不会让所有 Harness 安装都必须完成订阅登录。一次性导入会复制而不是转移轮换 refresh token，因此 DSH 应成为预期凭据持有者；任一副本刷新后，来源应用可能需要重新登录。

认证目前是 profile 本地进程命令，而不是 Models 页面动作。登录后，Web UI 可以选择并运行已注册的 Codex 路由；向配置 API 添加提供方认证动作属于独立工作。原子写入器会超时，而不会猜测已有锁已成为孤儿，因此进程在持锁时终止后可能需要操作员恢复。

## Testing

包测试覆盖 POSIX 上仅所有者可访问的持久化、严格磁盘解析、修改与删除、跨实例刷新串行、显式一次性导入、不泄露机密的状态与失败、两种 OAuth 交互方式、bundle 组合和提供方注册。built-entry e2e 测试在没有 Pi Coding Agent 时执行发布的认证 bin。pi-ai 适配器测试证明注入的 store 会在不可变 profile 快照替换后继续认证请求；assembled keyless snapshot 通过 shipped app 组合启动可选 bundle，并固定其提供方、catalog 模型与部署默认值。真实本地 Web 会话验证了无需 DeepSeek 凭据即可通过 DSH 自有凭据使用 ChatGPT 订阅。
