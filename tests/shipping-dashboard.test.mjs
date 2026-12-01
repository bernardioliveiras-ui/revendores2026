import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { shippingCounts, filterShippingPurchases } from '../lib/shipping-dashboard.mjs';

const p = (id, shippingStatus, extra={}) => ({id,orderNumber:id,name:'Priscila',city:'Barueri',state:'SP',paymentStatus:'paid',shippingStatus,trackingCode:null,...extra});
const rows=[p('A','separating'),p('B','shipped',{trackingCode:'AA123456789BR',postalEvent:'Objeto postado'}),p('C','delivered'),p('D','separating',{paymentStatus:'payment_pending'})];

test('expedição conta somente pedidos pagos e identifica etiquetas ausentes',()=>{
  assert.deepEqual(shippingCounts(rows),{separating:1,shipped:1,delivered:1,withoutLabel:1});
  assert.equal(filterShippingPurchases(rows,'AA123').length,1);
  assert.equal(filterShippingPurchases(rows,'priscila').length,4);
  assert.equal(filterShippingPurchases([p('E','separating',{street:'Rua das Flores',number:'25',district:'Centro',postalCode:'06400-000'})],'06400').length,1);
  assert.equal(filterShippingPurchases(rows,'outro').length,0);
});

test('a área BKO tem pesquisa, indicadores e acompanhamento do evento consultado',()=>{
  const source=readFileSync(new URL('../components/bko-shipping.tsx',import.meta.url),'utf8');
  for(const phrase of ['Aguardando expedição','Em trânsito','Entregues','Sem etiqueta','Ver endereço e rastreio','Endereço completo de entrega','Copiar endereço para etiqueta','Sincronizar endereço no Asaas','Última consulta'])assert.ok(source.includes(phrase),phrase);
  assert.match(source,/postalEvent/);
  assert.match(source,/postalIssue/);
  assert.match(source,/p\.postalCode/);
  assert.match(source,/p\.street/);
});

test('a compra avulsa não oferece liberação de acesso de revendedor',()=>{
  const source=readFileSync(new URL('../app/painel/portal-client.tsx',import.meta.url),'utf8');
  assert.match(source,/p\.kit !== "mix10-unit" && !p\.accessReleasedAt/);
  assert.match(source,/p\.kit !== "mix10-unit" && p\.accessReleasedAt/);
});

test('revendedor abre detalhes do rastreio com evento e horário real',()=>{
  const source=readFileSync(new URL('../app/painel/portal-client.tsx',import.meta.url),'utf8');
  assert.match(source,/Ver rastreamento/);
  assert.match(source,/aria-label="Etapas do rastreamento"/);
  assert.match(source,/selectedShipment\.postalCheckedAt/);
});

test('cartão do pedido usa só o botão para abrir rastreio e mantém Correios no modal',()=>{
  const source=readFileSync(new URL('../app/painel/portal-client.tsx',import.meta.url),'utf8');
  assert.doesNotMatch(source,/Consultar no site dos Correios/);
  assert.match(source,/Ver rastreamento/);
  assert.match(source,/Consultar nos Correios ↗/);
});

test('o painel do influenciador separa apuração de aprovação e pagamento',()=>{
  const source=readFileSync(new URL('../components/indicator-portal.tsx',import.meta.url),'utf8');
  for (const label of ['Cashback aprovado','Disponível para repasse','Cashback pago'])assert.ok(source.includes(label),label);
  assert.match(source,/Sem conciliação de repasses/);
});

test('BKO disponibiliza todos os campos de endereço de remessas manuais e vínculo Asaas dos pedidos',()=>{
  const overview=readFileSync(new URL('../app/api/admin/overview/route.ts',import.meta.url),'utf8');
  for(const field of ['postalCode','street','number','complement','district','city','state']){
    assert.ok(overview.includes(`${field}:resellerProfiles.${field}`),`perfil de revendedor: ${field}`);
    assert.ok(overview.includes(`${field}:profileByUser.get(shipment.userId)`),`remessa manual: ${field}`);
  }
  assert.match(overview,/asaasPaymentId:\s*purchases\.asaasPaymentId/);
});

test('Expedição oferece sincronização do endereço do cliente no Asaas sem misturar remessa manual',()=>{
  const source=readFileSync(new URL('../components/bko-shipping.tsx',import.meta.url),'utf8');
  assert.match(source,/\/api\/admin\/orders\/sync-address/);
  assert.match(source,/selected\.source !== "manual"/);
  assert.match(source,/Copiar endereço para etiqueta/);
});
