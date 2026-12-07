/* ==========================================================
   app.js — TELAS E EVENTOS
   Só cuida da interface. Todo acesso a dados passa por Dados.*
   (dados.js), então a troca para Supabase não mexe aqui.
   ========================================================== */

/* ---------- Utilidades ---------- */
const $ = (sel) => document.querySelector(sel);
/* Escapa texto antes de pôr em HTML (evita injeção de código) */
const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const moeda = (n) => Number(n || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const NOMES_STATUS = { fechado: "Fechado", aberto: "Aberto para lançamento", concluido: "Concluído", encerrado: "Encerrado pela matriz" };
const IMPRIME = ["concluido", "encerrado"]; // status em que a matriz pode imprimir (todas as linhas concluídas)
/* "Imprimir lote": cada item é uma impressão (começa em página nova); as colunas do mesmo item saem juntas.
   Use os ids das colunas (ver COLUNAS e CONTAS em dados.js). */
const LOTE = [
  ["atrasos442"],            // 442 - Horas de atrasos
  ["feriado012"],            // 012 - Valor feriado
  ["premio110"],             // 110 - Prêmio h. extra acima de 60
  ["dobras114"],             // 114 - Valor das dobras
  ["nHE103"],                // 103 - Nº h. extras
  ["premioGranja"],          // 109 - Prêmio só da granja
  ["heAte60"],               // 103 - H. extra até 60 hs
  ["faltas409"],             // 409 - Faltas dia
  ["nice"],                  // Controle Nice
  ["prod117", "dsr119"],     // 117 - Prod + 119 - DSR prod (juntas, na mesma página)
];

let usuario = null;      // usuário logado
let calculosFixos = null;   // contas gravadas no encerramento { matrícula: contas }; null = calcula na hora
let funcionariosCache = []; // última lista carregada (para busca e edição)

/* ---------- Login / sessão ---------- */
/* Mostrar/ocultar senha no login (o reset do formulário volta a ocultar) */
function verSenha(mostrar) {
  const botao = $("#btn-ver-senha");
  $("#login-senha").type = mostrar ? "text" : "password";
  botao.setAttribute("aria-pressed", String(mostrar));
  botao.setAttribute("aria-label", mostrar ? "Ocultar senha" : "Mostrar senha");
}
$("#btn-ver-senha").addEventListener("click", () => verSenha($("#login-senha").type === "password"));
$("#form-login").addEventListener("reset", () => verSenha(false));

$("#form-login").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!$("#login-carregando").hidden) return;            // já está entrando
  $("#login-erro").hidden = true;
  $("#login-carregando").hidden = false;
  try {
    usuario = await Dados.entrar($("#login-usuario").value.trim(), $("#login-senha").value);
    await iniciarApp();
  } catch (err) {
    $("#login-carregando").hidden = true;
    $("#login-erro").textContent = err.message;
    $("#login-erro").hidden = false;
  }
});

$("#btn-sair").addEventListener("click", () => {
  pararObservacaoTempoReal();
  Dados.sair();
  usuario = null;
  $("#tela-app").hidden = true;
  $("#tela-login").hidden = false;
  $("#form-login").reset();
});

/* Login mudou em outra aba (ou a sessão acabou): volta para a tela de entrada com um aviso claro */
Dados.aoPerderSessao(() => {
  pararObservacaoTempoReal();
  usuario = null;
  $("#tela-app").hidden = true;
  $("#tela-login").hidden = false;
  $("#form-login").reset();
  $("#login-erro").textContent = "Sua sessão mudou (outro login neste navegador ou sessão expirada). Entre novamente.";
  $("#login-erro").hidden = false;
});

async function iniciarApp() {
  $("#login-carregando").hidden = false;   // bolinhas até a tela principal estar pronta
  try {
    document.body.dataset.papel = usuario.papel; // o CSS usa isto para esconder itens da matriz
    document.body.dataset.master = usuario.master ? "1" : ""; // e isto para esconder o que é só do master
    $("#usuario-info").textContent = usuario.nome;

    // Competência padrão = mês atual (formato AAAA-MM)
    $("#competencia").value = new Date().toISOString().slice(0, 7);

    if (usuario.papel !== "diretor") await montarSeletoresUnidade(); // o diretor só usa a Análise Diretoria
    await abrirAba(usuario.papel === "diretor" ? "diretoria" : usuario.papel === "matriz" ? "funcionarios" : "lancamentos");

    $("#tela-login").hidden = true;
    $("#tela-app").hidden = false;
  } finally {
    $("#login-carregando").hidden = true;
  }
  iniciarObservacao();
}

/* Seletor de unidade da aba Lançamentos (matriz escolhe; lançador fica fixo na sua) e filtro de filial do
   cadastro. Refaz as listas mantendo a escolha atual; chamada de novo quando surge unidade nova. */
async function montarSeletoresUnidade() {
  await Dados.carregarUnidades();
  const sel = $("#unidade"), escolhida = sel.value;
  const unidades = usuario.papel === "matriz" ? Dados.unidades() : [usuario.unidade];
  sel.innerHTML = unidades.map((u) => `<option>${esc(u)}</option>`).join("");
  if (unidades.includes(escolhida)) sel.value = escolhida;
  sel.disabled = usuario.papel !== "matriz";
  const filtro = $("#filtro-filial"), filtrada = filtro.value;
  filtro.innerHTML = '<option value="">Todas as filiais</option>' +
    Dados.unidades().map((u) => `<option>${esc(u)}</option>`).join("");
  filtro.value = filtrada; // se a unidade não existir mais, volta para "Todas"
}

/* ---------- Abas ---------- */
document.querySelectorAll(".aba").forEach((b) =>
  b.addEventListener("click", () => abrirAba(b.dataset.aba)));

let abaAtual = "lancamentos";
function abrirAba(nome) {
  abaAtual = nome;
  document.querySelectorAll(".aba").forEach((b) =>
    b.setAttribute("aria-selected", b.dataset.aba === nome));
  $("#aba-funcionarios").hidden = nome !== "funcionarios";
  $("#aba-lancamentos").hidden = nome !== "lancamentos";
  $("#aba-diretoria").hidden = nome !== "diretoria";
  $("#aba-usuarios").hidden = nome !== "usuarios";
  $("#aba-log").hidden = nome !== "log";
  if (nome === "funcionarios") return carregarFuncionarios();
  if (nome === "diretoria") return carregarDiretoria();
  if (nome === "usuarios") return carregarUsuarios();
  if (nome === "log") return carregarLog();
  return carregarLancamentos();
}

/* ---------- Aba Log (matriz): quem fez o quê ---------- */
let logCache = [];
async function carregarLog() {
  try {
    logCache = await Dados.log();
    $("#msg-log").hidden = true;
    desenharLog();
  } catch (err) { $("#msg-log").textContent = err.message; $("#msg-log").hidden = false; }
}
function desenharLog() {
  const termo = $("#busca-log").value.trim().toLowerCase();
  const lista = logCache.filter((l) =>
    `${l.usuario} ${l.acao} ${l.tabela} ${JSON.stringify(l.detalhe)}`.toLowerCase().includes(termo));
  $("#corpo-log").innerHTML = lista.length ? lista.map((l) => `
    <tr>
      <td>${new Date(l.quando).toLocaleString("pt-BR")}</td><td>${esc(l.usuario)}</td>
      <td>${esc(l.acao)}</td><td>${esc(l.tabela || "—")}</td>
      <td>${esc(l.detalhe ? JSON.stringify(l.detalhe) : "")}</td>
    </tr>`).join("") : `<tr><td colspan="5">Nenhum registro.</td></tr>`;
}
$("#busca-log").addEventListener("input", desenharLog);

/* ---------- Aba Usuários (matriz): logins e senhas ---------- */
let usuariosCache = [];
let loginEmEdicao = null; // login original do usuário aberto no diálogo (null = novo)

async function carregarUsuarios() {
  try {
    usuariosCache = await Dados.usuarios();
    $("#msg-usuarios").hidden = true;
    desenharUsuarios();
  } catch (err) { $("#msg-usuarios").textContent = err.message; $("#msg-usuarios").hidden = false; }
}

