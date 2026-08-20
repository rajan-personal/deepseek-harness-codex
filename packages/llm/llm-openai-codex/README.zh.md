# @deepseek-ai/dsh-llm-openai-codex

[English](README.md) | 中文

这是一个可选 Profile Bundle 与 LLM 提供方，使用 ChatGPT Plus/Pro OAuth 凭据访问 `@earendil-works/pi-ai` 提供的 `openai-codex` 模型。它复用 [`PiAiAdapter`](../llm-pi-ai/README.md) 处理 Harness 消息转换、工具、流式输出、回放、usage 与取消；本包只负责登录和 refresh token 持久化。它不依赖 Pi Coding Agent 或 Codex CLI。

## 安装与认证

把 bundle 安装进 profile，再运行该 profile 本地的认证命令：

```sh
dsh plugin --profile web add @deepseek-ai/dsh-llm-openai-codex
pnpm --dir ~/.dsh/profiles/web exec dsh-openai-codex-auth login
```

默认使用浏览器登录。无桌面的主机可以使用 OpenAI device-code 流程：

```sh
pnpm --dir ~/.dsh/profiles/web exec dsh-openai-codex-auth login --method device-code
```

主机支持时，命令会打开授权页，并始终打印 URL。localhost 回调无法抵达时，浏览器登录也接受粘贴回调 URL 或授权码。

`status` 只报告登录状态，不解析或打印 token；`logout` 删除本地凭据：

```sh
pnpm --dir ~/.dsh/profiles/web exec dsh-openai-codex-auth status
pnpm --dir ~/.dsh/profiles/web exec dsh-openai-codex-auth logout
```

已有的 pi 凭据可以一次性复制到 DSH 自有存储：

```sh
pnpm --dir ~/.dsh/profiles/web exec dsh-openai-codex-auth import-pi
```

`import-pi` 只读取 `~/.pi/agent/auth.json` 中的 `openai-codex` 条目；`--from PATH` 选择其他来源，`--force` 替换已有 DSH 凭据。运行时请求从不读取或修改来源，因此导入后不再需要 Pi。导入会复制一个轮换 refresh token：随后应由 DSH 持有该账户的凭据，否则任一副本刷新后，来源应用可能需要重新登录。

## 配置与存储

Bundle 插入以下插件配置，并把随后创建的 Agent 的部署默认模型设为 `openai-codex/gpt-5.4`：

```yaml
- id: llm-openai-codex
  name: '@deepseek-ai/dsh-llm-openai-codex'
  config:
    authFile: !!js dshHomePath('openai-codex', 'auth.json')
```

直接挂载插件时必须提供 `authFile`。命令默认使用相同的 `$DSH_HOME/openai-codex/auth.json` 路径，也可通过 `--auth-file PATH` 指向其他组合配置。

在 POSIX 上，带版本号的 JSON 文件以 `0600` 权限创建在 `0700` 目录中；读取会拒绝符号链接、非普通文件、其他账户持有的文件、过宽权限、错误 JSON、不支持的版本和字段不完整的 OAuth 凭据。每次凭据提交都会在磁盘重读、可能发生的刷新交换和原子替换全过程持有同一个跨进程写锁。交互式 OAuth 交换发生在提交之前，因此并发登录与退出遵循最后提交者生效。刷新或写入失败时，最后一份完整文档保持不变。Token 值不会进入 settings、会话日志、模型消息、状态输出或诊断信息。

ChatGPT 订阅 OAuth 与 `OPENAI_API_KEY` 及 OpenAI API 计费相互独立。此提供方使用 OAuth 登录所代表账户的 ChatGPT Codex 端点。

## 模型体验

### 提供方请求

#### 模型看到的内容

所选 Codex 模型接收 `dsh-llm-pi-ai` 为 catalog 路由发送的相同 system prompt、历史、工具、附件与受支持生成选项。本包不添加模型可见文本。OAuth 解析和刷新发生在提供方请求之前，不记录到会话。

#### Token 影响

本包不增加 prompt token。准确输入计数由提供方 tokenization 决定。

#### KV Cache 影响

本包不改变 cache 身份。前缀复用取决于所选模型、已记录对话、工具定义和 `PiAiAdapter` 回放行为。

### 提供方响应

#### 模型看到的内容

`PiAiAdapter` 把原生 Codex 推理、文本、工具调用、usage、回放元数据和结束事件转换为 Harness LLM 流。专用提供方不会运行第二个 agent loop 或 Codex CLI 工具。

#### Token 影响

只有在 Harness loop 记录生成内容后，它才会影响后续模型输入。OAuth 元数据不产生 token。

#### KV Cache 影响

已记录响应内容追加到下一次请求，不改变其较早的可复用前缀。凭据刷新不影响 cache 身份。

## 已知限制与暂缓事项

- 认证目前是进程级命令，而不是 Models 页面按钮；在提供方配置 API 与 Web UI 中添加登录/退出动作属于独立工作。
- Bundle 选择本版本锁定的 pi-ai catalog 中的 `gpt-5.4`。后续 catalog 可以增加模型，但改变部署默认值仍需显式更新 bundle 或由用户选择模型。
- Windows 的 Node 不公开 POSIX mode 或 `getuid()`，因此 store 在该平台只验证凭据路径是普通文件，并依赖所配置 `$DSH_HOME` 的 ACL。需要 Windows 账户隔离存储的部署必须把 `DSH_HOME` 放在仅该账户可访问的 ACL 下。
- 写锁超时，而不会删除已有锁。进程在持锁时被终止后，操作员确认没有写入者仍在运行，才能删除旁边的 `.lock` 文件。
- Token 刷新依赖 OpenAI OAuth 端点与订阅资格。提供方侧账户或权限失败会作为认证或请求失败报告，且不会暴露可能含凭据的响应体。
