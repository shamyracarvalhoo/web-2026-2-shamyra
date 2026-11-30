# Achados e Perdidos UFERSA

Aplicativo web mobile para registrar objetos perdidos ou encontrados no campus da UFERSA.
Projeto final da disciplina de Desenvolvimento Web Mobile (2026.2).

## Funcionalidades
- Login com validação de e-mail institucional (@ufersa.edu.br / @alunos.ufersa.edu.br)
- Listagem de itens com busca e filtro (perdido / encontrado)
- Cadastro e edição de itens com validação de formulário
- Exclusão dos próprios anúncios
- Perfil do usuário
- Assistente que lembra o que o usuário perdeu e onde, e informa a hora de Brasília
- Layout responsivo para celular

## Arquitetura planejada na AWS
- **Amplify Hosting**: publica o site (www.)
- **Cognito**: autenticação com e-mail institucional e login com Google
- **API Gateway + Lambda + DynamoDB**: API REST de itens (api.)
- **API Gateway WebSocket + Lambda (Strands Agents)**: chat com memória, protegido por JWT do Cognito (chat.)
- **S3**: fotos de perfil

## Situação atual
O front-end está completo e funciona sozinho, guardando os dados no navegador (localStorage).
Para conectar ao back-end AWS, preencha `API_URL` e `CHAT_WS_URL` no objeto `CONFIG` em `index.html`.

## Como executar
Abra o `index.html` no navegador, ou publique a pasta no AWS Amplify Hosting.
