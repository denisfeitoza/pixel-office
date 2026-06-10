/*
 * White-label console — the "personalization tab" a software house would embed in each
 * client's SaaS. It owns the chrome (tenant switcher + personalization drawer) and drives a
 * single office <iframe> (office-frame.html) over postMessage. The iframe runs the REAL
 * pixel-agents renderer; this file never reimplements the office — it only feeds config.
 *
 * Persistence is localStorage, namespaced per tenant. In production each namespace is a
 * Supabase row isolated by RLS (every client sees only their own office) — the shape is
 * identical, only the storage backend changes.
 */

import { ROOM_TEMPLATES } from './rooms.js';

// ── uniform + sign palettes (the knobs a client gets) ────────────────────────
const UNIFORMS = [
  { key: 'amber', label: 'Âmbar', hue: 45, sat: 0.85, swatch: '#e0a020' },
  { key: 'navy', label: 'Navy', hue: 212, sat: 0.72, swatch: '#2f5bc4' },
  { key: 'emerald', label: 'Esmeralda', hue: 160, sat: 0.5, swatch: '#1f9d6b' },
  { key: 'ruby', label: 'Rubi', hue: 8, sat: 0.7, swatch: '#cc3a2e' },
  { key: 'violet', label: 'Violeta', hue: 270, sat: 0.5, swatch: '#7c54c4' },
  { key: 'teal', label: 'Turquesa', hue: 185, sat: 0.6, swatch: '#1aa6b0' },
  { key: 'graphite', label: 'Grafite', hue: 220, sat: 0.08, swatch: '#5b626f' },
];
const SIGN_COLORS = ['#ffd23f', '#34d399', '#38bdf8', '#f97373', '#c084fc', '#f5f5f5'];
// approximate hair color per base look (0..5) — used to tint the look-picker dots
const LOOK_SWATCHES = ['#8a5a2b', '#d9a441', '#3a2a1e', '#cfcfcf', '#7a4a25', '#20232a'];

