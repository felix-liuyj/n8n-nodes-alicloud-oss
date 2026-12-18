# n8n 阿里云 OSS 节点

[![npm 版本](https://img.shields.io/npm/v/n8n-nodes-alicloud-oss)](https://www.npmjs.com/package/n8n-nodes-alicloud-oss)
[![许可证 MIT](https://img.shields.io/badge/license-MIT-287950)](https://github.com/felix-liuyj/n8n-nodes-alicloud-oss/blob/master/LICENSE.md)
[![Node.js 22 起](https://img.shields.io/badge/Node.js-%3E%3D22-397545)](https://github.com/felix-liuyj/n8n-nodes-alicloud-oss/blob/master/package.json)
[![ali-oss SDK](https://img.shields.io/badge/SDK-ali--oss-cc5200)](https://github.com/ali-sdk/ali-oss)

在自托管 n8n 中使用 **Alicloud OSS** 上传、下载、列举和删除阿里云 OSS 对象。通过 [SDK Call](#sdk-call) 还可以分片上传、处理图片、读取 Bucket 配置或生成短时下载链接。

> **升级到 0.1.2**　请先确认 n8n 使用 Node.js 22 或更高版本。本版修复了旧版热更新时找不到 `sax/lib/sax.js` 的问题。原有四项操作和凭据名称保持不变。

> **从 0.0.x 升级**　[0.1.0](https://www.npmjs.com/package/n8n-nodes-alicloud-oss/v/0.1.0) 修复了上传后文件变成 Base64 文本、`database` 或 `filesystem-v2` 的问题。保留原有节点配置即可。已损坏的对象需要从原文件重新上传。

## 目录

[快速开始](#快速开始) · [凭据配置](#凭据配置) · [操作与输出](#操作与输出) · [SDK Call](#sdk-call) · [故障排查](#故障排查)

[项目结构](#项目结构) · [开发与验证](#开发与验证) · [部署与发布](#部署与发布) · [文档与维护](#文档与维护)

## 快速开始

### 安装或升级

在允许安装社区节点的自托管 n8n 中，使用 Owner 或 Admin 账号打开 **Instance settings > Community nodes**。

- **首次安装**　选择 **Install**，输入 `n8n-nodes-alicloud-oss`，检查包名并确认安装。要固定版本，可输入 `n8n-nodes-alicloud-oss@0.1.2`。
- **已有安装**　在列表中找到该包，选择 **Update** 更新到最新版本。

也可以使用运行 n8n 的系统账号[手动安装](https://docs.n8n.io/integrations/community-nodes/installation/manual-install/)。使用默认用户目录时执行以下命令，然后重启 n8n。

```sh
mkdir -p ~/.n8n/nodes
cd ~/.n8n/nodes
npm install --save-exact n8n-nodes-alicloud-oss@0.1.2
npm ls n8n-nodes-alicloud-oss --depth=0
```

### 上传并取回第一个文件

准备一个允许读写的测试 Bucket 和一张可通过 HTTPS 下载的小图片。选择尚未使用的对象键，避免覆盖同名文件。

1. 在工作流中添加 **HTTP Request**，用 GET 获取图片。将 **Response Format** 设为 **File**，将 **Put Output in Field** 设为 `data`。执行后，在 **Binary** 中确认能看到图片。
2. 连接 **Alicloud OSS**，选择或创建 [Alicloud OSS API 凭据](#凭据配置)。将 **Operation** 设为 **Upload**，**Object Key** 填 `checks/photo.jpg`，**Binary Property** 填 `data`。
3. 执行上传，确认输出的 `success` 为 `true`，并核对 `objectKey`。
4. 再连接一个 **Alicloud OSS**，使用相同凭据，选择 **Download**。填写同一个 **Object Key**，将 **Binary Property** 设为 `download`。执行后，在 **Binary** 中打开 `download`，核对图片和文件大小。

如果上游文件位于 `binary.photo`，上传时只填 `photo`。字段名区分大小写，不需要手动转换 Base64。

## 凭据配置

在 n8n 凭据管理器中创建 **Alicloud OSS API**。使用仅可访问目标 Bucket 和所需前缀的 RAM 用户，按工作流需要授予读取、写入、列举或删除权限。

| 字段 | 填写方式 |
| --- | --- |
| AccessKey ID | 必填，填写 RAM 用户的访问密钥 ID。 |
| AccessKey Secret | 必填，仅在凭据管理器中填写对应密钥。 |
| Region | 必填，按 Bucket 实际地域填写，例如 `oss-cn-hangzhou`。默认值为 `oss-cn-hongkong`。 |
| Bucket Name | 必填，只填 Bucket 名称，不含协议、域名或路径。 |
| Custom Endpoint | 可选，留空时由 SDK 根据 Region 选择。自定义时填写受信任的 HTTPS 服务地址。 |

## 操作与输出

| Operation | 输入与输出 |
| --- | --- |
| Upload | 读取指定二进制字段并写入对象。输出 `success`、`url`、`objectKey`。 |
| Download | 按对象键下载。JSON 输出 `objectKey`，文件写入指定的二进制字段。 |
| List Objects | 按可选的 **Prefix** 过滤。每个匹配对象输出一个条目，可读取 `name`、`size` 等字段。 |
| Delete | 按对象键删除，成功时输出 `success` 和 `objectKey`。执行前请核对 Bucket 及所有输入项。 |
| SDK Call | 按分类选择方法。每项输入对应一项结果，读取 `method`、`result` 和可用的 `statusCode`、`requestId`。 |

- **Object Key**（`objectKey`）用于上传、下载和删除。填写 Bucket 内的完整键，例如 `reports/2026/summary.pdf`，无需添加 Bucket 名或 `oss://`。
- **Binary Property**（`binaryPropertyName`）是上传的来源字段或下载的目标字段，默认值为 `data`。
- **Prefix**（`prefix`）留空时从整个 Bucket 列举。每个输入项最多返回 1,000 个对象，当前节点不会自动翻页。

### 按前缀批量下载

将 **List Objects** 的 **Prefix** 设为 `reports/2026/`。在输出中选取目标文件，再将每项的 `name` 拖入 **Download** 的 **Object Key**。下游节点可直接读取下载后的二进制字段。

批量上传时，每项应使用不同的对象键。若启用了出错后继续执行，请检查各输出项的 `error` 字段，单独重试失败项。

## SDK Call

选择 **Operation > SDK Call**，再选 **SDK Category** 和 **SDK Method**。在 **Arguments (JSON)** 填写一个对象。方法旁标有 `?` 的字段可省略，填写时去掉问号。无参数时填 `{}`。参数按名称传入，不要填写 SDK 的位置参数数组。

| 分类 | 可用操作 |
| --- | --- |
| Object | 列举和版本查询、元数据、标签、软链接、复制、解冻、异步抓取、删除、读取对象 ACL |
| File Transfer | `put`、`putStream`、`append`、`get`、`getStream` |
| Multipart | 自动分片上传和复制，初始化、上传或复制分片、列举、完成和中止任务 |
| Object URL | 普通链接或临时 GET 签名链接 |
| Image & Live Channel | 图片处理并另存、直播频道和历史查询、生成点播列表 |
| Bucket (Read Only) | 查询配置、容量、版本、清单等。仅 `listBuckets` 列举账号获准查看的 Bucket，其他方法使用凭据绑定的 Bucket。 |

**权限边界**　SDK Call 不开放 Bucket 写入、ACL 或策略修改、频道配置变更、切换 Bucket、底层请求和任意签名。不能通过 JSON 传入本机路径、请求头、回调或端点。请在 RAM 侧同时限制凭据权限。

**写入或签名**　在确认框输入选中的方法名，大小写必须一致。例如选择 `copy` 时输入 `copy`。该配置会应用到每次执行的所有输入项。写入可能覆盖同名对象，删除前请检查版本和备份。批量删除后请核对 `result.unconfirmed`，其中列出未取得删除回执的键。

### 参数示例

| 方法 | Arguments (JSON) |
| --- | --- |
| `listV2` | `{"query":{"prefix":"reports/","max-keys":50}}` |
| `get` | `{"name":"photos/a.jpg","options":{"process":"image/resize,w_640"}}` |
| `getObjectMeta` | `{"name":"reports/file.pdf"}` |
| `copy` | `{"sourceName":"in/a.pdf","name":"out/a.pdf"}` |
| `multipartUpload` | `{"name":"in/video.mp4","options":{"partSize":5242880,"parallel":3}}` |
| `putObjectTagging` | `{"name":"in/a.pdf","tags":{"stage":"draft"}}` |
| `signatureUrlV4` | `{"name":"reports/file.pdf","expires":300}` |
| `getBucketStat` | `{}` |

- **分页**　从 `result.objects` 取出本页，若 `result.isTruncated` 为真，下一次将 `result.nextContinuationToken` 传给 `query.continuationToken`，保留原筛选条件。
- **文件**　上传从 **Input Binary Field** 读取，下载写到 **Output Binary Field**，默认均为 `data`。上传会先读取完整输入文件，处理大文件时请预留内存。`uploadPart` 的 `start` 包含起始字节，`end` 不含结束字节，省略时取整个输入。
- **异步抓取**　`postAsyncFetch` 使用 `name` 和不含账号密码的 HTTPS `url`。任务受理后将 `result.taskId` 传给 `getAsyncFetch` 的 `taskId` 查询完成状态。
- **临时链接**　签名只允许 GET，默认 300 秒，最长 3,600 秒。链接在 `result.value`，有效期内持有者可以读取文件。请限制执行历史的访问和保存期限。

## 故障排查

| 现象 | 建议操作 |
| --- | --- |
| 找不到二进制字段 | 查看上游 **Binary** 页签，核对字段名。HTTP Request 需返回 **File**。 |
| 图片损坏或内容只有存储标识 | 确认实际执行工作流的实例已升级到 0.1.0 或更高版本，再用原文件上传到新键并下载验证。 |
| 上传成功，打开 URL 却返回 403 | 上传返回的 URL 不含临时访问签名。私有对象可用有读取权限的 **Download** 节点取回，无需开放公共访问。 |
| 列表不完整 | 按更具体的前缀分别查询，检查每次返回的条目数是否达到 1,000。 |
| 请求超时 | 先核对目标对象是否已写入及内容是否完整，再决定是否重试。 |

## 项目结构

```text
nodes/AlicloudOss/   节点参数、执行逻辑和图标
credentials/         OSS 凭据定义
tests/               二进制传输、SDK 调用和权限边界测试
gulpfile.js          复制节点资源
dist/                TypeScript 编译产物和资源
```

## 开发与验证

### 技术栈

节点用 TypeScript 编写，通过 `n8n-workflow` 定义接口，使用阿里云官方 `ali-oss` SDK 访问对象。npm 别名 `ali-oss-v6` 用于隔离热更新前后的依赖路径。本包要求 Node.js 22 或更高版本。部署时还需满足所用 n8n 版本对 Node.js 的要求。

在仓库根目录使用 npm 和已提交的锁文件安装依赖。

```sh
npm ci
npm test
npm run lint
```

`npm test` 会重新构建节点，检查 SDK 方法、权限边界、文件字节和异常处理。测试使用请求拦截和临时本地 HTTP 服务，无需云端密钥。要验证实际凭据和网络，请执行[上传下载示例](#上传并取回第一个文件)。

修改 TypeScript 时可运行 `npm run dev` 监听编译。修改图标后运行 `npm run build` 重新复制资源。

## 部署与发布

**部署到 n8n**　容器环境需持久化运行账号的 n8n 用户目录。使用队列模式时，确保主实例与各执行工作流的 worker 加载相同版本。升级后先用测试对象验证，再恢复批量任务。

**发布到 npm**　维护者先同步 `package.json` 和 `package-lock.json` 的版本，确认新版本尚未发布。执行以下检查，核对发布包中的节点、凭据和图标。

```sh
npm run prepublishOnly
npm pack --dry-run
```

检查通过并确认目标版本后，用具有发布权限的账号执行 `npm run publicPublish`。再用 `npm view n8n-nodes-alicloud-oss@latest version` 核对公开版本，并在干净目录安装复测。

## 文档与维护

- [n8n 社区节点管理](https://docs.n8n.io/integrations/community-nodes/installation/gui-install/) · [二进制文件读取](https://docs.n8n.io/code/cookbook/code-node/get-binary-data-buffer/) · [阿里云 OSS 文档](https://help.aliyun.com/zh/oss/)
- [报告问题](https://github.com/felix-liuyj/n8n-nodes-alicloud-oss/issues)时请附 n8n 版本、节点包版本、存储模式和脱敏后的复现步骤。请勿上传密钥、签名链接或业务文件。
- 欢迎提交包含复现用例和测试结果的 Pull Request。

### 许可证

本项目采用 [MIT 许可证](https://github.com/felix-liuyj/n8n-nodes-alicloud-oss/blob/master/LICENSE.md)。
