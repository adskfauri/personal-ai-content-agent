targetScope = 'resourceGroup'

@description('Short lowercase prefix. Storage account naming rules apply.')
@minLength(3)
@maxLength(12)
param namePrefix string = 'socialai'

@description('Azure region for the low-cost serverless resources.')
param location string = resourceGroup().location

@description('Immutable container image reference, preferably a SHA tag.')
param image string

param registryServer string = 'ghcr.io'
param registryUsername string = 'adskfauri'

@secure()
param registryPassword string

@secure()
param adminKey string

@secure()
param collectorKey string

@secure()
param openAiApiKey string = ''

param openAiModel string = ''

@secure()
param threadsAccessToken string = ''

@secure()
param pushPublicKey string = ''

@secure()
param pushPrivateKey string = ''

param pushSubject string = ''

@secure()
param telegramBotToken string = ''

param telegramChatId string = ''

@allowed([
  'DRY_RUN'
  'LIVE'
])
param publishMode string = 'DRY_RUN'

var suffix = uniqueString(resourceGroup().id)
var storageName = take(toLower(replace('${namePrefix}${suffix}', '-', '')), 24)
var environmentName = '${namePrefix}-env'
var commonSecrets = concat([
  {
    name: 'registry-password'
    value: registryPassword
  }
  {
    name: 'admin-key'
    value: adminKey
  }
  {
    name: 'collector-key'
    value: collectorKey
  }
], empty(openAiApiKey) ? [] : [
  {
    name: 'openai-key'
    value: openAiApiKey
  }
], empty(threadsAccessToken) ? [] : [
  {
    name: 'threads-token'
    value: threadsAccessToken
  }
], empty(pushPrivateKey) ? [] : [
  {
    name: 'push-private-key'
    value: pushPrivateKey
  }
], empty(telegramBotToken) ? [] : [
  {
    name: 'telegram-token'
    value: telegramBotToken
  }
])
var commonEnv = concat([
  {
    name: 'DOTNET_ENVIRONMENT'
    value: 'Production'
  }
  {
    name: 'Storage__Mode'
    value: 'Azure'
  }
  {
    name: 'Storage__AccountName'
    value: storage.name
  }
  {
    name: 'Storage__TableEndpoint'
    value: storage.properties.primaryEndpoints.table
  }
  {
    name: 'Storage__BlobEndpoint'
    value: storage.properties.primaryEndpoints.blob
  }
  {
    name: 'Security__RequireApiKey'
    value: 'true'
  }
  {
    name: 'Security__AdminKey'
    secretRef: 'admin-key'
  }
  {
    name: 'Security__CollectorKey'
    secretRef: 'collector-key'
  }
  {
    name: 'ContentAgent__PublishMode'
    value: publishMode
  }
  {
    name: 'OpenAI__Model'
    value: openAiModel
  }
  {
    name: 'Threads__Enabled'
    value: empty(threadsAccessToken) ? 'false' : 'true'
  }
  {
    name: 'Push__Subject'
    value: pushSubject
  }
  {
    name: 'Push__PublicKey'
    value: pushPublicKey
  }
  {
    name: 'Telegram__Enabled'
    value: empty(telegramBotToken) ? 'false' : 'true'
  }
  {
    name: 'Telegram__ChatId'
    value: telegramChatId
  }
], empty(openAiApiKey) ? [] : [
  {
    name: 'OpenAI__ApiKey'
    secretRef: 'openai-key'
  }
], empty(threadsAccessToken) ? [] : [
  {
    name: 'Threads__AccessToken'
    secretRef: 'threads-token'
  }
], empty(pushPrivateKey) ? [] : [
  {
    name: 'Push__PrivateKey'
    secretRef: 'push-private-key'
  }
], empty(telegramBotToken) ? [] : [
  {
    name: 'Telegram__BotToken'
    secretRef: 'telegram-token'
  }
])
var registry = [
  {
    server: registryServer
    username: registryUsername
    passwordSecretRef: 'registry-password'
  }
]
var tableDataContributorRole = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '0a9a7e1f-b9d0-4cc4-a60d-0319b160aaa3')
var blobDataContributorRole = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', 'ba92f5b4-2d11-453d-a403-e96b0029c9fe')

resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  #disable-next-line BCP334 // namePrefix is minLength(3); analyzer cannot infer it through replace/take.
  name: storageName
  location: location
  sku: {
    name: 'Standard_LRS'
  }
  kind: 'StorageV2'
  properties: {
    allowBlobPublicAccess: false
    allowSharedKeyAccess: false
    minimumTlsVersion: 'TLS1_2'
    supportsHttpsTrafficOnly: true
  }
}

