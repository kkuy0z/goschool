// ==========================================
// GOSchool — Cardápio (JavaScript)
// Refatorado para usar apenas Design System (sem Tailwind/FontAwesome)
// ==========================================

let currentUserRole = 'ALUNO';
let currentUser = null;
let allAllergens = []; // Lista de todos os alergênicos disponíveis
let mealIngredientCatalog = [];

// Inicialização do módulo Cardápio
function configurarAcoesRefeicao() {
    if (document.documentElement.dataset.mealActionsConfigured === 'true') return;

    document.addEventListener('click', event => {
        const button = event.target.closest('button[data-meal-action]');
        if (!button) return;

        const mealId = Number(button.dataset.mealId);
        if (!Number.isSafeInteger(mealId) || mealId <= 0) return;

        if (button.dataset.mealAction === 'edit') {
            editarRefeicao(mealId);
        } else if (button.dataset.mealAction === 'delete') {
            excluirRefeicao(mealId);
        }
    });

    document.documentElement.dataset.mealActionsConfigured = 'true';
}

let mealEditOriginalParent = null;

function abrirModalEdicaoRefeicao() {
    const modal = document.getElementById('mealEditModal');
    const formCard = document.getElementById('mealFormContainer');
    const target = document.getElementById('mealEditModalContent');
    if (!modal || !formCard || !target) throw new Error('Modal de edição indisponível.');

    if (!mealEditOriginalParent) mealEditOriginalParent = document.getElementById('mealFormHome');
    target.appendChild(formCard);
    formCard.open = true;
    modal.hidden = false;
    document.body.classList.add('modal-open');
    document.getElementById('mealNome')?.focus();
}

function fecharModalEdicaoRefeicao() {
    const modal = document.getElementById('mealEditModal');
    const formCard = document.getElementById('mealFormContainer');
    if (mealEditOriginalParent && formCard) mealEditOriginalParent.appendChild(formCard);
    if (modal) modal.hidden = true;
    document.body.classList.remove('modal-open');
}

function abrirGerenciarCardapio() {
    const modal = document.getElementById('tab-settings');
    if (!modal || currentUserRole !== 'ADM') return;

    modal.hidden = false;
    modal.setAttribute('aria-hidden', 'false');
    document.body.classList.add('modal-open');
    carregarListaRefeicoesAdmin();
}

function fecharGerenciarCardapio() {
    const modal = document.getElementById('tab-settings');
    if (!modal) return;

    modal.hidden = true;
    modal.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('modal-open');
}

// Abre o cadastro diretamente a partir de um dia sem refeições.
function adicionarCardapioPeloVazio(dia) {
    if (currentUserRole !== 'ADM') return;

    resetarFormulario();
    abrirGerenciarCardapio();

    const formContainer = document.getElementById('mealFormContainer');
    if (formContainer) formContainer.open = true;

    const diaSelect = document.getElementById('mealDiaSemana');
    if (diaSelect && ['segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'].includes(dia)) {
        diaSelect.value = dia;
    }

    document.getElementById('mealNome')?.focus({ preventScroll: true });
}

async function inicializarCardapio() {
    configurarAcoesRefeicao();
    // Obter role do usuário autenticado
    const user = await Auth.getCurrentUser();
    if (user) {
        currentUserRole = String(user.tipo || 'aluno').trim().toUpperCase();
        currentUser = user;
    }

    // Carregar alergênicos para formulário admin
    await carregarAlergenicos();

    // Carregar cardápio do dia via API
    await carregarCardapioDia();

    // Configurar abas
    configurarAbas();

    // Configurar formulário admin se for admin
    if (currentUserRole === 'ADM') {
        configurarFormularioAdmin();
        await configurarIngredientesRefeicao();
        configurarCadastroRapidoIngrediente();
        configurarCadastroAlergenico();
        await carregarListaRefeicoesAdmin();
        configurarGestaoIngredientesRestricoes();
        await carregarGestaoIngredientesRestricoes();
        configurarVinculosCardapio();
        await carregarVinculosCardapio();
    }

    // A prévia semanal aparece no painel inicial.
    await carregarCardapioSemanal();
}

// Configurar abas do menu lateral
function configurarAbas() {
    const role = String(currentUserRole || 'ALUNO').toLowerCase();
    document.querySelectorAll('[data-auth-role]').forEach(item => {
        // O modal de edição pode ser autorizado para ADM, mas nunca deve abrir
        // automaticamente durante a aplicação das permissões.
        if (item.id === 'tab-settings') {
            item.hidden = true;
            return;
        }
        const permitted = item.dataset.authRole.split(',').map(value => value.trim().toLowerCase());
        item.hidden = !permitted.includes(role);
    });
    const backLink = document.getElementById('nav-back-panel');
    const destinations = {
      ALUNO: '/perfis/aluno/aluno.html',
      PROFESSOR: '/perfis/professor/professor.html',
      ADM: '/perfis/administrador/adm.html'
    };
    if (backLink) backLink.href = destinations[currentUserRole] || '/';
}

// Carregar lista de alergênicos disponíveis
async function carregarAlergenicos() {
    try {
        const res = await Auth.apiCall('/api/cardapio/categorias');
        if (res.ok) {
            const data = await res.json();
            if (data.sucesso && data.alergicos) {
                allAllergens = data.alergicos;
            }
        }
    } catch (err) {
        console.error('[Cardápio] Erro ao carregar alergênicos:', err);
    }
}

// Carregar cardápio do dia via API
async function carregarCardapioDia() {
    try {
        const res = await Auth.apiCall('/api/cardapio/hoje');
        if (!res.ok) throw new Error('Erro ao carregar cardápio');

        const data = await res.json();
        if (data.sucesso && data.cardapio) {
            renderDailyMenu(data.cardapio);
        } else {
            renderDailyMenu([]);
        }
    } catch (err) {
        console.error('[Cardápio] Erro ao carregar cardápio do dia:', err);
        renderDailyMenu([]);
    }
}

// Carregar cardápio semanal via API
async function carregarCardapioSemanal() {
    const containers = [document.getElementById('weeklyMenuContainer'), document.getElementById('weeklyMenuPreview')].filter(Boolean);
    containers.forEach(container => {
        container.innerHTML = '<div class="empty-state"><p>Carregando cardápio semanal...</p></div>';
    });
    try {
        const response = await Auth.apiCall('/api/cardapio/semana');
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.sucesso || !data.cardapio) {
            throw new Error(data.erro || data.message || ('HTTP ' + response.status));
        }
        renderWeeklyMenu(data.cardapio);
    } catch (error) {
        console.error('[Cardápio] Erro ao carregar cardápio semanal:', error);
        containers.forEach(container => {
            container.innerHTML = '';
            const state = document.createElement('div');
            state.className = 'empty-state';
            const message = document.createElement('p');
            message.textContent = error.message || 'Não foi possível carregar o cardápio semanal.';
            state.append(message);
            container.append(state);
        });
    }
}

