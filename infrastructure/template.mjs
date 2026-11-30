import { template as chatTemplate } from './chat-template.mjs';
export const template = structuredClone(chatTemplate);
const ref=(name)=>({Ref:name}), sub=(value)=>({'Fn::Sub':value}), att=(name,key)=>({'Fn::GetAtt':[name,key]});
const iff=(condition,yes,no=ref('AWS::NoValue'))=>({'Fn::If':[condition,yes,no]});
const res=(Type,Properties,extra={})=>({Type,Properties,...extra});
template.Description='Reencontra UFERSA: EC2 API, DynamoDB, private photos, Cognito and authenticated AI WebSocket.';
Object.assign(template.Parameters,{
  ExistingLambdaRoleName:{Type:'String',Default:'LabRole'},
  ExistingInstanceProfileName:{Type:'String',Default:'LabInstanceProfile'},
  ApiCodeKey:{Type:'String'},
  FrontendCodeKey:{Type:'String'},
  AmiId:{Type:'AWS::SSM::Parameter::Value<AWS::EC2::Image::Id>',Default:'/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64'},
  InstanceType:{Type:'String',Default:'t3.micro',AllowedValues:['t3.micro','t3.small']},
  StrandsCodeKey:{Type:'String',Default:''},
  BedrockModelId:{Type:'String',Default:'amazon.nova-lite-v1:0'},
  PersistenceDomain:{Type:'String',Default:''},
});
template.Conditions.HasExistingRole={'Fn::Not':[{'Fn::Equals':[ref('ExistingLambdaRoleName'),'']}]};
template.Conditions.CreateRoles={'Fn::Equals':[ref('ExistingLambdaRoleName'),'']};
template.Conditions.CreateProfile={'Fn::Equals':[ref('ExistingInstanceProfileName'),'']};
template.Conditions.HasStrands={'Fn::Not':[{'Fn::Equals':[ref('StrandsCodeKey'),'']}]};
template.Conditions.HasGemini={'Fn::Equals':[ref('StrandsCodeKey'),'']};
template.Conditions.CreateStrandsRole={'Fn::And':[{Condition:'HasStrands'},{Condition:'CreateRoles'}]};
template.Conditions.HasPersistenceDomain={'Fn::Not':[{'Fn::Equals':[ref('PersistenceDomain'),'']}]};
const r=template.Resources;
for(const name of ['FrontendBucket','OriginAccess','ResponseHeaders','FrontendDistribution','FrontendBucketPolicy']) delete r[name];
for(const name of ['CloudFrontDomain','DistributionId','FrontendBucket']) delete template.Outputs[name];
for(const name of ['AuthorizerRole','HandlerRole'])r[name].Condition='CreateRoles';
r.AuthorizerFunction.Properties.Role=iff('HasExistingRole',sub('arn:${AWS::Partition}:iam::${AWS::AccountId}:role/${ExistingLambdaRoleName}'),att('AuthorizerRole','Arn'));
r.HandlerFunction.Properties.Role=iff('HasExistingRole',sub('arn:${AWS::Partition}:iam::${AWS::AccountId}:role/${ExistingLambdaRoleName}'),att('HandlerRole','Arn'));
r.HandlerFunction.Properties.Environment.Variables.STRANDS_FUNCTION_NAME=iff('HasStrands',ref('StrandsFunction'));
r.GeminiSecret.Condition='HasGemini';
template.Outputs.GeminiSecretArn.Condition='HasGemini';
r.HandlerFunction.Properties.Environment.Variables.GEMINI_SECRET_ARN=iff('HasGemini',ref('GeminiSecret'));
const handlerPermissions=r.HandlerRole.Properties.Policies[0].PolicyDocument.Statement;
const geminiPermission=handlerPermissions.findIndex(({Action})=>Action==='secretsmanager:GetSecretValue');
handlerPermissions[geminiPermission]=iff('HasGemini',handlerPermissions[geminiPermission]);
handlerPermissions.push(iff('HasStrands',{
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
const frontendOrigin=iff('HasFrontendDomain',sub('https://${FrontendDomain}'),'http://localhost:5180');
const apiBase=iff('HasPersistenceDomain',sub('https://${PersistenceDomain}/api'),'/api');
r.UserPoolClient.Properties.CallbackURLs=['http://localhost:5180/',iff('HasFrontendDomain',sub('https://${FrontendDomain}/'))];
r.UserPoolClient.Properties.LogoutURLs=structuredClone(r.UserPoolClient.Properties.CallbackURLs);
r.AuthorizerFunction.Properties.Environment.Variables.ALLOWED_ORIGINS={'Fn::Join':[',',['http://localhost:5180',iff('HasFrontendDomain',sub('https://${FrontendDomain}'))]]};
r.AdminGroup=res('AWS::Cognito::UserPoolGroup',{UserPoolId:ref('UserPool'),GroupName:'Administradores',Description:'Administradores e moderadores da plataforma'});
r.DataTable=res('AWS::DynamoDB::Table',{
  BillingMode:'PAY_PER_REQUEST',AttributeDefinitions:[{AttributeName:'pk',AttributeType:'S'},{AttributeName:'kind',AttributeType:'S'},{AttributeName:'createdAt',AttributeType:'S'}],
  KeySchema:[{AttributeName:'pk',KeyType:'HASH'}],GlobalSecondaryIndexes:[{IndexName:'byKind',KeySchema:[{AttributeName:'kind',KeyType:'HASH'},{AttributeName:'createdAt',KeyType:'RANGE'}],Projection:{ProjectionType:'ALL'}}],
}, {DeletionPolicy:'Retain',UpdateReplacePolicy:'Retain'});
r.PhotosBucket=res('AWS::S3::Bucket',{
  PublicAccessBlockConfiguration:{BlockPublicAcls:true,BlockPublicPolicy:true,IgnorePublicAcls:true,RestrictPublicBuckets:true},
  BucketEncryption:{ServerSideEncryptionConfiguration:[{ServerSideEncryptionByDefault:{SSEAlgorithm:'AES256'}}]},
  CorsConfiguration:{CorsRules:[{AllowedMethods:['PUT','GET','HEAD'],AllowedOrigins:['http://localhost:5180',iff('HasFrontendDomain',sub('https://${FrontendDomain}'))],AllowedHeaders:['*'],MaxAge:300}]},
},{DeletionPolicy:'Retain',UpdateReplacePolicy:'Retain'});
r.Vpc=res('AWS::EC2::VPC',{CidrBlock:'10.42.0.0/16',EnableDnsSupport:true,EnableDnsHostnames:true});
r.Gateway=res('AWS::EC2::InternetGateway',{});
r.GatewayAttachment=res('AWS::EC2::VPCGatewayAttachment',{VpcId:ref('Vpc'),InternetGatewayId:ref('Gateway')});
r.Subnet=res('AWS::EC2::Subnet',{VpcId:ref('Vpc'),CidrBlock:'10.42.1.0/24',MapPublicIpOnLaunch:true,AvailabilityZone:{'Fn::Select':[0,{'Fn::GetAZs':''}]}});
r.SecondSubnet=res('AWS::EC2::Subnet',{VpcId:ref('Vpc'),CidrBlock:'10.42.2.0/24',AvailabilityZone:{'Fn::Select':[1,{'Fn::GetAZs':''}]}});
r.RouteTable=res('AWS::EC2::RouteTable',{VpcId:ref('Vpc')});
r.PublicRoute=res('AWS::EC2::Route',{RouteTableId:ref('RouteTable'),DestinationCidrBlock:'0.0.0.0/0',GatewayId:ref('Gateway')},{DependsOn:'GatewayAttachment'});
r.RouteAssociation=res('AWS::EC2::SubnetRouteTableAssociation',{SubnetId:ref('Subnet'),RouteTableId:ref('RouteTable')});
r.SecondRouteAssociation=res('AWS::EC2::SubnetRouteTableAssociation',{SubnetId:ref('SecondSubnet'),RouteTableId:ref('RouteTable')});
r.BalancerSecurityGroup=res('AWS::EC2::SecurityGroup',{VpcId:ref('Vpc'),GroupDescription:'Public HTTP and HTTPS for the site and persistence API',SecurityGroupIngress:[
  {IpProtocol:'tcp',FromPort:80,ToPort:80,CidrIp:'0.0.0.0/0'},
  iff('HasFrontendDomain',{IpProtocol:'tcp',FromPort:443,ToPort:443,CidrIp:'0.0.0.0/0'}),
]});
r.ApiSecurityGroup=res('AWS::EC2::SecurityGroup',{VpcId:ref('Vpc'),GroupDescription:'Application port reachable only from the load balancer',SecurityGroupIngress:[{IpProtocol:'tcp',FromPort:8080,ToPort:8080,SourceSecurityGroupId:ref('BalancerSecurityGroup')}]});
r.Ec2Role=res('AWS::IAM::Role',{AssumeRolePolicyDocument:{Version:'2012-10-17',Statement:[{Effect:'Allow',Principal:{Service:'ec2.amazonaws.com'},Action:'sts:AssumeRole'}]},ManagedPolicyArns:[sub('arn:${AWS::Partition}:iam::aws:policy/AmazonSSMManagedInstanceCore')],Policies:[{PolicyName:'reencontra-api',PolicyDocument:{Version:'2012-10-17',Statement:[
  {Effect:'Allow',Action:['dynamodb:GetItem','dynamodb:Query','dynamodb:PutItem','dynamodb:DeleteItem','dynamodb:UpdateItem','dynamodb:ConditionCheckItem'],Resource:[att('DataTable','Arn'),sub('${DataTable.Arn}/index/*')]},
  {Effect:'Allow',Action:['s3:GetObject','s3:PutObject'],Resource:sub('${PhotosBucket.Arn}/objects/*')},
  {Effect:'Allow',Action:'s3:GetObject',Resource:[sub('arn:${AWS::Partition}:s3:::${CodeBucket}/${ApiCodeKey}'),sub('arn:${AWS::Partition}:s3:::${CodeBucket}/${FrontendCodeKey}')]},
]}}]},{Condition:'CreateProfile'});
r.Ec2Profile=res('AWS::IAM::InstanceProfile',{Roles:[ref('Ec2Role')]},{Condition:'CreateProfile'});
const userdata=`#!/bin/bash
set -eu
dnf install -y docker unzip
command -v aws >/dev/null || dnf install -y awscli2
systemctl enable --now docker
mkdir -p /opt/reencontra
chmod 755 /opt/reencontra
cat > /opt/reencontra/start.sh <<'SCRIPT'
#!/bin/bash
set -eu
aws s3 cp s3://\${CodeBucket}/\${ApiCodeKey} /opt/reencontra/api.cjs --region \${AWS::Region}
chmod 644 /opt/reencontra/api.cjs
aws s3 cp s3://\${CodeBucket}/\${FrontendCodeKey} /opt/reencontra/site.zip --region \${AWS::Region}
rm -rf /opt/reencontra/site.next
install -d -m 755 /opt/reencontra/site.next
unzip -oq /opt/reencontra/site.zip -d /opt/reencontra/site.next
chmod -R a+rX /opt/reencontra/site.next
rm -rf /opt/reencontra/site
mv /opt/reencontra/site.next /opt/reencontra/site
umask 077
cat > /opt/reencontra/runtime.env <<ENV
AWS_REGION=\${AWS::Region}
USER_POOL_ID=\${UserPool}
CLIENT_ID=\${UserPoolClient}
COGNITO_DOMAIN=https://\${UserPoolDomain}.auth.\${AWS::Region}.amazoncognito.com
DATA_TABLE=\${DataTable}
PHOTOS_BUCKET=\${PhotosBucket}
FRONTEND_ORIGIN=\${SiteOrigin}
PERSISTENCE_BASE=\${PersistenceBase}
WEBSOCKET_URL=\${ChatUrl}
ENV
docker rm -f reencontra-api 2>/dev/null || true
docker run -d --name reencontra-api --network host --restart unless-stopped --user 1000:1000 --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges --env-file /opt/reencontra/runtime.env -v /opt/reencontra/api.cjs:/app/api.cjs:ro -v /opt/reencontra/site:/app/site:ro public.ecr.aws/docker/library/node:22-alpine node /app/api.cjs
for attempt in $(seq 1 15); do
  if curl -fsS http://127.0.0.1:8080/api/health; then exit 0; fi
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
  UserData:{'Fn::Base64':{'Fn::Sub':[userdata,{SiteOrigin:frontendOrigin,PersistenceBase:apiBase,ChatUrl:template.Outputs.WebSocketUrl.Value}]}},Tags:[{Key:'Name',Value:sub('${AWS::StackName}-app')}],
},{DependsOn:['PublicRoute','RouteAssociation']});
r.SiteBalancer=res('AWS::ElasticLoadBalancingV2::LoadBalancer',{
  Type:'application',Scheme:'internet-facing',Subnets:[ref('Subnet'),ref('SecondSubnet')],SecurityGroups:[ref('BalancerSecurityGroup')],
},{DependsOn:['PublicRoute','RouteAssociation','SecondRouteAssociation']});
r.SiteTargets=res('AWS::ElasticLoadBalancingV2::TargetGroup',{
  VpcId:ref('Vpc'),Protocol:'HTTP',Port:8080,TargetType:'instance',HealthCheckPath:'/api/health',Targets:[{Id:ref('ApiInstance')}],
});
const forward={Type:'forward',TargetGroupArn:ref('SiteTargets')};
r.SiteHttp=res('AWS::ElasticLoadBalancingV2::Listener',{
  LoadBalancerArn:ref('SiteBalancer'),Port:80,Protocol:'HTTP',DefaultActions:[iff('HasFrontendDomain',{
    Type:'redirect',RedirectConfig:{Protocol:'HTTPS',Port:'443',StatusCode:'HTTP_301'},
  },forward)],
});
r.SiteHttps=res('AWS::ElasticLoadBalancingV2::Listener',{
  LoadBalancerArn:ref('SiteBalancer'),Port:443,Protocol:'HTTPS',SslPolicy:'ELBSecurityPolicy-TLS13-1-2-2021-06',
  Certificates:[{CertificateArn:ref('FrontendCertificateArn')}],DefaultActions:[forward],
},{Condition:'HasFrontendDomain'});
Object.assign(template.Outputs,{
  InstanceId:{Value:ref('ApiInstance')},DataTable:{Value:ref('DataTable')},PhotosBucket:{Value:ref('PhotosBucket')},ApiBase:{Value:apiBase},
  FrontendUrl:{Value:iff('HasFrontendDomain',sub('https://${FrontendDomain}/'),sub('http://${SiteBalancer.DNSName}/'))},
  SiteDnsTarget:{Value:att('SiteBalancer','DNSName')},
});
template.Outputs.StrandsFunctionName={Condition:'HasStrands',Value:ref('StrandsFunction')};
