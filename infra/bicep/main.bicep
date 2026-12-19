// NiceCatch AI — Azureインフラ定義
// 対応：基本設計書 1.2節（システム構成図）・8.5節（Azureサービス一覧）
//
// 【未検証】このBicepはAzureサブスクリプションに対してデプロイしたことはない。
// bicep build / bicep lint による構文・型検証のみ実施済み。実際のデプロイ時は
// what-if（az deployment group what-if）で影響範囲を確認してから適用すること。

@description('環境名（dev/staging/prod等）。リソース名のサフィックスに使う')
param environmentName string = 'dev'

@description('リージョン。要件定義書8.6節・基本設計書1.2節のとおり日本国内リージョンを既定とする')
param location string = 'japaneast'

@description('リソース名の共通プレフィックス')
param namePrefix string = 'nicecatch'

@description('Azure SQL 管理者ログイン名')
param sqlAdminLogin string

@description('Azure SQL 管理者パスワード')
@secure()
param sqlAdminPassword string

@description('Azure SQL のAzure AD管理者に設定するプリンシパルの表示名（グループまたはユーザー）。JOB-01のManaged Identity認証（CREATE USER FROM EXTERNAL PROVIDER）の前提として必要。実際のAzure ADテナントの管理者グループ/ユーザーに依存するため、デプロイ時に指定すること')
param sqlAadAdminLogin string

@description('上記sqlAadAdminLoginに対応するAzure ADオブジェクトID')
param sqlAadAdminObjectId string

@description('Entra IDアプリのクライアントID（Graph API用。要件定義書8.1節）')
param graphAppClientId string

@description('Entra IDテナントID')
param tenantId string

@description('Web専用Multi-tenant App RegistrationのクライアントID（signInAudience = AzureADMultipleOrgs、DelegatedのUser.Readのみ。JOB用のgraphAppClientIdとは別アプリであり共有しない）')
param webAppClientId string

var resourceSuffix = '${namePrefix}-${environmentName}'

// ----------------------------------------------------------------------------
// Log Analytics / Application Insights（基本設計書11節：監査・監視）
// ----------------------------------------------------------------------------
resource logAnalytics 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: 'log-${resourceSuffix}'
  location: location
  properties: {
    sku: {
      name: 'PerGB2018'
    }
    retentionInDays: 90 // 要件定義書12節：監査ログ90日以上保持
  }
}

resource appInsights 'Microsoft.Insights/components@2020-02-02' = {
  name: 'appi-${resourceSuffix}'
  location: location
  kind: 'web'
  properties: {
    Application_Type: 'web'
    WorkspaceResourceId: logAnalytics.id
  }
}

// ----------------------------------------------------------------------------
// Key Vault（基本設計書11節：機密情報管理）
// ----------------------------------------------------------------------------
resource keyVault 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: 'kv-${resourceSuffix}'
  location: location
  properties: {
    tenantId: tenantId
    sku: {
      family: 'A'
      name: 'standard'
    }
    enableRbacAuthorization: true
    enableSoftDelete: true
    softDeleteRetentionInDays: 90
  }
}

// ----------------------------------------------------------------------------
// Azure SQL Database（基本設計書6節：T_CANDIDATE等のスキーマ。infra/sql/001_init_schema.sql）
// ----------------------------------------------------------------------------
resource sqlServer 'Microsoft.Sql/servers@2023-08-01-preview' = {
  name: 'sql-${resourceSuffix}'
  location: location
  properties: {
    administratorLogin: sqlAdminLogin
    administratorLoginPassword: sqlAdminPassword
    minimalTlsVersion: '1.2'
  }
}

// Azure AD管理者設定（JOB-01のManaged Identity認証の前提）。
// 既存のSQL認証（administratorLogin/administratorLoginPassword）と共存させ、
// azureADOnlyAuthenticationは有効化しない（既存のSQL認証方式を破壊しないため）。
// この設定だけではFunction AppのManaged Identityはまだデータベースにアクセスできない。
// 別途、このAAD管理者としてデータベースへ接続し、
// CREATE USER FROM EXTERNAL PROVIDER相当のT-SQLを実行する必要がある（Step 5参照）。
resource sqlAadAdmin 'Microsoft.Sql/servers/administrators@2023-08-01-preview' = {
  parent: sqlServer
  name: 'ActiveDirectory'
  properties: {
    administratorType: 'ActiveDirectory'
    login: sqlAadAdminLogin
    sid: sqlAadAdminObjectId
  }
}