// Renderiza os cards do cardápio do dia
function renderDailyMenu(cardapio) {
    const container = document.getElementById('dailyMenuContainer');
    if (!container) return;

    if (!cardapio || cardapio.length === 0) {
        const hoje = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'][new Date().getDay()];
        const acaoAdmin = currentUserRole === 'ADM'
            ? `<button type="button" class="empty-state-action" onclick="adicionarCardapioPeloVazio('${hoje}')"><span aria-hidden="true">＋</span> Adicionar cardápio</button>`
            : '';
        container.innerHTML = `
            <div class="empty-state menu-empty-state" style="grid-column: 1 / -1;">
                <svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M3 2v7c0 1.1.9 2 2 2h14a2 2 0 0 0 2-2V2"></path>
                    <path d="M7 2v20"></path>
                    <path d="M17 2v20"></path>
                </svg>
                <p>Nenhum cardápio disponível para hoje.</p>
                ${acaoAdmin}
            </div>
        `;
        return;
    }

    container.innerHTML = cardapio.map((meal) => {
        const hasAlertaAlergia = meal.alertaAlergia === true;
        const isAluno = currentUserRole === 'ALUNO';

        // Badge de alergênicos
        let allergenBadgeHtml = '';
        if ((meal.alergicos && meal.alergicos.length > 0) || (hasAlertaAlergia && isAluno)) {
            if (hasAlertaAlergia && isAluno) {
                allergenBadgeHtml = `
                    <span class="tag tag-alert" role="status">
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                            <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path>
                            <line x1="12" y1="9" x2="12" y2="13"></line>
                            <line x1="12" y1="17" x2="12.01" y2="17"></line>
                        </svg>
                        ⚠ ALERGIA: ${escapeHtml((meal.alergicos || []).join(', ') || 'restrição alimentar selecionada')}
                    </span>
                `;
            } else {
                allergenBadgeHtml = `
                    <span class="tag tag-amber" role="status">
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                            <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path>
                            <line x1="12" y1="9" x2="12" y2="13"></line>
                            <line x1="12" y1="17" x2="12.01" y2="17"></line>
                        </svg>
                        CONTÉM: ${escapeHtml(meal.alergicos.join(', '))}
                    </span>
                `;
            }
        } else {
            allergenBadgeHtml = `
                <span class="tag tag-green" role="status">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <polyline points="20 6 9 17 4 12"></polyline>
                    </svg>
                    NENHUM ALERGÊNICO DECLARADO
                </span>
            `;
        }

        // Botões admin (apenas para ADM)
        let adminButtons = '';
        if (currentUserRole === 'ADM') {
            adminButtons = `
                <div class="card-actions">
                    <button type="button" data-meal-action="edit" data-meal-id="${meal.id}" class="btn-edit" aria-label="Editar refeição">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                            <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                            <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
                        </svg>
                        Editar
                    </button>
                    <button type="button" data-meal-action="delete" data-meal-id="${meal.id}" class="btn-danger" aria-label="Excluir refeição">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                            <polyline points="3 6 5 6 21 6"></polyline>
                            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                        </svg>
                        Excluir
                    </button>
                </div>
            `;
        }

        const imageUrl = meal.imagem || '/inicio.jpeg';

        return `
            <article class="meal-card ${hasAlertaAlergia && isAluno ? 'meal-card--alert' : ''}" role="listitem">
                <div class="meal-card-image">
                    <img src="${escapeHtml(imageUrl)}" alt="${escapeHtml(meal.nome || 'Refeição')}" loading="lazy">
                    ${hasAlertaAlergia && isAluno ? `
                        <span class="meal-card-badge alert-badge" aria-label="Alerta de alergia">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                                <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path>
                                <line x1="12" y1="9" x2="12" y2="13"></line>
                                <line x1="12" y1="17" x2="12.01" y2="17"></line>
                            </svg>
                            ALERTA
                        </span>
                    ` : ''}
                </div>

                <div class="meal-card-content">
                    <div class="meal-card-header">
                        <span class="meal-category ${meal.categoria}">${formatCategoria(meal.categoria || meal.tipo_refeicao || 'Refeição')}</span>
                        ${`<span class="meal-time" aria-label="Horário">${horarioDaCategoria(meal.categoria)}</span>`}
                    </div>

                    <h3 class="meal-card-title">${escapeHtml(meal.nome || 'Prato do Dia')}</h3>

                    ${meal.descricao ? `<p class="meal-card-desc">${escapeHtml(meal.descricao)}</p>` : ''}

                    <div class="meal-nutrition" aria-label="Informações nutricionais">
                        <span class="nutrition-item">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                                <path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"></path>
                            </svg>
                            ${formatNutriente(meal.calorias ?? meal.kcal)} kcal
                        </span>
                        <span class="nutrition-item">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                                <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path>
                            </svg>
                            ${formatNutriente(meal.proteina ?? meal.protein)}g proteína
                        </span>
                        <span class="nutrition-item">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                                <rect x="2" y="2" width="20" height="20" rx="2"></rect>
                                <path d="M8 6h8M8 10h8M8 14h8M8 18h8"></path>
                            </svg>
                            ${formatNutriente(meal.carboidrato ?? meal.carb)}g carboidrato
                        </span>
                    </div>

                    <div class="meal-allergens" role="status" aria-live="polite">
                        ${allergenBadgeHtml}
                    </div>

                    ${meal.observacoes ? `<p class="meal-notes">${escapeHtml(meal.observacoes)}</p>` : ''}
                </div>
                ${adminButtons}
            </article>
        `;
    }).join('');
}

// Renderiza cardápio semanal (para aba weekly)
function renderWeeklyMenu(cardapioSemanal) {
    const containers = [document.getElementById('weeklyMenuContainer'), document.getElementById('weeklyMenuPreview')].filter(Boolean);
    if (!containers.length) return;

    // Ordem dos dias da semana
    const diasOrdem = ['segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];
    const diasLabels = {
        'segunda': 'Segunda-feira',
        'terca': 'Terça-feira',
        'quarta': 'Quarta-feira',
        'quinta': 'Quinta-feira',
        'sexta': 'Sexta-feira',
        'sabado': 'Sábado'
    };

    // Obter dia atual
    const hoje = new Date().getDay();
    const diasSemana = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];
    const diaAtual = diasSemana[hoje];

    let html = '';

    diasOrdem.forEach(dia => {
        const refeicoes = cardapioSemanal[dia] || [];
        const isHoje = dia === diaAtual;

        if (refeicoes.length === 0) {
            html += `
                <section class="weekly-day ${isHoje ? 'weekly-day--today' : ''}">
                    <header class="weekly-day-header">
                        <h3 class="weekly-day-title">
                            ${diasLabels[dia]}
                            ${isHoje ? '<span class="tag tag-primary">HOJE</span>' : ''}
                        </h3>
                    </header>
                    <div class="weekly-day-meals">
                        <div class="empty-state menu-empty-state" style="grid-column: 1 / -1; padding: var(--gs-spacing-xl);">
                            <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                                <path d="M3 2v7c0 1.1.9 2 2 2h14a2 2 0 0 0 2-2V2"></path>
                                <path d="M7 2v20"></path>
                                <path d="M17 2v20"></path>
                            </svg>
                            <p>Nenhuma refeição programada</p>
                            ${currentUserRole === 'ADM' ? `<button type="button" class="empty-state-action" onclick="adicionarCardapioPeloVazio('${dia}')"><span aria-hidden="true">＋</span> Adicionar refeição</button>` : ''}
                        </div>
                    </div>
                </section>
            `;
            return;
        }

        html += `
            <section class="weekly-day ${isHoje ? 'weekly-day--today' : ''}">
                <header class="weekly-day-header">
                    <h3 class="weekly-day-title">
                        ${diasLabels[dia]}
                        ${isHoje ? '<span class="tag tag-primary">HOJE</span>' : ''}
                    </h3>
                </header>
                <div class="weekly-day-meals">
        `;

        refeicoes.forEach(meal => {
            const hasAlertaAlergia = meal.alertaAlergia === true;
            const isAluno = currentUserRole === 'ALUNO';

            let allergenBadgeHtml = '';
            if ((meal.alergicos && meal.alergicos.length > 0) || (hasAlertaAlergia && isAluno)) {
                if (hasAlertaAlergia && isAluno) {
                    allergenBadgeHtml = `
                        <span class="tag tag-alert">
                            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                                <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path>
                                <line x1="12" y1="9" x2="12" y2="13"></line>
                                <line x1="12" y1="17" x2="12.01" y2="17"></line>
                            </svg>
                            ⚠ ${escapeHtml(meal.alergicos.join(', '))}
                        </span>
                    `;
                } else {
                    allergenBadgeHtml = `
                        <span class="tag tag-amber">
                            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                                <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path>
                                <line x1="12" y1="9" x2="12" y2="13"></line>
                                <line x1="12" y1="17" x2="12.01" y2="17"></line>
                            </svg>
                            ${escapeHtml(meal.alergicos.join(', '))}
                        </span>
                    `;
                }
            } else {
                allergenBadgeHtml = `
                    <span class="tag tag-green">
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                            <polyline points="20 6 9 17 4 12"></polyline>
                        </svg>
                        Sem alergênicos
                    </span>
                `;
            }

            let adminButtons = '';
            if (currentUserRole === 'ADM') {
                adminButtons = `
                    <div class="card-actions" style="padding-top: var(--gs-spacing-sm); border-top: 1px solid var(--gs-border); margin-top: var(--gs-spacing-sm);">
                        <button type="button" data-meal-action="edit" data-meal-id="${meal.id}" class="btn-edit" style="font-size: var(--gs-font-size-xs); padding: var(--gs-spacing-xs) var(--gs-spacing-sm);" aria-label="Editar refeição">
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg>
                            Editar
                        </button>
                        <button type="button" data-meal-action="delete" data-meal-id="${meal.id}" class="btn-danger" style="font-size: var(--gs-font-size-xs); padding: var(--gs-spacing-xs) var(--gs-spacing-sm);" aria-label="Excluir refeição">
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
                            Excluir
                        </button>
                    </div>
                `;
            }

            html += `
                <article class="weekly-meal-card ${hasAlertaAlergia && isAluno ? 'weekly-meal-card--alert' : ''}">
                    <span class="weekly-meal-category ${meal.categoria}">${formatCategoria(meal.categoria)}</span>
                    <h4 class="weekly-meal-name">${escapeHtml(meal.nome || 'Refeição')}</h4>
                    ${meal.descricao ? `<p class="weekly-meal-desc">${escapeHtml(meal.descricao)}</p>` : ''}
                    <div class="weekly-meal-meta">
                        ${`<span aria-label="Horário">${horarioDaCategoria(meal.categoria)}</span>`}
                        ${meal.calorias !== null && meal.calorias !== undefined && meal.calorias !== '' ? `<span aria-label="Calorias">${formatNutriente(meal.calorias)} kcal</span>` : ''}
                    </div>
                    <div class="weekly-meal-allergens" role="status">
                        ${allergenBadgeHtml}
                    </div>
                    ${adminButtons}
                </article>
            `;
        });

        html += `
                </div>
            </section>
        `;
    });

    containers.forEach(container => { container.innerHTML = html; });
}