function desenharUsuarios() {
  const termo = $("#busca-usuario").value.trim().toLowerCase();
  const lista = usuariosCache.filter((u) =>
    u.usuario.toLowerCase().includes(termo) || u.nome.toLowerCase().includes(termo));
  $("#corpo-usuarios").innerHTML = lista.length ? lista.map((u) => `
    <tr class="${u.ativo ? "" : "inativo"}">
      <td>${esc(u.usuario)}</td><td>${esc(u.nome)}</td>
      <td>${u.master ? "Master" : { matriz: "Matriz", diretor: "Diretor" }[u.papel] ?? "Lançador"}</td><td>${esc(u.unidade || "—")}</td>
      <td>${u.ativo ? "Ativo" : "Desativado"}</td>
      <td><button class="btn" data-editar-usuario="${esc(u.usuario)}">Editar</button></td>
    </tr>`).join("") : `<tr><td colspan="6">Nenhum usuário encontrado.</td></tr>`;
}
$("#busca-usuario").addEventListener("input", desenharUsuarios);
$("#corpo-usuarios").addEventListener("click", (e) => {
  const login = e.target.dataset.editarUsuario;
  if (!login) return;
  const alvo = usuariosCache.find((u) => u.usuario === login);
  if (alvo.master && !usuario.master) { // o banco também recusa; aqui só avisa antes
    $("#msg-usuarios").textContent = "Sem permissão: só o master pode alterar os dados do usuário master.";
    $("#msg-usuarios").hidden = false;
    return;
  }
  $("#msg-usuarios").hidden = true;
  abrirDialogoUsuario(alvo);
});

/* A unidade só se aplica ao perfil Lançador */
function ajustarCamposUsuario() {
  $("#u-unidade-box").hidden = $("#u-papel").value !== "lancador";
}
$("#u-papel").addEventListener("change", ajustarCamposUsuario);
$("#u-mostrar").addEventListener("change", (e) => ($("#u-senha").type = e.target.checked ? "text" : "password"));

function abrirDialogoUsuario(u) {
  const novo = !u;
  loginEmEdicao = u?.usuario ?? null;
  $("#usu-titulo").textContent = novo ? "Novo usuário" : "Alterar usuário";
  $("#u-login").value = u?.usuario ?? "";
  $("#u-nome").value = u?.nome ?? "";
  $("#u-papel").value = u?.papel ?? "lancador";
  $("#u-unidade").value = u?.unidade ?? "";
  $("#u-unidades").innerHTML = Dados.unidades().map((x) => `<option value="${esc(x)}">`).join("");
  $("#u-senha").value = "";
  $("#u-senha").required = novo;
  $("#u-senha").type = "password";
  $("#u-mostrar").checked = false;
  $("#u-senha-dica").textContent = novo ? "" : "(deixe em branco para manter a atual)";
  $("#u-ativo").checked = u?.ativo ?? true;
  $("#usu-erro").hidden = true;
  ajustarCamposUsuario();
  $("#dlg-usuario").showModal();
}
$("#btn-novo-usuario").addEventListener("click", () => abrirDialogoUsuario(null));
$("#usu-cancelar").addEventListener("click", () => $("#dlg-usuario").close());

$("#form-usuario").addEventListener("submit", async (e) => {
  e.preventDefault(); // só fecha o diálogo se o salvamento der certo
  try {
    await Dados.salvarUsuario({
      usuario: $("#u-login").value, nome: $("#u-nome").value, papel: $("#u-papel").value,
      unidade: $("#u-unidade").value, senha: $("#u-senha").value, ativo: $("#u-ativo").checked,
    }, loginEmEdicao);
    usuario = Dados.sessao() || usuario;          // se alterou o próprio cadastro, atualiza o nome no topo
    $("#usuario-info").textContent = usuario.nome;
    $("#dlg-usuario").close();
    await montarSeletoresUnidade(); // login de lançador pode ter criado uma unidade nova
    carregarUsuarios();
  } catch (err) {
    $("#usu-erro").textContent = err.message;
    $("#usu-erro").hidden = false;
  }
});

/* ---------- Aba Funcionários (matriz) ---------- */
async function carregarFuncionarios() {
  funcionariosCache = await Dados.funcionarios();
  desenharFuncionarios();
}

function desenharFuncionarios() {
  const termo = $("#busca-func").value.trim().toLowerCase();
  const filial = $("#filtro-filial").value; // "" = todas
  const lista = funcionariosCache.filter((f) =>
    (filial === "" || f.unidade === filial) &&
    (f.nome.toLowerCase().includes(termo) || f.codigo.toLowerCase().includes(termo)));
  $("#corpo-func").innerHTML = lista.length ? lista.map((f) => `
    <tr class="${f.ativo ? "" : "inativo"}">
      <td>${esc(f.codigo)}</td><td>${esc(f.nome)}</td><td>${esc(f.funcao)}</td>
      <td>${esc(f.unidade)}</td><td class="num">${moeda(f.salario)}</td>
      <td>${f.ativo ? "Ativo" : "Inativo"}</td>
      <td><button class="btn" data-editar="${esc(f.codigo)}">Editar</button></td>
    </tr>`).join("") : `<tr><td colspan="7">Nenhum funcionário encontrado.</td></tr>`;
}
$("#busca-func").addEventListener("input", desenharFuncionarios);
$("#filtro-filial").addEventListener("change", desenharFuncionarios);
$("#corpo-func").addEventListener("click", (e) => {
  const cod = e.target.dataset.editar;
  if (cod) abrirDialogo(funcionariosCache.find((f) => f.codigo === cod));
});

/* Diálogo de cadastro/edição */
function abrirDialogo(f) {
  const novo = !f;
  $("#dlg-titulo").textContent = novo ? "Novo funcionário" : "Editar funcionário";
  $("#f-codigo").value = f?.codigo ?? "";
  $("#f-codigo").readOnly = !novo; // o código identifica o funcionário: não muda depois de criado
  $("#f-nome").value = f?.nome ?? "";
  $("#f-nome").readOnly = !novo;    // ao alterar, só status, função e salário mudam
  $("#f-funcao").value = f?.funcao ?? "";
  // Unidade: lista das existentes; o "+" troca a lista por um campo para digitar uma unidade nova
  const sel = $("#f-unidade");
  sel.innerHTML = '<option value="">Selecione a unidade</option>' +
    Dados.unidades().map((u) => `<option>${esc(u)}</option>`).join("");
  sel.value = f?.unidade ?? $("#filtro-filial").value; // novo: já vem a filial filtrada na tela, se houver
  sel.disabled = !novo;                                // a filial não muda depois de cadastrado
  $("#btn-nova-unidade").hidden = !novo;
  modoUnidadeNova(false);
  $("#f-salario").value = f?.salario ?? "";
  $("#f-ativo").checked = f?.ativo ?? true;
  $("#func-erro").hidden = true;
  $("#dlg-func").showModal();
}
/* Alterna entre escolher a unidade na lista e digitar uma nova (botão "+" / "Lista") */
function modoUnidadeNova(nova) {
  $("#f-unidade").hidden = nova;
  $("#f-unidade").required = !nova;
  $("#f-unidade-nova").hidden = !nova;
  $("#f-unidade-nova").required = nova;
  $("#f-unidade-nova").value = "";
  $("#btn-nova-unidade").textContent = nova ? "Lista" : "+";
  $("#btn-nova-unidade").title = nova ? "Voltar para a lista de unidades" : "Cadastrar uma nova unidade";
  if (nova) $("#f-unidade-nova").focus();
}
$("#btn-nova-unidade").addEventListener("click", () => modoUnidadeNova($("#f-unidade-nova").hidden));

/* Unidade escolhida no formulário: a da lista ou a nova digitada */
function unidadeDoFormulario() {
  if ($("#f-unidade-nova").hidden) return $("#f-unidade").value.trim();
  const nome = $("#f-unidade-nova").value.trim().replace(/\s+/g, " ");
  // Se já existir (sem diferenciar maiúscula), usa a existente em vez de criar duplicada
  return Dados.unidades().find((u) => u.toLowerCase() === nome.toLowerCase()) ?? nome;
}
$("#btn-novo-func").addEventListener("click", () => abrirDialogo(null));
$("#btn-cancelar").addEventListener("click", () => $("#dlg-func").close());

