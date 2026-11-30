const examples = [
  ['f1','found','Caderno de anotações','Livros e materiais','Biblioteca','Caderno com capa verde, encontrado sobre uma mesa no primeiro andar. Sem nome na capa.','notebook'],
  ['f2','found','Garrafa térmica lilás','Acessórios','Restaurante universitário','Garrafa térmica de aproximadamente 500 ml, deixada em uma das mesas do restaurante.','bottle'],
  ['f3','found','Molho de chaves','Chaves','Estacionamento','Três chaves com um chaveiro amarelo. Encontradas próximas à entrada do estacionamento.','keys'],
  ['f4','found','Fone de ouvido sem fio','Eletrônicos','Bloco de salas de aula','Estojo branco com os dois fones. Encontrado em uma sala após a última aula da tarde.','earbuds'],
  ['l1','lost','Carteira marrom','Acessórios','Centro de convivência','Perdi uma carteira pequena de couro marrom. Há documentos no meu nome dentro dela.','wallet'],
  ['l2','lost','Óculos de grau','Acessórios','Biblioteca','Óculos com armação redonda escura. Podem estar em um estojo bege na biblioteca.','glasses'],
];
export const seed = examples.map(([id,type,title,category,location,description,illustration], i) => ({ pk: `item#${id}`, kind: 'item', id, type, title, category, location, description, illustration, date: new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Fortaleza' }).format(new Date(Date.now()-i*86400000)), status: type === 'found' ? 'available' : 'searching', ownerId: 'example-author', ownerName: 'Comunidade · exemplo', createdAt: new Date(Date.now()-i*3600000).toISOString(), version: 1, example: true, imageKey: '' }));