// Formatar valores nutricionais com vírgula decimal e sem descartar zero.
function formatNutriente(value) {
    if (value === null || value === undefined || value === '') return '—';
    const number = Number(value);
    return Number.isFinite(number) ? new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 }).format(number) : '—';
}

// Formatar categoria para exibição
const HORARIOS_CARDAPIO = { cafe_manha: '09:30', almoco: '11:25', lanche: '15:30' };

function horarioDaCategoria(categoria) {
    return HORARIOS_CARDAPIO[categoria] || '';
}

function formatCategoria(cat) {
    const labels = {
        'cafe_manha': 'Café da manhã',
        'almoco': 'Almoço',
        'lanche': 'Lanche da tarde',
    };
    return labels[cat] || cat;
}

// ============================================
// FUNCIONALIDADES ADMIN (CRUD)
// ============================================

// Impede a digitação de números nos campos de nome da refeição e ingredientes.
function bloquearNumerosEmNomes() {
    ['mealNome', 'ingredientSearch', 'ingredientName', 'newAllergenName'].forEach(id => {
        const input = document.getElementById(id);
        if (!input || input.dataset.noNumbersConfigured === 'true') return;
        input.dataset.noNumbersConfigured = 'true';

        input.addEventListener('beforeinput', event => {
            if (event.data && /\p{N}/u.test(event.data)) {
                event.preventDefault();
            }
        });

        // Também remove números colados, arrastados ou inseridos por preenchimento automático.
        input.addEventListener('input', () => {
            const cursor = input.selectionStart;
            const beforeCursor = input.value.slice(0, cursor ?? input.value.length);
            const cleanBeforeCursor = beforeCursor.replace(/\p{N}/gu, '');
            const cleanValue = input.value.replace(/\p{N}/gu, '');
            if (cleanValue !== input.value) {
                input.value = cleanValue;
                if (cursor !== null) {
                    const nextCursor = cleanBeforeCursor.length;
                    input.setSelectionRange(nextCursor, nextCursor);
                }
            }
        });
    });
}

// Configurar formulário admin
function configurarFormularioAdmin() {
    const form = document.getElementById('mealForm');
    if (!form) return;

    bloquearNumerosEmNomes();

    // Preencher checkboxes de alergênicos e ingredientes
    renderAllergenCheckboxes();
    configurarIngredientesRefeicao();

    const imageFile = document.getElementById('mealImagemArquivo');
    const imageField = document.getElementById('mealImagem');
    const imageStatus = document.getElementById('mealImagemStatus');
    if (imageFile && imageField && !imageFile.dataset.configured) {
        imageFile.dataset.configured = 'true';
        imageFile.addEventListener('change', async () => {
            const file = imageFile.files?.[0];
            if (!file) return;
            if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
                imageFile.value = '';
                imageStatus.textContent = 'Formato inválido. Selecione JPG, PNG ou WebP.';
                return;
            }
            if (file.size > 12 * 1024 * 1024) {
                imageFile.value = '';
                imageStatus.textContent = 'A imagem deve ter no máximo 12 MB antes da redução.';
                return;
            }
            imageStatus.textContent = 'Preparando imagem...';
            try {
                imageField.value = await reduzirImagemParaEnvio(file);
                imageStatus.textContent = 'Imagem pronta para salvar. Você também pode colar uma URL no campo acima.';
            } catch (error) {
                imageStatus.textContent = error.message || 'Não foi possível preparar a imagem.';
                imageFile.value = '';
            }
        });
    }

    // Detectar alergênicos pelo nome da refeição enquanto o administrador digita.
    const titleInput = document.getElementById('mealNome');
    if (titleInput && !titleInput.dataset.allergenDetectionConfigured) {
        titleInput.dataset.allergenDetectionConfigured = 'true';
        titleInput.addEventListener('input', atualizarPreviaAlergenicos);
    }

    // Event listener para submit
    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        await salvarRefeicao();
    });

    // Event listener para cancelar
    const cancelBtn = document.getElementById('mealCancelBtn');
    if (cancelBtn) {
        cancelBtn.addEventListener('click', () => {
            resetarFormulario();
            fecharModalEdicaoRefeicao();
        });
    }
}


// Seleção de ingredientes e detecção automática dos alergênicos associados.
async function configurarIngredientesRefeicao(forceReload = false) {
    const select = document.getElementById('mealIngredients');
    if (!select || (select.dataset.configured && !forceReload)) return;
    select.dataset.configured = 'true';
    select.addEventListener('change', () => {
        atualizarPreviaAlergenicos();
        renderizarIngredientesSelecionados();
        renderizarResultadosBuscaIngredientes();
    });
    try {
        const response = await Auth.apiCall('/api/cardapio/admin/ingredientes');
        const data = await response.json();
        if (!response.ok) throw new Error(data.erro || 'Falha ao carregar ingredientes.');
        const previouslySelected = new Set(Array.from(select.selectedOptions).map(option => Number(option.value)));
        mealIngredientCatalog = data.ingredientes || [];
        select.replaceChildren();
        mealIngredientCatalog.forEach(item => {
            const option = document.createElement('option');
            option.value = String(item.id);
            option.textContent = item.nome;
            option.selected = previouslySelected.has(Number(item.id));
            select.append(option);
        });
        renderizarIngredientesSelecionados();
        renderizarResultadosBuscaIngredientes();
        atualizarPreviaAlergenicos();
    } catch (error) {
        const preview = document.getElementById('mealAllergenPreview');
        if (preview) preview.textContent = `Não foi possível carregar os ingredientes: ${error.message}`;
        throw error;
    }
}

function configurarCadastroRapidoIngrediente() {
    const input = document.getElementById('ingredientSearch');
    const status = document.getElementById('quickIngredientStatus');
    if (!input || input.dataset.configured === 'true') return;
    input.dataset.configured = 'true';
    input.addEventListener('input', renderizarResultadosBuscaIngredientes);
    input.addEventListener('focus', renderizarResultadosBuscaIngredientes);
    input.addEventListener('keydown', event => {
        if (event.key === 'Escape') {
            document.getElementById('ingredientSearchResults')?.setAttribute('hidden', '');
        }
        if (event.key === 'Enter') {
            event.preventDefault();
            const query = input.value.trim().replace(/\\s+/g, ' ');
            const exact = mealIngredientCatalog.find(item => normalizarTextoAlergenico(item.nome) === normalizarTextoAlergenico(query));
            if (exact) selecionarIngrediente(exact.id);
            else if (query.length >= 2) cadastrarIngredientePelaBusca(query);
        }
    });
    document.addEventListener('click', event => {
        const picker = document.querySelector('.ingredient-picker');
        if (picker && !picker.contains(event.target)) {
            document.getElementById('ingredientSearchResults')?.setAttribute('hidden', '');
        }
    });
}

function renderizarResultadosBuscaIngredientes() {
    const input = document.getElementById('ingredientSearch');
    const results = document.getElementById('ingredientSearchResults');
    if (!input || !results) return;
    const query = input.value.trim();
    const normalized = normalizarTextoAlergenico(query);
    const filtered = mealIngredientCatalog.filter(item => !normalized || normalizarTextoAlergenico(item.nome).includes(normalized));
    results.replaceChildren();
    filtered.slice(0, 8).forEach(item => {
        const option = document.createElement('button');
        option.type = 'button';
        option.className = 'ingredient-search-option';
        option.setAttribute('role', 'option');
        option.textContent = item.nome;
        option.setAttribute('aria-selected', String(ingredientesSelecionados().includes(Number(item.id))));
        option.addEventListener('click', () => selecionarIngrediente(item.id));
        results.append(option);
    });
    const exact = mealIngredientCatalog.some(item => normalizarTextoAlergenico(item.nome) === normalized);
    if (query.length >= 2 && !exact) {
        const create = document.createElement('button');
        create.type = 'button';
        create.className = 'ingredient-search-create';
        create.textContent = `+ Cadastrar “${query}”`;
        create.addEventListener('click', () => cadastrarIngredientePelaBusca(query));
        results.append(create);
    }
    if (!results.children.length) {
        const empty = document.createElement('p');
        empty.className = 'ingredient-search-empty';
        empty.textContent = query ? 'Nenhum ingrediente encontrado.' : 'Comece digitando para buscar no cadastro.';
        results.append(empty);
    }
    results.hidden = false;
}

