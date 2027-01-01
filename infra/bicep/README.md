# infra/bicep/

`main.bicep` はAzureリソースの定義。Log Analytics、Application Insights、Key Vault、Azure SQL、Azure OpenAI、Storage、Communication Services（Email）、Functions、App Service（Web）、ロール割り当てを含む。

## 確認状況

| 項目 | 状況 |
| --- | --- |
| `bicep build`・`bicep lint` | 2027-01-01、Bicep CLI 0.50.24で、どちらも終了コード0。生成されたテンプレートは20リソース |
| 一からのデプロイ | このリポジトリでは確認していない |

## このままでは足りない設定

- Function Appの `AI_PROVIDER`・`ANTHROPIC_API_KEY`
- Function Appの `AZURE_TENANT_ID_*`・`AZURE_CLIENT_ID_*`・`AZURE_CLIENT_SECRET_*`（`_JOB00B`・`_JOB01`・`_JOB01B`）
- `ACS_EMAIL_SENDER` はサンプル値（GUIDがすべて0）。実際の送信元に置き換える
- Azure OpenAIのモデルのデプロイ（現在の本番の経路では使わない）
- DBの権限（`infra/sql/README.md`）

Key Vaultに登録するシークレットは、テンプレート内の参照を確認して別途用意する。

## デプロイ前の確認

必須パラメータは `main.bicep` の `param` を確認する。適用の前に `what-if` で変更内容を確かめる。

```bash
az deployment group what-if \
  --resource-group <リソースグループ名> \
  --template-file main.bicep \
  --parameters <パラメータファイル>
```