resource sqlDatabase 'Microsoft.Sql/servers/databases@2023-08-01-preview' = {
  parent: sqlServer
  name: 'nicecatchdb'
  location: location
  sku: {
    name: 'Basic' // MVP規模。試験導入の負荷を見て見直す（基本設計書12節）
    tier: 'Basic'
  }
  properties: {
    maxSizeBytes: 2147483648 // 2GB。Basicプランの上限
  }
}

// 開発時はローカルからの疎通確認が要るが、本番運用ではAzureサービスのみに絞ること
resource sqlFirewallAllowAzureServices 'Microsoft.Sql/servers/firewallRules@2023-08-01-preview' = {
  parent: sqlServer
  name: 'AllowAzureServices'
  properties: {
    startIpAddress: '0.0.0.0'
    endIpAddress: '0.0.0.0'
  }
}

// ----------------------------------------------------------------------------
// Azure OpenAI Service（基本設計書5節：AI分析。要件定義書8.6節：日本国内リージョン必須）
// ----------------------------------------------------------------------------
resource openAi 'Microsoft.CognitiveServices/accounts@2023-10-01-preview' = {
  name: 'oai-${resourceSuffix}'
  location: location
  kind: 'OpenAI'
  sku: {
    name: 'S0'
  }
  properties: {
    customSubDomainName: 'oai-${resourceSuffix}'
    publicNetworkAccess: 'Enabled' // MVPでは簡略化。本番ではPrivate Endpoint等を検討
  }
}

// ----------------------------------------------------------------------------
// Storage Account（Azure Functionsの実行に必須）
// ----------------------------------------------------------------------------
resource storageAccount 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: replace('st${resourceSuffix}', '-', '')
  location: location
  kind: 'StorageV2'
  sku: {
    name: 'Standard_LRS'
  }
  properties: {
    minimumTlsVersion: 'TLS1_2'
    allowBlobPublicAccess: false
  }
}

// ----------------------------------------------------------------------------
// Azure Functions（基本設計書4節：JOB-00〜08のバッチ処理）
// ----------------------------------------------------------------------------
resource functionsPlan 'Microsoft.Web/serverfarms@2023-12-01' = {
  name: 'plan-func-${resourceSuffix}'
  location: location
  sku: {
    name: 'Y1' // Consumptionプラン。MVP規模のバッチには十分（基本設計書4.4節の処理件数試算）
    tier: 'Dynamic'
  }
}

// ----------------------------------------------------------------------------
// Azure Communication Services / Email（人間判断により確定：
// JOB-04/JOB-06の通知方式。要件定義書FR-606・FR-703の要件本文には通知媒体の
// 指定がないことを確認済み。技術的成立性・要件適合性を検討した結果、
// ACS Emailを採用。送信元ドメインはAzure Managed Domainを
// 採用。
//
// 【重要な既知の制約】Managed Domain作成時にAzureが動的に
// 生成する実際のドメイン名（fromSenderDomainプロパティ）は、Bicep側から
// 安全に取得する方法が現時点で確認できていない（Microsoft公式リポジトリ
// Azure/bicep-types-az Issue #1804、未解決）。そのため、ACS_EMAIL_SENDER
// 環境変数の完全な値は、今回のBicepでは組み立てていない。Azure実機デプロイ後、
// 実際のドメイン名をAzure Portal等で確認し、別途App Settingsとして設定する
// 必要がある（残存課題）。
// ----------------------------------------------------------------------------
resource emailService 'Microsoft.Communication/emailServices@2023-03-31' = {
  name: 'email-${resourceSuffix}'
  location: 'global' // ACS Email関連リソースはglobalリージョン固定（Microsoft公式仕様）
  properties: {
    dataLocation: 'Asia Pacific' // 要件定義書8.6節の日本国内リージョン方針に最も近いデータ所在地
  }
}

resource emailDomain 'Microsoft.Communication/emailServices/domains@2023-03-31' = {
  parent: emailService
  name: 'AzureManagedDomain'
  location: 'global'
  properties: {
    domainManagement: 'AzureManaged'
    userEngagementTracking: 'Disabled'
  }
}

resource emailSenderUsername 'Microsoft.Communication/emailServices/domains/senderUsernames@2023-03-31' = {
  parent: emailDomain
  name: 'noreply'
  properties: {
    username: 'noreply'
    displayName: 'NiceCatch AI'
  }
}

resource communicationService 'Microsoft.Communication/communicationServices@2023-03-31' = {
  name: 'comm-${resourceSuffix}'
  location: 'global'
  properties: {
    dataLocation: 'Asia Pacific'
    linkedDomains: [
      emailDomain.id
    ]
  }
}

