# 代码签名与「发行者」说明

SmartScreen 弹窗里的「发行者」来自安装包的 **Authenticode 签名证书**。没有签名时 Windows 只能显示「发布者未知」；Windows 本身没有「注册发行者」的入口，必须向证书颁发机构（CA）申请代码签名证书，或使用 Microsoft 的云端签名服务。

> 注意：签名解决的是「发行者是谁 / 文件是否被篡改」，**不能绕过 360 主动防御**。本机遇到的 360 拦截需要在 360 里放行，二者是两套机制。

## 三种可行方案

| 方案 | 发行者显示 | SmartScreen 表现 | 成本（参考） | 办理周期 |
| --- | --- | --- | --- | --- |
| **EV 代码签名证书** | 公司名 | 通常立即可信（EV 有声誉加成） | ¥5,000–10,000+/年 | 3–10 个工作日，需硬件 Token |
| **OV 代码签名证书** | 公司名 | 新证书仍可能提示；随下载量积累逐步可信 | ¥2,000–5,000/年 | 3–10 个工作日，需硬件 Token/HSM |
| **Azure Trusted Signing** | 公司名 | 由 Microsoft 托管证书，逐步建立声誉 | 约 $9.99/月 + 验证 | 1–5 个工作日，需 Azure 订阅 |
| 自签名证书 | 自定义名称 | 仅在手动信任该证书的机器上有效 | 免费 | 立即 |

### 申请材料（EV/OV）

- 企业营业执照（或个人身份证明，个人证书通常仍会被 SmartScreen 当作未知发布者）
- 法人/申请人身份证明、电话核验
- 域名/邮箱验证（部分 CA 要求）
- 硬件 Token（CA/B Forum 2023 起要求私钥不可导出；EV/OV 均需）
- 国内可找天威诚信（iTrusChina）、DigiCert/Sectigo/GlobalSign 的国内代理；海外可找 SSL.com、Sectigo

### Azure Trusted Signing

- 需要 Azure 订阅 + 通过 Microsoft 的身份验证（企业主体）
- 创建 Trusted Signing Account 与 Certificate Profile
- 客户端通过 Entra ID 认证，签名在 Microsoft 的 HSM 中完成，无需自备 Token

## electron-builder 配置（本仓库 v26.18）

### 1. PFX / 证书文件

```jsonc
"win": {
  "signtoolOptions": {
    "certificateFile": "build/cert.pfx",
    "certificatePassword": "${env.CSC_KEY_PASSWORD}",
    "publisherName": "你的公司全称",
    "timeStampServer": "http://timestamp.digicert.com"
  }
}
```

也可以不写路径，改用环境变量：

```bash
set CSC_LINK=build\cert.pfx
set CSC_KEY_PASSWORD=******
npx electron-builder --win nsis --x64
```

### 2. 硬件 Token / EV 证书

证书在 Windows 证书存储里（Token 插入后可见），用主题名或 SHA1 选择：

```jsonc
"win": {
  "signtoolOptions": {
    "certificateSubjectName": "你的公司全称",
    "certificateSha1": "证书指纹（可选）",
    "publisherName": "你的公司全称",
    "rfc3161TimeStampServer": "http://timestamp.digicert.com"
  }
}
```

### 3. Azure Trusted Signing

```jsonc
"win": {
  "azureSignOptions": {
    "publisherName": "你的公司全称",
    "endpoint": "https://eus.codesigning.azure.net/",
    "codeSigningAccountName": "你的签名账户名",
    "certificateProfileName": "你的证书配置名"
  }
}
```

认证使用 Entra ID 环境变量（`AZURE_TENANT_ID`、`AZURE_CLIENT_ID`、`AZURE_CLIENT_SECRET` 等）。

配置好后重新执行 `npm run dist`，electron-builder 会依次签 **主程序 exe、卸载器、安装包**。可用下面命令验证：

```powershell
Get-AuthenticodeSignature .\release\Yifuyun-Workspace-Setup-0.1.0.exe | Format-List Status,SignerCertificate
```

## CI 接线（`.github/workflows/release.yml`，main 已包含）

发版工作流预留了签名开关，**证书不进仓库**：

1. 把 `.pfx` 转成 base64，存进仓库 Secret `WIN_CSC_PFX_BASE64`：
   `[Convert]::ToBase64String([IO.File]::ReadAllBytes('C:\cert\my.pfx'))`
2. 证书口令存进 Secret `WIN_CSC_KEY_PASSWORD`。
3. 推 `v*` 标签（或手动 `workflow_dispatch`）后，`Prepare signing certificate` 把证书写到 runner 临时目录并导出 `CSC_LINK` / `CSC_KEY_PASSWORD`，`electron-builder` 依次签主程序、卸载器、安装包；`Verify installer` 用 `Get-AuthenticodeSignature` 断言状态为 `Valid`，签名失败直接红掉流水线，坏包不会进 Release。
4. 两个 Secret 都为空时走不签名的老路径，日志打印 `WIN_CSC_PFX_BASE64 not set; building unsigned`，`Signature=NotSigned` 属预期。

硬件 Token 与 Azure Trusted Signing 的 runner 侧条件不同（Token 无法放进 GitHub Secrets；Azure 需要 `AZURE_*` 凭据配合 `azureSignOptions`），对应步骤要自己补，思路同上。

## 常见问题

- **签了还是提示未知发布者**：签名只改「发行者」；OV 新证书需要信誉积累。EV 或 Azure Trusted Signing 通常更快。
- **时间戳必须带**：否则证书过期后旧安装包的签名会失效。
- **自签名只能骗过自己的机器**：把证书装进「受信任的根证书颁发机构」和「受信任的发布者」后，本机会显示你的名称，其他机器仍会警告。
- **GitHub Release 下载同样受 SmartScreen 约束**，不会因为来源是 GitHub 就免检。