function selecionarIngrediente(id) {
    const select = document.getElementById('mealIngredients');
    const option = Array.from(select?.options || []).find(item => Number(item.value) === Number(id));
    if (!option) return;
    option.selected = !option.selected;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    const input = document.getElementById('ingredientSearch');
    if (input) { input.value = ''; input.focus(); }
    renderizarResultadosBuscaIngredientes();
}

function renderizarIngredientesSelecionados() {
    const select = document.getElementById('mealIngredients');
    const container = document.getElementById('selectedIngredientTags');
    if (!select || !container) return;
    container.replaceChildren();
    Array.from(select.selectedOptions).forEach(option => {
        const tag = document.createElement('button');
        tag.type = 'button';
        tag.className = 'selected-ingredient-tag';
        tag.textContent = `${option.textContent} ×`;
        tag.setAttribute('aria-label', `Remover ${option.textContent}`);
        tag.addEventListener('click', () => {
            option.selected = false;
            select.dispatchEvent(new Event('change', { bubbles: true }));
        });
        container.append(tag);
    });
}

async function cadastrarIngredientePelaBusca(nome) {
    const input = document.getElementById('ingredientSearch');
    const status = document.getElementById('quickIngredientStatus');
    const results = document.getElementById('ingredientSearchResults');
    const normalized = String(nome || '').trim().replace(/\\s+/g, ' ');
    if (normalized.length < 2 || normalized.length > 120) {
        if (status) status.textContent = 'Informe um ingrediente entre 2 e 120 caracteres.';
        return;
    }
    const exact = mealIngredientCatalog.find(item => normalizarTextoAlergenico(item.nome) === normalizarTextoAlergenico(normalized));
    if (exact) { selecionarIngrediente(exact.id); return; }
    results?.setAttribute('hidden', '');
    if (status) status.textContent = `Cadastrando “${normalized}”...`;
    try {
        const response = await Auth.apiCall('/api/cardapio/admin/ingredientes', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': Auth.getCsrfToken() },
            body: JSON.stringify({ nome: normalized })
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.erro || 'Não foi possível cadastrar o ingrediente.');
        await configurarIngredientesRefeicao(true);
        const select = document.getElementById('mealIngredients');
        const option = Array.from(select.options).find(item => Number(item.value) === Number(data.id));
        if (option) option.selected = true;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        if (input) { input.value = ''; input.focus(); }
        if (status) status.textContent = 'Ingrediente cadastrado e adicionado à refeição.';
        renderizarResultadosBuscaIngredientes();
    } catch (error) {
        if (status) status.textContent = error.message;
    }
}

function ingredientesSelecionados() {
    const select = document.getElementById('mealIngredients');
    return Array.from(select?.selectedOptions || []).map(option => Number(option.value));
}

function normalizarTextoAlergenico(value) {
    return String(value || '')
        .normalize('NFD')
        .replace(/[\\u0300-\\u036f]/g, '')
        .toLocaleLowerCase('pt-BR')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}

function detectarAlergenicosNoTitulo() {
    const title = normalizarTextoAlergenico(document.getElementById('mealNome')?.value);
    if (!title) return [];
    const paddedTitle = ` ${title} `;
    const aliases = {
        'Leite': ['leite', 'queijo', 'queijos', 'iogurte', 'coalhada', 'requeijao', 'creme de leite', 'manteiga', 'chantilly'],
        'Ovos': ['ovo', 'ovos', 'omelete', 'maionese'],
        'Glúten': ['gluten', 'trigo', 'farinha de trigo', 'cevada', 'centeio', 'malte', 'pao', 'macarrao', 'massa', 'bolo', 'biscoito'],
        'Amendoim': ['amendoim'],
        'Soja': ['soja', 'tofu', 'proteina de soja', 'molho shoyu'],
        'Peixes': ['peixe', 'atum', 'sardinha', 'tilapia', 'salmao', 'bacalhau'],
        'Crustáceos': ['camarao', 'caranguejo', 'lagosta', 'siri'],
        'Moluscos': ['lula', 'polvo', 'mexilhao', 'ostra', 'marisco'],
        'Gergelim': ['gergelim', 'tahine'],
        'Castanhas': ['castanha', 'castanhas', 'nozes', 'amendoas', 'avelas', 'pistache', 'macadamia', 'peca', 'pinoli'],
        'Mostarda': ['mostarda'],
        'Aipo': ['aipo', 'salsao'],
        'Látex': ['latex']
    };
    return Object.entries(aliases)
        .filter(([, words]) => words.some(word => paddedTitle.includes(` ${normalizarTextoAlergenico(word)} `)))
        .map(([allergen]) => allergen);
}

function alergênicosDetectados() {
    const ids = new Set(ingredientesSelecionados());
    const names = new Map();
    detectarAlergenicosNoTitulo().forEach(name => names.set(normalizarTextoAlergenico(name), name));
    mealIngredientCatalog.filter(item => ids.has(Number(item.id))).forEach(item => {
        (item.restricoes || []).forEach(restriction => names.set(normalizarTextoAlergenico(restriction.nome), restriction.nome));
    });
    return [...names.values()];
}

function atualizarPreviaAlergenicos() {
    const preview = document.getElementById('mealAllergenPreview');
    if (!preview) return;

    const detected = alergênicosDetectados();
    if (document.getElementById('noAllergensCheckbox')?.checked) {
        preview.textContent = 'Marcado: esta refeição foi declarada sem alergênicos.';
        return;
    }
    const normalizedDetected = new Set(detected.map(normalizarTextoAlergenico));
    const checkboxes = Array.from(document.querySelectorAll('#allergenCheckboxes input[name="alergicos"]'));

    // Remove somente marcações feitas automaticamente que deixaram de ser detectadas.
    // Opções marcadas manualmente pelo administrador são preservadas.
    checkboxes.forEach(checkbox => {
        const key = normalizarTextoAlergenico(checkbox.value);
        if (checkbox.dataset.autoDetected === 'true' && !normalizedDetected.has(key)) {
            checkbox.checked = false;
            delete checkbox.dataset.autoDetected;
        }
    });

    preview.replaceChildren();
    if (!detected.length) {
        preview.textContent = ingredientesSelecionados().length
            ? 'Nenhum alergênico associado aos ingredientes selecionados.'
            : 'Nenhum alergênico identificado no título ou nos ingredientes.';
        return;
    }

    const title = document.createElement('strong');
    title.textContent = 'Alergênicos identificados e selecionados automaticamente:';
    preview.append(title);

    detected.forEach(name => {
        const tag = document.createElement('span');
        tag.className = 'tag tag-amber';
        tag.textContent = name;
        preview.append(tag);

        const key = normalizarTextoAlergenico(name);
        const checkbox = checkboxes.find(input => normalizarTextoAlergenico(input.value) === key);
        if (checkbox && !checkbox.checked) {
            checkbox.checked = true;
            checkbox.dataset.autoDetected = 'true';
        }
    });
}

async function salvarIngredientesDaRefeicao(mealId) {
    const response = await Auth.apiCall(`/api/cardapio/admin/refeicoes/${mealId}/ingredientes`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': Auth.getCsrfToken() },
        body: JSON.stringify({ ingredienteIds: ingredientesSelecionados() })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.erro || 'Não foi possível salvar os ingredientes.');
}

// Adicionar alergênicos personalizados à lista do cardápio
function configurarCadastroAlergenico() {
    const input = document.getElementById('newAllergenName');
    const button = document.getElementById('addAllergenBtn');
    const status = document.getElementById('allergenAddStatus');
    const container = document.getElementById('allergenCheckboxes');
    if (!input || !button || button.dataset.configured === 'true') return;

    button.dataset.configured = 'true';
    const adicionar = async () => {
        const nome = input.value.trim().replace(/\\s+/g, ' ');
        if (nome.length < 2 || nome.length > 120) {
            status.textContent = 'Digite um nome entre 2 e 120 caracteres.';
            status.className = 'form-hint allergen-add-status error';
            input.focus();
            return;
        }

        const selecionados = Array.from(container?.querySelectorAll('input[name="alergicos"]:checked') || []).map(el => el.value);
        button.disabled = true;
        status.textContent = 'Adicionando...';
        status.className = 'form-hint allergen-add-status';
        try {
            const response = await Auth.apiCall('/api/cardapio/admin/alergenicos', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': Auth.getCsrfToken() },
                body: JSON.stringify({ nome })
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.erro || 'Não foi possível adicionar o alergênico.');

            await carregarAlergenicos();
            renderAllergenCheckboxes([...selecionados, data.nome || nome]);
            input.value = '';
            status.textContent = 'Alergênico adicionado e selecionado para esta refeição.';
            status.className = 'form-hint allergen-add-status success';
        } catch (error) {
            status.textContent = error.message;
            status.className = 'form-hint allergen-add-status error';
        } finally {
            button.disabled = false;
        }
    };

    button.addEventListener('click', adicionar);
    input.addEventListener('keydown', event => {
        if (event.key === 'Enter') {
            event.preventDefault();
            adicionar();
        }
    });
}

