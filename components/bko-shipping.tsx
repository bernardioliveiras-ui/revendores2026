"use client";
import { useMemo, useState } from "react";
import { filterShippingPurchases, shippingCounts } from "@/lib/shipping-dashboard.mjs";

type ShippingPurchase = {
  id: string;
  orderNumber: string;
  name: string;
  kit: string;
  boxes: number;
  paymentStatus: string;
  shippingStatus: string;
  source?: "manual";
  stockCreditMode?: string;
  availableStock?: number;
  carrier?: string | null;
  trackingCode?: string | null;
  postalEvent?: string | null;
  postalEventAt?: string | null;
  postalAttemptAt?: string | null;
  postalCheckedAt?: string | null;
  postalIssue?: string | null;
  postalCode?: string | null;
  street?: string | null;
  number?: string | null;
  complement?: string | null;
  district?: string | null;
  city: string;
  state: string;
  asaasCustomerId?: string | null;
  asaasPaymentId?: string | null;
  productTotalCents?: number | null;
  shippingCents?: number | null;
  interestCents?: number | null;
  totalCents?: number;
  createdAt: string;
};

const statusName = (status: string) => status === "delivered" ? "Entregue" : status === "shipped" ? "Em trânsito" : "Em separação";
const checkedDate = (value?: string | null) => value && !Number.isNaN(Date.parse(value)) ? new Date(value).toLocaleString("pt-BR") : "Ainda não consultado";
const money = (cents?: number | null) => Number.isSafeInteger(cents) ? (Number(cents) / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : "—";

function deliveryAddress(p: ShippingPurchase) {
  const first = [p.street, p.number].filter(Boolean).join(", ");
  const streetLine = [first, p.complement].filter(Boolean).join(" · ");
  const districtLine = [p.district, [p.city, p.state].filter(Boolean).join("/")].filter(Boolean).join(" · ");
  const postal = p.postalCode ? `CEP ${p.postalCode.replace(/^(\d{5})(\d{3})$/, "$1-$2")}` : "";
  return [streetLine, districtLine, postal, "Brasil"].filter(Boolean).join("\n");
}

function hasDeliveryAddress(p: ShippingPurchase) {
  return Boolean(p.postalCode || p.street || p.number || p.district || p.city || p.state);
}

export function BkoShipping({ purchases, onStageChange, onSuspendLegacy, onRefresh }: {
  purchases: ShippingPurchase[];
  onStageChange: (purchaseId: string, status: "separating" | "shipped" | "delivered") => void;
  onSuspendLegacy?: (shipmentId: string, expectedStock: number) => void;
  onRefresh: () => Promise<void>;
}) {
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncNotice, setSyncNotice] = useState("");
  const [addressNotice, setAddressNotice] = useState("");
  const [copyingAddress, setCopyingAddress] = useState(false);
  const [syncingAddress, setSyncingAddress] = useState(false);
  const paid = useMemo(() => purchases.filter(p => p.paymentStatus === "paid"), [purchases]);
  const counts = useMemo(() => shippingCounts(purchases), [purchases]);
  const filtered: ShippingPurchase[] = useMemo(() => filterShippingPurchases(paid, search), [paid, search]);
  const selected = paid.find(p => p.id === selectedId);

  async function syncPostal() {
    if (syncing) return;
    setSyncing(true);
    setSyncNotice("");
    try {
      const response = await fetch("/api/admin/shipping/sync", { method: "POST", cache: "no-store" });
      const result = await response.json().catch(() => ({ error: "O servidor não respondeu corretamente." }));
      if (response.status === 401) { location.href = "/entrar"; return; }
      if (result.busy) { setSyncNotice("A consulta automática já está em andamento. Os dados serão atualizados em instantes."); return; }
      if (!response.ok && !Number.isInteger(result.selected)) throw Error(result.error || "Não foi possível consultar os Correios.");
      await onRefresh();
      setSyncNotice(`Consulta concluída: ${result.verified} com evento, ${result.waiting} aguardando evento, ${result.errors} com erro e ${result.skipped} ignorado(s).`);
    } catch (error) {
      setSyncNotice(error instanceof Error ? error.message : "Não foi possível consultar os Correios.");
    } finally {
      setSyncing(false);
    }
  }

  async function copySelectedAddress() {
    if (!selected || !hasDeliveryAddress(selected) || copyingAddress) return;
    setCopyingAddress(true);
    setAddressNotice("");
    try {
      await navigator.clipboard.writeText(deliveryAddress(selected));
      setAddressNotice("Endereço copiado. Cole na etiqueta dos Correios.");
    } catch {
      setAddressNotice("Não foi possível copiar automaticamente. Selecione e copie o endereço exibido.");
    } finally {
      setCopyingAddress(false);
    }
  }

  async function syncSelectedAddressWithAsaas() {
    if (!selected || selected.source === "manual" || syncingAddress) return;
    setSyncingAddress(true);
    setAddressNotice("");
    try {
      const response = await fetch("/api/admin/orders/sync-address", {
        method: "POST",
        headers: { "content-type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ purchaseId: selected.id }),
      });
      const result = await response.json().catch(() => ({ error: "O Asaas não respondeu corretamente." }));
      if (response.status === 401) { location.href = "/entrar"; return; }
      if (!response.ok) throw Error(result.error || "Não foi possível sincronizar o endereço com o Asaas.");
      setAddressNotice("Endereço de entrega sincronizado com o cadastro do cliente no Asaas.");
    } catch (error) {
      setAddressNotice(error instanceof Error ? error.message : "Não foi possível sincronizar o endereço com o Asaas.");
    } finally {
      setSyncingAddress(false);
    }
  }

  return <section className="portal-card bko-shipping-dashboard">
    <div className="card-title"><div><span className="section-kicker">LOGÍSTICA</span><h2>Expedição e rastreamento</h2><p>Pedidos pagos e remessas manuais de revendedores, sem cobrança Asaas. Consulte o endereço completo de entrega, copie os dados para a etiqueta e acompanhe os Correios.</p></div><div><span>{paid.length} envios</span><button type="button" className="secondary-button compact" disabled={syncing} onClick={() => void syncPostal()}>{syncing ? "Consultando Correios…" : "Sincronizar Correios agora"}</button></div></div>
    {syncNotice ? <p role="status" className="portal-form-help">{syncNotice}</p> : null}
    <div className="bko-shipping-stats" aria-label="Indicadores de expedição">
      <div><span>Aguardando expedição</span><strong>{counts.separating}</strong></div>
      <div><span>Em trânsito</span><strong>{counts.shipped}</strong></div>
      <div><span>Entregues</span><strong>{counts.delivered}</strong></div>
      <div><span>Sem etiqueta</span><strong>{counts.withoutLabel}</strong></div>
    </div>
    <label className="bko-shipping-search">Buscar por cliente, pedido, endereço ou rastreio
      <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Nome, pedido, CEP, cidade ou código dos Correios" />
    </label>
    <div className="bko-shipping-table-wrap"><table className="bko-shipping-table"><thead><tr><th>Pedido</th><th>Cliente / destino</th><th>Etapa</th><th>Rastreio</th><th>Última consulta</th><th>Ação</th></tr></thead><tbody>
      {filtered.map(p => <tr key={p.id}>
        <td><strong>{p.orderNumber}</strong><small>{p.source === "manual" ? "Remessa manual · sem Asaas" : p.kit.toUpperCase()} · {p.boxes} caixas</small></td>
        <td><strong>{p.name}</strong><small>{[p.street, p.number].filter(Boolean).join(", ") || "Endereço não informado"}</small><small>{[p.district, [p.city, p.state].filter(Boolean).join("/")].filter(Boolean).join(" · ")}</small><small>{p.postalCode ? `CEP ${p.postalCode.replace(/^(\d{5})(\d{3})$/, "$1-$2")}` : "CEP não informado"}</small></td>
        <td><span className="status-pill">{statusName(p.shippingStatus)}</span></td>
        <td>{p.trackingCode || "Etiqueta não cadastrada"}</td>
        <td>{checkedDate(p.postalCheckedAt)}{p.postalIssue && p.postalAttemptAt ? <small>Última tentativa: {checkedDate(p.postalAttemptAt)}</small> : null}</td>
        <td><button className="secondary-button compact" type="button" onClick={() => { setSelectedId(p.id); setAddressNotice(""); }}>Ver endereço e rastreio</button></td>
      </tr>)}
      {!filtered.length ? <tr><td colSpan={6}>Nenhum pedido encontrado para esta busca.</td></tr> : null}
    </tbody></table></div>
    {selected ? <div className="bko-tracking-overlay" role="presentation" onClick={() => setSelectedId(null)}><div className="bko-tracking-dialog" role="dialog" aria-modal="true" aria-labelledby="bko-tracking-heading" onClick={e => e.stopPropagation()}>
      <div className="bko-tracking-head"><div><span className="section-kicker">EXPEDIÇÃO · DESTINO E RASTREAMENTO</span><h3 id="bko-tracking-heading">{selected.orderNumber} · {selected.name}</h3><small>{selected.kit.toUpperCase()} · {selected.boxes} caixas</small></div><button type="button" aria-label="Fechar acompanhamento" onClick={() => setSelectedId(null)}>×</button></div>
      <div className="bko-shipping-address"><div className="bko-shipping-address-title"><strong>Endereço completo de entrega</strong><span>{hasDeliveryAddress(selected) ? "Dados do pedido" : "Endereço ausente"}</span></div>
        {hasDeliveryAddress(selected) ? <address>{deliveryAddress(selected)}</address> : <p className="bko-shipping-address-missing">Este pedido não tem endereço completo salvo. Não poste antes de corrigir o cadastro do cliente.</p>}
        <div className="crm-actions"><button type="button" className="secondary-button compact" disabled={!hasDeliveryAddress(selected) || copyingAddress} onClick={() => void copySelectedAddress()}>{copyingAddress ? "Copiando…" : "Copiar endereço para etiqueta"}</button>
          {selected.source !== "manual" && (selected.asaasCustomerId || selected.asaasPaymentId) ? <button type="button" className="secondary-button compact" disabled={!hasDeliveryAddress(selected) || syncingAddress} onClick={() => void syncSelectedAddressWithAsaas()}>{syncingAddress ? "Sincronizando Asaas…" : "Sincronizar endereço no Asaas"}</button> : null}
        </div>
        {addressNotice ? <p role="status" className="portal-form-help">{addressNotice}</p> : null}
      </div>
      <p><strong>Etapa atual:</strong> {statusName(selected.shippingStatus)}</p>
      {selected.source === "manual" ? <p className="portal-form-help"><strong>Remessa manual, sem pagamento Asaas.</strong> {selected.stockCreditMode === "already_in_stock" ? "Lançamento antigo: caixas já contabilizadas no saldo. A entrega não irá duplicar a entrada. Para aguardar a entrega sem disponibilizá-las, suspenda o saldo abaixo após conferir as vendas." : selected.shippingStatus === "delivered" ? "Estoque liberado no recebimento." : "Caixas aguardando entrega: ainda não integram o estoque disponível do revendedor."}</p> : null}
      {selected.source !== "manual" && (selected.productTotalCents != null || selected.shippingCents != null) ? <div className="bko-shipping-values"><span>Produtos <strong>{money(selected.productTotalCents)}</strong></span><span>Frete <strong>{money(selected.shippingCents)}</strong></span>{Number(selected.interestCents) > 0 ? <span>Encargos <strong>{money(selected.interestCents)}</strong></span> : null}<span>Total cobrado <strong>{money(selected.totalCents)}</strong></span></div> : null}
      <p><strong>Etiqueta:</strong> {selected.trackingCode || "Aguardando cadastro"} {selected.carrier ? `· ${selected.carrier}` : ""}</p>
      <div className="bko-postal-result"><strong>Último evento dos Correios</strong><p>{selected.postalEvent || (selected.postalCheckedAt ? "Consulta realizada; Correios ainda não retornaram evento." : "Ainda não há evento retornado pelos Correios.")}</p>{selected.postalEventAt ? <small>Evento registrado em {checkedDate(selected.postalEventAt)}</small> : null}<small>Última consulta válida: {checkedDate(selected.postalCheckedAt)}</small>{selected.postalAttemptAt ? <small>Última tentativa: {checkedDate(selected.postalAttemptAt)}</small> : null}{selected.postalIssue ? <p role="status">Status da consulta: {selected.postalIssue}. O último evento válido foi preservado.</p> : null}</div>
      <div className="crm-actions">{selected.shippingStatus !== "delivered" ? <button type="button" className="secondary-button compact" onClick={() => onStageChange(selected.id, "shipped")}>{selected.trackingCode ? "Atualizar etiqueta" : "Cadastrar etiqueta"}</button> : null}{selected.shippingStatus === "shipped" ? <button type="button" className="secondary-button compact" onClick={() => { if (window.confirm("Confirma a entrega desta remessa? O estoque manual será creditado uma única vez quando aplicável.")) onStageChange(selected.id, "delivered"); }}>Confirmar entrega manual</button> : null}{selected.source === "manual" && selected.stockCreditMode === "already_in_stock" && selected.shippingStatus !== "delivered" && onSuspendLegacy ? <button type="button" className="secondary-button compact" onClick={() => { if (window.confirm(`Esta remessa antiga já está somada ao estoque. Suspender ${selected.boxes} caixas do saldo disponível até a entrega? Vendas já realizadas serão preservadas.`)) onSuspendLegacy(selected.id, selected.availableStock || 0); }}>Suspender saldo até a entrega</button> : null}</div>
      <small>Os eventos são consultados pela rotina de integração. Cadastrar a etiqueta não comprova a postagem.</small>
    </div></div> : null}
  </section>;
}
