# Reencontra · Achados e Perdidos UFERSA

Sistema acadêmico de Shamyra de Fátima Saraiva Carvalho para registrar, consultar e devolver objetos perdidos ou encontrados na UFERSA.

| Serviço | Endereço previsto |
| --- | --- |
| Aplicação | `https://www.shamyracarvalho.dunga.web.ufersa.dev.br/` |
| API de persistência | `https://api.shamyracarvalho.dunga.web.ufersa.dev.br/api` |
| Chat autenticado | `wss://chat.shamyracarvalho.dunga.web.ufersa.dev.br` |

## Experimentar agora

Abra um terminal nesta pasta e execute:

```powershell
npm ci
npm run dev
```

Abra [http://localhost:5180](http://localhost:5180). O modo local mostra um aviso permanente e usa registros de exemplo identificados nos cartões. É possível criar objetos, editar os próprios registros, pedir devolução, alternar para a administração e concluir a entrega. Os dados ficam em `.local/data.json` e as fotos em `.local/photos/`, apenas neste computador.

O botão **Experimentar administração** existe somente nesse modo. O chat usa o login do Cognito e o agente executado na AWS.

## Funcionalidades

- Painel com indicadores calculados a partir dos registros.
- Objetos encontrados e perdidos, pesquisa por texto e filtros por categoria, local e situação.
- Cadastro de objetos com título, descrição, local, data e fotografia opcional.
- Otimização de fotografias no navegador e armazenamento separado dos dados.
- Detalhes, edição, encerramento e remoção dos próprios registros.
- Solicitações privadas de devolução com informações para identificar a propriedade.
- Aprovação, recusa e confirmação de entrega pela administração.
- Perfil acadêmico: discente, docente ou técnico-administrativo.
- Administração de registros e bloqueio/reativação de perfis da aplicação.
- Login e cadastro gerenciados pelo Cognito, com código de autorização e PKCE.
- Assistente Strands com memória de conversa, hora de Brasília e WebSocket autenticado pelo Cognito.

O sistema aceita **uma solicitação ativa por objeto de cada vez**. Enquanto ela é analisada, o objeto fica em análise. A recusa ou o cancelamento libera o item para outra solicitação. Aprovar não marca como devolvido; isso acontece somente após a confirmação da entrega.

## Arquitetura implementada

```text
Navegador
  ├─ CloudFront → S3 privado → frontend
  ├─ Cognito → código + PKCE → access token
  ├─ /api/* → CloudFront sem cache → API Node.js na EC2
  │                                      ├─ DynamoDB: usuários, objetos, solicitações
  │                                      └─ S3 privado: fotografias via URLs temporárias
  └─ WebSocket → API Gateway
                     ├─ $connect → Lambda authorizer → valida JWT Cognito
                     ├─ Lambda → DynamoDB: conexão e expiração
                     └─ $default → Lambda → Strands → Bedrock
                                      └─ Management API → WebSocket → frontend
```

O backend principal roda em uma EC2 `t3.micro`, com EBS de 8 GB e Docker. Ele usa um endereço IP estável, acesso pelo Systems Manager e nenhuma porta SSH aberta. O grupo de segurança aceita a porta da API somente dos IPs de origem do CloudFront; um segredo adicional identifica as chamadas da distribuição.

Os acessos do navegador usam HTTPS/WSS. Nesta versão acadêmica, o trecho CloudFront → EC2 usa HTTP protegido por restrição de origem e segredo compartilhado; não há TLS nesse trecho. Para uma implantação que exija criptografia em todo o percurso, será necessário adicionar uma origem HTTPS ou uma origem privada adequada.

## Publicação no AWS Academy

A configuração de exemplo seleciona `chatProvider: "strands"` e usa o Amazon Nova Lite da avaliação. O script de implantação empacota o agente Python para o Lambda. Use Python com `pip` e acesso ao PyPI. Se necessário, indique o executável pelo ambiente `STRANDS_PYTHON`. O acesso do CloudFront ao bucket privado do site usa uma OAI com permissão de leitura.

### 1. Iniciar o laboratório

No Learner Lab, clique em **Start Lab** e aguarde o indicador ficar verde. A sessão precisa permanecer ativa durante a publicação. Verifique em **IAM → Roles** se existe `LabRole` e, na configuração de uma instância, se está disponível `LabInstanceProfile`.

O projeto foi preparado para reutilizar esses recursos. Ele não cria papéis IAM quando os nomes existentes são informados. As permissões e os serviços disponíveis variam entre laboratórios: se CloudFront, Cognito, Secrets Manager ou outro serviço estiver bloqueado, será necessário conferir a restrição com o professor. A configuração não contorna as permissões do Academy.

### 2. Solicitar o certificado

No console da AWS, use a região **N. Virginia / us-east-1** e abra **AWS Certificate Manager → Request certificate → Public certificate**.

Inclua os três nomes exatos no certificado:

```text
www.shamyracarvalho.dunga.web.ufersa.dev.br
api.shamyracarvalho.dunga.web.ufersa.dev.br
chat.shamyracarvalho.dunga.web.ufersa.dev.br
```

Selecione **DNS validation**. O ACM fornecerá registros **CNAME**, cada um com **Name / Nome** e **Value / Valor**. Envie esses registros ao responsável pelo domínio para que ele os crie. Esses dados de validação DNS podem ser compartilhados com o responsável; não envie suas credenciais AWS.

Aguarde o certificado aparecer como **Issued / Emitido** e copie seu **ARN**. Em `us-east-1`, o mesmo certificado pode cobrir os três nomes.

### 3. Preencher a configuração

Crie `deploy.local.json` com base no exemplo do projeto:

```powershell
Copy-Item deploy.example.json deploy.local.json
```

Preencha `frontendCertificateArn` e `chatCertificateArn` com o ARN do certificado emitido. A configuração final usa:

```json
{
  "stackName": "reencontra-shamyra",
  "region": "us-east-1",
  "profile": "default",
  "frontendDomain": "www.shamyracarvalho.dunga.web.ufersa.dev.br",
  "persistenceDomain": "api.shamyracarvalho.dunga.web.ufersa.dev.br",
  "chatDomain": "chat.shamyracarvalho.dunga.web.ufersa.dev.br",
  "frontendCertificateArn": "ARN_DO_CERTIFICADO_EMITIDO",
  "chatCertificateArn": "ARN_DO_CERTIFICADO_EMITIDO",
  "existingLambdaRoleName": "LabRole",
  "existingInstanceProfileName": "LabInstanceProfile",
  "instanceType": "t3.micro",
  "chatProvider": "strands",
  "bedrockModelId": "amazon.nova-lite-v1:0"
}
```

Para testar com os endereços temporários da AWS, deixe vazios os campos de domínios e dos certificados. O script configurará o endereço CloudFront como callback do Cognito.

### 4. Publicar sem salvar as credenciais

Na pasta do projeto:

```powershell
npm test
npm run deploy:lab
```

O terminal solicitará separadamente:

```text
aws_access_key_id
aws_secret_access_key
aws_session_token
```

Copie os valores em **Learner Lab → AWS Details → AWS CLI**. Cole somente o valor de cada campo, sem o nome, sem `=` e sem aspas. A entrada fica oculta; as credenciais permanecem na memória do processo e não são gravadas pelo projeto. Não cole esses valores no chat. Renove-os a cada nova sessão do laboratório.

O script gera os pacotes, cria/atualiza a infraestrutura CloudFormation, aguarda o CloudFront, inicia a API na EC2 e envia o frontend. Essa etapa pode levar vários minutos e consumir os créditos do laboratório. Não finalize a sessão durante a execução.

As saídas ficam em `deployment-outputs.json`, que contém os identificadores e endereços públicos, sem chaves. O modo de demonstração e os exemplos locais não são publicados no banco AWS: o catálogo começa vazio.

Para uma conta pessoal, é possível usar um perfil AWS existente com `npm run deploy`. Deixe os campos de papéis existentes vazios para criar papéis específicos da aplicação; isso exige permissão IAM. Essa alternativa deve ser revisada antes de usar fora do laboratório.

### 5. Configurar o DNS de tráfego

Depois da publicação, crie os registros com o responsável pelo domínio:

| Tipo | Nome | Valor nos outputs |
| --- | --- | --- |
| CNAME | `www.shamyracarvalho.dunga.web.ufersa.dev.br` | `CloudFrontDomain` |
| CNAME | `api.shamyracarvalho.dunga.web.ufersa.dev.br` | `CloudFrontDomain` |
| CNAME | `chat.shamyracarvalho.dunga.web.ufersa.dev.br` | `ApiDnsTarget` |

Os valores são hostnames, sem protocolo e sem caminho. Esses registros são diferentes dos CNAME de validação do certificado; mantenha também os registros do ACM para renovação. Se houver Cloudflare, use **DNS only**, sem proxy.

### 6. Configurar a chave para o chat antigo com Gemini

Esta etapa é para a configuração `chatProvider: "gemini"` das avaliações 08 e 09. Crie uma chave no [Google AI Studio](https://aistudio.google.com/api-keys) e execute:

```powershell
npm run secret:lab
```

Informe as três credenciais temporárias da sessão e, depois, a chave do Gemini. Ela será salva no Secrets Manager. Nada é gravado no frontend. O cache da Lambda leva até um minuto para atualizar uma chave alterada.

### 7. Criar os usuários e o administrador

Abra o site publicado e clique em **Entrar na conta**. O Cognito oferece cadastro, confirmação de e-mail e recuperação de senha. Depois de entrar, preencha **Meu perfil**.

Para tornar sua conta administradora, no console Cognito abra o pool indicado em `UserPoolId`, entre em **Users / Usuários**, selecione seu usuário e adicione-o ao grupo **Administradores**. Se a permissão do laboratório impedir essa ação, peça ao professor para verificar. Saia e entre novamente no site para receber um token com a nova associação de grupo.

Escolher “Docente” ou “Técnico-administrativo” no perfil não concede privilégios de administrador. O bloqueio implementado é do perfil dentro da aplicação, não uma exclusão da identidade no Cognito. Usuários já conectados ao chat permanecem sujeitos à validade do token; o chat não consulta os perfis privados nem executa ações no catálogo.

## Demonstração da Avaliação 15

1. Abra `https://www.shamyracarvalho.dunga.web.ufersa.dev.br/` e mantenha a barra de endereço visível.
2. Abra **F12 → Network / Rede**, ative **Preserve log / Preservar registro** e faça login.
3. Cadastre ou edite um item. Mostre a requisição em `api.shamyracarvalho.dunga.web.ufersa.dev.br` e recarregue para confirmar a alteração.
4. Entre em **Assistente virtual**. Filtre a rede por **WS** e selecione a conexão com `chat.shamyracarvalho.dunga.web.ufersa.dev.br`.
5. Mostre o hostname e o status **101 Switching Protocols** na abertura da conexão. Mantenha o valor do token fora das capturas.
6. Envie “Perdi uma garrafa azul no bloco de aulas”. Depois, na mesma conexão, envie “Onde eu disse que perdi?”. Confira se o agente lembra o local informado.
7. Pergunte a hora atual em Brasília e confira a hora e a fonte na resposta do assistente.

## API principal

Todas as rotas abaixo passam pela origem EC2, em `/api`. Chamadas protegidas usam `Authorization: Bearer ACCESS_TOKEN`. O servidor confere a assinatura, a expiração, o tipo do token e o cliente Cognito; o grupo `Administradores` define as ações administrativas.

| Método e caminho | Finalidade | Acesso |
| --- | --- | --- |
| `GET /api/items` | Catálogo com URLs temporárias de fotos | Público |
| `POST /api/items` | Cadastrar encontrado/perdido | Autenticado |
| `PUT /api/items/:id` | Editar ou encerrar (`action: close`) | Autor ou administrador |
| `DELETE /api/items/:id` | Remoção lógica | Autor ou administrador |
| `GET /api/me` | Perfil atual | Autenticado |
| `PUT /api/me` | Atualizar nome e vínculo acadêmico | Próprio usuário |
| `GET /api/requests` | Solicitações próprias ou todas para administração | Autenticado |
| `POST /api/requests` | Solicitar devolução | Autenticado, outro autor |
| `PATCH /api/requests/:id` | Aprovar, recusar, concluir ou cancelar | Administrador; cancelamento pelo solicitante |
| `GET /api/users` | Perfis cadastrados | Administrador |
| `PATCH /api/users/:id` | Bloquear ou reativar perfil | Administrador |
| `POST /api/uploads` | Obter endereço temporário para enviar foto | Autenticado |

Cada entidade tem seu próprio registro no DynamoDB. Alterações de objeto/solicitação são transacionais e usam controle de versão para impedir reservas concorrentes. Fotografias são privadas e não entram no banco: apenas a chave do objeto S3 é armazenada.

O catálogo público contém descrições, nomes de quem publicou e fotos. Informações fornecidas para comprovar a propriedade ficam acessíveis somente ao solicitante e à administração. Oriente os usuários a não publicar documentos completos ou contatos privados na descrição pública.

## Testar, revisar e atualizar

```powershell
npm test
npm run build
```

Os testes locais cobrem permissões, datas e imagens inválidas, gravação em disco, solicitações concorrentes, privacidade dos pedidos, aprovação/entrega, bloqueio de contas, JWT/origens inválidos, expiração, erros do Gemini e configuração da infraestrutura. Eles substituem os serviços AWS por implementações de teste e não comprovam uma implantação real.

O build gera `dist/`, `.build/api.cjs`, `.build/lambda.zip` e `.build/template.json`. Para publicar alterações use novamente `npm run deploy:lab`; a API é atualizada pelo Systems Manager, sem abrir SSH.

Esta versão carrega até 1000 registros por tipo e foi dimensionada para uma atividade acadêmica. O índice do DynamoDB tem consistência eventual; uma atualização pode levar um instante para aparecer no catálogo. Para volumes maiores, é necessário adicionar paginação e indexação de busca.

## Problemas comuns

| Problema | Verificar |
| --- | --- |
| Credenciais inválidas ou expiradas | Start Lab e novos valores em AWS Details; sempre inclua o session token. |
| `AccessDenied` ou serviço não autorizado | Restrições do Learner Lab e permissões do LabRole. Não substitua por credenciais de terceiros. |
| Stack em `ROLLBACK_COMPLETE` | Confira o evento que falhou no CloudFormation; resolva o motivo antes de remover e recriar a stack. |
| CloudFront retorna 502/503 para `/api` | EC2 ligada, EIP, porta 8080, prefix list, Docker e `reencontra.service`. |
| API não inicia | Systems Manager → Run Command; logs `sudo journalctl -u reencontra` e `sudo docker logs reencontra-api` na sessão da instância. |
| Erro no login | Callback exato com `/` final, certificado emitido, domínio correto e sessão Cognito. |
| Foto não envia | CORS do bucket, foto otimizada até 2 MB e permissões S3 do papel da EC2. |
| WebSocket não conecta | Subdomínio `api`, CNAME, certificado e token de acesso válido. |
| Gemini sem resposta | Chave no Secrets Manager, modelo disponível, cota e logs da Lambda. |

## Arquivos e GitHub

| Pasta | Conteúdo |
| --- | --- |
| `frontend/` | Interface, login PKCE, catálogo, formulários, área administrativa e assistente. |
| `backend/` | API HTTP, regras de negócio, persistência local/AWS, fotos e Lambdas do chat. |
| `infrastructure/` | Recursos CloudFormation e base do chat. |
| `scripts/` | Prévia, build, publicação e entrada oculta de credenciais do laboratório. |
| `tests/` | Verificações automatizadas. |

O nome de repositório informado na descrição é **web-2026-2-shamyra**, na conta **Shamyracarvalhoo**. O repositório remoto ainda precisa ser criado ou vinculado. Antes de enviar, confira o `.gitignore`: não envie `.local/`, credenciais, `deploy.local.json`, `node_modules/` ou saídas de publicação.

## Encerrar os recursos

Depois da atividade, siga as orientações do professor para desligar ou excluir a infraestrutura e preservar os créditos. A EC2, EBS, IPv4 público, Secrets Manager e demais serviços podem consumir o orçamento do laboratório. Parar a EC2 não remove os outros recursos.

Na exclusão da stack, o bucket do frontend, o bucket de fotos, a tabela principal e o segredo Gemini são retidos para evitar perda acidental. O bucket de artefatos é criado fora da stack e também permanece. Confira os conteúdos e remova os recursos retidos somente quando não forem mais necessários. Os certificados e registros DNS são gerenciados separadamente.

## Referências técnicas

- [Cognito: código de autorização e PKCE](https://docs.aws.amazon.com/cognito/latest/developerguide/authorization-endpoint.html)
- [API Gateway: Lambda authorizer em WebSockets](https://docs.aws.amazon.com/apigateway/latest/developerguide/apigateway-websocket-api-lambda-auth.html)
- [API Gateway: gerenciamento das conexões](https://docs.aws.amazon.com/apigateway/latest/developerguide/apigateway-how-to-call-websocket-api-connections.html)
- [CloudFront: cabeçalhos de origem](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/add-origin-custom-headers.html)
- [ACM: validação de certificados por DNS](https://docs.aws.amazon.com/acm/latest/userguide/dns-validation.html)
- [Gemini: geração de conteúdo](https://ai.google.dev/api/generate-content)