$("#form-func").addEventListener("submit", async (e) => {
  e.preventDefault(); // mantém o diálogo aberto até o salvamento dar certo
  const codigo = $("#f-codigo").value.trim();
  const existe = funcionariosCache.some((f) => f.codigo === codigo);
  if (existe && !$("#f-codigo").readOnly) {
    $("#func-erro").textContent = "Já existe um funcionário com este código.";
    $("#func-erro").hidden = false;
    return;
  }
  try {
    await Dados.salvarFuncionario({
      codigo, nome: $("#f-nome").value.trim(), funcao: $("#f-funcao").value.trim(),
      unidade: unidadeDoFormulario(), salario: Number($("#f-salario").value),
      ativo: $("#f-ativo").checked,
    });
    $("#dlg-func").close();
    await montarSeletoresUnidade(); // se a unidade é nova, já aparece nos filtros e na aba Lançamentos
    carregarFuncionarios();
  } catch (err) {
    $("#func-erro").textContent = err.message;
    $("#func-erro").hidden = false;
  }
});

/* ---------- Aba Lançamentos ---------- */
$("#competencia").addEventListener("change", carregarLancamentos);
$("#unidade").addEventListener("change", carregarLancamentos);

function mostrarMsg(texto) {
  $("#msg-lanc").textContent = texto || "";
  $("#msg-lanc").hidden = !texto;
}

/* Procura uma coluna pelo id e marca o tipo: sat (lançada na satélite), mat (lançada na matriz), calc (conta) */
const colunaPorId = (id) => [
  ...COLUNAS.map((c) => ({ ...c, tipo: "sat" })),
  ...COLUNAS_MATRIZ.map((c) => ({ ...c, tipo: "mat" })),
  ...CALCULADAS.map((c) => ({ ...c, tipo: "calc" })),
].find((c) => c.id === id);

/* Formata conforme a unidade da coluna */
const fmt = (n, un) => un === "R$" ? moeda(n) : Number(n).toLocaleString("pt-BR", { maximumFractionDigits: 4 });

/* Lê os campos de uma linha como { coluna: valor } (vazio fica "": importa para o 119 manual) */
function lerLinha(tr) {
  const v = {};
  tr.querySelectorAll("input[data-tipo]").forEach((i) => (v[i.dataset.tipo] = i.value));
  return v;
}
/* Contas da linha: as gravadas no encerramento (histórico) ou, com o mês aberto, calculadas agora */
const contasDa = (tr) => calculosFixos?.[tr.dataset.cod] ?? calcular(Number(tr.dataset.sal), lerLinha(tr));
/* Recalcula as colunas calculadas da linha (só a matriz as vê) */
function preencherCalculos(tr) {
  const r = contasDa(tr);
  tr.querySelectorAll("[data-calc]").forEach((td) => (td.textContent = fmt(r[td.dataset.calc], td.dataset.un)));
  // 119 vazio = valor sugerido (base ÷ divisor), mostrado em cinza dentro do campo
  const campo119 = tr.querySelector('input[data-tipo="dsr119"]');
  if (campo119) campo119.placeholder = moeda(r.dsr119);

  // Destaque amarelo: se a satélite lançou horas em "103 - H. extra até 60 hs" (coluna 13),
  // a célula "103 - Nº h. extras" (coluna 25) da mesma linha fica amarela. Vazio ou 0 não conta.
  const temHE = (Number(lerLinha(tr).heAte60) || 0) > 0;
  const celula103 = tr.querySelector('input[data-tipo="nHE103"]')?.closest("td");
  if (celula103) {
    celula103.classList.toggle("destaque-amarelo", temHE);
    celula103.title = temHE ? "Há horas lançadas em 103 - H. extra até 60 hs" : "";
  }
}

let ctxSat = null;                // dados da tela do lançador (usados pelo formulário)
let codigoAberto = null;          // matrícula do formulário aberto
let fila = Promise.resolve();     // grava os campos do formulário em ordem
const falhas = new Set();         // campos que não foram gravados (bloqueiam o Concluído)
const UN_TXT = { h: "horas", d: "dias", "R$": "R$", t: "" };

async function carregarLancamentos() {
  const comp = $("#competencia").value, uni = $("#unidade").value;
  if (!comp || !uni) return;
  mostrarMsg("");
  try {
    const [status, todos, valores, linhas] = await Promise.all([
      Dados.statusPeriodo(comp, uni), Dados.funcionarios(), Dados.lancamentos(comp, uni), Dados.statusLinhas(comp, uni),
    ]);
    const matriz = usuario.papel === "matriz";
    let lista = todos.filter((f) => f.unidade === uni && f.ativo);
    // Mês encerrado: mostra a foto do encerramento (salário, contas e lista de quem estava), não o cadastro de hoje
    calculosFixos = null;
    if (matriz && status === "encerrado") {
      const foto = await Dados.fechamento(comp, uni);
      if (foto.length) {
        lista = foto.map((r) => ({ codigo: r.codigo, nome: r.nome, funcao: r.funcao, salario: r.salario, valores: r.valores }));
        calculosFixos = Object.fromEntries(foto.map((r) => [r.codigo, r.calculos]));
      }
    }
    const concluidas = lista.filter((f) => linhas[f.codigo] === "concluido").length;
    $("#status-periodo").className = `status status--${status}`;
    $("#status-periodo").textContent = NOMES_STATUS[status];
    $("#contagem").textContent = status === "fechado" ? "" : `${concluidas} de ${lista.length} linhas concluídas`;
    desenharAcoes(status, comp, uni);
    // Imprimir: só a matriz, e só quando a filial concluiu todas as linhas
    for (const b of document.querySelectorAll("#btn-imprimir, #btn-imprimir-lote")) {
      b.disabled = !IMPRIME.includes(status);
      b.title = IMPRIME.includes(status) ? "" : "Disponível quando a filial concluir todas as linhas";
    }
    $("#btn-contraprova").disabled = status === "fechado";
    $("#caixa-tabela").hidden = !matriz;
    $("#lista-satelite").hidden = matriz;
    if (status === "fechado" && !matriz) mostrarMsg("Aguardando a matriz liberar o período.");
    if (status === "encerrado" && !matriz) mostrarMsg("A matriz encerrou esta filial: os lançamentos estão somente para consulta.");
    if (status === "encerrado" && matriz) mostrarMsg(calculosFixos
      ? "Histórico fixo: salários, contas e funcionários como estavam no encerramento."
      : "Encerrado antes do histórico fixo: valores calculados com o cadastro atual. Reabra e encerre de novo para congelar.");
    if (status === "aberto" && matriz) mostrarMsg("Atenção: esta filial ainda não concluiu todas as linhas; os números podem mudar.");

    // Lançador: lista de funcionários + formulário
    if (!matriz) { ctxSat = { comp, uni, status, valores, linhas, lista }; desenharListaSatelite(); return; }

    // Matriz: 31 colunas na ordem exata da planilha (entradas e contas intercaladas)
    const cols = LAYOUT_MATRIZ.map(colunaPorId);
    const th = (t, c = "", id = "", un = "") => `<th class="${c}" data-col="${id}" data-un="${un}">${esc(t)}</th>`;
    $("#cab-lanc").innerHTML = "<tr>" + th("Matrícula", "", "matricula") + th("Nome", "", "nome") +
      th("Salário", "num", "salario") + th("Função", "", "funcao") +
      cols.map((c) => th(c.rotulo, "num" + (c.tipo === "calc" ? " calc" : ""), c.id, c.un)).join("") + "</tr>";
    $("#corpo-lanc").innerHTML = lista.length ? lista.map((f) => {
      const v = f.valores ?? valores[f.codigo] ?? {};
      const ok = linhas[f.codigo] === "concluido";
      const marca = status === "fechado" ? "" : ok ? "mat-ok" : "mat-aberta";
      const leitor = status === "fechado" ? "" : `<span class="so-leitor"> ${ok ? "concluído" : "em aberto"}</span>`;
      const celulas = cols.map((c) => c.tipo === "calc"
        ? `<td class="num" data-col="${c.id}" data-calc="${c.id}" data-un="${c.un}"></td>`
        : `<td class="num" data-col="${c.id}" data-un="${c.un}"><input type="${c.un === "t" ? "text" : "number"}"
            step="0.01" min="0" data-tipo="${c.id}" value="${esc(v[c.id] ?? "")}" ${c.tipo === "mat" && !calculosFixos ? "" : "disabled"}
            aria-label="${esc(c.rotulo)} de ${esc(f.nome)}"></td>`).join("");
      return `<tr data-cod="${esc(f.codigo)}" data-sal="${f.salario}">
        <td class="${marca}" data-col="matricula">${esc(f.codigo)}${leitor}</td><td data-col="nome">${esc(f.nome)}</td>
        <td class="num" data-col="salario">${moeda(f.salario)}</td><td data-col="funcao">${esc(f.funcao)}</td>${celulas}</tr>`;
    }).join("") : `<tr><td colspan="9">Nenhum funcionário ativo nesta unidade.</td></tr>`;
    document.querySelectorAll("#corpo-lanc tr[data-cod]").forEach((tr) => preencherCalculos(tr));
  } catch (err) { mostrarMsg(err.message); }
}

