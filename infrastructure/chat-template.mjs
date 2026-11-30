const ref = (name) => ({ Ref: name });
const sub = (value) => ({ 'Fn::Sub': value });
const att = (name, field) => ({ 'Fn::GetAtt': [name, field] });
const iff = (condition, yes, no = ref('AWS::NoValue')) => ({ 'Fn::If': [condition, yes, no] });
const resource = (Type, Properties, extra = {}) => ({ Type, Properties, ...extra });
const integrationUri = (fn) => sub(`arn:\${AWS::Partition}:apigateway:\${AWS::Region}:lambda:path/2015-03-31/functions/\${${fn}.Arn}/invocations`);
const invokePermission = (fn) => resource('AWS::Lambda::Permission', {
  Action: 'lambda:InvokeFunction', FunctionName: ref(fn), Principal: 'apigateway.amazonaws.com',
  SourceArn: sub('arn:${AWS::Partition}:execute-api:${AWS::Region}:${AWS::AccountId}:${WebSocketApi}/*'),
});
const assumeRole = { Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: { Service: 'lambda.amazonaws.com' }, Action: 'sts:AssumeRole' }] };
const logsPolicy = { Effect: 'Allow', Action: ['logs:CreateLogGroup', 'logs:CreateLogStream', 'logs:PutLogEvents'], Resource: sub('arn:${AWS::Partition}:logs:${AWS::Region}:${AWS::AccountId}:log-group:/aws/lambda/*') };
const customFrontend = sub('https://${FrontendDomain}/');
const cloudfrontUrl = sub('https://${FrontendDistribution.DomainName}/');
export const template = {
  AWSTemplateFormatVersion: '2010-09-09',
  Description: 'Orbita: Cognito + authenticated WebSocket + Lambda + Gemini + private S3/CloudFront frontend',
  Parameters: {
    CodeBucket: { Type: 'String' }, CodeKey: { Type: 'String' },
    FrontendDomain: { Type: 'String', Default: '' }, ApiDomain: { Type: 'String', Default: '' },
    FrontendCertificateArn: { Type: 'String', Default: '' }, ApiCertificateArn: { Type: 'String', Default: '' },
    GeminiModel: { Type: 'String', Default: 'gemini-3.8-flash', AllowedPattern: '[a-zA-Z0-9._-]+' },
  },
  Conditions: {
    HasFrontendDomain: { 'Fn::Not': [{ 'Fn::Equals': [ref('FrontendDomain'), ''] }] },
    HasApiDomain: { 'Fn::Not': [{ 'Fn::Equals': [ref('ApiDomain'), ''] }] },
  },
  Resources: {
    FrontendBucket: resource('AWS::S3::Bucket', {
      PublicAccessBlockConfiguration: { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true },
      BucketEncryption: { ServerSideEncryptionConfiguration: [{ ServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } }] },
    }, { DeletionPolicy: 'Retain', UpdateReplacePolicy: 'Retain' }),
    OriginAccess: resource('AWS::CloudFront::OriginAccessControl', { OriginAccessControlConfig: {
      Name: sub('${AWS::StackName}-s3-access'), OriginAccessControlOriginType: 's3', SigningBehavior: 'always', SigningProtocol: 'sigv4',
    } }),
    ResponseHeaders: resource('AWS::CloudFront::ResponseHeadersPolicy', { ResponseHeadersPolicyConfig: {
      Name: sub('${AWS::StackName}-${AWS::Region}-headers'),
      SecurityHeadersConfig: {
        ContentTypeOptions: { Override: true }, FrameOptions: { FrameOption: 'DENY', Override: true },
        ReferrerPolicy: { ReferrerPolicy: 'no-referrer', Override: true },
        StrictTransportSecurity: { AccessControlMaxAgeSec: 31536000, Override: true },
        ContentSecurityPolicy: { Override: true, ContentSecurityPolicy: "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self' https://*.amazoncognito.com wss:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'" },
      },
    } }),
    FrontendDistribution: resource('AWS::CloudFront::Distribution', { DistributionConfig: {
      Enabled: true, DefaultRootObject: 'index.html', HttpVersion: 'http2', PriceClass: 'PriceClass_100',
      Origins: [{ Id: 'PrivateS3', DomainName: att('FrontendBucket', 'RegionalDomainName'), OriginAccessControlId: ref('OriginAccess'), S3OriginConfig: { OriginAccessIdentity: '' } }],
      DefaultCacheBehavior: { TargetOriginId: 'PrivateS3', ViewerProtocolPolicy: 'redirect-to-https', Compress: true, AllowedMethods: ['GET', 'HEAD', 'OPTIONS'], CachedMethods: ['GET', 'HEAD'], CachePolicyId: '658327ea-f89d-4fab-a63d-7e88639e58f6', ResponseHeadersPolicyId: ref('ResponseHeaders') },
      Aliases: iff('HasFrontendDomain', [ref('FrontendDomain')], []),
      ViewerCertificate: iff('HasFrontendDomain', { AcmCertificateArn: ref('FrontendCertificateArn'), SslSupportMethod: 'sni-only', MinimumProtocolVersion: 'TLSv1.2_2021' }, { CloudFrontDefaultCertificate: true }),
    } }),
    FrontendBucketPolicy: resource('AWS::S3::BucketPolicy', {
      Bucket: ref('FrontendBucket'), PolicyDocument: { Version: '2012-10-17', Statement: [
        { Sid: 'CloudFrontOnly', Effect: 'Allow', Principal: { Service: 'cloudfront.amazonaws.com' }, Action: 's3:GetObject', Resource: sub('${FrontendBucket.Arn}/*'), Condition: { StringEquals: { 'AWS:SourceArn': sub('arn:${AWS::Partition}:cloudfront::${AWS::AccountId}:distribution/${FrontendDistribution}') } } },
        { Sid: 'HttpsOnly', Effect: 'Deny', Principal: '*', Action: 's3:*', Resource: [att('FrontendBucket', 'Arn'), sub('${FrontendBucket.Arn}/*')], Condition: { Bool: { 'aws:SecureTransport': false } } },
      ] },
    }),
    UserPool: resource('AWS::Cognito::UserPool', {
      UserPoolName: sub('${AWS::StackName}-users'), UsernameAttributes: ['email'], AutoVerifiedAttributes: ['email'],
      UsernameConfiguration: { CaseSensitive: false },
      Policies: { PasswordPolicy: { MinimumLength: 10, RequireLowercase: true, RequireUppercase: true, RequireNumbers: true, RequireSymbols: false } },
      AccountRecoverySetting: { RecoveryMechanisms: [{ Name: 'verified_email', Priority: 1 }] },
      UserAttributeUpdateSettings: { AttributesRequireVerificationBeforeUpdate: ['email'] },
      Schema: [{ Name: 'email', Required: true, Mutable: true }],
    }),
    UserPoolClient: resource('AWS::Cognito::UserPoolClient', {
      UserPoolId: ref('UserPool'), ClientName: 'orbita-browser', GenerateSecret: false,
      AllowedOAuthFlowsUserPoolClient: true, AllowedOAuthFlows: ['code'], AllowedOAuthScopes: ['openid', 'email', 'profile'], SupportedIdentityProviders: ['COGNITO'],
      CallbackURLs: [cloudfrontUrl, 'http://localhost:5173/', iff('HasFrontendDomain', customFrontend)],
      LogoutURLs: [cloudfrontUrl, 'http://localhost:5173/', iff('HasFrontendDomain', customFrontend)],
      PreventUserExistenceErrors: 'ENABLED', EnableTokenRevocation: true,
      AccessTokenValidity: 60, IdTokenValidity: 60, RefreshTokenValidity: 1,
      TokenValidityUnits: { AccessToken: 'minutes', IdToken: 'minutes', RefreshToken: 'days' },
    }),
    UserPoolDomain: resource('AWS::Cognito::UserPoolDomain', { UserPoolId: ref('UserPool'), Domain: sub('${AWS::StackName}-${AWS::AccountId}-${AWS::Region}') }),
    Connections: resource('AWS::DynamoDB::Table', {
      BillingMode: 'PAY_PER_REQUEST', AttributeDefinitions: [{ AttributeName: 'connectionId', AttributeType: 'S' }],
      KeySchema: [{ AttributeName: 'connectionId', KeyType: 'HASH' }], TimeToLiveSpecification: { AttributeName: 'expiresAt', Enabled: true },
    }),
    GeminiSecret: resource('AWS::SecretsManager::Secret', { Description: 'Gemini API key (JSON apiKey). Set with npm run secret.', SecretString: '{"apiKey":""}' }, { DeletionPolicy: 'Retain', UpdateReplacePolicy: 'Retain' }),
    WebSocketApi: resource('AWS::ApiGatewayV2::Api', { Name: sub('${AWS::StackName}-websocket'), ProtocolType: 'WEBSOCKET', RouteSelectionExpression: '$request.body.action' }),
    AuthorizerRole: resource('AWS::IAM::Role', { AssumeRolePolicyDocument: assumeRole, Policies: [{ PolicyName: 'logs-only', PolicyDocument: { Version: '2012-10-17', Statement: [logsPolicy] } }] }),
    HandlerRole: resource('AWS::IAM::Role', { AssumeRolePolicyDocument: assumeRole, Policies: [{ PolicyName: 'chat-runtime', PolicyDocument: { Version: '2012-10-17', Statement: [
      logsPolicy,
      { Effect: 'Allow', Action: ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:DeleteItem', 'dynamodb:UpdateItem'], Resource: att('Connections', 'Arn') },
      { Effect: 'Allow', Action: 'secretsmanager:GetSecretValue', Resource: ref('GeminiSecret') },
      { Effect: 'Allow', Action: 'execute-api:ManageConnections', Resource: [sub('arn:${AWS::Partition}:execute-api:${AWS::Region}:${AWS::AccountId}:${WebSocketApi}/prod/POST/@connections/*'), sub('arn:${AWS::Partition}:execute-api:${AWS::Region}:${AWS::AccountId}:${WebSocketApi}/prod/DELETE/@connections/*')] },
    ] } }] }),
    AuthorizerFunction: resource('AWS::Lambda::Function', {
      Runtime: 'nodejs22.x', Handler: 'authorizer.handler', Role: att('AuthorizerRole', 'Arn'), MemorySize: 256, Timeout: 10,
      Code: { S3Bucket: ref('CodeBucket'), S3Key: ref('CodeKey') },
      Environment: { Variables: {
        USER_POOL_ID: ref('UserPool'), CLIENT_ID: ref('UserPoolClient'),
        ALLOWED_ORIGINS: { 'Fn::Join': [',', [sub('https://${FrontendDistribution.DomainName}'), 'http://localhost:5173', iff('HasFrontendDomain', sub('https://${FrontendDomain}'))]] },
      } },
    }),
    HandlerFunction: resource('AWS::Lambda::Function', {
      Runtime: 'nodejs22.x', Handler: 'handler.handler', Role: att('HandlerRole', 'Arn'), MemorySize: 256, Timeout: 29,
      Code: { S3Bucket: ref('CodeBucket'), S3Key: ref('CodeKey') },
      Environment: { Variables: {
        CONNECTIONS_TABLE: ref('Connections'), GEMINI_SECRET_ARN: ref('GeminiSecret'), GEMINI_MODEL: ref('GeminiModel'),
        MANAGEMENT_ENDPOINT: sub('https://${WebSocketApi}.execute-api.${AWS::Region}.amazonaws.com/prod'),
      } },
    }),
    AuthorizerLogGroup: resource('AWS::Logs::LogGroup', { LogGroupName: sub('/aws/lambda/${AuthorizerFunction}'), RetentionInDays: 7 }),
    HandlerLogGroup: resource('AWS::Logs::LogGroup', { LogGroupName: sub('/aws/lambda/${HandlerFunction}'), RetentionInDays: 7 }),
    AuthorizerPermission: invokePermission('AuthorizerFunction'), HandlerPermission: invokePermission('HandlerFunction'),
    ConnectAuthorizer: resource('AWS::ApiGatewayV2::Authorizer', {
      ApiId: ref('WebSocketApi'), Name: 'cognito-access-token', AuthorizerType: 'REQUEST',
      AuthorizerUri: integrationUri('AuthorizerFunction'), IdentitySource: ['route.request.querystring.access_token'],
    }),
    ChatIntegration: resource('AWS::ApiGatewayV2::Integration', { ApiId: ref('WebSocketApi'), IntegrationType: 'AWS_PROXY', IntegrationMethod: 'POST', IntegrationUri: integrationUri('HandlerFunction'), TimeoutInMillis: 29000 }),
    ConnectRoute: resource('AWS::ApiGatewayV2::Route', { ApiId: ref('WebSocketApi'), RouteKey: '$connect', AuthorizationType: 'CUSTOM', AuthorizerId: ref('ConnectAuthorizer'), Target: sub('integrations/${ChatIntegration}') }),
    DisconnectRoute: resource('AWS::ApiGatewayV2::Route', { ApiId: ref('WebSocketApi'), RouteKey: '$disconnect', AuthorizationType: 'NONE', Target: sub('integrations/${ChatIntegration}') }),
    DefaultRoute: resource('AWS::ApiGatewayV2::Route', { ApiId: ref('WebSocketApi'), RouteKey: '$default', AuthorizationType: 'NONE', Target: sub('integrations/${ChatIntegration}') }),
    Stage: resource('AWS::ApiGatewayV2::Stage', {
      ApiId: ref('WebSocketApi'), StageName: 'prod', AutoDeploy: true,
      DefaultRouteSettings: { ThrottlingBurstLimit: 5, ThrottlingRateLimit: 2, DataTraceEnabled: false },
    }, { DependsOn: ['ConnectRoute', 'DisconnectRoute', 'DefaultRoute', 'HandlerPermission', 'AuthorizerPermission'] }),
    ApiCustomDomain: resource('AWS::ApiGatewayV2::DomainName', {
      DomainName: ref('ApiDomain'), DomainNameConfigurations: [{ CertificateArn: ref('ApiCertificateArn'), EndpointType: 'REGIONAL', SecurityPolicy: 'TLS_1_2' }],
    }, { Condition: 'HasApiDomain' }),
    ApiDomainMapping: resource('AWS::ApiGatewayV2::ApiMapping', { ApiId: ref('WebSocketApi'), DomainName: ref('ApiCustomDomain'), Stage: ref('Stage') }, { Condition: 'HasApiDomain' }),
  },
  Outputs: {
    FrontendUrl: { Value: iff('HasFrontendDomain', customFrontend, cloudfrontUrl) },
    CloudFrontDomain: { Value: att('FrontendDistribution', 'DomainName') },
    DistributionId: { Value: ref('FrontendDistribution') }, FrontendBucket: { Value: ref('FrontendBucket') },
    CognitoDomain: { Value: sub('https://${UserPoolDomain}.auth.${AWS::Region}.amazoncognito.com') },
    UserPoolId: { Value: ref('UserPool') }, ClientId: { Value: ref('UserPoolClient') },
    WebSocketUrl: { Value: iff('HasApiDomain', sub('wss://${ApiDomain}'), sub('wss://${WebSocketApi}.execute-api.${AWS::Region}.amazonaws.com/prod')) },
    ApiDnsTarget: { Condition: 'HasApiDomain', Value: att('ApiCustomDomain', 'RegionalDomainName') },
    GeminiSecretArn: { Value: ref('GeminiSecret') }, HandlerFunctionName: { Value: ref('HandlerFunction') },
  },
};
