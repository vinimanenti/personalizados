import { useEffect, useMemo, useRef, useState } from 'react';
import { parseNamesCsv, exportNamesCsv, toLabelFields } from '../../shared/lapis.mjs';
import { compactDraft, hasNames, MAX_BATCH_FILE_BYTES, mergeCollected } from '../../shared/lapis-batch.mjs';
import { classifyForAutopilot } from '../../shared/lapis-autopilot.mjs';
import { mergeLabelCodes } from '../../shared/shopee-label.mjs';
import { orderRevision } from '../lib/lapis-queue.mjs';
import { MAX_CARTELAS, assignCartelas, cartelaError, cartelaOrders, cleanItems, itemPlan, unassign } from '../../shared/lapis-cartelas.mjs';
import './LapisImport.css';

const dict = value => Object.assign(Object.create(null), value);
// `codes` holds the codes read from the label PDFs, one per line.
const EMPTY = { codes: '', raw: '', collected: [], results: dict(), selected: dict(), reviewed: dict(), shipDates: dict(), extractionErrors: dict() };
const SHIP_DATE = /^\d{2}\/\d{2}\/\d{4}$/;
const NO_REVISIONS = [];
const MAX_DRAFT = 8000000;
const MAX_ORDERS = 500;
const PAGE_SIZE = 50;
const TABS = [['all', 'Todos'], ['conferir', 'Para conferir'], ['duvida', 'Com dúvida'], ['sem', 'Sem nome'], ['fila', 'Na fila hoje']];
const TAB_KEY = 'ss_lapis_tab_v2';
function readTab() {
  try { const saved = localStorage.getItem(TAB_KEY); return TABS.some(([key]) => key === saved) ? saved : 'all'; } catch { return 'all'; }
}
function rowBucket(source, result, accepted) {
  if (accepted) return 'fila';
  if (hasNames(result)) return classifyForAutopilot(source, result) === 'auto' ? 'conferir' : 'duvida';
  return 'sem';
}
const EXPIRY = 8 * 60 * 60 * 1000;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const splitCodes = text => text.split(/\s+/u).filter(Boolean);
// Fingerprint of what the operator approved, including how the names are split in cartelas.
const revision = order => JSON.stringify([order.id, order.names.map(({ name, quantity, cartela }) => [name, quantity, cartela ?? null]), order.cartelas ?? null]);
// Cartelas of an order: the operator's choice, else what the order items say.
const cartelaOptions = (source, result, shipDate = '') => {
  const plan = itemPlan(source?.items);
  return { count: Math.min(MAX_CARTELAS, result?.cartelas || plan.cartelas), materials: plan.materials, shipDate, plan };
};

function draftKey() {
  try {
    const session = JSON.parse(localStorage.getItem('ss_session') || 'null');
    const user = session?.user;
    return typeof user === 'string' && user ? `ss_lapis_v1:${user}:${session.ts || 'session'}` : null;
  } catch { return null; }
}

function readDraft(key) {
  if (!key) return EMPTY;
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw || raw.length > MAX_DRAFT) return EMPTY;
    const saved = JSON.parse(raw);
    if (saved.version !== 1 || !Number.isFinite(saved.ts) || saved.ts > Date.now() || Date.now() - saved.ts > EXPIRY) { sessionStorage.removeItem(key); return EMPTY; }
    const d = saved.draft;
    if (!d || !Array.isArray(d.collected) || d.collected.length > MAX_ORDERS || typeof d.codes !== 'string' || !d.results) return EMPTY;
    for (const order of d.collected) {
      if (!order || typeof order.id !== 'string' || typeof order.text !== 'string' || !['collected', 'not_found', 'error'].includes(order.status)) return EMPTY;
      const result = Object.hasOwn(d.results, order.id) ? d.results[order.id] : null;
      if (result && (result.id !== order.id || !['found', 'not_found', 'review'].includes(result.status) || typeof result.reason !== 'string' || !Array.isArray(result.names) || result.names.some(n => !n || typeof n.name !== 'string' || typeof n.evidence !== 'string' || (n.quantity !== null && !Number.isFinite(n.quantity))))) return EMPTY;
      if (result) {
        result.text = order.text;
        if (result.cartelas !== undefined && !(Number.isInteger(result.cartelas) && result.cartelas >= 1 && result.cartelas <= MAX_CARTELAS)) delete result.cartelas;
        if (result.maisProdutos !== undefined && result.maisProdutos !== true) delete result.maisProdutos;
        for (const entry of result.names) if (entry.cartela !== undefined && !Number.isInteger(entry.cartela)) delete entry.cartela;
      }
      const items = cleanItems(order.items);
      if (items) order.items = items; else delete order.items;
    }
    const knownIds = new Set(d.collected.map(order => order.id));
    if (Object.keys(d.results).some(id => !knownIds.has(id))) return EMPTY;
    const shipDates = dict(Object.fromEntries(Object.entries(d.shipDates && typeof d.shipDates === 'object' ? d.shipDates : {}).filter(([, date]) => typeof date === 'string' && SHIP_DATE.test(date))));
    return { ...EMPTY, codes: d.codes, collected: d.collected, results: dict(d.results), selected: dict(d.selected || {}), shipDates };
  } catch { return EMPTY; }
}