// Function AppのSystem Assigned Managed Identityへ、ACS Email送信に必要な
// 最小権限ロールを付与する（人間判断により確定。Contributorは使用しない）。
// ScopeはcommunicationServiceリソースに限定する。
resource functionAppAcsRoleAssignment 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(communicationService.id, functionApp.id, 'Communication and Email Service Owner')
  scope: communicationService
  properties: {
    // Microsoft公式一次情報で確認済みの値：09976791-48a7-449e-bb21-39d1a415f350
    // （"Communication and Email Service Owner"、組み込みロール）
    roleDefinitionId: subscriptionResourceId(
      'Microsoft.Authorization/roleDefinitions',
      '09976791-48a7-449e-bb21-39d1a415f350'
    )
    principalId: functionApp.identity.principalId
    principalType: 'ServicePrincipal'
  }
}

resource functionApp 'Microsoft.Web/sites@2023-12-01' = {
  name: 'func-${resourceSuffix}'
  location: location
  kind: 'functionapp'
  properties: {
    serverFarmId: functionsPlan.id
    httpsOnly: true
    siteConfig: {
      minTlsVersion: '1.2'
      appSettings: [
        {
          name: 'AzureWebJobsStorage'
          value: 'DefaultEndpointsProtocol=https;AccountName=${storageAccount.name};EndpointSuffix=${environment().suffixes.storage};AccountKey=${storageAccount.listKeys().keys[0].value}'
        }
        {
          name: 'FUNCTIONS_EXTENSION_VERSION'
          value: '~4'
        }
        {
          name: 'FUNCTIONS_WORKER_RUNTIME'
          value: 'node'
        }
        {
          // 人間判断により確定：Windows Function Appは
          // WEBSITE_NODE_DEFAULT_VERSION未設定時、古いデフォルトNode.jsバージョンに
          // フォールバックする（実機ログで"SyntaxError: Use of const in strict mode."を
          // 確認済み、これはconstをサポートしない古いNode.jsで発生する既知のエラー）。
          // Web App側と同じNode.js 24系に明示的に固定する（2026-12：依存パッケージが
          // Node.js 22以上を要求するため20系から変更）。
          name: 'WEBSITE_NODE_DEFAULT_VERSION'
          value: '~24'
        }
        {
          name: 'APPLICATIONINSIGHTS_CONNECTION_STRING'
          value: appInsights.properties.ConnectionString
        }
        {
          // 人間判断・比較検討により確定（方式A採用）：
          // Timer Triggerのcron式（基本設計書4.1節の起動時刻、JST）を、UTC変換なしで
          // そのまま解釈させるための設定。既定（未設定）ではUTCで評価される
          // （Microsoft公式ドキュメントで確認済み）。
          // 【値の確認状況】"Tokyo Standard Time"はWindowsの標準タイムゾーンID
          // （tzutil /Lで確認できる値）として複数の技術文書で確認できるが、
          // この開発環境からは func-nicecatch-dev 実機での tzutil /L 実行による
          // 最終確認ができていない。本番反映前に、実機での値確認を推奨する
          //。
          // func-nicecatch-dev は Windows Function App（reserved未指定）のため、
          // Linux Consumptionプランでの非対応制約には該当しない（確認済み）。
          name: 'WEBSITE_TIME_ZONE'
          value: 'Tokyo Standard Time'
        }
        {
          name: 'AZURE_TENANT_ID'
          value: tenantId
        }
        {
          name: 'AZURE_CLIENT_ID'
          value: graphAppClientId
        }
        {
          name: 'KEY_VAULT_URI'
          value: keyVault.properties.vaultUri
        }
        {
          name: 'SQL_CONNECTION_STRING'
          // 実際のシークレット（クライアントシークレット等）はKey Vault参照に置き換えること。
          // ここでは接続先ホスト名のみ組み立てる。パスワードはappsettingsに平文で置かない。
          value: 'Server=tcp:${sqlServer.properties.fullyQualifiedDomainName},1433;Database=${sqlDatabase.name};'
        }
        {
          // 人間判断により確定（Q1=A）：azureSqlConnection.ts（Managed Identity
          // 認証によるAzure SQL接続）が必要とする環境変数。既存のSQL_CONNECTION_STRINGとは
          // 別系統で、Server/Databaseを個別に持つ設計。既存リソースの実値から組み立てており、
          // ハードコードではない。
          name: 'AZURE_SQL_SERVER'
          value: sqlServer.properties.fullyQualifiedDomainName
        }
        {
          name: 'AZURE_SQL_DATABASE'
          value: sqlDatabase.name
        }
        {
          // 人間判断により確定（Q2=A）：emailService.ts（ACS Email送信）が
          // 必要とする環境変数。communicationServicesリソースの実際のエンドポイントから
          // 組み立てる。
          name: 'ACS_ENDPOINT'
          value: 'https://${communicationService.properties.hostName}'
        }
        {
          // emailService.ts（loadEmailServiceConfigFromEnv）が必要とする送信元
          // アドレス。Managed Domainの実ドメイン名はBicepから取得できない（上記ACS節の
          // 【重要な既知の制約】参照）ため、Azure Portalで確認した値を直接記述する。
          name: 'ACS_EMAIL_SENDER'
          value: 'DoNotReply@00000000-0000-0000-0000-000000000000.azurecomm.net'
        }
        {
          // 人間判断により確定：JOB-01実機検証用HTTP Triggerが必要とする
          // Graph API認証情報。要件定義書8.1節・8.4節の通りClient Secret方式で、
          // webAppと同一のEntra IDアプリ（graphAppClientId）のシークレットを再利用する
          // （調査で、webApp/functionApp双方が同じgraphAppClientIdをAZURE_CLIENT_ID
          // として使っていることを確認済み。新しいアプリ登録・新しいシークレット発行は
          // 行わない）。値は既存のentra-web-client-secret（Key Vault、Web App用に
          // 既に登録済み）をそのまま参照する。
          name: 'AZURE_CLIENT_SECRET'
          value: '@Microsoft.KeyVault(SecretUri=${keyVault.properties.vaultUri}secrets/entra-web-client-secret/)'
        }
      ]
    }
  }
  identity: {
    type: 'SystemAssigned' // Key Vaultへのアクセスはマネージドアイデンティティ経由とする（基本設計書11節）
  }
}