// ── seed tenants (defaults; overridden by localStorage) ──────────────────────
const T = (id, name, role, look, lead, tasks) => ({ id, name, role, look, lead: !!lead, tasks });
function defaultTenants() {
  return [
    {
      id: 'goldprime', company: 'GOLDPRIME', industry: 'Joalheria', signColor: '#ffd23f',
      uniform: { hue: 45, sat: 0.85 }, floorHue: 35, roomTemplate: 'showroom',
      bots: [
        T(1, 'Helen', 'Orquestradora', 4, true, ['orquestrando o time', 'roteando intenção → Faturamento', 'consolidando o dia', 'priorizando a fila']),
        T(2, 'Estoque', 'Inventário', 0, false, ['conferindo SKU-2049', 'reservando 12 un. grade A', 'saldo baixo cor roxo', 'auditando movimento']),
        T(3, 'CRM', 'Relacionamento', 1, false, ['atualizando lead Tony Abe', 'agendando follow-up', 'qualificando oportunidade', 'registrando contato']),
        T(4, 'Criativo', 'Design', 2, false, ['renderizando banner', 'gerando 3 variações', 'exportando 1080×1350', 'ajustando paleta']),
        T(5, 'Web UI', 'Front-end', 3, false, ['rebuild do dashboard', 'deploy v1.4', 'gráfico de vendas', 'corrigindo mobile']),
        T(6, 'Faturamento', 'Fiscal', 5, false, ['gerando fatura #4471', 'emitindo NF-e', 'conferindo impostos', 'fechando invoice']),
        T(7, 'Financeiro', 'Caixa', 0, false, ['conciliando pagamento', 'fluxo de caixa do dia', 'projetando margem', 'fechando comissão']),
        T(8, 'WhatsApp', 'Atendimento', 2, false, ['respondendo cliente', 'disparando template', 'confirmando entrega', 'enviando 2ª via']),
        T(9, 'Analytics', 'Métricas', 1, false, ['consolidando métricas', 'detectando anomalia', 'recalculando cohort', 'forecast da semana']),
        T(10, 'Relatórios', 'BI', 3, false, ['montando PDF semanal', 'exportando Excel', 'relatório de margem', 'snapshot diário']),
        T(11, 'Logística', 'Entregas', 5, false, ['roteirizando entregas', 'rastreando shipment', 'agendando coleta', 'otimizando rota']),
      ],
    },
    {
      id: 'verdefarma', company: 'VERDEFARMA', industry: 'Farmácia', signColor: '#34d399',
      uniform: { hue: 160, sat: 0.5 }, floorHue: 150, roomTemplate: 'pharmacy',
      bots: [
        T(1, 'Aurora', 'Orquestradora', 3, true, ['orquestrando o turno', 'roteando → Receituário', 'fechando o caixa do dia', 'priorizando urgências']),
        T(2, 'Receituário', 'Farmácia', 0, false, ['validando receita', 'checando interação', 'separando controlado', 'registrando SNGPC']),
        T(3, 'Estoque', 'Inventário', 1, false, ['conferindo lote/validade', 'repondo prateleira', 'alerta vencimento 30d', 'auditando movimento']),
        T(4, 'Convênios', 'Faturamento', 2, false, ['autorizando convênio', 'conferindo cobertura', 'gerando guia TISS', 'conciliando repasse']),
        T(5, 'Atendimento', 'Balcão', 4, false, ['atendendo cliente', 'orientando posologia', 'consultando preço', 'oferecendo genérico']),
        T(6, 'Delivery', 'Entregas', 5, false, ['roteirizando entrega', 'despachando motoboy', 'confirmando endereço', 'rastreando pedido']),
        T(7, 'Financeiro', 'Caixa', 0, false, ['conciliando pagamento', 'fechando turno', 'projetando margem', 'fluxo de caixa']),
        T(8, 'Compliance', 'Regulatório', 3, false, ['checando ANVISA', 'auditando controlados', 'revisando SNGPC', 'relatório sanitário']),
      ],
    },
    {
      id: 'technova', company: 'TECHNOVA', industry: 'Software House', signColor: '#38bdf8',
      uniform: { hue: 212, sat: 0.72 }, floorHue: 205, roomTemplate: 'devspace',
      bots: [
        T(1, 'Atlas', 'Orquestrador', 2, true, ['orquestrando o squad', 'roteando → Engenharia', 'planejando o sprint', 'priorizando o backlog']),
        T(2, 'Dev', 'Engenharia', 0, false, ['implementando feature', 'corrigindo bug #218', 'abrindo PR', 'refatorando módulo']),
        T(3, 'Design', 'Produto', 1, false, ['prototipando tela', 'ajustando design system', 'revisando fluxo', 'exportando assets']),
        T(4, 'QA', 'Qualidade', 3, false, ['rodando suíte e2e', 'reproduzindo bug', 'escrevendo caso de teste', 'validando release']),
        T(5, 'DevOps', 'Infra', 4, false, ['deploy em produção', 'monitorando latência', 'escalando container', 'revisando alerta']),
        T(6, 'Suporte', 'CS', 5, false, ['respondendo ticket', 'escalando incidente', 'atualizando status page', 'documentando workaround']),
        T(7, 'Vendas', 'Comercial', 0, false, ['qualificando lead', 'montando proposta', 'agendando demo', 'fechando contrato']),
        T(8, 'RH', 'Pessoas', 1, false, ['triando candidato', 'agendando entrevista', 'onboarding novo dev', 'revisando OKR']),
      ],
    },
  ];
}