/* ---------- Satélite: lista de funcionários e formulário ---------- */
function desenharListaSatelite() {
  const { status, linhas } = ctxSat;
  const termo = $("#busca-lanc").value.trim().toLowerCase();
  const lista = ctxSat.lista.filter((f) => f.nome.toLowerCase().includes(termo) || f.codigo.toLowerCase().includes(termo));
  $("#lista-satelite").innerHTML = lista.length ? lista.map((f) => {
    const ok = linhas[f.codigo] === "concluido";
    const cls = status === "fechado" ? "" : ok ? "linha-func--ok" : "linha-func--aberta";
    const texto = status === "fechado" ? "Aguardando liberação" : status === "encerrado" ? "Encerrado (somente consulta)"
      : ok ? "Concluído (pode alterar)" : "Em aberto";
    return `<button type="button" class="linha-func ${cls}" data-abrir="${esc(f.codigo)}" ${status === "fechado" ? "disabled" : ""}>
      <strong>${esc(f.nome)}</strong><span>Matrícula ${esc(f.codigo)} - ${esc(f.funcao)}${f.salario != null ? " - Salário " + moeda(f.salario) : ""}</span><em>${texto}</em></button>`;
  }).join("") : "<p>Nenhum funcionário encontrado.</p>";
}
$("#busca-lanc").addEventListener("input", desenharListaSatelite);
$("#lista-satelite").addEventListener("click", (e) => {
  const b = e.target.closest("[data-abrir]");
  if (b) abrirFormulario(b.dataset.abrir);
});

function abrirFormulario(cod) {
  const { status, valores, linhas, lista } = ctxSat;
  const f = lista.find((x) => x.codigo === cod), ok = linhas[cod] === "concluido", v = valores[cod] || {};
  const travado = status === "encerrado"; // só a matriz encerrando trava; linha concluída continua editável
  codigoAberto = cod; falhas.clear();
  $("#lanc-titulo").textContent = f.nome;
  $("#lanc-sub").textContent = `Matrícula ${f.codigo} - ${f.funcao}${f.salario != null ? " - Salário " + moeda(f.salario) : ""} - ` +
    (travado ? "filial encerrada pela matriz (somente leitura)"
      : ok ? "concluído; cada campo alterado é salvo ao sair dele, até a matriz encerrar a filial"
      : "cada campo é salvo ao sair dele; só vira verde ao clicar em Concluído");
  $("#lanc-campos").innerHTML = COLUNAS.map((c) => `<label>${esc(c.rotulo)}${UN_TXT[c.un] ? " (" + UN_TXT[c.un] + ")" : ""}
    <input data-tipo="${c.id}" type="${c.un === "t" ? "text" : "number"}" step="0.01" min="0" inputmode="decimal"
      value="${esc(v[c.id] ?? "")}" ${travado ? "disabled" : ""}></label>`).join("");
  $("#lanc-concluir").hidden = ok || travado;
  $("#lanc-fechar").textContent = ok || travado ? "Fechar" : "Fechar (continua em aberto)";
  $("#lanc-erro").hidden = true;
  $("#dlg-lanc").showModal();
}

/* Autosave: grava cada campo ao sair dele (sobrevive a fechar a aba sem concluir) */
$("#lanc-campos").addEventListener("change", (e) => {
  const campo = e.target;
  if (!campo.dataset.tipo) return;
  const { comp, uni } = ctxSat, cod = codigoAberto, tipo = campo.dataset.tipo, valor = campo.value;
  fila = fila.then(() => Dados.salvarLancamento(comp, uni, cod, tipo, valor))
    .then(() => { (ctxSat.valores[cod] ||= {})[tipo] = valor; falhas.delete(tipo); })
    .catch((err) => { falhas.add(tipo); $("#lanc-erro").textContent = err.message; $("#lanc-erro").hidden = false; });
});
$("#lanc-fechar").addEventListener("click", () => $("#dlg-lanc").close());
$("#form-lanc").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await fila; // espera os campos pendentes serem gravados
    if (falhas.size) throw new Error("Há campo que não foi salvo. Corrija e tente de novo.");
    await Dados.concluirLinha(ctxSat.comp, ctxSat.uni, codigoAberto);
    $("#dlg-lanc").close();
    carregarLancamentos();
  } catch (err) { $("#lanc-erro").textContent = err.message; $("#lanc-erro").hidden = false; }
});

/* ---------- Matriz: imprimir colunas escolhidas ---------- */
$("#btn-imprimir").addEventListener("click", () => {
  const colunas = [...document.querySelectorAll("#cab-lanc th")].filter((t) => !["matricula", "nome"].includes(t.dataset.col));
  $("#imp-colunas").innerHTML = colunas.map((t) => `<label class="check"><input type="checkbox" value="${esc(t.dataset.col)}"> ${esc(t.textContent.trim())}</label>`).join("");
  $("#imp-erro").hidden = true;
  $("#dlg-imprimir").showModal();
});
const marcarTodas = (v) => document.querySelectorAll("#imp-colunas input").forEach((i) => (i.checked = v));
$("#imp-todas").addEventListener("click", () => marcarTodas(true));
$("#imp-nenhuma").addEventListener("click", () => marcarTodas(false));
$("#imp-cancelar").addEventListener("click", () => $("#dlg-imprimir").close());
$("#form-imprimir").addEventListener("submit", async (e) => {
  e.preventDefault();
  const ids = [...document.querySelectorAll("#imp-colunas input:checked")].map((i) => i.value);
  const comp = $("#competencia").value, uni = $("#unidade").value;
  try {
    // Confere de novo no momento de imprimir (a matriz pode ter reaberto a filial)
    if (!IMPRIME.includes(await Dados.statusPeriodo(comp, uni))) throw new Error("A filial ainda não concluiu todas as linhas.");
    if (!ids.length) throw new Error("Marque ao menos uma coluna.");
    const todas = [...document.querySelectorAll("#corpo-lanc tr[data-cod]")];
    const linhas = $("#imp-so-dados").checked ? todas.filter((tr) => temDadoNasColunas(tr, ids)) : todas;
    if (!linhas.length) throw new Error("Nenhum funcionário tem dados nas colunas marcadas.");
    $("#dlg-imprimir").close();
    imprimirColunas(ids, comp, uni, linhas, todas.length);
  } catch (err) { $("#imp-erro").textContent = err.message; $("#imp-erro").hidden = false; }
});

/* A linha "tem dado" se QUALQUER uma das colunas marcadas estiver preenchida:
   texto (ex.: Controle Nice) não vazio, ou número diferente de zero (0 e vazio contam como sem dado).
   Colunas de conta e o 119 em branco usam o valor calculado, que é o mesmo que sai impresso. */
