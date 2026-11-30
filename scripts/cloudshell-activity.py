import boto3, json, pathlib, zipfile, io, time, urllib.request, getpass, subprocess

REGION='us-east-1'
POOL='us-east-1_Qf2LuqNQc'
CLIENT='36smn07et8u64bucdmamb12sd0'
DOMAIN='shamyracarvalho.dunga.web.ufersa.dev.br'
base=pathlib.Path(__file__).resolve().parent
session=boto3.Session(region_name=REGION)
gateway=session.client('apigatewayv2')
lam=session.client('lambda')
cognito=session.client('cognito-idp')
s3=session.client('s3')
cf=session.client('cloudfront')
backup=base/('backup-'+str(int(time.time())))
backup.mkdir(mode=0o700)

def wait_function(name):
    for _ in range(60):
        result=lam.get_function_configuration(FunctionName=name)
        if result.get('LastUpdateStatus')=='Failed': raise RuntimeError('Falha ao atualizar '+name)
        if result.get('LastUpdateStatus')!='InProgress' and result.get('State')!='Pending': return
        time.sleep(2)
    raise RuntimeError('Tempo excedido ao atualizar '+name)

def update_function(name,filename,handler,variables):
    previous=lam.get_function(FunctionName=name)
    urllib.request.urlretrieve(previous['Code']['Location'],str(backup/(name+'.zip')))
    settings_file=backup/(name+'-settings.json')
    settings_file.write_text(json.dumps(previous['Configuration']))
    settings_file.chmod(0o600)
    wait_function(name)
    lam.update_function_code(FunctionName=name,ZipFile=(base/filename).read_bytes())
    wait_function(name)
    env=previous['Configuration'].get('Environment',{}).get('Variables',{}).copy()
    env.update(variables)
    lam.update_function_configuration(FunctionName=name,Handler=handler,Timeout=29,Environment={'Variables':env})
    wait_function(name)

api=next((a for a in gateway.get_apis()['Items'] if a['Name']=='chat-ufersa'),None)
if not api: raise RuntimeError('API chat-ufersa não encontrada.')
api_id=api['ApiId']
stages=gateway.get_stages(ApiId=api_id)['Items']
stage=next((s['StageName'] for s in stages if s['StageName']=='production'),stages[0]['StageName'])
websocket=api['ApiEndpoint']+'/'+stage
custom=False
for domain in gateway.get_domain_names().get('Items',[]):
    name=domain['DomainName']
    if name=='api.'+DOMAIN:
        for mapping in gateway.get_api_mappings(DomainName=name).get('Items',[]):
            if mapping['ApiId']==api_id and mapping['Stage']==stage:
                websocket='wss://'+name+('/'+mapping['ApiMappingKey'] if mapping.get('ApiMappingKey') else '')
                custom=True

distributions=[]
try:
    for page in cf.get_paginator('list_distributions').paginate():
        distributions.extend(page.get('DistributionList',{}).get('Items',[]))
except Exception as error:
    if getattr(error,'response',{}).get('Error',{}).get('Code') not in ['AccessDenied','AccessDeniedException']: raise
    print('CloudFront: consulta indisponível nesta conta. Vamos selecionar o bucket do frontend.')
if not distributions:
    buckets=session.client('s3').list_buckets()['Buckets']
    for i,b in enumerate(buckets): print(str(i+1)+': '+b['Name'])
    if not buckets: raise RuntimeError('Nenhum bucket encontrado.')
    selected=int(input('Número do bucket que hospeda SEU frontend: '))-1
    name=buckets[selected]['Name']
    distributions=[{'Id':None,'DomainName':DOMAIN,'Aliases':{'Items':[DOMAIN]},'Origins':{'Items':[{'Id':'frontend','DomainName':name+'.s3.amazonaws.com','OriginPath':''}]},'DefaultCacheBehavior':{'TargetOriginId':'frontend'}}]
distribution=next((d for d in distributions if DOMAIN in d.get('Aliases',{}).get('Items',[])),None)
if not distribution:
    try:
        target=subprocess.check_output(['dig','+short','CNAME',DOMAIN],text=True).strip().rstrip('.')
        distribution=next((d for d in distributions if d['DomainName']==target),None)
    except Exception: pass
if not distribution:
    for i,d in enumerate(distributions): print(str(i+1)+': '+d['Id']+' '+d['DomainName']+' '+str(d.get('Aliases',{}).get('Items',[])))
    if not distributions: raise RuntimeError('Nenhum CloudFront encontrado para hospedar o frontend.')
    distribution=distributions[int(input('Qual distribuição é do seu projeto? Digite o número: '))-1]