// ── persistence (localStorage; Supabase-RLS stand-in) ────────────────────────
const STORE_KEY = 'pa-wl:tenants:v1';
const ACTIVE_KEY = 'pa-wl:active:v1';
function loadState() {
  let stored = null;
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) { const parsed = JSON.parse(raw); if (Array.isArray(parsed) && parsed.length) stored = parsed; }
  } catch (_e) { /* corrupt → fall back to defaults */ }
  if (!stored) return defaultTenants();
  // Backfill fields added after the user's state was first saved (e.g. roomTemplate, floorHue),
  // so an older localStorage doesn't pin every tenant to the default room. Preserves user edits.
  const defById = Object.fromEntries(defaultTenants().map((d) => [d.id, d]));
  for (const t of stored) {
    const d = defById[t.id]; if (!d) continue;
    for (const k of ['roomTemplate', 'floorHue', 'signColor', 'uniform']) {
      if (t[k] === undefined) t[k] = d[k];
    }
  }
  return stored;
}
let SAVE_T = null;
function saveState() {
  if (SAVE_T) clearTimeout(SAVE_T);
  SAVE_T = setTimeout(() => {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(tenants));
      localStorage.setItem(ACTIVE_KEY, activeId);
      flashSaved();
    } catch (e) { console.warn('[wl] save failed', e); }
  }, 300);
}

// ── state ────────────────────────────────────────────────────────────────────
let tenants = loadState();
let activeId = localStorage.getItem(ACTIVE_KEY) || tenants[0].id;
if (!tenants.find((t) => t.id === activeId)) activeId = tenants[0].id;
let frameReady = false;
let pendingConfig = null;
const active = () => tenants.find((t) => t.id === activeId);

// ── iframe bridge ────────────────────────────────────────────────────────────
const frame = () => document.getElementById('office');
function postFrame(msg) { const f = frame(); if (f && f.contentWindow) f.contentWindow.postMessage(msg, '*'); }
function sendConfig() {
  const cfg = active();
  if (frameReady) postFrame({ type: 'pa-config', config: cfg });
  else pendingConfig = cfg;
}
// structural changes (roster / look / role) need a clean rebuild → reload the frame
let RELOAD_T = null;
function reloadFrame() {
  if (RELOAD_T) clearTimeout(RELOAD_T);
  RELOAD_T = setTimeout(() => {
    frameReady = false; pendingConfig = active();
    const f = frame(); if (f) f.contentWindow.location.reload();
  }, 180);
}
window.addEventListener('message', (e) => {
  const m = e.data;
  if (!m || !m.type) return;
  if (m.type === 'pa-frame-ready') {
    frameReady = true;
    if (pendingConfig) { postFrame({ type: 'pa-config', config: pendingConfig }); pendingConfig = null; }
  } else if (m.type === 'pa-layout-saved') {
    // the client edited their office in the native layout editor → persist it for THIS tenant.
    const t = tenants.find((x) => x.id === m.tenant) || active();
    if (t) { t.layout = m.layout; saveState(); }
    renderDrawer(); // refresh the "ambiente personalizado" badge
  }
});

// ── DOM helpers ──────────────────────────────────────────────────────────────
const el = (tag, cls, txt) => { const n = document.createElement(tag); if (cls) n.className = cls; if (txt != null) n.textContent = txt; return n; };
function flashSaved() {
  const s = document.getElementById('save-pill'); if (!s) return;
  s.classList.add('on'); clearTimeout(flashSaved._t);
  flashSaved._t = setTimeout(() => s.classList.remove('on'), 1100);
}

// ── render: tenant tabs ──────────────────────────────────────────────────────
function renderTabs() {
  const bar = document.getElementById('tenant-tabs'); bar.innerHTML = '';
  tenants.forEach((t) => {
    const b = el('button', 'tab' + (t.id === activeId ? ' active' : ''));
    b.appendChild(el('b', null, t.company));
    b.appendChild(el('small', null, t.industry));
    b.onclick = () => { if (t.id === activeId) return; activeId = t.id; saveState(); renderAll(); reloadFrame(); };
    bar.appendChild(b);
  });
}

// ── render: personalization drawer ───────────────────────────────────────────
function section(title, hint) {
  const s = el('section', 'sec');
  const h = el('div', 'sec-h');
  h.appendChild(el('span', null, title));
  if (hint) h.appendChild(el('i', 'hint', hint));
  s.appendChild(h);
  return s;
}