function temDadoNasColunas(tr, ids) {
  const v = lerLinha(tr), r = contasDa(tr);
  return ids.some((id) => {
    if (id in r) return Math.abs(r[id]) >= 0.005;             // conta (menos de 1 centavo = zero)
    const bruto = String(v[id] ?? "").trim();
    if (bruto === "") return false;
    return colunaPorId(id).un === "t" ? true : Number(bruto) !== 0;
  });
}

/* Monta (em HTML) uma tabela só com as colunas dadas (na ordem da matriz) e as linhas escolhidas */
function tabelaColunas(ids, comp, uni, linhas, totalFuncionarios) {
  const ths = [...document.querySelectorAll("#cab-lanc th")].filter((t) => ["matricula", "nome", ...ids].includes(t.dataset.col));
  const valorDe = (tr, t) => {
    if (t.dataset.col === "matricula") return tr.dataset.cod;
    const td = tr.querySelector(`td[data-col="${t.dataset.col}"]`), i = td.querySelector("input");
    if (!i) return td.textContent.trim();
    if (i.value === "") return i.placeholder || ""; // 119 vazio: imprime o valor sugerido que está em uso
    return i.type === "text" ? i.value : fmt(i.value, td.dataset.un);
  };
  const resumo = linhas.length === totalFuncionarios ? `${linhas.length} funcionários`
    : `${linhas.length} de ${totalFuncionarios} funcionários (só os que têm dados)`;
  const rotulos = ths.filter((t) => ids.includes(t.dataset.col)).map((t) => t.textContent.trim());
  const titulo = rotulos.length <= 2 ? rotulos.join("  +  ") : "Colunas selecionadas";
  const cel = (t, tag, conteudo) => `<${tag} class="${t.classList.contains("num") ? "num" : ""}">${esc(conteudo)}</${tag}>`;
  return `<section><table class="${ids.length <= 2 ? "estreita" : ids.length > 6 ? "compacta" : ""}"><thead>
    <tr class="doc-cab"><th colspan="${ths.length}">
      <div class="doc-sup">Lançamentos de pessoal</div>
      <div class="doc-titulo">${esc(titulo)}</div>
      <div class="doc-meta"><span>Filial <b>${esc(uni)}</b></span><span>Competência <b>${esc(comp.split("-").reverse().join("/"))}</b></span><span>${esc(resumo)}</span><span>Emitido em ${esc(new Date().toLocaleString("pt-BR"))} por ${esc(usuario.nome)}</span></div>
    </th></tr>
    <tr>${ths.map((t) => cel(t, "th", t.textContent.trim())).join("")}</tr></thead>
    <tbody>${linhas.map((tr) => "<tr>" + ths.map((t) => cel(t, "td", valorDe(tr, t))).join("") + "</tr>").join("")}</tbody></table></section>`;
}
function imprimirColunas(ids, comp, uni, linhas, totalFuncionarios) {
  $("#area-impressao").innerHTML = tabelaColunas(ids, comp, uni, linhas, totalFuncionarios);
  window.print();
}

/* Lote: uma única impressão com um bloco por item de LOTE, cada um em página nova.
   Só entram os funcionários que têm dado nas colunas do bloco; blocos sem nenhum dado são pulados. */
$("#btn-imprimir-lote").addEventListener("click", async () => {
  const comp = $("#competencia").value, uni = $("#unidade").value;
  try {
    if (!IMPRIME.includes(await Dados.statusPeriodo(comp, uni))) throw new Error("A filial ainda não concluiu todas as linhas.");
    const todas = [...document.querySelectorAll("#corpo-lanc tr[data-cod]")];
    const blocos = LOTE.map((ids) => [ids, todas.filter((tr) => temDadoNasColunas(tr, ids))])
      .filter(([, linhas]) => linhas.length)
      .map(([ids, linhas]) => tabelaColunas(ids, comp, uni, linhas, todas.length));
    if (!blocos.length) throw new Error("Nenhum funcionário tem dados nas colunas do lote.");
    $("#area-impressao").innerHTML = blocos.join("");
    window.print();
  } catch (err) { mostrarMsg(err.message); }
});

/* ---------- Satélite: contraprova (cópia do lançamento) ----------
   Imprime (ou salva em PDF) TODOS os funcionários ativos da unidade e TODAS as colunas lançadas,
   mesmo as vazias, para a filial guardar o que lançou. Lê os dados de novo, para sair o que está gravado. */
$("#btn-contraprova").addEventListener("click", async () => {
  const comp = $("#competencia").value, uni = $("#unidade").value;
  try {
    const [lista, valores, linhas] = await Promise.all([
      Dados.funcionarios(), Dados.lancamentos(comp, uni), Dados.statusLinhas(comp, uni)]);
    const func = lista.filter((f) => f.unidade === uni && f.ativo);
    const celula = (v, c) => (v === undefined || v === null || v === "") ? "" : c.un === "t" ? String(v) : fmt(v, c.un);
    $("#area-impressao").innerHTML = `<h1>Contraprova do lançamento</h1>
      <p>Filial: ${esc(uni)} - Competência: ${esc(comp.split("-").reverse().join("/"))} - ${func.length} funcionários -
      Emitido em ${esc(new Date().toLocaleString("pt-BR"))} por ${esc(usuario.nome)}</p>
      <table><thead><tr><th>Matrícula</th><th>Nome</th>${COLUNAS.map((c) => `<th class="${c.un === "t" ? "" : "num"}">${esc(c.rotulo)}</th>`).join("")}<th>Situação</th></tr></thead>
      <tbody>${func.map((f) => { const v = valores[f.codigo] || {};
        return `<tr><td>${esc(f.codigo)}</td><td>${esc(f.nome)}</td>${COLUNAS.map((c) => `<td class="${c.un === "t" ? "" : "num"}">${esc(celula(v[c.id], c))}</td>`).join("")}
        <td>${linhas[f.codigo] === "concluido" ? "Concluído" : "Em aberto"}</td></tr>`; }).join("")}</tbody></table>`;
    window.print();
  } catch (err) { mostrarMsg(err.message); }
});

/* Botões disponíveis em cada status (quem pode o quê é conferido de novo em dados.js).
   A conclusão agora é por linha (formulário do lançador); a filial fica "concluída" quando todas as linhas estão. */
function desenharAcoes(status, comp, uni) {
  const matriz = usuario.papel === "matriz";
  const encerrar = ["Encerrar filial", async () => {
    if (!confirm("Encerrar esta filial? A unidade não poderá mais alterar nenhum dado (você pode reabrir depois).")) return;
    await Dados.encerrarFilial(comp, uni);
  }, true];
  const acoes = {
    fechado:   matriz ? [["Liberar para lançamento", () => Dados.liberar(comp, uni), true]] : [],
    aberto:    matriz ? [encerrar] : [],
    concluido: matriz ? [encerrar, ["Reabrir filial", () => Dados.reabrirFilial(comp, uni), false]] : [],
    encerrado: matriz ? [["Reabrir filial", () => Dados.reabrirFilial(comp, uni), false]] : [],
  }[status];

  $("#acoes").innerHTML = "";
  acoes.forEach(([rotulo, fn, primario]) => {
    const b = document.createElement("button");
    b.className = "btn" + (primario ? " btn--primario" : "");
    b.textContent = rotulo;
    b.addEventListener("click", async () => {
      try { await fn(); carregarLancamentos(); } catch (err) { mostrarMsg(err.message); }
    });
    $("#acoes").appendChild(b);
  });
}

/* Ao alterar um campo: grava (upsert) e, na matriz, recalcula as contas da linha */
$("#corpo-lanc").addEventListener("change", async (e) => {
  const campo = e.target;
  if (!campo.dataset.tipo) return;
  const linha = campo.closest("tr");
  try {
    await Dados.salvarLancamento($("#competencia").value, $("#unidade").value,
      linha.dataset.cod, campo.dataset.tipo, campo.value);
    if (usuario.papel === "matriz") preencherCalculos(linha);
  } catch (err) { mostrarMsg(err.message); carregarLancamentos(); }
});

/* ---------- Atualização da tela ---------- */
function atualizarTela() {
  if (!usuario) return;
  if (abaAtual === "funcionarios") carregarFuncionarios();
  else if (abaAtual === "usuarios") carregarUsuarios();
  else if (abaAtual === "log") carregarLog();
  else if (abaAtual === "diretoria") { dir.cache.clear(); carregarDiretoria(); }
  else carregarLancamentos();
}
$("#btn-atualizar").addEventListener("click", atualizarTela);