function checkImportSize(draft, ids) {
  if (new Set([...draft.collected.map(order => order.id), ...ids]).size > MAX_ORDERS) throw new Error(`O limite é de ${MAX_ORDERS} pedidos por revisão. Zere a lista antes de importar mais.`);
}

function queueError(order, source) {
  if (!order || !order.names.length) return 'Adicione pelo menos um nome para montar a cartela.';
  return cartelaError({ ...order, status: 'found' }, cartelaOptions(source, order));
}

const ROW_ICONS = { ok: '✓', names: '●', alert: '!', error: '✕', missing: '?', muted: '○', wait: '…' };

// One compact row per order. The row shows status, code and a one-line summary;
// it expands to edit names, quantities and cartelas.
function OrderReview({ bucket, plan, count, onCartelas, onCartela, source, result, reviewed, accepted, busy, expanded, onToggle, onEdit, onAddName, onRemoveName, onReview, shipDate }) {
  const validation = queueError(result, source);
  const named = hasNames(result);
  const doubt = named && (validation || bucket === 'duvida');
  const status = accepted ? 'Na fila' : named ? (doubt ? 'Com dúvida' : 'Para conferir') : 'Sem nome';
  const tone = accepted ? 'ok' : named ? (doubt ? 'alert' : 'names') : 'missing';
  const summary = named ? result.names.map(entry => entry.quantity ? `${entry.name || '(sem nome)'} (${entry.quantity})` : entry.name || '(sem nome)').join(', ')
    : result ? 'O CSV não trouxe nome para este pedido.' : 'Código lido do PDF. Importe o CSV com os nomes.';
  const multi = count > 1;
  const shown = named && multi ? assignCartelas(result.names, count) : result?.names || [];
  let quantities = [], groups = [];
  if (!validation && named) {
    const orders = cartelaOrders({ ...result, status: 'found' }, { count, materials: plan.materials });
    groups = orders.map(order => ({ order, fields: toLabelFields(order) }));
    const queues = groups.map(group => group.fields.map(field => field.qty));
    quantities = shown.map(entry => (multi ? queues[entry.cartela - 1] : queues[0])?.shift());
  }
  return <li className={`lapis-row is-${tone}${expanded ? ' is-open' : ''}`}>
    <div className="lapis-row-main">
      <span className="lapis-row-select" />
      <span className="lapis-row-icon" aria-hidden="true">{ROW_ICONS[tone]}</span>
      <button type="button" className="lapis-row-title" onClick={onToggle} aria-expanded={Boolean(expanded)} title={expanded ? 'Fechar detalhes' : 'Abrir detalhes'}>
        <span className="lapis-row-line"><span className="lapis-row-code">{source.id}</span><span className="lapis-row-status">{status}</span>
          {shipDate ? <span className="lapis-row-badge">envio {shipDate}</span> : null}
          {multi ? <span className="lapis-row-badge">{count} cartelas</span> : null}</span>
        <span className="lapis-row-summary">{summary}{named && result.reason ? <em> · {result.reason}</em> : null}</span>
      </button>
      <span className="lapis-row-actions">
        {named && !accepted ? <label className="lapis-row-review" title={validation || 'Conferi os nomes e as quantidades'}><input type="checkbox" disabled={busy || Boolean(validation)} checked={Boolean(reviewed)} onChange={onReview} />Conferi</label> : null}
        <button type="button" className="lapis-row-toggle" onClick={onToggle} aria-label={expanded ? `Fechar ${source.id}` : `Abrir ${source.id}`}>{expanded ? '▴' : '▾'}</button>
      </span>
    </div>
    {expanded ? <div className="lapis-row-body">
      {result?.reason ? <p className="lapis-reason">{result.reason}</p> : null}
      {named && !accepted ? <label className="lapis-cartelas" title="Cada cartela tem até 150 etiquetas e 3 nomes">Cartelas<input type="number" min="1" max={MAX_CARTELAS} step="1" value={count} disabled={busy} onChange={event => { const value = Number(event.target.value); if (Number.isInteger(value) && value >= 1 && value <= MAX_CARTELAS) onCartelas(value); }} />
        <small>até 150 etiquetas e 3 nomes cada</small></label> : null}
      {shown.map((entry, index) => <div className={`lapis-name${multi ? ' has-cartela' : ''}`} key={index}>
        <label>Nome na etiqueta<input value={entry.name} maxLength={200} disabled={busy} onChange={event => onEdit(index, 'name', event.target.value)} /></label>
        <label className="lapis-quantity">Quantidade<input type="number" min="1" max="150" step="1" value={entry.quantity ?? ''} placeholder={quantities[index] ? `Auto · ${quantities[index]}` : 'Auto'} disabled={busy} onChange={event => onEdit(index, 'quantity', event.target.value === '' ? null : Number(event.target.value))} /></label>
        {multi ? <label className="lapis-quantity">Cartela<select value={entry.cartela} disabled={busy} onChange={event => onCartela(index, Number(event.target.value))}>{Array.from({ length: count }, (_, i) => <option key={i} value={i + 1}>{i + 1}{plan.materials[i] ? ` · ${plan.materials[i]}` : ''}</option>)}</select></label> : null}
        <button className="lapis-icon-button" disabled={busy} type="button" onClick={() => onRemoveName(index)} aria-label={`Remover nome ${index + 1}`} title="Remover nome">×</button>
      </div>)}
      <div className="lapis-order-footer">
        <button type="button" className="lapis-link-button" disabled={busy || accepted} onClick={onAddName}>+ Adicionar nome</button>
        {accepted ? <span className="lapis-reason">Revisão adicionada à fila.</span> : null}
      </div>
      {result?.names.length && validation ? <p className="lapis-error">{validation}</p> : null}
      {!validation && !accepted && groups.length === 1 ? <p className="lapis-allocation">Uma cartela · {quantities.reduce((sum, qty) => sum + (qty || 0), 0)} etiquetas{result.names.some(entry => entry.quantity === null) ? ' · quantidades em branco distribuídas automaticamente' : ''}</p> : null}
      {!validation && !accepted && groups.length > 1 ? <ul className="lapis-allocation lapis-cartela-list">{groups.map(({ order, fields }, i) => <li key={i}><strong>Cartela {order.id.slice(source.id.length + 3)}</strong> {fields.map(field => `${field.nome} (${field.qty})`).join(', ')}</li>)}</ul> : null}
    </div> : null}
  </li>;
}

