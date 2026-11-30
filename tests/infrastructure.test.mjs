import test from 'node:test';
import assert from 'node:assert/strict';
import { template } from '../infrastructure/template.mjs';
function refs(value, found = new Set()) {
  if (!value || typeof value !== 'object') return found;
  if (typeof value.Ref === 'string') found.add(value.Ref);
  if (value['Fn::GetAtt']) found.add(value['Fn::GetAtt'][0]);
  const substitution = value['Fn::Sub'];
  const [pattern, values] = Array.isArray(substitution) ? substitution : [substitution, {}];
  if (typeof pattern === 'string') {
    for (const match of pattern.matchAll(/\$\{([^}]+)\}/g)) {
      if (!Object.hasOwn(values, match[1])) found.add(match[1].split('.')[0]);
    }
  }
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
  assert.deepEqual(template.Resources.ConnectAuthorizer.Properties.IdentitySource, ['route.request.querystring.access_token']);
  assert.equal(template.Resources.Stage.Properties.DefaultRouteSettings.DataTraceEnabled, false);
  assert.equal(template.Resources.PhotosBucket.Properties.PublicAccessBlockConfiguration.BlockPublicPolicy, true);
});
test('Learner Lab deployment reuses roles and only accepts application traffic from the load balancer',()=>{
  assert.equal(template.Parameters.ExistingLambdaRoleName.Default,'LabRole');
  assert.equal(template.Parameters.ExistingInstanceProfileName.Default,'LabInstanceProfile');
  assert.equal(template.Resources.HandlerRole.Condition,'CreateRoles');
  assert.equal(template.Resources.AuthorizerRole.Condition,'CreateRoles');
  assert.equal(template.Resources.ApiSecurityGroup.Properties.SecurityGroupIngress[0].SourceSecurityGroupId.Ref,'BalancerSecurityGroup');
});
test('Learner Lab uses a TLS listener and no CloudFront resources', () => {
  const { Resources } = template;
  assert.equal(Object.values(Resources).some(({ Type }) => Type.startsWith('AWS::CloudFront::')), false);
  assert.equal(Resources.SiteHttps.Properties.Certificates[0].CertificateArn.Ref, 'FrontendCertificateArn');
  assert.equal(Resources.SiteHttps.Properties.Port, 443);
  assert.equal(Resources.SiteHttp.Properties.DefaultActions[0]['Fn::If'][1].Type, 'redirect');
  assert.equal(Resources.SiteTargets.Properties.HealthCheckPath, '/api/health');
  assert.deepEqual(Resources.SiteBalancer.Properties.Subnets, [{ Ref: 'Subnet' }, { Ref: 'SecondSubnet' }]);
});
test('final deployment separates the persistence hostname from the authenticated chat', () => {
  const { Resources, Outputs } = template;
  assert.equal(Outputs.ApiBase.Value['Fn::If'][1]['Fn::Sub'], 'https://${PersistenceDomain}/api');
  assert.equal(Outputs.WebSocketUrl.Value['Fn::If'][1]['Fn::Sub'], 'wss://${ApiDomain}');
  assert.equal(Resources.ApiInstance.Properties.UserData['Fn::Base64']['Fn::Sub'][1].SiteOrigin['Fn::If'][1]['Fn::Sub'], 'https://${FrontendDomain}');
  assert.deepEqual(Outputs.SiteDnsTarget.Value, { 'Fn::GetAtt': ['SiteBalancer', 'DNSName'] });
  assert.equal(Resources.HandlerFunction.Properties.Environment.Variables.STRANDS_FUNCTION_NAME['Fn::If'][1].Ref, 'StrandsFunction');
  assert.equal(Resources.StrandsFunction.Properties.Environment.Variables.CHAT_SESSIONS_BUCKET.Ref, 'ChatSessionsBucket');
  assert.equal(Resources.ChatSessionsBucket.Properties.PublicAccessBlockConfiguration.BlockPublicPolicy, true);
});