function renderDrawer() {
  const root = document.getElementById('drawer'); root.innerHTML = '';
  const t = active();

  // Cliente (RLS note)
  const sCli = section('Cliente', 'isolado por RLS');
  const card = el('div', 'cli-card');
  card.appendChild(el('b', null, t.company));
  card.appendChild(el('span', null, t.industry + ' · ' + t.bots.length + ' agentes'));
  card.appendChild(el('small', null, 'Em produção: 1 linha no Supabase, RLS por tenant_id — cada cliente só enxerga o próprio escritório.'));
  sCli.appendChild(card);
  root.appendChild(sCli);

  // Marca: nome + cor da placa
  const sMarca = section('Marca', 'ao vivo');
  const nameWrap = el('label', 'fld');
  nameWrap.appendChild(el('span', null, 'Nome na parede'));
  const nameIn = el('input'); nameIn.type = 'text'; nameIn.value = t.company; nameIn.maxLength = 16; nameIn.placeholder = 'EMPRESA';
  nameIn.oninput = () => {
    t.company = nameIn.value;
    postFrame({ type: 'pa-sign', company: t.company, color: t.signColor }); // live
    document.querySelectorAll('#tenant-tabs .tab.active b').forEach((n) => (n.textContent = t.company || '—'));
    saveState();
  };
  nameWrap.appendChild(nameIn);
  sMarca.appendChild(nameWrap);

  const signRow = el('div', 'fld');
  signRow.appendChild(el('span', null, 'Cor da placa'));
  const signSw = el('div', 'swatches');
  SIGN_COLORS.forEach((c) => {
    const d = el('button', 'sw' + (c.toLowerCase() === t.signColor.toLowerCase() ? ' on' : ''));
    d.style.background = c; d.title = c;
    d.onclick = () => { t.signColor = c; postFrame({ type: 'pa-sign', company: t.company, color: c }); renderDrawer(); saveState(); };
    signSw.appendChild(d);
  });
  signRow.appendChild(signSw);
  sMarca.appendChild(signRow);
  root.appendChild(sMarca);

  // Uniforme
  const sUni = section('Uniforme dos bots', 'ao vivo');
  const uniSw = el('div', 'swatches wide');
  const curOff = !t.uniform;
  const offBtn = el('button', 'sw label-sw' + (curOff ? ' on' : '')); offBtn.textContent = 'Sem';
  offBtn.title = 'Sem uniforme (cores originais)';
  offBtn.onclick = () => { t.uniform = null; postFrame({ type: 'pa-uniform', uniform: null }); renderDrawer(); saveState(); };
  uniSw.appendChild(offBtn);
  UNIFORMS.forEach((u) => {
    const on = t.uniform && Math.abs(t.uniform.hue - u.hue) < 1 && Math.abs(t.uniform.sat - u.sat) < 0.01;
    const d = el('button', 'sw' + (on ? ' on' : '')); d.style.background = u.swatch; d.title = u.label;
    d.onclick = () => {
      t.uniform = { hue: u.hue, sat: u.sat };
      postFrame({ type: 'pa-uniform', uniform: t.uniform }); // live re-inject (cache cleared by webview)
      renderDrawer(); saveState();
    };
    uniSw.appendChild(d);
  });
  sUni.appendChild(uniSw);
  sUni.appendChild(el('i', 'note', 'A camisa de cada bot é recolorida; pele, cabelo e objetos são preservados.'));
  root.appendChild(sUni);

  // Ambiente — modelo de sala + editor nativo
  const sAmb = section('Ambiente', t.layout ? 'editado à mão' : 'modelo de sala');
  const cards = el('div', 'room-cards');
  Object.entries(ROOM_TEMPLATES).forEach(([key, tpl]) => {
    const on = !t.layout && (t.roomTemplate || 'default') === key;
    const c = el('button', 'room-card' + (on ? ' on' : ''));
    c.appendChild(el('b', null, tpl.label));
    c.onclick = () => {
      t.roomTemplate = key; delete t.layout; // pick a fresh room → drop any hand edits
      renderDrawer(); saveState(); reloadFrame();
    };
    cards.appendChild(c);
  });
  sAmb.appendChild(cards);
  sAmb.appendChild(el('i', 'note', 'Cada modelo é uma sala diferente no mesmo motor. Depois, o botão "Layout" no escritório move móveis, pinta piso/parede e expande a sala — e a edição fica salva neste cliente.'));
  if (t.layout) {
    const clr = el('button', 'reset'); clr.textContent = '↺ Descartar edição e voltar ao modelo';
    clr.style.marginTop = '10px';
    clr.onclick = () => { delete t.layout; renderDrawer(); saveState(); reloadFrame(); };
    sAmb.appendChild(clr);
  }
  root.appendChild(sAmb);

  // Equipe de agentes
  const sTeam = section('Equipe de agentes', t.bots.length + ' bots');
  t.bots.forEach((b) => sTeam.appendChild(botCard(t, b)));
  const add = el('button', 'add'); add.textContent = '+ Adicionar agente';
  add.onclick = () => {
    const nextId = t.bots.reduce((m, x) => Math.max(m, x.id), 0) + 1;
    t.bots.push(T(nextId, 'Novo agente', 'Departamento', t.bots.length % 6, false, ['trabalhando', 'processando', 'sincronizando']));
    renderDrawer(); saveState(); reloadFrame();
  };
  sTeam.appendChild(add);
  root.appendChild(sTeam);

  // Footer
  const foot = el('div', 'foot');
  const reset = el('button', 'reset'); reset.textContent = '↺ Restaurar padrão deste cliente';
  reset.onclick = () => {
    const def = defaultTenants().find((d) => d.id === t.id);
    if (!def) return;
    Object.assign(t, JSON.parse(JSON.stringify(def)));
    delete t.layout; // drop any custom-edited office (Object.assign won't remove extra keys)
    renderAll(); saveState(); reloadFrame();
  };
  foot.appendChild(reset);
  root.appendChild(foot);
}