export default function LapisImport({ onAddOrders, queuedRevisions = NO_REVISIONS }) {
  const [storageKey] = useState(draftKey);
  const [draft, setDraft] = useState(() => readDraft(storageKey));
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(Boolean(storageKey));
  const [queueBusy, setQueueBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [filter, setFilterValue] = useState(readTab);
  const setFilter = key => { setFilterValue(key); try { localStorage.setItem(TAB_KEY, key); } catch { /* Storage unavailable. */ } };
  const [reviewPage, setReviewPage] = useState(0);
  const [expandedIds, setExpandedIds] = useState(() => new Set());
  const toggleExpanded = id => setExpandedIds(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const [confirmReset, setConfirmReset] = useState(false);
  const mounted = useRef(false), enqueuing = useRef(false);
  const busy = queueBusy || uploading;

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (!confirmReset) return;
    const timer = setTimeout(() => setConfirmReset(false), 6000);
    return () => clearTimeout(timer);
  }, [confirmReset]);

  useEffect(() => {
    if (!storageKey) return;
    try {
      const value = JSON.stringify({ version: 1, ts: Date.now(), draft: compactDraft(draft) });
      if (value.length > MAX_DRAFT) { sessionStorage.removeItem(storageKey); setSaved(false); return; }
      sessionStorage.setItem(storageKey, value); setSaved(true);
    } catch { try { sessionStorage.removeItem(storageKey); } catch { /* Storage unavailable. */ } setSaved(false); }
  }, [draft, storageKey]);

  // Label PDFs: read the order codes (and ship dates) and list them. Orders already
  // in the list keep their names.
  const uploadLabels = async event => {
    const files = [...(event.target.files || [])]; event.target.value = '';
    if (!files.length) return;
    setUploading(true); setError('');
    try {
      // Loaded on demand so pdf.js stays out of the Lápis bundle until labels are used.
      const { readShopeeLabels } = await import('../lib/shopee-label-pdf.mjs');
      const labels = [];
      let pages = 0, missing = 0;
      for (const file of files) {
        const read = await readShopeeLabels(file);
        labels.push(...read.labels); pages += read.pages; missing += read.missing;
      }
      if (!mounted.current) return;
      if (!labels.length) throw new Error(`Nenhum código de pedido encontrado em ${plural(pages, 'página', 'páginas')}. Confira se o PDF é a etiqueta de envio da Shopee.`);
      const { codes, added } = mergeLabelCodes(draft.codes, labels);
      const known = new Set(draft.collected.map(order => order.id));
      const fresh = added.filter(id => !known.has(id));
      checkImportSize(draft, fresh);
      setDraft(current => {
        const next = mergeCollected(current, fresh.map(id => ({ id, status: 'collected', text: '' })));
        const shipDates = dict(current.shipDates);
        for (const label of labels) if (label.envio) shipDates[label.pedido] = label.envio;
        for (const id of fresh) next.selected[id] = false;
        return { ...next, codes, shipDates };
      });
      setNotice(`${plural(added.length, 'código novo extraído', 'códigos novos extraídos')} de ${plural(files.length, 'PDF', 'PDFs')}` +
        (labels.length > added.length ? ` · ${plural(labels.length - added.length, 'repetido ignorado', 'repetidos ignorados')}` : '') +
        (missing ? ` · ${plural(missing, 'página', 'páginas')} sem código` : '') + '.');
    } catch (failure) { if (mounted.current) setError(failure.message); }
    finally { if (mounted.current) setUploading(false); }
  };

  // CSV with the names: only the ID, Nome_1, Nome_2 and Nome_3 columns are read.
  const uploadCsv = async event => {
    const file = event.target.files?.[0]; event.target.value = '';
    if (!file) return;
    setUploading(true); setError('');
    try {
      if (file.size > MAX_BATCH_FILE_BYTES) throw new Error('O arquivo deve ter até 24 MB.');
      const text = await file.text();
      if (!mounted.current) return;
      const orders = parseNamesCsv(text);
      if (!orders.length) throw new Error('O CSV não contém pedidos. Use as colunas ID, Nome_1, Nome_2 e Nome_3.');
      checkImportSize(draft, orders.map(order => order.id));
      setDraft(current => {
        const known = new Map(current.collected.map(order => [order.id, order]));
        const next = mergeCollected(current, orders.map(order => known.get(order.id) || { id: order.id, text: '', status: 'collected' }));
        next.results = dict({ ...next.results, ...Object.fromEntries(orders.map(order => [order.id, order])) });
        for (const order of orders) next.selected[order.id] = false;
        return next;
      });
      const named = orders.filter(hasNames).length;
      setFilter('all'); setReviewPage(0);
      setNotice(`${plural(orders.length, 'pedido carregado', 'pedidos carregados')} do CSV · ${named} com nome · ${orders.length - named} sem nome. Confira cada pedido antes de adicionar à fila.`);
    } catch (failure) { if (mounted.current) setError(failure.message); }
    finally { if (mounted.current) setUploading(false); }
  };

  const acceptedSet = useMemo(() => new Set(queuedRevisions), [queuedRevisions]);
  const sourceById = useMemo(() => new Map(draft.collected.map(order => [order.id, order])), [draft.collected]);
  // In the queue when every cartela of the order is there.
  const isAccepted = (result, source = sourceById.get(result?.id)) => Boolean(result) && hasNames(result) && cartelaOrders(result, cartelaOptions(source, result)).every(order => acceptedSet.has(orderRevision(order)));
  const readyOrders = useMemo(() => Object.values(draft.results).filter(order => draft.reviewed[order.id] === revision(order) && !isAccepted(order) && !queueError(order, sourceById.get(order.id))), [draft.results, draft.reviewed, acceptedSet, sourceById]);
  const rows = useMemo(() => draft.collected.map(source => {
    const result = draft.results[source.id];
    return { id: source.id, source, bucket: rowBucket(source, result, isAccepted(result, source)) };
  }), [draft.collected, draft.results, acceptedSet]);
  const tabCounts = Object.fromEntries(TABS.map(([key]) => [key, 0]));
  for (const row of rows) tabCounts[row.bucket]++;
  tabCounts.all = rows.length;
  const filteredOrders = rows.filter(row => filter === 'all' || row.bucket === filter || expandedIds.has(row.id));
  const pageCount = Math.max(1, Math.ceil(filteredOrders.length / PAGE_SIZE));
  const currentPage = Math.min(reviewPage, pageCount - 1);
  const visibleOrders = filteredOrders.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);
  const pdfCodes = splitCodes(draft.codes);
  const missingCodes = pdfCodes.filter(id => !hasNames(draft.results[id]));

  // Edits work on the names as shown: with several cartelas every name already has its cartela.
  const editOrder = (source, transform, patch = {}) => setDraft(current => {
    const original = { ...(current.results[source.id] || { id: source.id, names: [], status: 'review', reason: '', text: source.text }), ...patch };
    const count = cartelaOptions(source, original).count;
    const next = { ...original, names: transform(assignCartelas(original.names, count)), status: 'review' };
    const reviewed = dict(current.reviewed);
    delete reviewed[source.id];
    return { ...current, results: dict({ ...current.results, [source.id]: next }), reviewed };
  });

  const addToQueue = async () => {
    if (enqueuing.current || !readyOrders.length) return;
    enqueuing.current = true; setQueueBusy(true); setError('');
    try {
      const orders = readyOrders.flatMap(order => cartelaOrders({ ...order, status: 'found' }, cartelaOptions(sourceById.get(order.id), order, draft.shipDates[order.id] || '')));
      orders.forEach(toLabelFields);
      await onAddOrders(orders);
      setNotice(`${plural(orders.length, 'cartela adicionada', 'cartelas adicionadas')} à fila de impressão.`);
    } catch (failure) { setError(failure.message || 'Não foi possível adicionar os pedidos à fila.'); }
    finally { enqueuing.current = false; if (mounted.current) setQueueBusy(false); }
  };

  // Ticking Conferi approves the order and sends it to the print queue at once.
  // On failure it stays ticked, so the bottom button can retry.
  const queueOne = async id => {
    const result = draft.results[id];
    const source = sourceById.get(id);
    if (!result || queueError(result, source) || enqueuing.current || typeof onAddOrders !== 'function') return;
    const fingerprint = revision(result);
    setDraft(current => ({ ...current, reviewed: dict({ ...current.reviewed, [id]: fingerprint }) }));
    enqueuing.current = true; setQueueBusy(true); setError('');
    try {
      const orders = cartelaOrders({ ...result, status: 'found' }, cartelaOptions(source, result, draft.shipDates[id] || ''));
      orders.forEach(toLabelFields);
      await onAddOrders(orders);
      if (mounted.current) setNotice(`Pedido ${id} conferido e adicionado à fila de impressão${orders.length > 1 ? ` (${orders.length} cartelas)` : ''}.`);
    } catch (failure) { if (mounted.current) setError(`O pedido ${id} foi conferido, mas não entrou na fila: ${failure.message || 'erro desconhecido'}. Use Adicionar à fila para tentar de novo.`); }
    finally { enqueuing.current = false; if (mounted.current) setQueueBusy(false); }
  };

  const download = (text, name, type) => {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const link = document.createElement('a'); link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const copyCodes = async codes => {
    try { await navigator.clipboard.writeText(codes.join('\n')); setNotice(`${plural(codes.length, 'código copiado', 'códigos copiados')}.`); setError(''); }
    catch { setError('Não foi possível copiar. Use Baixar TXT.'); }
  };
  const exportCsv = () => {
    try {
      const orders = draft.collected.map(source => draft.results[source.id]).filter(hasNames);
      if (!orders.length) throw new Error('Ainda não há nomes para exportar.');
      download(exportNamesCsv(orders), 'nomes-lapis.csv', 'text/csv;charset=utf-8');
      setNotice(`CSV exportado com ${plural(orders.length, 'pedido', 'pedidos')} com nomes.`);
    } catch (failure) { setError(failure.message); }
  };

  return <section className="lapis-import" aria-label="Nomes para Lápis">
    <header className="lapis-heading">
      <div className="lapis-monogram" aria-hidden="true">L</div>
      <div><p className="lapis-kicker">DO PEDIDO À CARTELA</p><h2>Nomes para Lápis</h2><p>Extraia os códigos das etiquetas em PDF, importe o CSV com os nomes, confira e mande para a fila.</p></div>
    </header>
    <div className="lapis-input-grid">
      <div className="lapis-input-panel">
        <div className="lapis-section-title"><span>01</span><h3>Extrair códigos dos PDFs</h3></div>
        <label className={`lapis-upload${busy ? ' is-disabled' : ''}`}><span aria-hidden="true">📄</span><strong>Carregar etiquetas Shopee (PDF)</strong><small>Pode escolher vários arquivos · a data de envio de cada etiqueta fica guardada</small><input type="file" accept=".pdf,application/pdf" multiple disabled={busy} onChange={uploadLabels} /></label>
        {pdfCodes.length ? <>
          <label className="lapis-field">Códigos extraídos · {pdfCodes.length}<textarea readOnly rows={5} value={draft.codes} /></label>
          <div className="lapis-actions">
            <button type="button" className="lapis-primary" onClick={() => copyCodes(pdfCodes)}>Copiar códigos</button>
            {missingCodes.length && missingCodes.length !== pdfCodes.length ? <button type="button" onClick={() => copyCodes(missingCodes)}>Copiar só os sem nome · {missingCodes.length}</button> : null}
            <button type="button" onClick={() => download(pdfCodes.join('\r\n') + '\r\n', 'codigos-lapis.txt', 'text/plain;charset=utf-8')}>Baixar TXT</button>
          </div>
        </> : null}
      </div>
      <div className="lapis-input-panel">
        <div className="lapis-section-title"><span>02</span><h3>Importar nomes (CSV)</h3></div>
        <label className={`lapis-upload${busy ? ' is-disabled' : ''}`}><span aria-hidden="true">↥</span><strong>Carregar CSV</strong><small>Colunas lidas: ID, Nome_1, Nome_2, Nome_3, Observação (ex.: "130 de Ana, 10 de Bia, 10 de Caio") e Mais produtos no pedido (Sim) · até 24 MB</small><input type="file" accept=".csv,text/csv" disabled={busy} onChange={uploadCsv} /></label>
      </div>
    </div>
    {error ? <p className="lapis-alert lapis-error" role="alert">{error}</p> : null}
    {uploading ? <p className="lapis-notice" role="status">Lendo arquivo…</p> : null}
    {notice ? <p className="lapis-notice" role="status">{notice}</p> : null}
    {!saved && draft.collected.length > 0 ? <p className="lapis-alert lapis-error" role="alert">O rascunho não pôde ser salvo neste navegador. Exporte o CSV dos nomes antes de fechar a tela.</p> : null}
    <div className="lapis-review-heading"><div className="lapis-section-title"><span>03</span><h3>Pedidos <small>{rows.length}</small></h3></div><div className="lapis-actions"><button type="button" disabled={busy || !rows.length} onClick={exportCsv}>Exportar CSV</button><button type="button" className={confirmReset ? 'lapis-danger' : 'lapis-link-button'} disabled={busy || !rows.length} onClick={() => {
          if (!confirmReset) { setConfirmReset(true); return; }
          setDraft(EMPTY); setExpandedIds(new Set());
          setFilter('all'); setReviewPage(0); setConfirmReset(false); setError('');
          setNotice(`Lista zerada: ${plural(rows.length, 'pedido removido', 'pedidos removidos')}. As cartelas que já estão na fila de impressão continuam lá.`);
        }} title="Apaga os pedidos e os códigos desta tela. A fila de impressão não muda.">{confirmReset ? `Confirmar: apagar ${plural(rows.length, 'pedido', 'pedidos')}` : 'Zerar lista'}</button>{confirmReset ? <button type="button" className="lapis-link-button" onClick={() => setConfirmReset(false)}>Cancelar</button> : null}</div></div>
    {rows.length > 0 ? <>
      <div className="lapis-filters" role="tablist" aria-label="Filtrar pedidos">
        {TABS.map(([key, label]) => key === 'all' || tabCounts[key] || filter === key ? <button type="button" role="tab" key={key} aria-selected={filter === key} aria-pressed={filter === key} className={`lapis-filter lapis-filter-${key}`} onClick={() => { setFilter(key); setReviewPage(0); }}>{label}<strong>{tabCounts[key]}</strong></button> : null)}
      </div>
      <div className="lapis-pagination"><span>{filteredOrders.length ? `${currentPage * PAGE_SIZE + 1}–${Math.min((currentPage + 1) * PAGE_SIZE, filteredOrders.length)} de ${filteredOrders.length} pedidos` : 'Nenhum pedido neste filtro'}</span><div><button type="button" disabled={currentPage === 0} onClick={() => setReviewPage(currentPage - 1)}>Anterior</button><span>{currentPage + 1} / {pageCount}</span><button type="button" disabled={currentPage + 1 >= pageCount} onClick={() => setReviewPage(currentPage + 1)}>Próxima</button></div></div>
      <ul className="lapis-orders">{visibleOrders.map(({ source, bucket }) => {
        const result = draft.results[source.id];
        const fingerprint = result ? revision(result) : '';
        const options = cartelaOptions(source, result);
        return <OrderReview key={source.id} bucket={bucket} plan={options.plan} count={options.count} source={source} result={result} shipDate={draft.shipDates[source.id]} reviewed={draft.reviewed[source.id] === fingerprint} accepted={isAccepted(result, source)}
          onCartelas={value => editOrder(source, names => names, { cartelas: value, names: unassign(result.names) })}
          onCartela={(index, value) => editOrder(source, names => names.map((entry, i) => i === index ? { ...entry, cartela: value } : entry))} busy={busy}
          expanded={expandedIds.has(source.id)} onToggle={() => toggleExpanded(source.id)}
          onEdit={(index, field, value) => editOrder(source, names => names.map((entry, i) => i === index ? { ...entry, [field]: value } : entry))}
          onAddName={() => editOrder(source, names => [...names, { name: '', quantity: null, evidence: '' }])}
          onRemoveName={index => editOrder(source, names => names.filter((_, i) => i !== index))}
          onReview={() => { if (draft.reviewed[source.id] === fingerprint) setDraft(current => ({ ...current, reviewed: dict({ ...current.reviewed, [source.id]: '' }) })); else queueOne(source.id); }} />;
      })}</ul>
    </> : <div className="lapis-empty"><span aria-hidden="true">✎</span><strong>Os pedidos aparecem aqui</strong><p>Carregue as etiquetas em PDF para extrair os códigos, depois importe o CSV com os nomes.</p></div>}
    <footer className="lapis-bottom-bar"><p>{saved ? 'Rascunho mantido nesta sessão por até 8 horas.' : 'Rascunho disponível apenas enquanto esta tela estiver aberta.'}<br /><span>Marque Conferi para mandar o pedido à fila de impressão.</span></p><button type="button" className="lapis-primary" disabled={busy || !readyOrders.length || typeof onAddOrders !== 'function'} onClick={addToQueue}>Adicionar à fila{readyOrders.length ? ` · ${plural(readyOrders.length, 'cartela', 'cartelas')}` : ''} <span aria-hidden="true">→</span></button></footer>
  </section>;
}
