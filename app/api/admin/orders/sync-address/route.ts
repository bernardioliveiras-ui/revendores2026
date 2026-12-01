import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { purchases } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { getAsaasConfig, getPayment, updateCheckoutCustomerAddress, AsaasRequestError } from "@/lib/asaas";

export const runtime = "nodejs";

function validSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host") || new URL(request.url).host;
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    return parsed.host === host && (parsed.protocol === "https:" || parsed.hostname === "localhost");
  } catch {
    return false;
  }
}

function invoiceEnvironment(invoiceUrl?: string | null): "sandbox" | "production" | null {
  if (!invoiceUrl) return null;
  try {
    const host = new URL(invoiceUrl).hostname.toLowerCase();
    if (host === "sandbox.asaas.com" || host === "api-sandbox.asaas.com") return "sandbox";
    if (host === "www.asaas.com" || host === "asaas.com" || host === "api.asaas.com") return "production";
  } catch {
    return null;
  }
  return null;
}

export async function POST(request: Request) {
  try {
    await requireAdmin(request);
    if (!validSameOrigin(request)) return Response.json({ error: "Origem não autorizada." }, { status: 403 });

    const body = await request.json().catch(() => null) as { purchaseId?: unknown } | null;
    const purchaseId = typeof body?.purchaseId === "string" ? body.purchaseId.trim() : "";
    if (!purchaseId || purchaseId.length > 80) return Response.json({ error: "Selecione um pedido válido." }, { status: 400 });

    const [purchase] = await getDb().select({
      id: purchases.id,
      orderNumber: purchases.orderNumber,
      postalCode: purchases.postalCode,
      street: purchases.street,
      number: purchases.number,
      complement: purchases.complement,
      district: purchases.district,
      asaasCustomerId: purchases.asaasCustomerId,
      asaasPaymentId: purchases.asaasPaymentId,
      asaasInvoiceUrl: purchases.asaasInvoiceUrl,
    }).from(purchases).where(eq(purchases.id, purchaseId)).limit(1);

    if (!purchase) return Response.json({ error: "Pedido não encontrado." }, { status: 404 });
    const postalDigits = String(purchase.postalCode || "").replace(/\D/g, "");
    if (postalDigits.length !== 8 || !purchase.street?.trim() || !purchase.number?.trim() || !purchase.district?.trim()) {
      return Response.json({ error: "O pedido não possui CEP, rua, número e bairro completos. Corrija o endereço antes de sincronizar." }, { status: 422 });
    }

    const config = getAsaasConfig();
    if (!config.configured) return Response.json({ error: "Configure a chave da API Asaas nesta aplicação." }, { status: 503 });
    const orderEnvironment = invoiceEnvironment(purchase.asaasInvoiceUrl);
    if (orderEnvironment && orderEnvironment !== config.environment) {
      return Response.json({ error: "O ambiente da cobrança diverge da conta Asaas configurada. Não atualizei o cliente para evitar alterar um cadastro em outra conta." }, { status: 409 });
    }

    let customerId = purchase.asaasCustomerId || "";
    if (purchase.asaasPaymentId) {
      const payment = await getPayment(purchase.asaasPaymentId, config);
      if (payment.id !== purchase.asaasPaymentId || payment.externalReference !== purchase.id || !payment.customer || (customerId && payment.customer !== customerId)) {
        return Response.json({ error: "O vínculo entre pedido, cobrança e cliente não confere. Não alterei o cadastro no Asaas." }, { status: 409 });
      }
      customerId = payment.customer;
    }
    if (!customerId) {
      return Response.json({ error: "Este pedido não possui vínculo validado com um cliente Asaas. Confira o ID da cobrança antes de alterar qualquer cadastro." }, { status: 409 });
    }

    const customer = await updateCheckoutCustomerAddress(customerId, {
      postalCode: postalDigits,
      street: purchase.street,
      number: purchase.number,
      complement: purchase.complement || "",
      district: purchase.district,
    }, config);

    if (!purchase.asaasCustomerId) {
      await getDb().update(purchases).set({ asaasCustomerId: customer.id || customerId, updatedAt: new Date().toISOString() }).where(eq(purchases.id, purchase.id));
    }

    return Response.json({ updated: true, orderNumber: purchase.orderNumber, customerId: customer.id || customerId, message: "Endereço enviado ao cadastro do cliente no Asaas." }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof Error && error.message === "UNAUTHORIZED") return Response.json({ error: "Faça login novamente." }, { status: 401 });
    if (error instanceof Error && error.message === "FORBIDDEN") return Response.json({ error: "Acesso restrito ao BKO." }, { status: 403 });
    if (error instanceof AsaasRequestError) {
      const status = error.status === 400 || error.status === 422 ? 422 : error.status === 401 || error.status === 403 ? 503 : 502;
      return Response.json({ error: "O Asaas não aceitou a atualização do endereço. Confira a chave, ambiente e dados do cliente." }, { status });
    }
    console.error("asaas_customer_address_sync_failed");
    return Response.json({ error: "Não foi possível sincronizar o endereço com o Asaas." }, { status: 500 });
  }
}