// Renderizar checkboxes de alergênicos
function renderAllergenCheckboxes(selected = []) {
    const container = document.getElementById('allergenCheckboxes');
    if (!container) return;
    const defaults = ['Glúten', 'Leite', 'Ovos', 'Peixe', 'Crustáceos', 'Moluscos', 'Amendoim', 'Soja', 'Castanhas', 'Aipo', 'Mostarda', 'Gergelim', 'Sulfitos', 'Lupino'];
    const allergens = allAllergens.length ? allAllergens : defaults;
    container.innerHTML = `
        <label class="allergen-checkbox allergen-none-option">
            <input type="checkbox" id="noAllergensCheckbox">
            <span>Não possui alergênicos</span>
        </label>
        ${allergens.map(name => `
            <label class="allergen-checkbox">
                <input type="checkbox" name="alergicos" value="${escapeHtml(name)}" ${selected.includes(name) ? 'checked' : ''}>
                <span>${escapeHtml(name)}</span>
            </label>
        `).join('')}
    `;
    const none = container.querySelector('#noAllergensCheckbox');
    none?.addEventListener('change', () => {
        if (!none.checked) return;
        const detected = alergênicosDetectados();
        if (detected.length) {
            none.checked = false;
            alert('Há possíveis alergênicos identificados no título ou nos ingredientes: ' + detected.join(', ') + '. Revise os dados antes de declarar ausência de alergênicos.');
            return;
        }
        container.querySelectorAll('input[name="alergicos"]').forEach(input => {
            input.checked = false;
            delete input.dataset.autoDetected;
        });
        atualizarPreviaAlergenicos();
    });
    container.querySelectorAll('input[name="alergicos"]').forEach(input => {
        input.addEventListener('change', () => {
            if (input.checked && none) none.checked = false;
        });
    });
}

async function reduzirImagemParaEnvio(file) {
    const source = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('Falha ao ler a imagem.'));
        reader.readAsDataURL(file);
    });
    const image = await new Promise((resolve, reject) => {
        const element = new Image();
        element.onload = () => resolve(element);
        element.onerror = () => reject(new Error('Arquivo de imagem inválido.'));
        element.src = source;
    });
    const scale = Math.min(1, 1000 / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    let quality = 0.78;
    let result = canvas.toDataURL('image/jpeg', quality);
    while (result.length > 1200000 && quality > 0.4) {
        quality -= 0.08;
        result = canvas.toDataURL('image/jpeg', quality);
    }
    if (result.length > 1200000) throw new Error('Imagem muito grande mesmo após a redução. Escolha outra.');
    return result;
}

// Salvar refeição (criar ou atualizar)
async function salvarRefeicao() {
    const form = document.getElementById('mealForm');
    const formData = new FormData(form);

    atualizarPreviaAlergenicos();
    const noAllergens = Boolean(document.getElementById('noAllergensCheckbox')?.checked);
    const detectedAllergens = alergênicosDetectados();
    if (noAllergens && detectedAllergens.length) {
        alert('Não é possível declarar ausência de alergênicos enquanto o título ou os ingredientes indicarem: ' + detectedAllergens.join(', ') + '. Revise os dados da refeição.');
        document.getElementById('mealAllergenPreview')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
    }
    const selectedAllergens = noAllergens ? [] : [...new Set([...formData.getAll('alergicos'), ...detectedAllergens])];
    if (!selectedAllergens.length && !noAllergens) {
        alert('Selecione os alergênicos ou marque “Não possui alergênicos”.');
        document.getElementById('allergenCheckboxes')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
    }

    const mealData = {
        nome: formData.get('nome'),
        descricao: formData.get('descricao'),
        categoria: formData.get('categoria'),
        dia_semana: formData.get('dia_semana'),
        calorias: formData.get('calorias') ? parseInt(formData.get('calorias')) : null,
        proteina: formData.get('proteina') ? parseFloat(formData.get('proteina')) : null,
        carboidrato: formData.get('carboidrato') ? parseFloat(formData.get('carboidrato')) : null,
        imagem: formData.get('imagem') || null,
        alergicos: selectedAllergens,
        sem_alergenicos: noAllergens,
        observacoes: formData.get('observacoes')
    };

    const mealId = formData.get('id');
    const isEdit = mealId && mealId !== '';

    try {
        let res;
        const csrfToken = Auth.getCsrfToken();

        if (isEdit) {
            res = await Auth.apiCall(`/api/cardapio/${mealId}`, {
                method: 'PUT',
                body: JSON.stringify(mealData),
                headers: { 'X-CSRF-Token': csrfToken }
            });
        } else {
            res = await Auth.apiCall('/api/cardapio', {
                method: 'POST',
                body: JSON.stringify(mealData),
                headers: { 'X-CSRF-Token': csrfToken }
            });
        }

        if (!res.ok) {
            const error = await res.json();
            throw new Error(error.erro || 'Erro ao salvar refeição');
        }
        const saved = await res.json();
        const savedMealId = isEdit ? Number(mealId) : Number(saved.id);
        if (savedMealId) await salvarIngredientesDaRefeicao(savedMealId);

        // Sucesso
        resetarFormulario();
        if (isEdit) fecharModalEdicaoRefeicao();
        await carregarCardapioDia(); // Atualizar view do dia
        await carregarListaRefeicoesAdmin(); // Atualizar lista admin

        alert(isEdit ? 'Refeição atualizada com sucesso!' : 'Refeição criada com sucesso!');
    } catch (err) {
        console.error('[Cardápio] Erro ao salvar refeição:', err);
        alert('Erro: ' + err.message);
    }
}

// Editar refeição - preencher formulário
async function editarRefeicao(id) {
    try {
        const res = await Auth.apiCall(`/api/cardapio/${id}`);
        if (!res.ok) throw new Error('Erro ao buscar refeição');

        const data = await res.json();
        if (!data.sucesso || !data.cardapio) throw new Error('Refeição não encontrada');

        const meal = data.cardapio;
        await configurarIngredientesRefeicao();
        const linkedResponse = await Auth.apiCall(`/api/cardapio/admin/refeicoes/${meal.id}/ingredientes`);
        const linkedData = await linkedResponse.json();
        if (!linkedResponse.ok) throw new Error(linkedData.erro || 'Não foi possível carregar os ingredientes.');
        const ingredientSelect = document.getElementById('mealIngredients');
        Array.from(ingredientSelect.options).forEach(option => { option.selected = (linkedData.ingredienteIds || []).includes(Number(option.value)); });
        atualizarPreviaAlergenicos();

        // Preencher formulário
        document.getElementById('mealId').value = meal.id;
        document.getElementById('mealNome').value = meal.nome || '';
        document.getElementById('mealDescricao').value = meal.descricao || '';
        document.getElementById('mealCategoria').value = meal.categoria || '';
        document.getElementById('mealDiaSemana').value = meal.dia_semana || '';
        document.getElementById('mealCalorias').value = meal.calorias || '';
        document.getElementById('mealProteina').value = meal.proteina || '';
        document.getElementById('mealCarboidrato').value = meal.carboidrato || '';
        document.getElementById('mealImagem').value = meal.imagem || '';
        const imageFile = document.getElementById('mealImagemArquivo');
        const imageStatus = document.getElementById('mealImagemStatus');
        if (imageFile) imageFile.value = '';
        if (imageStatus) imageStatus.textContent = meal.imagem ? 'Imagem atual carregada. Escolha outro arquivo para substituir.' : 'Escolha uma imagem do dispositivo (JPG, PNG ou WebP).';
        document.getElementById('mealObservacoes').value = meal.observacoes || '';

        // Renderizar checkboxes com selecionados
        renderAllergenCheckboxes(meal.alergicos || []);
        const noneOption = document.getElementById('noAllergensCheckbox');
        if (noneOption) noneOption.checked = Array.isArray(meal.alergicos) && meal.alergicos.length === 0;
        atualizarPreviaAlergenicos();

        // Atualizar UI
        document.getElementById('mealFormTitle').textContent = 'Editar Refeição';
        document.getElementById('mealSubmitBtn').textContent = 'Atualizar Refeição';
        document.getElementById('mealCancelBtn').classList.remove('hidden');

        // Abrir a seção do formulário antes de posicionar a tela.
        abrirModalEdicaoRefeicao();
    } catch (err) {
        console.error('[Cardápio] Erro ao editar refeição:', err);
        alert('Erro ao carregar refeição: ' + err.message);
    }
}

// Excluir refeição
async function excluirRefeicao(id) {
    if (!confirm('Tem certeza que deseja excluir esta refeição?')) return;

    try {
        const csrfToken = Auth.getCsrfToken();
        const res = await Auth.apiCall(`/api/cardapio/${id}`, {
            method: 'DELETE',
            headers: { 'X-CSRF-Token': csrfToken }
        });

        if (!res.ok) {
            const error = await res.json();
            throw new Error(error.erro || 'Erro ao excluir refeição');
        }

        await carregarCardapioDia();
        await carregarListaRefeicoesAdmin();
        alert('Refeição excluída com sucesso!');
    } catch (err) {
        console.error('[Cardápio] Erro ao excluir refeição:', err);
        alert('Erro: ' + err.message);
    }
}

