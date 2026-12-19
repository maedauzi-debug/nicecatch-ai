# infra/bicep/

Azureリソース定義（基本設計書 1.2節・8.5節のAzure構成に対応）。

## 現状

`main.bicep`に、以下12リソースを定義済み：Log Analytics Workspace、Application Insights、
Key Vault、Azure SQL Server／Database／ファイアウォールルール、Azure OpenAI Service、
Storage Account（Functions用）、Functions用App Service Plan／Function App、
Web用App Service Plan／App Service。

## 検証済み・未検証の区別（重要）

- **検証済み**：`bicep build`・`bicep lint`による構文・型チェック（Bicep CLI 0.46.1、
  エラー・警告ともに0件）。生成されたARMテンプレートのリソース数・種類も期待通りであることを確認。
- **未検証**：実際のAzureサブスクリプションへのデプロイは一度も行っていない。
  クォータ制限、リージョンでのSKU提供状況（特にAzure OpenAI ServiceはJapan Eastでの
  モデル提供状況が変わることがある）、実際の権限設定などは、デプロイして初めて分かる。

## 既知の未対応事項（本番投入前に対応が必要）

- **シークレット管理が不完全**：`SQL_CONNECTION_STRING`のappSettingsに接続文字列の枠組みは
  用意したが、パスワード自体は含めていない。Key Vault参照（`@Microsoft.KeyVault(...)`構文）に
  置き換え、Function App・App ServiceのマネージドID（`identity.type: SystemAssigned`は設定済み）に
  Key Vaultへのアクセス権限を別途付与する必要がある。
- **Key VaultのRBAC権限割り当てが未定義**：`enableRbacAuthorization: true`にしているが、
  実際にFunction App／App Serviceのマネージド IDに「Key Vault Secrets User」ロール等を
  割り当てるroleAssignmentリソースを追加していない。
- **SQLファイアウォール**が`0.0.0.0`（Azureサービスからのアクセスを許可）のみ。
  開発中のローカル接続を許可する場合は、開発者のグローバルIPを別途追加すること。
  本番運用では、Private Endpoint経由の接続に切り替えることを検討する。
- **Azure OpenAIのモデルデプロイ（gpt-4o等）が未定義**：アカウント（Cognitive Servicesリソース）は
  作るが、実際に使うモデルの`Microsoft.CognitiveServices/accounts/deployments`リソースを追加していない。

## デプロイ方法（実施前に必ずwhat-ifで確認すること）

```bash
az deployment group what-if \
  --resource-group <リソースグループ名> \
  --template-file main.bicep \
  --parameters sqlAdminLogin=<ログイン名> sqlAdminPassword=<パスワード> \
               graphAppClientId=<Entra IDアプリのクライアントID> tenantId=<テナントID>
```

`what-if`の出力で意図しない変更がないことを確認してから、`az deployment group create`で適用する。