/* Outra aba alterou os dados: atualiza a tela, sem apagar o que está sendo digitado */
window.addEventListener("dados-mudaram", () => {
  if (!usuario) return;
  if (document.activeElement && document.activeElement.closest("#corpo-lanc")) {
    mostrarMsg("Há dados novos: clique em Atualizar quando terminar de digitar.");
    return;
  }
  atualizarTela();
});

/* Atualização em tempo real (Supabase Realtime): quando a matriz libera/encerra ou alguém conclui uma linha,
   o banco avisa e a tela se atualiza sozinha, sem recarregar de tempos em tempos.
   Não atualiza enquanto há janela aberta ou alguém digitando na tabela da matriz: deixa pendente e atualiza
   assim que a pessoa terminar. */
let pararObservacao = null, timerAuto = null, atualizandoAuto = false, pendenteAuto = false;

function bloqueadoParaAtualizar() {
  if (document.querySelector("dialog[open]")) return true;
  const foco = document.activeElement;
  return !!(foco && foco.closest("#corpo-lanc") && foco.matches("input, select, textarea"));
}
async function atualizacaoAutomatica() {
  if (!usuario || abaAtual !== "lancamentos") return;
  if (document.hidden || bloqueadoParaAtualizar()) { pendenteAuto = true; return; }
  if (atualizandoAuto) { pendenteAuto = true; return; }
  atualizandoAuto = true; pendenteAuto = false;
  try { await carregarLancamentos(); } finally { atualizandoAuto = false; }
  if (pendenteAuto) agendarAtualizacao();
}
function agendarAtualizacao() { clearTimeout(timerAuto); timerAuto = setTimeout(atualizacaoAutomatica, 1500); }

function iniciarObservacao() {
  pararObservacao?.();
  // O lançador só precisa saber do período e das linhas; a matriz também vê os lançamentos chegando.
  if (usuario.papel === "diretor") return; // só consulta; não precisa acompanhar o tempo real
  const tabelas = usuario.papel === "matriz" ? ["periodos", "linhas_status", "lancamentos"] : ["periodos", "linhas_status"];
  pararObservacao = Dados.observar(tabelas, agendarAtualizacao);
}
function pararObservacaoTempoReal() { pararObservacao?.(); pararObservacao = null; clearTimeout(timerAuto); }

// Pendências: ao fechar uma janela, sair do campo ou voltar para a aba do navegador, atualiza se ficou algo para trás.
document.addEventListener("close", () => { if (pendenteAuto) agendarAtualizacao(); }, true);
document.addEventListener("focusout", () => { if (pendenteAuto) setTimeout(agendarAtualizacao, 300); });
document.addEventListener("visibilitychange", () => { if (!document.hidden) agendarAtualizacao(); });

/* Ao abrir ou recarregar a página, retoma o login desta aba (não pede senha de novo) */
const sessaoSalva = Dados.sessao();
if (sessaoSalva) { usuario = sessaoSalva; iniciarApp(); }

/* ---------- Modo escuro: o boneco vem da direita, vira o interruptor e vai embora ---------- */
const raiz = document.documentElement;
const dormindo = (ms) => new Promise((ok) => setTimeout(ok, ms));
function aplicarTema(escuro) {
  raiz.dataset.tema = escuro ? "dark" : "";
  try { localStorage.setItem("tema", raiz.dataset.tema); } catch { /* sem armazenamento: vale só nesta sessão */ }
  $("#rotulo-tema").textContent = escuro ? "Modo claro" : "Modo escuro";
  if (abaAtual === "diretoria") desenharDiretoria(); // os gráficos leem as cores do tema ao desenhar
}

async function cenaInterruptor(escurecer) {
  const boneco = $("#boneco"), cena = $("#cena"), inter = $("#interruptor");
  const PARADA = 42, FORA = innerWidth + 60;
  const VELOCIDADE = 0.28;                           // px por ms: para ele andar mais devagar, diminua
  const FREIO = { ms: 400, px: 56 };                 // ele desacelera ao chegar e acelera ao sair (px = v·t/2, sem tranco)
  const ms = Math.min(5000, Math.max(2200, (FORA - PARADA - FREIO.px) / VELOCIDADE + FREIO.ms));
  // a cadência dos passos acompanha a velocidade real (cerca de 70px por passo), para o pé não "escorregar"
  boneco.style.setProperty("--passo", Math.min(450, Math.max(260, 70 / ((FORA - PARADA) / ms))) + "ms");
  const t = FREIO.ms / ms;
  const chegar = () => boneco.animate([
    { transform: `translateX(${FORA}px)`, offset: 0, easing: "linear" },
    { transform: `translateX(${PARADA + FREIO.px}px)`, offset: 1 - t, easing: "cubic-bezier(.5, 1, .89, 1)" },
    { transform: `translateX(${PARADA}px)`, offset: 1 }], { duration: ms, fill: "forwards" }).finished;
  const sair = () => boneco.animate([
    { transform: `translateX(${PARADA}px)`, offset: 0, easing: "cubic-bezier(.11, 0, .5, 0)" },
    { transform: `translateX(${PARADA + FREIO.px}px)`, offset: t, easing: "linear" },
    { transform: `translateX(${FORA}px)`, offset: 1 }], { duration: ms, fill: "forwards" }).finished;

  // Poses: congela a caminhada onde ela estiver e leva cada articulação até o ângulo pedido (sem estalo)
  const partes = [...boneco.querySelectorAll(".perna, .joelho, .braco, .cotovelo, .tronco, .cabeca")];
  const congelar = () => {
    const atuais = partes.map((el) => getComputedStyle(el).transform);
    partes.forEach((el, i) => { el.style.animation = "none"; el.style.transform = atuais[i]; });
    void boneco.offsetWidth;
  };
  const soltar = () => partes.forEach((el) => { el.style.animation = ""; el.style.transform = ""; el.style.transition = ""; });
  const pose = (angulos, dur) => {
    for (const [classe, graus] of Object.entries(angulos)) {
      const el = boneco.querySelector("." + classe);
      el.style.transition = `transform ${dur}ms ease-in-out`;
      el.style.transform = `rotate(${graus}deg)`;
    }
  };
  const PARADO = { "perna-a": 5, "perna-b": -6, "joelho-a": -3, "joelho-b": -3, "braco-a": 0, "braco-b": 0, "cotovelo-a": 8, "cotovelo-b": 8, tronco: 0, cabeca: 0 };

  inter.dataset.ligado = String(escurecer);          // quem vai apagar encontra a luz acesa (e vice-versa)
  boneco.className = "boneco anda";
  cena.hidden = false;
  await chegar();                                    // da direita para a esquerda, freando no fim
  congelar();
  boneco.className = "boneco";
  pose({ ...PARADO, "braco-a": 82, "cotovelo-a": 14, "braco-b": 10, "cotovelo-b": 20, tronco: -6, cabeca: -4 }, 320);   // inclina e estende o braço
  await dormindo(420);
  pose({ "braco-a": 90, "cotovelo-a": 2, tronco: -8 }, 110);                      // empurra a alavanca
  await dormindo(90);
  inter.dataset.ligado = String(!escurecer);         // vira o interruptor
  raiz.classList.add("trocando");
  aplicarTema(escurecer);
  await dormindo(160);
  boneco.className = "boneco pula";                  // saltinho de satisfação, braço solto
  pose({ ...PARADO, "cotovelo-a": 22, "braco-b": -8, cabeca: 3 }, 300);
  await dormindo(340);
  raiz.classList.remove("trocando");
  boneco.className = "boneco volta";                 // vira de lado; no meio da meia-volta (quase sem largura) retoma a caminhada
  await dormindo(90);
  soltar();
  boneco.className = "boneco anda volta";
  await sair();                                      // vai embora, acelerando
  boneco.getAnimations().forEach((x) => x.cancel());
  soltar();
  boneco.className = "boneco";
  cena.hidden = true;
}