// ----------------------------------------------------------------------------
// App Service（基本設計書7節：Web UI。Next.js）
// ----------------------------------------------------------------------------
resource webPlan 'Microsoft.Web/serverfarms@2023-12-01' = {
  name: 'plan-web-${resourceSuffix}'
  location: location
  kind: 'linux'
  sku: {
    name: 'B1' // MVP規模の想定同時接続20ユーザー（基本設計書12節）に対して過大でない構成
    tier: 'Basic'
  }
  properties: {
    reserved: true // Linux App Service Planに必須
  }
}

resource webApp 'Microsoft.Web/sites@2023-12-01' = {
  name: 'web-${resourceSuffix}'
  location: location
  kind: 'app,linux'
  properties: {
    serverFarmId: webPlan.id
    httpsOnly: true
    siteConfig: {
      minTlsVersion: '1.2'
      linuxFxVersion: 'NODE|24-lts' // Windows向けnodeVersionから変更（人間判断により確定）。2026-12：20-ltsから24-ltsへ
      appSettings: [
        {
          name: 'APPLICATIONINSIGHTS_CONNECTION_STRING'
          value: appInsights.properties.ConnectionString
        }
        {
          // Web認証はWeb専用のMulti-tenant App Registrationを使う。
          // 以前はJOB側と同じ無印のAZURE_TENANT_ID・AZURE_CLIENT_IDを共有していたが、
          // lib/auth.tsが *_WEB のみを参照する実装に変わったため、無印2件はここから削除した
          // （実機のApp Settingsからも削除。参照ゼロを実測確認済み）。
          // テナントIDは環境変数化しない：lib/auth.tsが "organizations" を定数で持ち、
          // 任意の組織テナントのユーザーがログインできる構成とするため。
          name: 'AZURE_CLIENT_ID_WEB'
          value: webAppClientId
        }
        {
          name: 'BETTER_AUTH_URL'
          // 確認済みの通り、webApp自身のURLを命名規則から組み立てる
          // （webAppリソースの定義完了前でも参照可能な、resourceSuffix変数からの構成）。
          value: 'https://web-${resourceSuffix}.azurewebsites.net'
        }
        {
          name: 'KEY_VAULT_URI'
          // Functions側（functionApp）と同じパターン。Key Vault自体の中身（実際のシークレット値）
          // には一切触れない。URIのみを渡す。
          value: keyVault.properties.vaultUri
        }
        {
          name: 'BETTER_AUTH_SECRET'
          // 確認済みのKey Vault Reference構文（Secret実値はここに一切含まれない。
          // App Serviceプラットフォームが、Managed Identity＋既存のKey Vault Secrets User
          // ロールを使って実行時に解決する）。
          // バージョン省略時は末尾の「/」が必須。
          // 実際のシークレット値は、人間の作業でKey Vaultへ"better-auth-secret"として
          // 別途登録する必要がある（このBicep変更はその登録を行わない）。
          value: '@Microsoft.KeyVault(SecretUri=${keyVault.properties.vaultUri}secrets/better-auth-secret/)'
        }
        {
          // Web専用App RegistrationのClient Secretを参照する。
          // 参照先はentra-web-client-secret-web（Web専用。新規登録済み）。
          // 既存のentra-web-client-secretはJOB-00(A)/JOB-01(A)と共有しているSecretであり、
          // Web側からは参照しない（ローテーション・上書きも行わない）。
          name: 'AZURE_CLIENT_SECRET_WEB'
          value: '@Microsoft.KeyVault(SecretUri=${keyVault.properties.vaultUri}secrets/entra-web-client-secret-web/)'
        }
        {
          // 人間判断により確定：Better AuthのMSSQL dialect
          // （lib/betterAuthMssql.ts）が必要とする環境変数。functions側の
          // AZURE_SQL_SERVER/AZURE_SQL_DATABASEと同じ組み立て方（既存リソースの
          // 実値、ハードコードではない）。
          name: 'AZURE_SQL_SERVER'
          value: sqlServer.properties.fullyQualifiedDomainName
        }
        {
          name: 'AZURE_SQL_DATABASE'
          value: sqlDatabase.name
        }
        {
          // 当初はOryxビルドを有効化（'true'）していたが、'false'へ変更した
          // （人間判断により確定）。理由：npm workspacesモノレポをサーバー側でビルドさせる
          // 方式は、node_modulesの展開に必要なoryx-manifest.tomlが生成されない条件が存在し、
          // 起動時に「sh: 1: next: not found」（exit 127）で本番が停止する障害が実機で発生した。
          // 現行の配置方式は「自己完結ZIP」：ローカルでproduction buildを行い、
          // node_modulesと.nextを同梱したZIPをデプロイする。サーバー側ビルドは行わない。
          // この値を'true'に戻すと当該障害が再発するため、変更しないこと。
          name: 'SCM_DO_BUILD_DURING_DEPLOYMENT'
          value: 'false'
        }
      ]
    }
  }
  identity: {
    type: 'SystemAssigned'
  }
}