// Resetar formulário
function resetarFormulario() {
    const form = document.getElementById('mealForm');
    if (form) form.reset();
    const imageStatus = document.getElementById('mealImagemStatus');
    if (imageStatus) imageStatus.textContent = 'Escolha uma imagem do dispositivo (JPG, PNG ou WebP).';

    document.getElementById('mealId').value = '';
    document.getElementById('mealFormTitle').textContent = 'Nova Refeição';
    document.getElementById('mealSubmitBtn').textContent = 'Salvar Refeição';
    document.getElementById('mealCancelBtn').classList.add('hidden');

    const ingredientSelect = document.getElementById('mealIngredients');
    if (ingredientSelect) Array.from(ingredientSelect.options).forEach(option => { option.selected = false; });
    atualizarPreviaAlergenicos();

    // Re-renderizar checkboxes sem seleção
    renderAllergenCheckboxes([]);
}

// Carregar lista de refeições para admin
async function carregarListaRefeicoesAdmin() {
    const container = document.getElementById('mealListContainer');
    if (!container) return;

    try {
        const res = await Auth.apiCall('/api/cardapio/semana');
        if (!res.ok) throw new Error('Erro ao carregar refeições');

        const data = await res.json();
        if (!data.sucesso || !data.cardapio) {
            container.innerHTML = '<p class="empty-state-text">Erro ao carregar refeições</p>';
            return;
        }

        // Agrupar todas as refeições
        const todasRefeicoes = [];
        const diasLabels = {
            'segunda': 'Segunda-feira',
            'terca': 'Terça-feira',
            'quarta': 'Quarta-feira',
            'quinta': 'Quinta-feira',
            'sexta': 'Sexta-feira',
            'sabado': 'Sábado'
        };
        Object.entries(data.cardapio).filter(([dia]) => dia !== 'domingo').forEach(([dia, refeicoes]) => {
            refeicoes.forEach(r => {
                r._diaLabel = diasLabels[dia] || dia;
                todasRefeicoes.push(r);
            });
        });

        if (todasRefeicoes.length === 0) {
            container.innerHTML = '<p class="empty-state-text">Nenhuma refeição cadastrada</p>';
            return;
        }

        container.innerHTML = todasRefeicoes.map(meal => `
            <div class="meal-list-item">
                <div class="meal-list-info">
                    <div class="meal-list-header">
                        <span class="meal-list-name">${escapeHtml(meal.nome)}</span>
                        <span class="meal-list-category ${meal.categoria}">${formatCategoria(meal.categoria)}</span>
                        <span class="meal-list-day">${meal._diaLabel}</span>
                    </div>
                    <div class="meal-list-allergens">
                        ${(meal.alergicos || []).map(a => `
                            <span class="tag tag-amber" style="font-size: var(--gs-font-size-xs);">
                                ${escapeHtml(a)}
                            </span>
                        `).join('')}
                        ${(!meal.alergicos || meal.alergicos.length === 0) ? '<span class="tag tag-green" style="font-size: var(--gs-font-size-xs);">Nenhum alergênico declarado</span>' : ''}
                    </div>
                </div>
                <div class="meal-list-actions">
                    <button type="button" data-meal-action="edit" data-meal-id="${meal.id}" class="btn-icon" aria-label="Editar refeição" title="Editar">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                            <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                            <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
                        </svg>
                    </button>
                    <button type="button" data-meal-action="delete" data-meal-id="${meal.id}" class="btn-icon delete" aria-label="Excluir refeição" title="Excluir">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                            <polyline points="3 6 5 6 21 6"></polyline>
                            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                        </svg>
                    </button>
                </div>
            </div>
        `).join('');

    } catch (err) {
        console.error('[Cardápio] Erro ao carregar lista admin:', err);
        container.innerHTML = '<p class="empty-state-text">Erro ao carregar refeições</p>';
    }
}

// Alternar abas
function switchTab(tabId) {
    if (tabId === 'settings' && currentUserRole === 'ADM') {
        if (typeof abrirGerenciarCardapio === 'function') abrirGerenciarCardapio();
        carregarListaRefeicoesAdmin();
        closeSidebar();
        return;
    }
    // Esconder todos os painéis
    document.querySelectorAll('.tab-panel').forEach(el => {
        el.hidden = true;
        el.classList.remove('active');
    });

    // Mostrar painel alvo
    const targetSection = document.getElementById(`tab-${tabId}`);
    if (targetSection) {
        targetSection.hidden = false;
        targetSection.classList.add('active');
    }

    // Atualizar navegação
    document.querySelectorAll('.menu-item').forEach(btn => {
        btn.classList.remove('active');
    });

    const activeNav = document.getElementById(`nav-${tabId}`);
    if (activeNav) {
        activeNav.classList.add('active');
    }

    // Carregar dados específicos da aba
    if (tabId === 'weekly') {
        carregarCardapioSemanal();
    } else if (tabId === 'restrictions') {
        carregarRestricoesTab();
    } else if (tabId === 'settings' && currentUserRole === 'ADM') {
        carregarListaRefeicoesAdmin();
    }

    // Fechar sidebar no mobile
    closeSidebar();
}

// Carregar aba de restrições
async function carregarRestricoesTab() {
    const container = document.getElementById('restrictionsContent');
    if (!container) return;
    if (currentUserRole === 'ALUNO') return carregarRestricoesAluno(container);
    if (currentUserRole === 'ADM') return carregarRestricoesAdmin(container);
    container.textContent = 'As restrições alimentares são administradas pela coordenação.';
}

async function carregarRestricoesAdmin(container) {
    container.innerHTML = '<div class="card"><p class="form-hint">Carregando restrições e alunos...</p></div>';
    try {
        const responses = await Promise.all([
            Auth.apiCall('/api/cardapio/admin/restricoes'),
            Auth.apiCall('/api/cardapio/admin/alunos')
        ]);
        const data = await Promise.all(responses.map(response => response.json()));
        if (!responses[0].ok || !responses[1].ok) {
            throw new Error(data[0].erro || data[1].erro || 'Não foi possível carregar os dados.');
        }
        const restrictions = data[0].restricoes || [];
        const students = data[1].alunos || [];
        container.innerHTML = '<section class="restriction-section"><h3 class="restriction-section-title">Restrições cadastradas</h3><p class="form-hint">Cadastre alergias e restrições que poderão ser associadas aos alunos.</p><form id="newRestrictionForm" class="form-grid"><label>Nome da restrição<input id="newRestrictionName" maxlength="120" required placeholder="Ex.: Intolerância à lactose"></label><label>Descrição<input id="newRestrictionDescription" maxlength="500" placeholder="Descrição (opcional)"></label><button type="submit" class="btn-primary">Cadastrar restrição</button><p id="newRestrictionFeedback" class="form-hint" role="status"></p></form><div id="restrictionCatalog" class="restriction-tags" role="list"></div></section><section class="restriction-section"><h3 class="restriction-section-title">Restrições por aluno</h3><p class="form-hint">Selecione um aluno e marque as restrições que devem gerar alertas no cardápio.</p><form id="adminStudentRestrictionForm" class="form-grid"><label for="restrictionStudentSelect">Aluno</label><select id="restrictionStudentSelect" required><option value="">Selecione um aluno</option></select><div id="adminStudentRestrictionOptions" class="allergen-checkboxes">Selecione um aluno para consultar as restrições.</div><button type="submit" class="btn-primary" disabled>Salvar restrições do aluno</button><p id="adminStudentRestrictionFeedback" class="form-hint" role="status"></p></form></section>';

        const catalog = document.getElementById('restrictionCatalog');
        if (!restrictions.length) catalog.textContent = 'Nenhuma restrição cadastrada.';
        restrictions.forEach(item => {
            const tag = document.createElement('span');
            tag.className = 'restriction-tag';
            tag.textContent = item.nome + (Number(item.ativo) ? '' : ' (inativa)');
            catalog.append(tag);
        });
        const select = document.getElementById('restrictionStudentSelect');
        students.forEach(student => {
            const option = document.createElement('option');
            option.value = student.id;
            option.textContent = student.nome + (student.email ? ' — ' + student.email : '');
            select.append(option);
        });

        const createForm = document.getElementById('newRestrictionForm');
        createForm.addEventListener('submit', async event => {
            event.preventDefault();
            const feedback = document.getElementById('newRestrictionFeedback');
            const button = createForm.querySelector('button[type="submit"]');
            button.disabled = true;
            try {
                const response = await Auth.apiCall('/api/cardapio/admin/restricoes', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': Auth.getCsrfToken() },
                    body: JSON.stringify({
                        nome: document.getElementById('newRestrictionName').value.trim(),
                        descricao: document.getElementById('newRestrictionDescription').value.trim()
                    })
                });
                const result = await response.json();
                if (!response.ok) throw new Error(result.erro || 'Não foi possível cadastrar.');
                await carregarRestricoesAdmin(container);
            } catch (error) {
                feedback.textContent = error.message || 'Não foi possível cadastrar.';
                button.disabled = false;
            }
        });

        const options = document.getElementById('adminStudentRestrictionOptions');
        const saveButton = document.querySelector('#adminStudentRestrictionForm button[type="submit"]');
        select.addEventListener('change', async () => {
            options.textContent = 'Carregando restrições do aluno...';
            saveButton.disabled = true;
            if (!select.value) {
                options.textContent = 'Selecione um aluno para consultar as restrições.';
                return;
            }
            try {
                const response = await Auth.apiCall('/api/cardapio/admin/alunos/' + encodeURIComponent(select.value) + '/restricoes');
                const result = await response.json();
                if (!response.ok) throw new Error(result.erro || 'Não foi possível consultar o aluno.');
                const selected = new Set((result.restricoes || []).map(item => Number(item.id)));
                options.innerHTML = '';
                const activeRestrictions = restrictions.filter(item => Number(item.ativo));
                if (!activeRestrictions.length) options.textContent = 'Cadastre ao menos uma restrição antes de associá-la ao aluno.';
                activeRestrictions.forEach(item => {
                    const label = document.createElement('label');
                    const checkbox = document.createElement('input');
                    checkbox.type = 'checkbox';
                    checkbox.value = item.id;
                    checkbox.checked = selected.has(Number(item.id));
                    const caption = document.createElement('span');
                    caption.textContent = item.nome;
                    label.append(checkbox, caption);
                    options.append(label);
                });
                saveButton.disabled = false;
            } catch (error) {
                options.textContent = error.message || 'Não foi possível consultar as restrições.';
            }
        });

        document.getElementById('adminStudentRestrictionForm').addEventListener('submit', async event => {
            event.preventDefault();
            if (!select.value) return;
            const feedback = document.getElementById('adminStudentRestrictionFeedback');
            saveButton.disabled = true;
            feedback.textContent = 'Salvando...';
            try {
                const restricaoIds = Array.from(options.querySelectorAll('input:checked')).map(input => Number(input.value));
                const response = await Auth.apiCall('/api/cardapio/admin/alunos/' + encodeURIComponent(select.value) + '/restricoes', {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': Auth.getCsrfToken() },
                    body: JSON.stringify({ restricaoIds })
                });
                const result = await response.json();
                if (!response.ok) throw new Error(result.erro || 'Não foi possível salvar.');
                feedback.textContent = result.mensagem || 'Restrições atualizadas.';
            } catch (error) {
                feedback.textContent = error.message || 'Não foi possível salvar.';
            } finally {
                saveButton.disabled = false;
            }
        });
    } catch (error) {
        container.textContent = error.message || 'Não foi possível carregar as restrições.';
    }
}