let trocandoTema = false;
$("#btn-tema").addEventListener("click", async () => {
  if (trocandoTema) return;
  trocandoTema = true;
  const escurecer = raiz.dataset.tema !== "dark";
  try {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) aplicarTema(escurecer);  // sem animação para quem pediu
    else await cenaInterruptor(escurecer);
  } finally { trocandoTema = false; }
});
$("#rotulo-tema").textContent = raiz.dataset.tema === "dark" ? "Modo claro" : "Modo escuro";

/* ==========================================================
   Aba Análise Diretoria (só o master e o perfil diretor): quanto foi pago, por mês, funcionário, unidade e rubrica.
   Valor pago = soma das RUBRICAS (dados.js). Os registros de cada mês ficam em cache; só mudar o período busca de novo
   (o botão Atualizar limpa o cache).
   ========================================================== */
const dir = { cache: new Map(), meses: [], anteriores: [], m: null, tok: 0, hora: null };
const MES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const PALETA = ["#1E6B4E", "#C98A2B", "#3F7CAC", "#A34A6D", "#6B5CA5", "#7A8A83"];
const rotuloMes = (c) => MES[+c.slice(5) - 1] + "/" + c.slice(2, 4);
const fmtComp = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
const somaMeses = (c, k) => fmtComp(new Date(+c.slice(0, 4), +c.slice(5) - 1 + k, 1));
const mesesDe = (ini, fim) => { const r = []; for (let c = ini; c <= fim; c = somaMeses(c, 1)) r.push(c); return r; };
const selTexto = (id) => $(id).selectedOptions[0]?.text ?? "";
const msgDir = (t) => { $("#msg-dir").textContent = t; $("#msg-dir").hidden = !t; };

$("#dir-rubrica").innerHTML = '<option value="">Todas (total geral)</option>' +
  RUBRICAS.map(([id, nome]) => `<option value="${id}">${esc(nome)}</option>`).join("");

function aplicarPreset() {
  const p = $("#dir-periodo").value, hoje = fmtComp(new Date());
  if (p === "manual") return;
  $("#dir-ate").value = hoje;
  $("#dir-de").value = p === "ano" ? hoje.slice(0, 4) + "-01" : somaMeses(hoje, 1 - Number(p));
}