// webAppのManaged IdentityにKey Vaultの読み取り専用アクセス権を付与する。
// 「Key Vault Secrets User」（読み取り専用。書き込み・削除は不可）のロール定義IDは
// Microsoft公式ドキュメント（learn.microsoft.com/azure/role-based-access-control/
// built-in-roles/security）で確認済みの値：4633458b-17de-408a-b874-0445c86b69e6。
// 実際のシークレット値の生成・登録は行わない（このリソースはアクセス権の付与のみ）。
resource webAppKeyVaultRoleAssignment 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(keyVault.id, webApp.id, 'Key Vault Secrets User')
  scope: keyVault
  properties: {
    roleDefinitionId: subscriptionResourceId(
      'Microsoft.Authorization/roleDefinitions',
      '4633458b-17de-408a-b874-0445c86b69e6'
    )
    principalId: webApp.identity.principalId
    principalType: 'ServicePrincipal'
  }
}

resource functionAppKeyVaultRoleAssignment 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  // Function Appが新設のAZURE_CLIENT_SECRET（Key Vault Reference）を
  // 解決するために必要。webAppKeyVaultRoleAssignmentと同一ロール・同一パターン。
  name: guid(keyVault.id, functionApp.id, 'Key Vault Secrets User')
  scope: keyVault
  properties: {
    roleDefinitionId: subscriptionResourceId(
      'Microsoft.Authorization/roleDefinitions',
      '4633458b-17de-408a-b874-0445c86b69e6'
    )
    principalId: functionApp.identity.principalId
    principalType: 'ServicePrincipal'
  }
}

// ----------------------------------------------------------------------------
// 出力
// ----------------------------------------------------------------------------
output functionAppName string = functionApp.name
output webAppName string = webApp.name
output webAppUrl string = 'https://${webApp.properties.defaultHostName}'
output sqlServerFqdn string = sqlServer.properties.fullyQualifiedDomainName
output openAiEndpoint string = openAi.properties.endpoint
output keyVaultUri string = keyVault.properties.vaultUri
