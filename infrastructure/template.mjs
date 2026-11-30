import { template as chatTemplate } from './chat-template.mjs';
export const template = structuredClone(chatTemplate);
const ref=(name)=>({Ref:name}), sub=(value)=>({'Fn::Sub':value}), att=(name,key)=>({'Fn::GetAtt':[name,key]});
const iff=(condition,yes,no=ref('AWS::NoValue'))=>({'Fn::If':[condition,yes,no]});
const res=(Type,Properties,extra={})=>({Type,Properties,...extra});
template.Description='Reencontra UFERSA: EC2 API, DynamoDB, private photos, Cognito and authenticated AI WebSocket.';
Object.assign(template.Parameters,{
  ExistingLambdaRoleName:{Type:'String',Default:'LabRole'},
  ExistingInstanceProfileName:{Type:'String',Default:'LabInstanceProfile'},
  CloudFrontPrefixListId:{Type:'String'},
  ApiCodeKey:{Type:'String'},
  AmiId:{Type:'AWS::SSM::Parameter::Value<AWS::EC2::Image::Id>',Default:'/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64'},
  InstanceType:{Type:'String',Default:'t3.micro',AllowedValues:['t3.micro','t3.small']},
  FallbackFrontendUrl:{Type:'String',Default:'http://localhost:5181/'},
  StrandsCodeKey:{Type:'String',Default:''},
  BedrockModelId:{Type:'String',Default:'amazon.nova-lite-v1:0'},
  PersistenceDomain:{Type:'String',Default:''},
});
template.Conditions.HasExistingRole={'Fn::Not':[{'Fn::Equals':[ref('ExistingLambdaRoleName'),'']}]};
template.Conditions.CreateRoles={'Fn::Equals':[ref('ExistingLambdaRoleName'),'']};
template.Conditions.CreateProfile={'Fn::Equals':[ref('ExistingInstanceProfileName'),'']};
template.Conditions.HasStrands={'Fn::Not':[{'Fn::Equals':[ref('StrandsCodeKey'),'']}]};
template.Conditions.CreateStrandsRole={'Fn::And':[{Condition:'HasStrands'},{Condition:'CreateRoles'}]};
template.Conditions.HasPersistenceDomain={'Fn::Not':[{'Fn::Equals':[ref('PersistenceDomain'),'']}]};
const r=template.Resources;
for(const name of ['AuthorizerRole','HandlerRole'])r[name].Condition='CreateRoles';
r.AuthorizerFunction.Properties.Role=iff('HasExistingRole',sub('arn:${AWS::Partition}:iam::${AWS::AccountId}:role/${ExistingLambdaRoleName}'),att('AuthorizerRole','Arn'));
r.HandlerFunction.Properties.Role=iff('HasExistingRole',sub('arn:${AWS::Partition}:iam::${AWS::AccountId}:role/${ExistingLambdaRoleName}'),att('HandlerRole','Arn'));
r.HandlerFunction.Properties.Environment.Variables.STRANDS_FUNCTION_NAME=iff('HasStrands',ref('StrandsFunction'));
r.HandlerRole.Properties.Policies[0].PolicyDocument.Statement.push(iff('HasStrands',{
  Effect:'Allow',Action:'lambda:InvokeFunction',Resource:att('StrandsFunction','Arn'),
}));
r.ChatSessionsBucket=res('AWS::S3::Bucket',{
  PublicAccessBlockConfiguration:{BlockPublicAcls:true,BlockPublicPolicy:true,IgnorePublicAcls:true,RestrictPublicBuckets:true},
  BucketEncryption:{ServerSideEncryptionConfiguration:[{ServerSideEncryptionByDefault:{SSEAlgorithm:'AES256'}}]},
},{Condition:'HasStrands',DeletionPolicy:'Retain',UpdateReplacePolicy:'Retain'});
r.StrandsRole=res('AWS::IAM::Role',{
  AssumeRolePolicyDocument:r.HandlerRole.Properties.AssumeRolePolicyDocument,
  Policies:[{PolicyName:'reencontra-strands',PolicyDocument:{Version:'2012-10-17',Statement:[
    {Effect:'Allow',Action:['logs:CreateLogGroup','logs:CreateLogStream','logs:PutLogEvents'],Resource:sub('arn:${AWS::Partition}:logs:${AWS::Region}:${AWS::AccountId}:log-group:/aws/lambda/*')},
    {Effect:'Allow',Action:'bedrock:InvokeModel',Resource:sub('arn:${AWS::Partition}:bedrock:${AWS::Region}::foundation-model/${BedrockModelId}')},
    {Effect:'Allow',Action:'s3:ListBucket',Resource:att('ChatSessionsBucket','Arn')},
    {Effect:'Allow',Action:['s3:GetObject','s3:PutObject','s3:DeleteObject'],Resource:sub('${ChatSessionsBucket.Arn}/conversas/*')},
  ]}}],
},{Condition:'CreateStrandsRole'});
r.StrandsFunction=res('AWS::Lambda::Function',{
  Runtime:'python3.13',Handler:'agente.handler',MemorySize:512,Timeout:24,
  Role:iff('HasExistingRole',sub('arn:${AWS::Partition}:iam::${AWS::AccountId}:role/${ExistingLambdaRoleName}'),att('StrandsRole','Arn')),
  Code:{S3Bucket:ref('CodeBucket'),S3Key:ref('StrandsCodeKey')},
  Environment:{Variables:{CHAT_SESSIONS_BUCKET:ref('ChatSessionsBucket'),BEDROCK_MODEL_ID:ref('BedrockModelId')}},
},{Condition:'HasStrands'});
// The Cognito client must not depend on CloudFront: CloudFront's API origin depends on EC2 and this client.
r.UserPoolClient.Properties.CallbackURLs=['http://localhost:5180/',iff('HasFrontendDomain',sub('https://${FrontendDomain}/'),ref('FallbackFrontendUrl'))];
r.UserPoolClient.Properties.LogoutURLs=structuredClone(r.UserPoolClient.Properties.CallbackURLs);
r.AuthorizerFunction.Properties.Environment.Variables.ALLOWED_ORIGINS={'Fn::Join':[',',[sub('https://${FrontendDistribution.DomainName}'),'http://localhost:5180',iff('HasFrontendDomain',sub('https://${FrontendDomain}'))]]};
r.AdminGroup=res('AWS::Cognito::UserPoolGroup',{UserPoolId:ref('UserPool'),GroupName:'Administradores',Description:'Administradores e moderadores da plataforma'});
r.DataTable=res('AWS::DynamoDB::Table',{
  BillingMode:'PAY_PER_REQUEST',AttributeDefinitions:[{AttributeName:'pk',AttributeType:'S'},{AttributeName:'kind',AttributeType:'S'},{AttributeName:'createdAt',AttributeType:'S'}],
  KeySchema:[{AttributeName:'pk',KeyType:'HASH'}],GlobalSecondaryIndexes:[{IndexName:'byKind',KeySchema:[{AttributeName:'kind',KeyType:'HASH'},{AttributeName:'createdAt',KeyType:'RANGE'}],Projection:{ProjectionType:'ALL'}}],
}, {DeletionPolicy:'Retain',UpdateReplacePolicy:'Retain'});
r.PhotosBucket=res('AWS::S3::Bucket',{
  PublicAccessBlockConfiguration:{BlockPublicAcls:true,BlockPublicPolicy:true,IgnorePublicAcls:true,RestrictPublicBuckets:true},
  BucketEncryption:{ServerSideEncryptionConfiguration:[{ServerSideEncryptionByDefault:{SSEAlgorithm:'AES256'}}]},
  CorsConfiguration:{CorsRules:[{AllowedMethods:['PUT','GET','HEAD'],AllowedOrigins:['http://localhost:5180',iff('HasFrontendDomain',sub('https://${FrontendDomain}'),{'Fn::Join':['',['https://',{'Fn::Select':[2,{'Fn::Split':['/',ref('FallbackFrontendUrl')]}]}]]})],AllowedHeaders:['*'],MaxAge:300}]},
},{DeletionPolicy:'Retain',UpdateReplacePolicy:'Retain'});
// Refer to the configured origin, not to CloudFront, to keep the EC2 dependency graph acyclic.
r.OriginSecret=res('AWS::SecretsManager::Secret',{GenerateSecretString:{SecretStringTemplate:'{}',GenerateStringKey:'token',PasswordLength:48,ExcludePunctuation:true},Description:'CloudFront-to-EC2 origin shared token'});
r.Vpc=res('AWS::EC2::VPC',{CidrBlock:'10.42.0.0/16',EnableDnsSupport:true,EnableDnsHostnames:true});
r.Gateway=res('AWS::EC2::InternetGateway',{});
r.GatewayAttachment=res('AWS::EC2::VPCGatewayAttachment',{VpcId:ref('Vpc'),InternetGatewayId:ref('Gateway')});
r.Subnet=res('AWS::EC2::Subnet',{VpcId:ref('Vpc'),CidrBlock:'10.42.1.0/24',MapPublicIpOnLaunch:true,AvailabilityZone:{'Fn::Select':[0,{'Fn::GetAZs':''}]}});
r.RouteTable=res('AWS::EC2::RouteTable',{VpcId:ref('Vpc')});
r.PublicRoute=res('AWS::EC2::Route',{RouteTableId:ref('RouteTable'),DestinationCidrBlock:'0.0.0.0/0',GatewayId:ref('Gateway')},{DependsOn:'GatewayAttachment'});
r.RouteAssociation=res('AWS::EC2::SubnetRouteTableAssociation',{SubnetId:ref('Subnet'),RouteTableId:ref('RouteTable')});
r.ApiSecurityGroup=res('AWS::EC2::SecurityGroup',{VpcId:ref('Vpc'),GroupDescription:'Only CloudFront origin-facing nodes; no inbound SSH',SecurityGroupIngress:[{IpProtocol:'tcp',FromPort:8080,ToPort:8080,SourcePrefixListId:ref('CloudFrontPrefixListId')}]});
r.Ec2Role=res('AWS::IAM::Role',{AssumeRolePolicyDocument:{Version:'2012-10-17',Statement:[{Effect:'Allow',Principal:{Service:'ec2.amazonaws.com'},Action:'sts:AssumeRole'}]},ManagedPolicyArns:[sub('arn:${AWS::Partition}:iam::aws:policy/AmazonSSMManagedInstanceCore')],Policies:[{PolicyName:'reencontra-api',PolicyDocument:{Version:'2012-10-17',Statement:[
  {Effect:'Allow',Action:['dynamodb:GetItem','dynamodb:Query','dynamodb:PutItem','dynamodb:DeleteItem','dynamodb:UpdateItem','dynamodb:ConditionCheckItem'],Resource:[att('DataTable','Arn'),sub('${DataTable.Arn}/index/*')]},
  {Effect:'Allow',Action:['s3:GetObject','s3:PutObject'],Resource:sub('${PhotosBucket.Arn}/objects/*')},
  {Effect:'Allow',Action:'s3:GetObject',Resource:sub('arn:${AWS::Partition}:s3:::${CodeBucket}/${ApiCodeKey}')},
  {Effect:'Allow',Action:'secretsmanager:GetSecretValue',Resource:ref('OriginSecret')},
]}}]},{Condition:'CreateProfile'});
r.Ec2Profile=res('AWS::IAM::InstanceProfile',{Roles:[ref('Ec2Role')]},{Condition:'CreateProfile'});
const userdata=`#!/bin/bash
set -eu
dnf install -y docker jq
systemctl enable --now docker
mkdir -p /opt/reencontra
chmod 755 /opt/reencontra
cat > /opt/reencontra/start.sh <<'SCRIPT'
#!/bin/bash
set -eu
aws s3 cp s3://\${CodeBucket}/\${ApiCodeKey} /opt/reencontra/api.cjs --region \${AWS::Region}
chmod 644 /opt/reencontra/api.cjs
TOKEN=$(aws secretsmanager get-secret-value --secret-id '\${OriginSecret}' --region '\${AWS::Region}' --query SecretString --output text | jq -r .token)
umask 077
cat > /opt/reencontra/runtime.env <<ENV
AWS_REGION=\${AWS::Region}
USER_POOL_ID=\${UserPool}
CLIENT_ID=\${UserPoolClient}
COGNITO_DOMAIN=https://\${UserPoolDomain}.auth.\${AWS::Region}.amazoncognito.com
DATA_TABLE=\${DataTable}
PHOTOS_BUCKET=\${PhotosBucket}
ORIGIN_TOKEN=$TOKEN
ENV
docker rm -f reencontra-api 2>/dev/null || true
docker run -d --name reencontra-api --network host --restart unless-stopped --user 1000:1000 --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges --env-file /opt/reencontra/runtime.env -v /opt/reencontra/api.cjs:/app/api.cjs:ro public.ecr.aws/docker/library/node:22-alpine node /app/api.cjs
for attempt in $(seq 1 15); do
  if curl -fsS -H "X-Origin-Token: $TOKEN" http://127.0.0.1:8080/api/health; then exit 0; fi
  sleep 2
done
exit 1
SCRIPT
chmod 700 /opt/reencontra/start.sh
cat > /etc/systemd/system/reencontra.service <<'UNIT'
[Unit]
Description=Reencontra API
After=network-online.target docker.service
Wants=network-online.target
Requires=docker.service
[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/opt/reencontra/start.sh
ExecStop=/usr/bin/docker stop reencontra-api
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now reencontra
`;
r.ApiInstance=res('AWS::EC2::Instance',{
  ImageId:ref('AmiId'),InstanceType:ref('InstanceType'),SubnetId:ref('Subnet'),SecurityGroupIds:[ref('ApiSecurityGroup')],
  IamInstanceProfile:iff('CreateProfile',ref('Ec2Profile'),ref('ExistingInstanceProfileName')),
  MetadataOptions:{HttpTokens:'required',HttpEndpoint:'enabled'},
  BlockDeviceMappings:[{DeviceName:'/dev/xvda',Ebs:{VolumeSize:8,VolumeType:'gp3',Encrypted:true,DeleteOnTermination:true}}],
  UserData:{'Fn::Base64':sub(userdata)},Tags:[{Key:'Name',Value:sub('${AWS::StackName}-api')}],
},{DependsOn:['PublicRoute','RouteAssociation']});
r.ApiAddress=res('AWS::EC2::EIP',{Domain:'vpc',InstanceId:ref('ApiInstance')},{DependsOn:'GatewayAttachment'});
const distribution=r.FrontendDistribution.Properties.DistributionConfig;
// The Learner Lab blocks CreateOriginAccessControl. The static S3 origin uses read-only OAI instead.
delete r.OriginAccess;
r.OriginIdentity=res('AWS::CloudFront::CloudFrontOriginAccessIdentity',{
  CloudFrontOriginAccessIdentityConfig:{Comment:sub('${AWS::StackName} static frontend')},
});
const staticOrigin=distribution.Origins.find(({Id})=>Id==='PrivateS3');
delete staticOrigin.OriginAccessControlId;
staticOrigin.S3OriginConfig.OriginAccessIdentity=sub('origin-access-identity/cloudfront/${OriginIdentity}');
const staticAccess=r.FrontendBucketPolicy.Properties.PolicyDocument.Statement.find(({Sid})=>Sid==='CloudFrontOnly');
staticAccess.Principal={CanonicalUser:att('OriginIdentity','S3CanonicalUserId')};
delete staticAccess.Condition;
distribution.Aliases=iff('HasFrontendDomain',[ref('FrontendDomain'),iff('HasPersistenceDomain',ref('PersistenceDomain'))],[]);
distribution.Origins.push({Id:'Ec2Api',DomainName:att('ApiInstance','PublicDnsName'),CustomOriginConfig:{HTTPPort:8080,OriginProtocolPolicy:'http-only',OriginReadTimeout:30},OriginCustomHeaders:[{HeaderName:'X-Origin-Token',HeaderValue:sub('{{resolve:secretsmanager:${OriginSecret}:SecretString:token}}')}]});
// The EIP is attached before CloudFront resolves the instance hostname.
r.FrontendDistribution.DependsOn='ApiAddress';
distribution.CacheBehaviors=[{PathPattern:'/api/*',TargetOriginId:'Ec2Api',ViewerProtocolPolicy:'https-only',AllowedMethods:['GET','HEAD','OPTIONS','PUT','POST','PATCH','DELETE'],CachedMethods:['GET','HEAD'],CachePolicyId:'4135ea2d-6df8-44a3-9df3-4b5a84be39ad',OriginRequestPolicyId:'b689b0a8-53d0-40ab-baf2-68738e2966ac',Compress:true}];
const apiPath=distribution.CacheBehaviors[0];
r.PersistenceCors=res('AWS::CloudFront::ResponseHeadersPolicy',{
  ResponseHeadersPolicyConfig:{Name:sub('${AWS::StackName}-${AWS::Region}-api-cors'),CorsConfig:{
    AccessControlAllowCredentials:false,AccessControlAllowHeaders:{Items:['Authorization','Content-Type']},
    AccessControlAllowMethods:{Items:apiPath.AllowedMethods},
    AccessControlAllowOrigins:{Items:[sub('https://${FrontendDomain}')]},OriginOverride:true,
  }},
},{Condition:'HasPersistenceDomain'});
apiPath.ResponseHeadersPolicyId=iff('HasPersistenceDomain',ref('PersistenceCors'));
const csp="default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob: https://*.amazonaws.com; connect-src 'self' https://*.amazonaws.com https://*.amazoncognito.com wss:";
const cspEnd="; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
r.ResponseHeaders.Properties.ResponseHeadersPolicyConfig.SecurityHeadersConfig.ContentSecurityPolicy.ContentSecurityPolicy=iff('HasPersistenceDomain',sub(csp+' https://${PersistenceDomain}'+cspEnd),csp+cspEnd);
Object.assign(template.Outputs,{InstanceId:{Value:ref('ApiInstance')},DataTable:{Value:ref('DataTable')},PhotosBucket:{Value:ref('PhotosBucket')},ApiBase:{Value:iff('HasPersistenceDomain',sub('https://${PersistenceDomain}/api'),'/api')}});
template.Outputs.StrandsFunctionName={Condition:'HasStrands',Value:ref('StrandsFunction')};