async function carregarDiretoria() {
  if (!$("#dir-de").value) aplicarPreset();
  const de = $("#dir-de").value, ate = $("#dir-ate").value, meses = de && ate ? mesesDe(de, ate) : [];
  if (!meses.length || meses.length > 12) return msgDir("Escolha de 1 a 12 meses (o mês inicial não pode ser depois do final).");
  // Período anterior = mesma quantidade de meses logo antes do escolhido (para o comparativo)
  const n = meses.length, anteriores = mesesDe(somaMeses(meses[0], -n), somaMeses(meses[0], -1));
  const tok = ++dir.tok, faltam = [...anteriores, ...meses].filter((c) => !dir.cache.has(c));
  if (faltam.length) {
    msgDir("Carregando…");
    try {
      const regs = await Dados.painel(faltam);
      if (tok !== dir.tok) return; // o período mudou enquanto carregava
      faltam.forEach((c) => dir.cache.set(c, []));
      regs.forEach((r) => dir.cache.get(r.competencia).push(r));
      dir.hora = new Date();
    } catch (err) { return msgDir(err.message); }
  }
  Object.assign(dir, { meses, anteriores });

  const unidade = $("#dir-unidade").value, funcao = $("#dir-funcao").value;
  const unidades = [...new Set(meses.flatMap((c) => dir.cache.get(c)).map((r) => r.unidade))].sort();
  $("#dir-unidade").innerHTML = '<option value="">Todas as unidades</option>' + unidades.map((u) => `<option>${esc(u)}</option>`).join("");
  if (unidades.includes(unidade)) $("#dir-unidade").value = unidade;
  const funcoes = [...new Set(meses.flatMap((c) => dir.cache.get(c)).map((r) => r.funcao).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR"));
  $("#dir-funcao").innerHTML = '<option value="">Todas as funções</option>' + funcoes.map((f) => `<option>${esc(f)}</option>`).join("");
  if (funcoes.includes(funcao)) $("#dir-funcao").value = funcao;
  desenharDiretoria();
}

/* Registros dos meses pedidos, com os filtros de unidade, função e busca */
function filtrarDiretoria(comps) {
  const uni = $("#dir-unidade").value, fun = $("#dir-funcao").value, q = $("#dir-busca").value.trim().toLowerCase();
  return comps.flatMap((c) => dir.cache.get(c) || []).filter((r) =>
    (!uni || r.unidade === uni) && (!fun || r.funcao === fun) &&
    (!q || String(r.nome).toLowerCase().includes(q) || String(r.codigo).toLowerCase().includes(q)));
}

function desenharDiretoria() {
  const { meses } = dir, n = meses.length;
  if (!n) return;
  const rub = $("#dir-rubrica").value, css = (v) => getComputedStyle(raiz).getPropertyValue(v).trim();
  const valorDe = (r) => rub ? r.g[rub] : Object.values(r.g).reduce((a, b) => a + b, 0);
  const regs = filtrarDiretoria(meses);

  // Matriz: uma linha por funcionário (unidade e função do mês mais recente). Cada mês tem 2 colunas: valor pago e Controle (texto do Nice)
  const porFunc = new Map();
  regs.forEach((r) => {
    const l = porFunc.get(r.codigo) ?? { codigo: r.codigo, mes: {}, ctl: {} };
    Object.assign(l, { nome: r.nome, funcao: r.funcao, unidade: r.unidade });
    l.mes[r.competencia] = (l.mes[r.competencia] || 0) + valorDe(r);
    const nice = String(r.v.nice ?? "").trim();
    if (nice) l.ctl[r.competencia] = l.ctl[r.competencia] ? l.ctl[r.competencia] + " / " + nice : nice;
    porFunc.set(r.codigo, l);
  });
  const iv = (i) => 4 + 2 * i, it = 4 + 2 * n; // coluna do valor do mês i; coluna do total (a média vem logo depois)
  const corpo = [...porFunc.values()].map((l) => {
    const total = meses.reduce((s, c) => s + (l.mes[c] || 0), 0);
    return [l.codigo, l.nome, l.unidade, l.funcao, ...meses.flatMap((c) => [l.mes[c] || 0, l.ctl[c] || ""]), total, total / n];
  }).filter((l) => Math.abs(l[it]) > 0.004).sort((a, b) => String(a[1]).localeCompare(String(b[1]), "pt-BR"));
  const soma = (i) => corpo.reduce((s, l) => s + l[i], 0);
  const rodape = ["Total geral", "", "", "", ...meses.flatMap((_, i) => [soma(iv(i)), ""]), soma(it), soma(it) / n];
  const previa = meses.map((c) => regs.some((r) => r.competencia === c && r.previa));
  const rotulos = meses.map((c, i) => rotuloMes(c) + (previa[i] ? "*" : ""));
  const cab = ["Matrícula", "Nome", "Unidade", "Função", ...rotulos.flatMap((t) => [t, "Controle"]), "Total no período", "Média mensal"];
  const tipo = (i) => i < 4 ? "id" : i >= it ? "total" : (i - 4) % 2 ? "ctl" : "mes";
  const txt = (v, i) => { const t = tipo(i); return t === "id" || t === "ctl" ? String(v) : (v || t === "total") ? moeda(v) : "–"; }; // mês sem valor aparece como "–"
  dir.m = { cab, corpo, rodape, tipo, previa: previa.some(Boolean), fmt: (l) => l.map(txt) };

  const cls = (i) => i === 0 ? "fixa f0" : i === 1 ? "fixa f1" : tipo(i) === "ctl" ? "ctl" : i > 3 ? "num" : "";
  const linha = (l) => "<tr>" + l.map((v, i) => `<td class="${cls(i)}">${esc(txt(v, i))}</td>`).join("") + "</tr>";
  $("#dir-cab").innerHTML = "<tr>" + cab.map((t, i) => `<th class="${cls(i)}">${esc(t)}</th>`).join("") + "</tr>";
  $("#dir-corpo").innerHTML = corpo.length ? corpo.map(linha).join("")
    : `<tr><td colspan="${cab.length}">Nenhum valor encontrado para estes filtros.</td></tr>`;
  $("#dir-rodape").innerHTML = corpo.length ? linha(rodape) : "";

  // Indicadores
  const total = rodape[it], totalAnt = filtrarDiretoria(dir.anteriores).reduce((s, r) => s + valorDe(r), 0);
  const rubs = RUBRICAS.filter(([id]) => !rub || id === rub).map(([id, nome]) => [nome, regs.reduce((s, r) => s + r.g[id], 0), id]);
  const maior = rubs.filter(([, , id]) => id !== "salario").sort((a, b) => b[1] - a[1])[0]; // o salário não conta no "maior custo"
  const varPct = totalAnt ? (total / totalAnt - 1) * 100 : null;
  const kpi = (rot, val, sub, c = "") => `<div class="kpi ${c}"><span>${rot}</span><strong>${esc(val)}</strong><small>${esc(sub)}</small></div>`;
  $("#dir-kpis").innerHTML =
    kpi("Total pago no período", moeda(total), `${rotuloMes(meses[0])} a ${rotuloMes(meses[n - 1])}`) +
    kpi("Média por funcionário", moeda(corpo.length ? total / corpo.length : 0), `${corpo.length} funcionário(s) com valor`) +
    kpi("Maior custo por tipo de pag.", maior?.[1] > 0 ? moeda(maior[1]) : "—", maior?.[1] > 0 ? `${maior[0]} · ${Math.round(maior[1] / total * 100)}% do total` : "") +
    kpi("Comparativo vs período anterior", varPct === null ? "—" : (varPct > 0 ? "+" : "") + varPct.toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + "%",
        `Anterior (${rotuloMes(dir.anteriores[0])} a ${rotuloMes(dir.anteriores[n - 1])}): ${moeda(totalAnt)}`,
        varPct === null ? "" : varPct > 0 ? "kpi--alta" : "kpi--baixa");

  // Gráficos (as cores vêm do tema atual)
  const somaPor = (chave) => {
    const m = new Map();
    regs.forEach((r) => m.set(r[chave], (m.get(r[chave]) || 0) + valorDe(r)));
    return [...m].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  };
  const unid = somaPor("unidade"), func = somaPor("funcao").slice(0, 8), comp = rubs.filter(([, v]) => v > 0), verde = css("--verde");
  Chart.defaults.color = css("--suave"); Chart.defaults.borderColor = css("--linha"); Chart.defaults.font.family = css("--fonte");
  grafico("gr-evolucao", "bar", rotulos, meses.map((_, i) => rodape[iv(i)]), verde);
  grafico("gr-unidade", "bar", unid.map(([k]) => k), unid.map(([, v]) => v), verde, true);
  grafico("gr-rubrica", "doughnut", comp.map(([k]) => k), comp.map(([, v]) => v), PALETA);
  grafico("gr-funcao", "bar", func.map(([k]) => k || "(sem função)"), func.map(([, v]) => v), verde, true);

  // Nota de rodapé
  msgDir("");
  $("#dir-nota").textContent = `Dados carregados às ${dir.hora.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} (o botão Atualizar recarrega).` +
    (dir.m.previa ? "  * Mês com valores calculados ao vivo (não encerrado em todas as filiais): pode mudar." : "");
}

const graficos = {};
function grafico(id, tipo, rotulos, dados, cor, horizontal = false) {
  graficos[id]?.destroy();
  const rosca = tipo === "doughnut", eixo = horizontal ? "x" : "y";
  graficos[id] = new Chart($("#" + id), {
    type: tipo,
    data: { labels: rotulos, datasets: [{ data: dados, backgroundColor: cor, borderColor: rosca ? getComputedStyle(raiz).getPropertyValue("--superficie").trim() : undefined, borderRadius: rosca ? 0 : 3 }] },
    options: {
      indexAxis: horizontal ? "y" : "x", maintainAspectRatio: false,
      plugins: { legend: { display: rosca, position: "bottom" }, tooltip: { callbacks: { label: (c) => " " + moeda(rosca ? c.parsed : c.parsed[eixo]) } } },
      scales: rosca ? {} : { [eixo]: { ticks: { callback: (v) => v.toLocaleString("pt-BR", { notation: "compact" }) } } },
    },
  });
}

$("#dir-periodo").addEventListener("change", () => { aplicarPreset(); carregarDiretoria(); });
["#dir-de", "#dir-ate"].forEach((s) => $(s).addEventListener("change", () => { $("#dir-periodo").value = "manual"; carregarDiretoria(); }));
["#dir-unidade", "#dir-funcao", "#dir-rubrica"].forEach((s) => $(s).addEventListener("change", desenharDiretoria));
let timerBusca;
$("#dir-busca").addEventListener("input", () => { clearTimeout(timerBusca); timerBusca = setTimeout(desenharDiretoria, 200); });

/* Exportações: usam a mesma matriz (dir.m) que está na tela */
const nomeArquivoDir = (ext) => `analise-diretoria_${$("#dir-de").value}_a_${$("#dir-ate").value}.${ext}`;
const textoFiltros = () => `Período: ${rotuloMes(dir.meses[0])} a ${rotuloMes(dir.meses[dir.meses.length - 1])}  |  Unidade: ${selTexto("#dir-unidade")}  |  Tipo de Pag.: ${selTexto("#dir-rubrica")}  |  Função: ${selTexto("#dir-funcao")}` +
  ($("#dir-busca").value.trim() ? `  |  Busca: ${$("#dir-busca").value.trim()}` : "");
const NOTA_PREVIA = "* Mês com valores calculados ao vivo (não encerrado em todas as filiais).";

$("#btn-dir-xlsx").addEventListener("click", () => {
  const m = dir.m; if (!m) return;
  const ws = XLSX.utils.aoa_to_sheet([m.cab, ...m.corpo, m.rodape, ...(m.previa ? [[], [NOTA_PREVIA]] : [])]);
  for (let r = 1; r <= m.corpo.length + 1; r++) for (let c = 4; c < m.cab.length; c++) {
    const cel = ws[XLSX.utils.encode_cell({ r, c })];
    if (cel && m.tipo(c) !== "ctl") cel.z = '"R$" #,##0.00';
  }
  ws["!cols"] = m.cab.map((_, i) => ({ wch: i === 1 ? 32 : i < 4 ? 16 : m.tipo(i) === "ctl" ? 14 : 15 }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Análise Diretoria");
  XLSX.writeFile(wb, nomeArquivoDir("xlsx"));
});

$("#btn-dir-pdf").addEventListener("click", () => {
  const m = dir.m; if (!m) return;
  const doc = new window.jspdf.jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const filtros = doc.splitTextToSize(textoFiltros(), 269);
  doc.setFontSize(14); doc.text("Análise Diretoria — valores pagos", 14, 14);
  doc.setFontSize(9);
  doc.text(`Emitido em ${new Date().toLocaleString("pt-BR")} por ${usuario.nome}`, 14, 20);
  doc.text(filtros, 14, 25);
  doc.autoTable({
    startY: 26 + filtros.length * 4, head: [m.cab], body: m.corpo.map(m.fmt), foot: m.corpo.length ? [m.fmt(m.rodape)] : [],
    showFoot: "lastPage", margin: 14,
    styles: { fontSize: m.cab.length > 16 ? 6 : 7, cellPadding: 1.6 },
    headStyles: { fillColor: [20, 80, 58] },
    footStyles: { fillColor: [221, 239, 230], textColor: [20, 80, 58], fontStyle: "bold" },
    didParseCell: (d) => { if (["mes", "total"].includes(m.tipo(d.column.index))) d.cell.styles.halign = "right"; },
  });
  const paginas = doc.getNumberOfPages();
  for (let i = 1; i <= paginas; i++) {
    doc.setPage(i); doc.setFontSize(8);
    doc.text((m.previa ? NOTA_PREVIA + "   " : "") + `Página ${i} de ${paginas}`, 283, 203, { align: "right" });
  }
  doc.save(nomeArquivoDir("pdf"));
});