resource environment 'Microsoft.App/managedEnvironments@2024-03-01' = {
  name: environmentName
  location: location
  properties: {
    appLogsConfiguration: {
      destination: 'none'
    }
  }
}

resource api 'Microsoft.App/containerApps@2024-03-01' = {
  name: '${namePrefix}-api'
  location: location
  identity: {
    type: 'SystemAssigned'
  }
  properties: {
    managedEnvironmentId: environment.id
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: {
        external: true
        targetPort: 8080
        transport: 'auto'
        allowInsecure: false
      }
      registries: registry
      secrets: commonSecrets
    }
    template: {
      containers: [
        {
          name: 'api'
          image: image
          env: concat(commonEnv, [
            {
              name: 'ASPNETCORE_URLS'
              value: 'http://+:8080'
            }
          ])
          resources: {
            cpu: json('0.25')
            memory: '0.5Gi'
          }
          probes: [
            {
              type: 'Liveness'
              httpGet: {
                path: '/health'
                port: 8080
              }
              initialDelaySeconds: 15
              periodSeconds: 30
            }
          ]
        }
      ]
      scale: {
        minReplicas: 0
        maxReplicas: 1
        rules: [
          {
            name: 'http'
            http: {
              metadata: {
                concurrentRequests: '20'
              }
            }
          }
        ]
      }
    }
  }
}

resource curateJob 'Microsoft.App/jobs@2024-03-01' = {
  name: '${namePrefix}-curate'
  location: location
  identity: {
    type: 'SystemAssigned'
  }
  properties: {
    environmentId: environment.id
    configuration: {
      triggerType: 'Schedule'
      replicaTimeout: 1800
      replicaRetryLimit: 2
      scheduleTriggerConfig: {
        cronExpression: '30 8 * * *'
        parallelism: 1
        replicaCompletionCount: 1
      }
      registries: registry
      secrets: commonSecrets
    }
    template: {
      containers: [
        {
          name: 'curate'
          image: image
          args: [
            '--job'
            'curate'
          ]
          env: commonEnv
          resources: {
            cpu: json('0.25')
            memory: '0.5Gi'
          }
        }
      ]
    }
  }
}

resource publishJob 'Microsoft.App/jobs@2024-03-01' = {
  name: '${namePrefix}-publish'
  location: location
  identity: {
    type: 'SystemAssigned'
  }
  properties: {
    environmentId: environment.id
    configuration: {
      triggerType: 'Schedule'
      replicaTimeout: 900
      replicaRetryLimit: 2
      scheduleTriggerConfig: {
        cronExpression: '0 9-12 * * *'
        parallelism: 1
        replicaCompletionCount: 1
      }
      registries: registry
      secrets: commonSecrets
    }
    template: {
      containers: [
        {
          name: 'publish'
          image: image
          args: [
            '--job'
            'publish'
          ]
          env: commonEnv
          resources: {
            cpu: json('0.25')
            memory: '0.5Gi'
          }
        }
      ]
    }
  }
}

resource apiTableRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(storage.id, api.id, tableDataContributorRole)
  scope: storage
  properties: {
    roleDefinitionId: tableDataContributorRole
    principalId: api.identity.principalId
    principalType: 'ServicePrincipal'
  }
}

resource apiBlobRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(storage.id, api.id, blobDataContributorRole)
  scope: storage
  properties: {
    roleDefinitionId: blobDataContributorRole
    principalId: api.identity.principalId
    principalType: 'ServicePrincipal'
  }
}

resource curateTableRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(storage.id, curateJob.id, tableDataContributorRole)
  scope: storage
  properties: {
    roleDefinitionId: tableDataContributorRole
    principalId: curateJob.identity.principalId
    principalType: 'ServicePrincipal'
  }
}

resource publishTableRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(storage.id, publishJob.id, tableDataContributorRole)
  scope: storage
  properties: {
    roleDefinitionId: tableDataContributorRole
    principalId: publishJob.identity.principalId
    principalType: 'ServicePrincipal'
  }
}

output appUrl string = 'https://${api.properties.configuration.ingress.fqdn}'
output storageAccountName string = storage.name
output curateScheduleUtc string = '30 8 * * *'
output publishScheduleUtc string = '0 9-12 * * *'