// Fechar sidebar no mobile
function closeSidebar() {
    const sidebar = document.getElementById('sidebar');
    const overlay = document.getElementById('sidebarOverlay');
    const hamburger = document.getElementById('hamburgerBtn');

    if (sidebar) sidebar.classList.remove('open');
    if (overlay) overlay.hidden = true;
    if (hamburger) {
        hamburger.setAttribute('aria-expanded', 'false');
    }
}

// Toggle sidebar no mobile
function toggleSidebar() {
    const sidebar = document.getElementById('sidebar');
    const overlay = document.getElementById('sidebarOverlay');
    const hamburger = document.getElementById('hamburgerBtn');

    if (sidebar && overlay && hamburger) {
        const isOpen = sidebar.classList.toggle('open');
        overlay.hidden = !isOpen;
        hamburger.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    }
}

// Inicializar eventos do sidebar
document.addEventListener('DOMContentLoaded', () => {
    // Acordeão: apenas uma seção principal aberta por vez.
    const adminSections = Array.from(document.querySelectorAll('#adminCardapioContent > details.admin-collapsible'));
    adminSections.forEach(section => {
        section.addEventListener('toggle', () => {
            if (!section.open) return;
            adminSections.forEach(other => {
                if (other !== section) other.open = false;
            });
        });
    });
    // O modal de gerenciamento deve iniciar fechado em toda abertura/recarregamento.
    const manageModal = document.getElementById('tab-settings');
    if (manageModal) manageModal.hidden = true;
    document.body.classList.remove('modal-open');

    const hamburger = document.getElementById('hamburgerBtn');
    const overlay = document.getElementById('sidebarOverlay');

    if (hamburger) {
        hamburger.addEventListener('click', toggleSidebar);
    }

    if (overlay) {
        overlay.addEventListener('click', closeSidebar);
    }

    // Fechar sidebar ao clicar em link no mobile
    document.querySelectorAll('.menu-item').forEach(item => {
        item.addEventListener('click', () => {
            if (window.innerWidth < 768) {
                closeSidebar();
            }
        });
    });
});

// Função utilitária para escape HTML
function escapeHtml(valor) {
    if (valor === null || valor === undefined) return '';
    return String(valor)
        .replace(/&/g, '&')
        .replace(/</g, '<')
        .replace(/>/g, '>')
        .replace(/"/g, '"')
        .replace(/'/g, '&#039;');
}

// Exportar para uso global
window.inicializarCardapio = inicializarCardapio;
window.switchTab = switchTab;
window.editarRefeicao = editarRefeicao;
window.excluirRefeicao = excluirRefeicao;
window.closeSidebar = closeSidebar;

/* Gestão administrativa de ingredientes, restrições e histórico de importações. */
function configurarGestaoIngredientesRestricoes() {
    const ingredientForm = document.getElementById('ingredientForm');
    const restrictionForm = document.getElementById('restrictionForm');
    if (ingredientForm && !ingredientForm.dataset.configured) {
        ingredientForm.dataset.configured = 'true';
        ingredientForm.addEventListener('submit', async (event) => {
            event.preventDefault();
            const nome = document.getElementById('ingredientName').value.trim();
            try {
                const response = await Auth.apiCall('/api/cardapio/admin/ingredientes', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': Auth.getCsrfToken() },
                    body: JSON.stringify({ nome })
                });
                const data = await response.json();
                if (!response.ok) throw new Error(data.erro || 'Não foi possível cadastrar o ingrediente.');
                ingredientForm.reset();
                await carregarGestaoIngredientesRestricoes();
            } catch (error) { alert(error.message); }
        });
    }
    if (restrictionForm && !restrictionForm.dataset.configured) {
        restrictionForm.dataset.configured = 'true';
        restrictionForm.addEventListener('submit', async (event) => {
            event.preventDefault();
            const nome = document.getElementById('restrictionName').value.trim();
            const descricao = document.getElementById('restrictionDescription').value.trim();
            try {
                const response = await Auth.apiCall('/api/cardapio/admin/restricoes', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': Auth.getCsrfToken() },
                    body: JSON.stringify({ nome, descricao })
                });
                const data = await response.json();
                if (!response.ok) throw new Error(data.erro || 'Não foi possível cadastrar a restrição.');
                restrictionForm.reset();
                await carregarGestaoIngredientesRestricoes();
            } catch (error) { alert(error.message); }
        });
    }
    const importForm = document.getElementById('menuImportForm');
    if (importForm && !importForm.dataset.configured) {
        importForm.dataset.configured = 'true';
        importForm.addEventListener('submit', async (event) => {
            event.preventDefault();
            const file = document.getElementById('menuImportFile').files[0];
            if (!file) return alert('Selecione uma planilha .xlsx.');
            const formData = new FormData();
            formData.append('arquivo', file);
            try {
                const response = await Auth.apiCall('/api/cardapio/admin/importar-excel', {
                    method: 'POST',
                    headers: { 'X-CSRF-Token': Auth.getCsrfToken() },
                    body: formData
                });
                const data = await response.json();
                if (!response.ok) throw new Error(data.erro || 'Falha ao enviar planilha.');
                importForm.reset();
                alert(`Importação #${data.importacaoId} enfileirada. Atualize o histórico para acompanhar.`);
                await carregarGestaoIngredientesRestricoes();
            } catch (error) { alert(error.message); }
        });
    }
}

