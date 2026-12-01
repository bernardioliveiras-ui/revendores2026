import test from 'node:test';
import assert from 'node:assert/strict';
import { load, memoryDb, operators, table } from './runtime-loader.mjs';

const schema = {
  purchases: table('id','orderNumber','postalCode','street','number','complement','district','asaasCustomerId','asaasPaymentId','asaasInvoiceUrl','updatedAt'),
};
const order = {
  id:'purchase-123',orderNumber:'MIXMX4J7TRPFB4D',postalCode:'06400000',street:'Alameda Rio Negro',number:'585',complement:'Torre A, sala 12',district:'Alphaville',city:'Barueri',state:'SP',
  asaasCustomerId:'cus_123',asaasPaymentId:'pay_123',asaasInvoiceUrl:'https://www.asaas.com/i/example',updatedAt:'2026-12-01T00:00:00.000Z',
};
const config={configured:true,environment:'production',apiKey:'never-real',baseUrl:'https://api.asaas.com/v3'};
const headers={origin:'https://lord.example',host:'lord.example','content-type':'application/json'};

function fixture({row={...order},payment={},environment='production',deny=false}={}) {
  const state=memoryDb(schema,{purchases:[{...row}]});
  const calls=[];
  class AsaasRequestError extends Error { constructor(message,status=502){super(message);this.status=status;} }
  const {POST}=load('app/api/admin/orders/sync-address/route.ts',{
    'drizzle-orm':operators,
    '@/db':{getDb:()=>state.db},
    '@/db/schema':schema,
    '@/lib/auth':{requireAdmin:async()=>{if(deny)throw Error('FORBIDDEN');return {id:'admin-1'}}},
    '@/lib/asaas':{
      AsaasRequestError,
      getAsaasConfig:()=>({...config,environment}),
      getPayment:async(id)=>{calls.push(['payment',id]);return {id,customer:'cus_123',externalReference:'purchase-123',...payment};},
      updateCheckoutCustomerAddress:async(id,address,usedConfig)=>{calls.push(['address',id,address,usedConfig]);return {id};},
    },
  });
  const send=(body={purchaseId:'purchase-123'},extraHeaders={})=>POST(new Request('https://lord.example/api/admin/orders/sync-address',{method:'POST',headers:{...headers,...extraHeaders},body:JSON.stringify(body)}));
  return {state,calls,send};
}

test('BKO sincroniza endereço salvo no pedido ao cadastro correto do cliente Asaas',async()=>{
  const f=fixture();
  const response=await f.send();
  assert.equal(response.status,200);
  assert.deepEqual(f.calls[0],['payment','pay_123']);
  assert.deepEqual(f.calls[1],['address','cus_123',{
    postalCode:'06400000',street:'Alameda Rio Negro',number:'585',complement:'Torre A, sala 12',district:'Alphaville',
  },config]);
  assert.equal((await response.json()).updated,true);
});

test('não sincroniza se pedido, pagamento e cliente Asaas não correspondem',async()=>{
  const f=fixture({payment:{externalReference:'outro-pedido'}});
  const response=await f.send();
  assert.equal(response.status,409);
  assert.equal(f.calls.filter(c=>c[0]==='address').length,0);
});

test('não sincroniza endereço incompleto ou origem não autorizada',async()=>{
  const incomplete=fixture({row:{...order,postalCode:'',street:''}});
  assert.equal((await incomplete.send()).status,422);
  assert.equal(incomplete.calls.length,0);
  const badOrigin=fixture();
  assert.equal((await badOrigin.send({purchaseId:'purchase-123'},{origin:'https://evil.example'})).status,403);
  assert.equal(badOrigin.calls.length,0);
});

test('não consulta a conta errada quando ambiente da cobrança diverge',async()=>{
  const f=fixture({environment:'sandbox'});
  const response=await f.send();
  assert.equal(response.status,409);
  assert.equal(f.calls.length,0);
});

test('rota de sincronização de endereço exige usuário BKO autenticado',async()=>{
  const f=fixture({deny:true});
  const response=await f.send();
  assert.equal(response.status,403);
  assert.equal(f.calls.length,0);
});

test('mapeamento Asaas usa os nomes de campos oficiais e formata o CEP',()=>{
  const {buildAsaasCustomerAddressFields}=load('lib/asaas.ts',{'@/lib/env':{getOptionalEnv:()=>undefined}});
  assert.deepEqual(buildAsaasCustomerAddressFields({postalCode:'06400-000',street:'Alameda Rio Negro',number:'585',complement:'Torre A, sala 12',district:'Alphaville'}),{
    address:'Alameda Rio Negro',addressNumber:'585',complement:'Torre A, sala 12',province:'Alphaville',postalCode:'06400-000',
  });
});

test('novo checkout envia endereço ao criar cliente Asaas com campos oficiais',async(t)=>{
  const {createCheckoutCustomer}=load('lib/asaas.ts',{'@/lib/env':{getOptionalEnv:key=>key==='ASAAS_API_KEY'?'test-api-key':key==='ASAAS_ENVIRONMENT'?'production':undefined}});
  const originalFetch=globalThis.fetch;
  t.after(()=>{globalThis.fetch=originalFetch;});
  const calls=[];
  globalThis.fetch=async(url,init={})=>{
    calls.push({url:String(url),init});
    if(calls.length===1)return Response.json({data:[]});
    return Response.json({id:'cus_created'});
  };
  const customer=await createCheckoutCustomer({
    purchaseId:'purchase-new',name:'Cliente Teste',cpfCnpj:'12345678901',email:'cliente@example.test',phone:'11999999999',
    address:{postalCode:'06400000',street:'Alameda Rio Negro',number:'585',complement:'Torre A',district:'Alphaville'},
  });
  assert.equal(customer.id,'cus_created');
  assert.equal(calls.length,2);
  const payload=JSON.parse(calls[1].init.body);
  assert.deepEqual({address:payload.address,addressNumber:payload.addressNumber,complement:payload.complement,province:payload.province,postalCode:payload.postalCode},
    {address:'Alameda Rio Negro',addressNumber:'585',complement:'Torre A',province:'Alphaville',postalCode:'06400-000'});
});