origin=next((o for o in distribution['Origins']['Items'] if o['Id']==distribution['DefaultCacheBehavior']['TargetOriginId']),None)
if not origin or '.s3' not in origin['DomainName']: raise RuntimeError('A origem principal não é S3. Não foi alterada. Envie esta mensagem para adaptar a publicação.')
bucket=origin['DomainName'].split('.s3')[0]
prefix=origin.get('OriginPath','').strip('/')
oldenv=lam.get_function_configuration(FunctionName='chat-gemini-ufersa').get('Environment',{}).get('Variables',{})
key=next((oldenv[k] for k in ['GEMINI_API_KEY','GOOGLE_API_KEY','API_KEY'] if oldenv.get(k)),None)
if not key:
    key=getpass.getpass('Chave do Gemini (entrada oculta, não envie no chat): ').strip()
if not key: raise RuntimeError('Chave do Gemini não informada.')
model=oldenv.get('GEMINI_MODEL') or oldenv.get('MODEL_NAME') or 'gemini-2.5-flash'
model=input('Modelo Gemini ['+model+'] (Enter para manter): ').strip() or model
print('Atualizando autenticação e chat. Cópias anteriores salvas em '+str(backup))
update_function('auth-cognito-ufersa','auth.zip','authorizer.handler',{'USER_POOL_ID':POOL,'CLIENT_ID':CLIENT})
update_function('chat-gemini-ufersa','chat.zip','index.handler',{'GEMINI_API_KEY':key,'GEMINI_MODEL':model,'MANAGEMENT_ENDPOINT':api['ApiEndpoint'].replace('wss://','https://')+'/'+stage})
deployment=gateway.create_deployment(ApiId=api_id,Description='Integração da atividade com Cognito e Gemini')
if not next(s for s in stages if s['StageName']==stage).get('AutoDeploy'):
    gateway.update_stage(ApiId=api_id,StageName=stage,DeploymentId=deployment['DeploymentId'])
pool=cognito.describe_user_pool(UserPoolId=POOL)['UserPool']
login='https://'+pool['Domain']+'.auth.'+REGION+'.amazoncognito.com'
client=cognito.describe_user_pool_client(UserPoolId=POOL,ClientId=CLIENT)['UserPoolClient']
urls=['https://'+DOMAIN+'/','https://'+distribution['DomainName']+'/','http://localhost:5180/']
cognito.update_user_pool_client(UserPoolId=POOL,ClientId=CLIENT,AllowedOAuthFlowsUserPoolClient=True,AllowedOAuthFlows=['code'],AllowedOAuthScopes=['openid','email','profile'],SupportedIdentityProviders=['COGNITO'],CallbackURLs=list(dict.fromkeys(client.get('CallbackURLs',[])+urls)),LogoutURLs=list(dict.fromkeys(client.get('LogoutURLs',[])+urls)),PreventUserExistenceErrors='ENABLED')
config={'cognitoDomain':login,'clientId':CLIENT,'websocketUrl':websocket}
(base/'frontend'/'config.js').write_text('window.CHAT_CONFIG = '+json.dumps(config)+';')
types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8'}
for file in (base/'frontend').iterdir():
    object_key=(prefix+'/' if prefix else '')+file.name
    try: (backup/('frontend-'+file.name)).write_bytes(s3.get_object(Bucket=bucket,Key=object_key)['Body'].read())
    except s3.exceptions.ClientError as error:
        if error.response['Error']['Code'] not in ['NoSuchKey','404']: raise
    s3.put_object(Bucket=bucket,Key=object_key,Body=file.read_bytes(),ContentType=types.get(file.suffix,'application/octet-stream'),CacheControl='no-store')
if distribution.get('Id'):
    try: cf.create_invalidation(DistributionId=distribution['Id'],InvalidationBatch={'CallerReference':str(time.time_ns()),'Paths':{'Quantity':1,'Items':['/*']}})
    except Exception: print('Cache CloudFront não atualizado: a publicação no S3 terminou, mas a versão anterior pode permanecer no cache.')
else: print('Não foi possível invalidar o cache CloudFront com esta sessão. A atualização do site depende da configuração/cache existente.')
print('\nPUBLICADO: https://'+DOMAIN+'/')
print('Alternativa CloudFront: https://'+distribution['DomainName']+'/')
print('WebSocket configurado: '+websocket)
if not custom: print('PENDENTE PARA O DNS EXIGIDO: o API Gateway ainda não tem o domínio api.'+DOMAIN+'. O teste inicial usa execute-api.')
print('Agora abra o site, faça login e envie uma pergunta. A publicação ainda precisa desse teste real.')