function botCard(t, b) {
  const c = el('div', 'bot' + (b.lead ? ' lead' : ''));
  const top = el('div', 'bot-top');
  const nameIn = el('input', 'bot-name'); nameIn.type = 'text'; nameIn.value = b.name; nameIn.maxLength = 18;
  nameIn.oninput = () => { b.name = nameIn.value; postFrame({ type: 'pa-rename', id: b.id, name: b.name }); saveState(); }; // live
  top.appendChild(nameIn);
  if (b.lead) top.appendChild(el('span', 'badge', 'LEAD'));
  else {
    const rm = el('button', 'rm', '×'); rm.title = 'Remover agente';
    rm.onclick = () => { t.bots = t.bots.filter((x) => x.id !== b.id); renderDrawer(); saveState(); reloadFrame(); };
    top.appendChild(rm);
  }
  c.appendChild(top);

  const roleIn = el('input', 'bot-role'); roleIn.type = 'text'; roleIn.value = b.role; roleIn.maxLength = 18; roleIn.placeholder = 'Cargo / departamento';
  roleIn.oninput = () => { b.role = roleIn.value; saveState(); markPendingReload(); }; // role = folderName → rebuild
  c.appendChild(roleIn);

  const looks = el('div', 'looks');
  LOOK_SWATCHES.forEach((hair, i) => {
    const d = el('button', 'look' + (b.look === i ? ' on' : '')); d.style.background = hair; d.title = 'Visual ' + (i + 1);
    d.onclick = () => { b.look = i; renderDrawer(); saveState(); reloadFrame(); };
    looks.appendChild(d);
  });
  c.appendChild(looks);
  return c;
}

// role edits are debounced into a single reload so typing doesn't thrash the frame
let PENDING_RELOAD = false;
function markPendingReload() {
  PENDING_RELOAD = true;
  clearTimeout(markPendingReload._t);
  markPendingReload._t = setTimeout(() => { if (PENDING_RELOAD) { PENDING_RELOAD = false; reloadFrame(); } }, 900);
}

function renderAll() { renderTabs(); renderDrawer(); }

// ── boot ─────────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  renderAll();
  // drawer toggle (mobile / focus mode)
  const toggle = document.getElementById('drawer-toggle');
  if (toggle) toggle.onclick = () => document.body.classList.toggle('drawer-collapsed');
  // first config goes out as soon as the frame says it's ready (handler above)
  pendingConfig = active();
});