async function carregarGestaoIngredientesRestricoes() {
    const ingredientsEl = document.getElementById('adminIngredientsList');
    const restrictionsEl = document.getElementById('adminRestrictionsList');
    const importsEl = document.getElementById('adminImportHistory');
    if (!ingredientsEl || !restrictionsEl || !importsEl) return;
    try {
        const [ingredientsResponse, restrictionsResponse, importsResponse] = await Promise.all([
            Auth.apiCall('/api/cardapio/admin/ingredientes'),
            Auth.apiCall('/api/cardapio/admin/restricoes'),
            Auth.apiCall('/api/cardapio/admin/importacoes')
        ]);
        const [ingredientsData, restrictionsData, importsData] = await Promise.all([
            ingredientsResponse.json(), restrictionsResponse.json(), importsResponse.json()
        ]);
        if (!ingredientsResponse.ok) throw new Error(ingredientsData.erro || 'Falha ao carregar ingredientes.');
        if (!restrictionsResponse.ok) throw new Error(restrictionsData.erro || 'Falha ao carregar restrições.');
        if (!importsResponse.ok) throw new Error(importsData.erro || 'Falha ao carregar importações.');
        ingredientsEl.replaceChildren();
        (ingredientsData.ingredientes || []).forEach(item => {
            const row = document.createElement('div');
            row.className = 'meal-list-item';
            const name = document.createElement('strong');
            name.textContent = item.nome;
            row.append(name);
            ingredientsEl.append(row);
        });
        if (!ingredientsData.ingredientes?.length) ingredientsEl.textContent = 'Nenhum ingrediente cadastrado.';
        restrictionsEl.replaceChildren();
        (restrictionsData.restricoes || []).forEach(item => {
            const row = document.createElement('div');
            row.className = 'meal-list-item';
            const name = document.createElement('strong');
            name.textContent = item.nome;
            const description = document.createElement('p');
            description.textContent = item.descricao || '';
            row.append(name, description);
            restrictionsEl.append(row);
        });
        if (!restrictionsData.restricoes?.length) restrictionsEl.textContent = 'Nenhuma restrição cadastrada.';
        importsEl.replaceChildren();
        (importsData.importacoes || []).forEach(item => {
            const row = document.createElement('div');
            row.className = 'meal-list-item';
            const info = document.createElement('div');
            const name = document.createElement('strong');
            name.textContent = item.arquivo_nome;
            const status = document.createElement('p');
            status.textContent = `Status: ${item.status} · ${item.linhas_importadas || 0}/${item.total_linhas || 0} linhas`;
            info.append(name, status);
            row.append(info);
            importsEl.append(row);
        });
        if (!importsData.importacoes?.length) importsEl.textContent = 'Nenhuma importação registrada.';
    } catch (error) {
        ingredientsEl.textContent = restrictionsEl.textContent = importsEl.textContent = error.message;
    }
}


function configurarVinculosCardapio() {
    const ingredientRestrictionForm = document.getElementById('ingredientRestrictionForm');
    if (ingredientRestrictionForm && !ingredientRestrictionForm.dataset.configured) {
        ingredientRestrictionForm.dataset.configured = 'true';
        ingredientRestrictionForm.addEventListener('submit', async event => {
            event.preventDefault();
            const ingredienteId = Number(document.getElementById('linkIngredient').value);
            const restricaoIds = Array.from(document.getElementById('linkRestrictions').selectedOptions).map(option => Number(option.value));
            try {
                const response = await Auth.apiCall(`/api/cardapio/admin/ingredientes/${ingredienteId}/restricoes`, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': Auth.getCsrfToken() },
                    body: JSON.stringify({ restricaoIds })
                });
                const data = await response.json();
                if (!response.ok) throw new Error(data.erro || 'Não foi possível salvar a relação.');
                alert('Relação ingrediente–restrição salva.');
            } catch (error) { alert(error.message); }
        });
    }
    const mealIngredientForm = document.getElementById('mealIngredientForm');
    if (mealIngredientForm && !mealIngredientForm.dataset.configured) {
        mealIngredientForm.dataset.configured = 'true';
        mealIngredientForm.addEventListener('submit', async event => {
            event.preventDefault();
            const mealId = Number(document.getElementById('linkMeal').value);
            const ingredienteIds = Array.from(document.getElementById('linkMealIngredients').selectedOptions).map(option => Number(option.value));
            try {
                const response = await Auth.apiCall(`/api/cardapio/admin/refeicoes/${mealId}/ingredientes`, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': Auth.getCsrfToken() },
                    body: JSON.stringify({ ingredienteIds })
                });
                const data = await response.json();
                if (!response.ok) throw new Error(data.erro || 'Não foi possível salvar os ingredientes.');
                await carregarCardapioDia();
                alert('Ingredientes da refeição atualizados.');
            } catch (error) { alert(error.message); }
        });
    }
}
async function carregarVinculosCardapio() {
    const ingredientSelect = document.getElementById('linkIngredient');
    const restrictionSelect = document.getElementById('linkRestrictions');
    const mealSelect = document.getElementById('linkMeal');
    const mealIngredientsSelect = document.getElementById('linkMealIngredients');
    if (!ingredientSelect || !restrictionSelect || !mealSelect || !mealIngredientsSelect) return;
    try {
        const [ingredientsRes, restrictionsRes, weeklyRes] = await Promise.all([
            Auth.apiCall('/api/cardapio/admin/ingredientes'),
            Auth.apiCall('/api/cardapio/admin/restricoes'),
            Auth.apiCall('/api/cardapio/semana')
        ]);
        const [ingredientsData, restrictionsData, weeklyData] = await Promise.all([ingredientsRes.json(), restrictionsRes.json(), weeklyRes.json()]);
        if (!ingredientsRes.ok || !restrictionsRes.ok || !weeklyRes.ok) throw new Error('Não foi possível carregar as opções de vínculo.');
        const setOptions = (select, items, label, selected=[]) => {
            select.replaceChildren();
            items.forEach(item => {
                const option = document.createElement('option');
                option.value = item.id;
                option.textContent = item[label];
                option.selected = selected.includes(Number(item.id));
                select.append(option);
            });
        };
        setOptions(ingredientSelect, ingredientsData.ingredientes || [], 'nome');
        setOptions(restrictionSelect, restrictionsData.restricoes || [], 'nome');
        const meals = Object.values(weeklyData.cardapio || {}).flat();
        setOptions(mealSelect, meals, 'nome');
        setOptions(mealIngredientsSelect, ingredientsData.ingredientes || [], 'nome');
    } catch (error) {
        console.error('[Cardápio] Falha ao carregar vínculos:', error);
    }
}


async function carregarRestricoesAluno(container) {
    try {
        const [allRes, mineRes] = await Promise.all([
            Auth.apiCall('/api/cardapio/restricoes'),
            Auth.apiCall('/api/cardapio/minhas-restricoes')
        ]);
        const [allData, mineData] = await Promise.all([allRes.json(), mineRes.json()]);
        if (!allRes.ok || !mineRes.ok) throw new Error(allData.erro || mineData.erro || 'Não foi possível carregar restrições.');
        const selected = new Set((mineData.restricoes || []).map(item => Number(item.id)));
        container.innerHTML = `
            <section class="restriction-section">
                <h3 class="restriction-section-title">Minhas restrições alimentares</h3>
                <p class="form-hint">Marque as restrições para receber alertas quando uma refeição tiver ingredientes incompatíveis.</p>
                <form id="studentRestrictionForm" class="form-grid">
                    <div id="studentRestrictionOptions" class="allergen-checkboxes"></div>
                    <button type="submit" class="btn-primary">Salvar minhas restrições</button>
                </form>
                <div id="studentRestrictionFeedback" class="form-hint" role="status"></div>
            </section>`;
        const options = document.getElementById('studentRestrictionOptions');
        const available = allData.restricoes || [];
        if (!available.length) options.textContent = 'Nenhuma restrição foi cadastrada pela coordenação.';
        available.forEach(item => {
            const label = document.createElement('label');
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox'; checkbox.name = 'restricaoIds'; checkbox.value = item.id;
            checkbox.checked = selected.has(Number(item.id));
            const caption = document.createElement('span'); caption.textContent = item.nome;
            label.append(checkbox, caption); options.append(label);
        });
        document.getElementById('studentRestrictionForm').addEventListener('submit', async event => {
            event.preventDefault();
            const feedback = document.getElementById('studentRestrictionFeedback');
            const button = event.currentTarget.querySelector('button[type="submit"]');
            button.disabled = true; feedback.textContent = 'Salvando...';
            try {
                const restricaoIds = Array.from(options.querySelectorAll('input:checked')).map(input => Number(input.value));
                const response = await Auth.apiCall('/api/cardapio/minhas-restricoes', {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': Auth.getCsrfToken() },
                    body: JSON.stringify({ restricaoIds })
                });
                const data = await response.json();
                if (!response.ok) throw new Error(data.erro || 'Não foi possível salvar.');
                feedback.textContent = 'Restrições salvas. Os alertas do cardápio foram atualizados.';
                await carregarCardapioDia();
                await carregarCardapioSemanal();
            } catch (error) {
                feedback.textContent = error.message || 'Não foi possível salvar as restrições.';
            } finally {
                button.disabled = false;
            }
        });
    } catch (error) {
        container.textContent = error.message || 'Não foi possível carregar suas restrições.';
    }
}

