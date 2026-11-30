import test from 'node:test';
import assert from 'node:assert/strict';
import { template } from '../infrastructure/template.mjs';
function refs(value, found = new Set()) {
  if (!value || typeof value !== 'object') return found;
  if (typeof value.Ref === 'string') found.add(value.Ref);
  if (value['Fn::GetAtt']) found.add(value['Fn::GetAtt'][0]);
  if (typeof value['Fn::Sub'] === 'string') for (const match of value['Fn::Sub'].matchAll(/\$\{([^}]+)\}/g)) found.add(match[1].split('.')[0]);
  for (const child of Object.values(value)) refs(child, found);
  return found;
}
test('CloudFormation references resolve and the resource graph has no cycles', () => {
  const resources = template.Resources;
  const names = new Set([...Object.keys(resources), ...Object.keys(template.Parameters)]);
  for (const name of refs(template)) assert.ok(name.startsWith('AWS::') || names.has(name), `Missing reference: ${name}`);
  const done = new Set(), visiting = new Set();
  function visit(name) {
    if (done.has(name)) return;
    assert.ok(!visiting.has(name), `Dependency cycle at ${name}`);
    visiting.add(name);
    const dependencies = refs(resources[name]);
    const explicit=resources[name].DependsOn;
    for (const dep of typeof explicit==='string'?[explicit]:explicit||[]) dependencies.add(dep);
    for (const dep of dependencies) if (resources[dep]) visit(dep);
    visiting.delete(name);
    done.add(name);
  }
  for (const name of Object.keys(resources)) visit(name);
});
test('WebSocket is authenticated on connect and sends chat through $default', () => {
  assert.equal(template.Resources.ConnectRoute.Properties.AuthorizationType, 'CUSTOM');
  assert.equal(template.Resources.DefaultRoute.Properties.RouteKey, '$default');
  assert.equal(template.Resources.ConnectAuthorizer.Properties.AuthorizerType, 'REQUEST');
  assert.equal(template.Resources.Stage.Properties.DefaultRouteSettings.DataTraceEnabled, false);
  assert.equal(template.Resources.FrontendBucket.Properties.PublicAccessBlockConfiguration.BlockPublicPolicy, true);
});
test('Learner Lab deployment reuses existing roles and keeps HTTP API caching disabled',()=>{
  assert.equal(template.Parameters.ExistingLambdaRoleName.Default,'LabRole');
  assert.equal(template.Parameters.ExistingInstanceProfileName.Default,'LabInstanceProfile');
  assert.equal(template.Resources.HandlerRole.Condition,'CreateRoles');
  assert.equal(template.Resources.AuthorizerRole.Condition,'CreateRoles');
  const behavior=template.Resources.FrontendDistribution.Properties.DistributionConfig.CacheBehaviors[0];
  assert.equal(behavior.PathPattern,'/api/*');
  assert.equal(behavior.CachePolicyId,'4135ea2d-6df8-44a3-9df3-4b5a84be39ad');
  assert.equal(template.Resources.ApiSecurityGroup.Properties.SecurityGroupIngress[0].SourcePrefixListId.Ref,'CloudFrontPrefixListId');
});
test('Learner Lab uses an origin identity with read-only access to the private frontend bucket', () => {
  const { Resources } = template;
  assert.equal(Resources.OriginAccess, undefined);
  assert.equal(Resources.OriginIdentity.Type, 'AWS::CloudFront::CloudFrontOriginAccessIdentity');
  const origin = Resources.FrontendDistribution.Properties.DistributionConfig.Origins.find(({ Id }) => Id === 'PrivateS3');
  assert.deepEqual(origin.S3OriginConfig.OriginAccessIdentity, { 'Fn::Sub': 'origin-access-identity/cloudfront/${OriginIdentity}' });
  assert.equal(origin.OriginAccessControlId, undefined);
  const grant = Resources.FrontendBucketPolicy.Properties.PolicyDocument.Statement.find(({ Sid }) => Sid === 'CloudFrontOnly');
  assert.deepEqual(grant.Principal, { CanonicalUser: { 'Fn::GetAtt': ['OriginIdentity', 'S3CanonicalUserId'] } });
  assert.equal(grant.Action, 's3:GetObject');
  assert.equal(Resources.FrontendBucket.Properties.PublicAccessBlockConfiguration.BlockPublicPolicy, true);
});
test('final deployment separates the persistence hostname from the authenticated chat', () => {
  const { Resources, Outputs } = template;
  assert.equal(Outputs.ApiBase.Value['Fn::If'][1]['Fn::Sub'], 'https://${PersistenceDomain}/api');
  assert.equal(Outputs.WebSocketUrl.Value['Fn::If'][1]['Fn::Sub'], 'wss://${ApiDomain}');
  assert.equal(Resources.PersistenceCors.Properties.ResponseHeadersPolicyConfig.CorsConfig.AccessControlAllowOrigins.Items[0]['Fn::Sub'], 'https://${FrontendDomain}');
  assert.equal(Resources.HandlerFunction.Properties.Environment.Variables.STRANDS_FUNCTION_NAME['Fn::If'][1].Ref, 'StrandsFunction');
  assert.equal(Resources.StrandsFunction.Properties.Environment.Variables.CHAT_SESSIONS_BUCKET.Ref, 'ChatSessionsBucket');
  assert.equal(Resources.ChatSessionsBucket.Properties.PublicAccessBlockConfiguration.BlockPublicPolicy, true);
});
