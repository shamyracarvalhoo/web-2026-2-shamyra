import io
import json
import pathlib
import zipfile

import boto3

REGION = 'us-east-1'
DOMAIN = 'shamyracarvalho.dunga.web.ufersa.dev.br'
NAME = 'orbita-frontend'
CERTIFICATE = 'arn:aws:acm:us-east-1:589863587575:certificate/f78a2150-4333-4dc2-a07d-9bfc4b065412'
session = boto3.Session(region_name=REGION)
api = session.client('apigatewayv2')
functions = session.client('lambda')
dns = session.client('route53')

zone = next((z for p in dns.get_paginator('list_hosted_zones').paginate()
             for z in p['HostedZones'] if z['Name'] == DOMAIN + '.' and not z['Config']['PrivateZone']), None)
if not zone:
    raise SystemExit('Zona pública do domínio não encontrada.')
role = functions.get_function_configuration(FunctionName='chat-gemini-ufersa')['Role']

handler = '''from pathlib import Path

FILES = {'/': ('index.html', 'text/html'), '/index.html': ('index.html', 'text/html'),
         '/app.js': ('app.js', 'text/javascript'), '/config.js': ('config.js', 'text/javascript'),
         '/styles.css': ('styles.css', 'text/css')}

def handle(event, context):
    file = FILES.get(event.get('rawPath', '/'))
    if not file:
        return {'statusCode': 404, 'body': 'Não encontrado'}
    name, mime = file
    body = Path(__file__).with_name(name).read_text(encoding='utf-8')
    return {'statusCode': 200, 'headers': {'Content-Type': mime + '; charset=utf-8',
            'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'}, 'body': body}
'''
bundle = io.BytesIO()
with zipfile.ZipFile(bundle, 'w', zipfile.ZIP_DEFLATED) as archive:
    archive.writestr('site_handler.py', handler)
    for name in ('index.html', 'app.js', 'config.js', 'styles.css'):
        archive.write(pathlib.Path(__file__).with_name('frontend') / name, name)

print('Publicando os arquivos do site na Lambda…', flush=True)
try:
    function = functions.get_function_configuration(FunctionName=NAME)
except functions.exceptions.ResourceNotFoundException:
    function = functions.create_function(FunctionName=NAME, Runtime='python3.13', Role=role,
                                         Handler='site_handler.handle', Code={'ZipFile': bundle.getvalue()})
    functions.get_waiter('function_active_v2').wait(FunctionName=NAME)
else:
    functions.update_function_code(FunctionName=NAME, ZipFile=bundle.getvalue())
    functions.get_waiter('function_updated_v2').wait(FunctionName=NAME)

arn = function['FunctionArn']
site_api = next((a for p in api.get_paginator('get_apis').paginate() for a in p.get('Items', [])
                 if a['Name'] == NAME and a['ProtocolType'] == 'HTTP'), None)
if not site_api:
    site_api = api.create_api(Name=NAME, ProtocolType='HTTP', Target=arn)
api_id = site_api['ApiId']
account = arn.split(':')[4]
try:
    functions.add_permission(FunctionName=NAME, StatementId='allow-orbita-frontend-http',
                             Action='lambda:InvokeFunction', Principal='apigateway.amazonaws.com',
                             SourceArn=f'arn:aws:execute-api:{REGION}:{account}:{api_id}/*/*')
except functions.exceptions.ResourceConflictException:
    pass

print('Configurando o domínio principal…', flush=True)
try:
    domain = api.get_domain_name(DomainName=DOMAIN)
except api.exceptions.NotFoundException:
    domain = api.create_domain_name(DomainName=DOMAIN, DomainNameConfigurations=[{
        'CertificateArn': CERTIFICATE, 'EndpointType': 'REGIONAL', 'SecurityPolicy': 'TLS_1_2'}])
root = next((m for m in api.get_api_mappings(DomainName=DOMAIN).get('Items', [])
             if not m.get('ApiMappingKey')), None)
if root and (root['ApiId'] != api_id or root['Stage'] != '$default'):
    raise SystemExit('Já existe outro site mapeado neste domínio. O registro DNS foi preservado.')
if not root:
    api.create_api_mapping(DomainName=DOMAIN, ApiId=api_id, Stage='$default')

target = domain['DomainNameConfigurations'][0]
records = dns.list_resource_record_sets(HostedZoneId=zone['Id'], StartRecordName=DOMAIN,
                                        StartRecordType='A', MaxItems='1')['ResourceRecordSets']
record = {'Name': DOMAIN + '.', 'Type': 'A', 'AliasTarget': {
    'HostedZoneId': target['HostedZoneId'], 'DNSName': target['ApiGatewayDomainName'],
    'EvaluateTargetHealth': False}}
if records and records[0]['Name'] == record['Name'] and records[0]['Type'] == 'A':
    existing = records[0].get('AliasTarget', {})
    if existing.get('DNSName', '').rstrip('.') != record['AliasTarget']['DNSName'].rstrip('.'):
        raise SystemExit('Já existe um registro A para outro destino. O registro foi preservado.')
else:
    dns.change_resource_record_sets(HostedZoneId=zone['Id'], ChangeBatch={'Changes': [
        {'Action': 'CREATE', 'ResourceRecordSet': record}]})
print('Site configurado. Abra https://' + DOMAIN + '/ depois que o DNS atualizar.')
