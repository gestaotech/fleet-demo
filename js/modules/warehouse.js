/*
 * Telas do módulo Almoxarifado: estoque de peças, entradas, retiradas e peças externas.
 * Os formulários de retirada e de peça externa são reutilizados pelo módulo Manutenção.
 */
const WarehouseScreens = (function () {
  const { esc, kpi, pageHeader, table, option, readForm, errorBox } = UI;

  function money(value) {
    return Utils.formatMoney(value);
  }

  function moneyInput(value) {
    return value === undefined || value === null || value === '' ? '' : Number(value).toFixed(2).replace('.', ',');
  }

  function withdrawalPartRowHtml(state, index) {
    return `<div class="withdrawal-item-row form-grid" data-item-index="${index}"><label class="field">Peça (digite código ou descrição)${UI.searchField('part', state, { id: `withdrawal-peca-${index}`, name: `pecaId_${index}`, placeholder: 'Ex.: FLT-1001 ou filtro', required: true })}</label><label class="field">Quantidade<input name="quantidade" inputmode="decimal" required placeholder="Ex.: 1 ou 1/2"></label><button type="button" class="btn btn-ghost" data-remove-item aria-label="Remover peça" ${index === 0 ? 'disabled' : ''}>Remover</button></div>`;
  }

  function stockBadge(row) {
    if (row.saldo === 0) return UI.badge('Zerado', 'danger');
    if (row.baixo) return UI.badge('Estoque baixo', 'warn');
    return UI.badge('Normal', 'ok');
  }

  /* Somente manutenções do veículo selecionado; um vínculo histórico pode ser preservado na edição. */
  function availableMaintenance(state, vehicleId, historicalId = '') {
    if (!vehicleId) return [];
    return (state.manutencoes || []).filter(m => m.veiculoId === vehicleId && (Maintenance.isOpen(m) || m.id === historicalId));
  }
  function openMaintenanceOptions(state, selectedId = '', vehicleId = '', historicalId = '') {
    return availableMaintenance(state, vehicleId, historicalId).map(m => {
      const date = m.dataEntrada ? ' · ' + Utils.formatDate(m.dataEntrada) : '';
      const description = m.descricaoProblema ? ' · ' + m.descricaoProblema : '';
      return `<option value="${esc(m.id)}" ${m.id === selectedId ? 'selected' : ''}>${esc(m.id)} — ${esc(m.status)}${esc(date)}${esc(description)}</option>`;
    }).join('');
  }
  function maintenanceField() {
    return '<label class="field">Manutenção vinculada (opcional)<select name="manutencaoId" disabled><option value="">Informe a placa do veículo</option></select><span class="hint" data-maintenance-status role="status" aria-live="polite">Digite ou selecione a placa para consultar as manutenções.</span></label>';
  }

  function bindVehicleMaintenanceFilter(form, state, record = null) {
    const vehicle = form.querySelector('[name="veiculoId"]');
    const maintenance = form.querySelector('[name="manutencaoId"]');
    const hint = form.querySelector('[data-maintenance-status]');
    if (!vehicle || !maintenance || !hint) return;
    let previousVehicle = null;
    let linkedAutomatically = false;
    let candidates = [];
    function updateHint() {
      if (!vehicle.value) { hint.textContent = 'Digite ou selecione uma placa válida para consultar a manutenção.'; return; }
      const selected = candidates.find(m => m.id === maintenance.value);
      const count = candidates.filter(Maintenance.isOpen).length;
      if (selected) {
        hint.textContent = (linkedAutomatically ? 'Vinculada automaticamente: ' : 'Manutenção vinculada: ') + selected.id + ' — ' + selected.status +
          (selected.descricaoProblema ? ' · ' + selected.descricaoProblema : '') + '.';
      } else if (!count) hint.textContent = 'Nenhuma manutenção aberta para este veículo. Registro direto, sem vínculo.';
      else hint.textContent = count === 1 ? '1 manutenção aberta disponível. Você optou por registrar sem vínculo.' : count + ' manutenções abertas. Selecione a manutenção desejada ou registre sem vínculo.';
    }
    function apply() {
      const id = vehicle.value;
      if (previousVehicle === id) return;
      const originalVehicle = record && record.veiculoId === id;
      const historicalId = originalVehicle ? record.manutencaoId || '' : '';
      candidates = availableMaintenance(state, id, historicalId);
      const open = candidates.filter(Maintenance.isOpen);
      const preserved = originalVehicle && candidates.some(m => m.id === historicalId);
      const auto = !originalVehicle && open.length === 1;
      const selectedId = preserved ? historicalId : auto ? open[0].id : '';
      maintenance.innerHTML = `<option value="">${id ? 'Sem manutenção vinculada (registro direto)' : 'Informe a placa do veículo'}</option>` + openMaintenanceOptions(state, selectedId, id, historicalId);
      maintenance.value = selectedId;
      maintenance.disabled = !id || !candidates.length;
      linkedAutomatically = auto;
      previousVehicle = id;
      updateHint();
    }
    vehicle.addEventListener('change', apply);
    maintenance.addEventListener('change', () => { linkedAutomatically = false; updateHint(); });
    apply();
  }

  /* Retirada avulsa aceita várias peças na mesma operação; manutenção mantém o fluxo legado. */
  function withdrawalFormHtml(state, opts = {}) {
    const fixed = opts.maintenance || null;
    const vehicleField = fixed
      ? `<input type="hidden" name="veiculoId" value="${esc(fixed.veiculoId)}"><input type="hidden" name="manutencaoId" value="${esc(fixed.id)}"><div class="field"><span>Veículo</span><strong>${esc((Vehicles.find(state, fixed.veiculoId) || {}).placa || fixed.veiculoId)}</strong></div><div class="field"><span>Manutenção</span><strong>${esc(fixed.id)}</strong></div>`
      : `<label class="field">Veículo de destino (digite a placa)${UI.searchField('vehicle', state, { id: 'withdrawal-veiculo', name: 'veiculoId', placeholder: 'Ex.: DEM1A01', required: true, apenasAtivos: true })}</label>${maintenanceField()}`;
    const partField = fixed
      ? `<label class="field full">Peça retirada (digite código ou descrição)${UI.searchField('part', state, { id: 'withdrawal-peca', name: 'pecaId', placeholder: 'Ex.: FLT-1001 ou filtro', required: true })}</label><label class="field">Quantidade<input name="quantidade" inputmode="decimal" required placeholder="Ex.: 1 ou 1/2"></label>`
      : `<div class="field full"><span>Peças e quantidades</span><div id="withdrawal-items" class="form-grid">${withdrawalPartRowHtml(state, 0)}</div><button type="button" class="btn btn-ghost" id="add-withdrawal-item">Adicionar outra peça</button></div>`;
    return `<form class="card form-grid" data-form="withdrawal" novalidate><div class="form-errors full"></div>${partField}${vehicleField}<label class="field">Data da retirada<input name="data" type="date" required value="${Utils.todayIso()}"></label><label class="field">Responsável pela solicitação<input name="responsavel" required></label><label class="field full">Observação<input name="observacao" placeholder="Opcional"></label><div class="form-actions full"><button class="btn btn-primary" type="submit">Confirmar retirada</button></div></form>`;
  }

  function bindWithdrawalForm(form, state, ctx, opts = {}, onDone) {
    const syncSearch = UI.bindSearchFields(form, state);
    if (!opts.maintenance) {
      bindVehicleMaintenanceFilter(form, state);
      const items = form.querySelector('#withdrawal-items');
      const add = form.querySelector('#add-withdrawal-item');
      if (items && add) {
        let nextItemIndex = 1;
        const syncRemove = () => items.querySelectorAll('[data-remove-item]').forEach(button => { button.disabled = items.querySelectorAll('.withdrawal-item-row').length === 1; });
        add.addEventListener('click', () => {
          const wrapper = document.createElement('div');
          wrapper.innerHTML = withdrawalPartRowHtml(state, nextItemIndex++);
          const row = wrapper.firstElementChild;
          row._syncSearch = UI.bindSearchFields(row, state);
          items.appendChild(row);
          syncRemove();
        });
        items.addEventListener('click', event => {
          const button = event.target.closest('[data-remove-item]');
          if (button && !button.disabled) { button.closest('.withdrawal-item-row').remove(); syncRemove(); }
        });
        const firstRow = items.querySelector('.withdrawal-item-row');
        if (firstRow) firstRow._syncSearch = syncSearch;
      }
    }
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (form.dataset.sending === 'true') return;
      form.dataset.sending = 'true';
      const button = form.querySelector('button[type="submit"]'); button.disabled = true;
      syncSearch();
      const data = readForm(form);
      const result = opts.maintenance
        ? Maintenance.registerWithdrawal(ctx.state, opts.maintenance.id, data)
        : Warehouse.registerWithdrawals(ctx.state, { ...data, itens: [...form.querySelectorAll('.withdrawal-item-row')].map(row => {
          if (row._syncSearch) row._syncSearch();
          const campoPeca = row.querySelector('input[type="hidden"][name^="pecaId_"]');
          return { pecaId: campoPeca ? campoPeca.value : '', quantidade: row.querySelector('[name="quantidade"]').value };
        }) });
      if (!result.ok) {
        UI.showErrors(form.querySelector('.form-errors'), result.errors); form.dataset.sending = ''; button.disabled = false; return;
      }
      ctx.save().then(ok => {
        if (!ok) { form.dataset.sending = ''; button.disabled = false; return; }
        ctx.toast('Retirada confirmada e saldo atualizado.');
        onDone(Array.isArray(result.value) ? result.value : result.value);
      });
    });
  }

  function externalPartFields(record = null) {
    return `<label class="field full">Descrição da peça<input name="descricao" required placeholder="Ex.: Lâmpada de farol especial" value="${esc(record?.descricao || '')}"></label>
      <label class="field">Quantidade<input name="quantidade" type="number" min="1" step="1" inputmode="numeric" required value="${esc(record?.quantidade ?? '')}"></label>
      <label class="field">Valor unitário (R$)<input name="valorUnitario" inputmode="decimal" required placeholder="0,00" value="${esc(record ? moneyInput(record.valorUnitario) : '')}"></label>
      <label class="field full">Motivo ou observação<input name="motivo" placeholder="Por que a peça não veio do almoxarifado?" value="${esc(record?.motivo || '')}"></label>`;
  }
  function externalPartRowHtml() {
    return `<fieldset class="card form-grid full external-item-row">
      <legend>Peça <span data-external-number></span></legend>
      ${externalPartFields()}
      <div class="form-actions full"><button type="button" class="btn btn-ghost btn-small" data-remove-external-item data-local-action>Remover peça</button></div>
    </fieldset>`;
  }
  function externalFormHtml(state, opts = {}) {
    const editing = opts.record || null;
    const fixed = opts.maintenance || null;
    const vehicleField = fixed
      ? `<input type="hidden" name="veiculoId" value="${esc(fixed.veiculoId)}">
         <input type="hidden" name="manutencaoId" value="${esc(fixed.id)}">
         <div class="field"><span>Veículo</span><strong>${esc((Vehicles.find(state, fixed.veiculoId) || {}).placa || fixed.veiculoId)}</strong></div>`
      : `<label class="field">Veículo (pesquise e selecione pela placa)${UI.searchField('vehicle', state, { id: 'external-veiculo', name: 'veiculoId', required: true, apenasAtivos: true, selectedId: editing?.veiculoId || '' })}</label>
         ${maintenanceField()}`;
    return `
      <form class="card form-grid" data-form="external" novalidate>
        <div class="form-errors full" role="alert"></div>
        ${vehicleField}
        ${editing ? externalPartFields(editing) : '<div class="full form-grid" data-external-items></div>'}
        <label class="field">Data de aquisição ou utilização<input name="data" type="date" required value="${esc(editing?.data || Utils.todayIso())}"></label>
        <label class="field">Responsável pela solicitação<input name="responsavel" required value="${esc(editing?.responsavel || '')}"></label>
        <div class="form-actions full">
          <button class="btn btn-ghost" type="button" data-cancel-external data-local-action>Cancelar</button>
          ${editing ? '' : '<button class="btn btn-ghost" type="button" data-add-external-item data-local-action>+ Adicionar outra peça</button>'}
          <button class="btn btn-primary" type="submit">${editing ? 'Salvar alterações' : 'Registrar peças externas'}</button>
        </div>
      </form>`;
  }

  function bindExternalForm(form, ctx, opts = {}, onDone) {
    const syncSearch = UI.bindSearchFields(form, ctx.state);
    if (!opts.maintenance) bindVehicleMaintenanceFilter(form, ctx.state, opts.record || null);
    const items = form.querySelector('[data-external-items]');
    const add = form.querySelector('[data-add-external-item]');
    const button = form.querySelector('button[type="submit"]');
    const errors = form.querySelector('.form-errors');
    let pending = null, sending = false;
    function updateRows() {
      const rows = [...items.querySelectorAll('.external-item-row')];
      rows.forEach((row,index) => {
        row.querySelector('[data-external-number]').textContent = index + 1;
        row.querySelector('[data-remove-external-item]').disabled = rows.length === 1;
      });
    }
    function addRow() {
      const wrapper = document.createElement('div');
      wrapper.innerHTML = externalPartRowHtml();
      const row = wrapper.firstElementChild;
      items.appendChild(row);
      row.querySelector('[data-remove-external-item]').addEventListener('click', () => {
        if (pending || sending || items.querySelectorAll('.external-item-row').length <= 1) return;
        row.remove(); updateRows();
      });
      updateRows();
    }
    if (items && add) {
      add.addEventListener('click', () => { if (!pending && !sending) addRow(); });
      addRow();
    }
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (sending) return;
      if (!pending) {
        syncSearch();
        const data = readForm(form);
        if (items) data.itens = [...items.querySelectorAll('.external-item-row')].map(row =>
          Object.fromEntries(['descricao','quantidade','valorUnitario','motivo'].map(name => [name,row.querySelector(`[name="${name}"]`).value])));
        const result = opts.record
          ? Warehouse.updateExternalPart(ctx.state, opts.record.id, data)
          : opts.maintenance
            ? Maintenance.registerExternalParts(ctx.state, opts.maintenance.id, data)
            : Warehouse.registerExternalParts(ctx.state, data);
        if (!result.ok) { UI.showErrors(errors,result.errors); return; }
        pending = result.value;
        // Se a confirmação falhar, o mesmo lote pode ser reenviado sem criar registros duplicados.
        form.querySelectorAll('input, select, textarea, button:not([type="submit"])').forEach(control => {control.disabled = true;});
      }
      errors.innerHTML = '';
      sending = true;
      button.disabled = true;
      button.textContent = 'Salvando…';
      let ok = false;
      try { ok = await ctx.save(); } catch (error) { /* Reenvio do mesmo lote. */ }
      if (!ok) {
        sending = false;
        button.disabled = false;
        button.textContent = 'Tentar salvar novamente';
        UI.showErrors(errors,['Não foi possível confirmar a gravação. Tente salvar os mesmos registros novamente. Em caso de conflito, siga o aviso do sistema.']);
        return;
      }
      const count = Array.isArray(pending) ? pending.length : 1;
      ctx.toast(opts.record ? 'Peça externa atualizada.' : `${count} ${count === 1 ? 'peça externa registrada' : 'peças externas registradas'}. O saldo do almoxarifado não foi alterado.`);
      if (form.isConnected) onDone(pending);
    });
    const cancel = form.querySelector('[data-cancel-external]');
    if (cancel) cancel.addEventListener('click', () => {if (!pending && !sending) onDone(null);});
  }

  function stock(main, params, ctx) {
    const rows = Warehouse.inventory(ctx.state);
    const s = {
      pecas: rows.length,
      baixo: rows.filter(r => r.baixo).length,
      zerado: rows.filter(r => r.saldo === 0).length,
    };
    main.innerHTML = `
      ${pageHeader('Estoque de peças', 'Saldos calculados a partir das entradas e retiradas registradas.',
        `${ctx.user?.permissoes?.includes("admin") ? '<a class="btn btn-ghost" href="#/admin/codigos-pecas">Editar códigos (ADM)</a> ' : ''}<a class="btn btn-ghost" href="#/almoxarifado/estoque/entrada">Registrar entrada</a>
         <a class="btn btn-primary" href="#/almoxarifado/estoque/novo">Nova peça</a>`)}
      <section class="kpi-grid">
        ${kpi('Peças cadastradas', s.pecas)}
        ${kpi('Estoque baixo', s.baixo, 'Saldo no mínimo ou abaixo')}
        ${kpi('Zeradas', s.zerado)}
      </section>
      <section class="card" aria-labelledby="stock-search-title">
        <h2 id="stock-search-title">Pesquisar peças</h2>
        <div class="filter-bar">
          <label class="field">Pesquisar por descrição, código ou palavras-chave
            <input type="search" id="stock-term" placeholder="Ex.: motor filtro, FLT-1001, referência" autocomplete="off">
          </label>
          <label class="field">Data inicial do cadastro<input type="date" id="stock-from"></label>
          <label class="field">Data final do cadastro<input type="date" id="stock-to"></label>
          <label class="field">Categoria
            <select id="stock-categoria"><option value="Todas">Todas</option>${Object.entries(PartsCatalog.categories).map(([key, label]) => option(key, label, '')).join('')}</select>
          </label>
          <label class="field">Situação
            <select id="stock-situacao">
              <option value="Todas">Todas</option>
              <option value="Baixo">Estoque baixo</option>
              <option value="Zerado">Zeradas</option>
            </select>
          </label>
          <label class="field">Uso
            <select id="stock-uso">
              <option value="Todos">Todos</option>
              <option value="Nova">Nova</option>
              <option value="Usada">Usada</option>
              <option value="Nova e usada">Nova e usada</option>
            </select>
          </label>
          <label class="field">Ordenar por
            <select id="stock-order">
              <option value="recent">Último adicionado</option>
              <option value="az">A a Z</option>
              <option value="za">Z a A</option>
            </select>
          </label>
          <div class="field field-action">
            <button type="button" class="btn btn-ghost" id="stock-clear" data-local-action>Limpar filtros</button>
          </div>
        </div>
        <p class="hint" id="stock-summary"></p>
        <div id="stock-table"></div>
      </section>`;

    const renderTable = () => {
      const termInput = main.querySelector('#stock-term');
      const term = termInput.value;
      const from = main.querySelector('#stock-from').value;
      const to = main.querySelector('#stock-to').value;
      const situacao = main.querySelector('#stock-situacao').value;
      const uso = main.querySelector('#stock-uso').value;
      const categoria = main.querySelector('#stock-categoria').value;
      const order = main.querySelector('#stock-order').value;
      const filtered = Warehouse.filterInventory(rows, { termo: term, from, to, situacao, uso, categoria });
      if (order === 'az') {
        filtered.sort((a, b) => String(a.descricao || a.codigo).localeCompare(String(b.descricao || b.codigo), 'pt-BR', { sensitivity: 'base', numeric: true }));
      } else if (order === 'za') {
        filtered.sort((a, b) => String(b.descricao || b.codigo).localeCompare(String(a.descricao || a.codigo), 'pt-BR', { sensitivity: 'base', numeric: true }));
      } else {
        // state.pecas preserva a ordem de cadastro; inverter exibe primeiro a peça adicionada por último.
        const position = new Map(rows.map((item, index) => [item.id, index]));
        filtered.sort((a, b) => position.get(b.id) - position.get(a.id));
      }
      const filtrando = Boolean(Utils.normalizeText(term) || from || to) || situacao !== 'Todas' || uso !== 'Todos' || categoria !== 'Todas';
      main.querySelector('#stock-summary').textContent = filtrando
        ? `Exibindo ${filtered.length} de ${rows.length} peças para o filtro atual.`
        : `${rows.length} peças cadastradas.`;
      main.querySelector('#stock-table').innerHTML = table(
        [
          { label: 'Código' }, { label: 'Descrição' }, { label: 'Categoria' }, { label: 'Valor unitário', align: 'right' },
          { label: 'Saldo', align: 'right' }, { label: 'Mínimo', align: 'right' }, { label: 'Data de entrada' },
          { label: 'Situação' }, { label: 'Uso' }, { label: 'Observação' },
        ],
        filtered.map(r => ({
          cells: [
            esc(r.codigo),
            esc(r.descricao),
            esc(PartsCatalog.categories[PartsCatalog.categoryFor(r)]),
            money(r.valorUnitario),
            `<strong>${Utils.formatQuantity(r.saldo)}</strong>`,
            String(r.estoqueMinimo),
            Utils.formatDate(r.dataEntrada),
            stockBadge(r),
            r.situacaoUso === 'Nova' ? UI.badge('Nova', 'ok') : (r.situacaoUso === 'Usada' ? UI.badge('Usada', 'muted') : UI.badge('Nova e usada', 'info')),
            esc(r.observacao || '—'),
          ],
          footer: `<a class="link" href="#/almoxarifado/estoque/${esc(r.id)}">Movimentações</a><a class="link" href="#/almoxarifado/estoque/${esc(r.id)}/codigo">Editar código</a><a class="link" href="#/almoxarifado/estoque/${esc(r.id)}/editar">Editar</a>`,
        })),
        filtrando ? 'Nenhuma peça corresponde à pesquisa ou aos filtros informados.' : 'Nenhuma peça cadastrada.',
      );
    };
    main.querySelector('#stock-term').addEventListener('input', renderTable);
    main.querySelector('#stock-from').addEventListener('change', renderTable);
    main.querySelector('#stock-to').addEventListener('change', renderTable);
    main.querySelector('#stock-situacao').addEventListener('change', renderTable);
    main.querySelector('#stock-categoria').addEventListener('change', renderTable);
    main.querySelector('#stock-uso').addEventListener('change', renderTable);
    main.querySelector('#stock-order').addEventListener('change', renderTable);
    main.querySelector('#stock-clear').addEventListener('click', () => {
      main.querySelector('#stock-term').value = '';
      main.querySelector('#stock-from').value = '';
      main.querySelector('#stock-to').value = '';
      main.querySelector('#stock-situacao').value = 'Todas';
      main.querySelector('#stock-categoria').value = 'Todas';
      main.querySelector('#stock-uso').value = 'Todos';
      main.querySelector('#stock-order').value = 'recent';
      main.querySelector('#stock-term').focus();
      renderTable();
    });
    renderTable();
  }

  function partFieldsHtml(current, editing) {
    return `
        <label class="field full">Descrição<input name="descricao" required value="${esc(current.descricao)}"></label>
        <label class="field">Categoria<select name="categoria" required>${Object.entries(PartsCatalog.categories).map(([key, label]) => option(key, label, key === (editing ? PartsCatalog.categoryFor(current) : 'DIV'))).join('')}</select></label>
        ${editing ? `<label class="field">Código da peça<input name="codigo" maxlength="100" required value="${esc(current.codigo)}"><span class="hint">O código pode ser alterado sem modificar o histórico da peça.</span></label>` : '<input type="hidden" name="codigoAutomatico" value="true"><label class="field">Código da peça<input data-part-code-preview name="codigo" maxlength="100" required><span class="hint">O código automático continua após o maior código da série cadastrada. Você pode editá-lo; apague-o e saia do campo para voltar ao automático.</span></label>'}
        <label class="field full">Código original do fabricante (opcional)<input name="codigoFabricante" maxlength="100" value="${esc(current.codigoFabricante || '')}" placeholder="Referência do fabricante"></label>
        <div data-part-duplicate-warning class="full hint" role="status"></div>
        <label class="field full">Palavras-chave para pesquisa<input name="palavrasChave" maxlength="300" value="${esc(current.palavrasChave || '')}" placeholder="Ex.: filtro, óleo, motor, caminhão"><span class="hint">Separe por vírgulas. Use termos alternativos para localizar esta peça nas pesquisas.</span></label>
        <label class="field">Valor unitário (R$)<input name="valorUnitario" inputmode="decimal" required value="${esc(moneyInput(current.valorUnitario))}" placeholder="0,00"></label>
        <label class="field">Estoque mínimo (alerta)<input name="estoqueMinimo" type="number" min="0" step="1" inputmode="numeric" required value="${esc(current.estoqueMinimo)}"></label>
        <label class="field">Data de entrada no cadastro<input name="dataEntrada" type="date" required value="${esc(current.dataEntrada)}"></label>
        ${editing ? '' : `<label class="field">Quantidade inicial em estoque<input name="quantidadeInicial" type="number" min="0" step="1" inputmode="numeric" value="0"></label>`}
        <label class="field full">Observação<textarea name="observacao" rows="2" placeholder="Opcional: fornecedor, aplicação, condições do cadastro">${esc(current.observacao || '')}</textarea></label>`;
  }

  function newPartsForm(main, ctx) {
    main.innerHTML = `
      ${pageHeader('Nova peça', 'Cadastre uma ou mais peças de estoque. Cada peça terá seu próprio código, dados e saldo inicial.')}
      <form class="card form-grid" id="part-batch-form" novalidate>
        <div class="form-errors full" id="form-errors" role="alert"></div>
        <div class="full form-grid" id="part-items"></div>
        <div class="form-actions full">
          <a class="btn btn-ghost" href="#/almoxarifado/estoque">Cancelar</a>
          <button class="btn btn-ghost" type="button" id="add-part-item" aria-controls="part-items" data-local-action>+ Adicionar outra peça</button>
          <button class="btn btn-primary" type="submit">Cadastrar peças</button>
        </div>
      </form>`;
    const form = main.querySelector('#part-batch-form');
    const items = form.querySelector('#part-items');
    const add = form.querySelector('#add-part-item');
    const submit = form.querySelector('button[type="submit"]');
    const errors = form.querySelector('#form-errors');
    let pending = null, saving = false;
    const rows = () => [...items.querySelectorAll('.part-item-row')];

    function readRow(row) {
      return Object.fromEntries([...row.querySelectorAll('input[name], select[name], textarea[name]')].map(el => [el.name, el.value]));
    }

    function updateRows() {
      const all = rows();
      const drafts = all.map((row, index) => ({ ...readRow(row), id: `draft-${index}` }));
      const reserved = ctx.state.pecas.concat(drafts.filter(d => d.codigoAutomatico === 'false' && Utils.normalizeText(d.codigo)));
      all.forEach((row, index) => {
        const draft = drafts[index];
        row.querySelector('[data-part-number]').textContent = index + 1;
        row.querySelector('[data-remove-part]').disabled = all.length === 1;
        const input = row.querySelector('[data-part-code-preview]');
        if (draft.codigoAutomatico !== 'false') {
          const code = PartsCatalog.nextCode(draft.categoria, reserved, ctx.state.sequenciasPecas);
          reserved.push({ codigo: code });
          input.value = code;
        }
        const candidates = PartsCatalog.duplicates(ctx.state.pecas.concat(drafts), draft, draft.id);
        const codeConflict = draft.codigoAutomatico === 'false' && Utils.normalizeText(draft.codigo) && ctx.state.pecas.concat(drafts.filter(d => d.codigoAutomatico === 'false')).some(p => p.id !== draft.id && Utils.sameText(p.codigo, draft.codigo));
        const warning = candidates.length
          ? 'Possível cadastro duplicado: ' + candidates.slice(0, 5).map(p => drafts.includes(p) ? 'Peça ' + (drafts.indexOf(p) + 1) + ' – ' + p.descricao : p.codigo + ' – ' + p.descricao).join('; ') + '. Confira antes de cadastrar.'
          : '';
        row.querySelector('[data-part-duplicate-warning]').textContent = [codeConflict ? 'Este código já está em uso.' : '', warning].filter(Boolean).join(' ');
      });
    }

    function addRow() {
      const current = { descricao: '', palavrasChave: '', valorUnitario: '', estoqueMinimo: 0, dataEntrada: Utils.todayIso() };
      const wrapper = document.createElement('div');
      wrapper.innerHTML = `
        <fieldset class="card form-grid full part-item-row">
          <legend>Peça <span data-part-number></span></legend>
          ${partFieldsHtml(current, false)}
          <div class="form-actions full"><button type="button" class="btn btn-ghost btn-small" data-remove-part data-local-action>Remover peça</button></div>
        </fieldset>`;
      const row = wrapper.firstElementChild;
      items.appendChild(row);
      const desc = row.querySelector('[name="descricao"]');
      const category = row.querySelector('[name="categoria"]');
      const keywords = row.querySelector('[name="palavrasChave"]');
      const manufacturer = row.querySelector('[name="codigoFabricante"]');
      const codeInput = row.querySelector('[data-part-code-preview]');
      const autoCode = row.querySelector('[name="codigoAutomatico"]');
      codeInput.addEventListener('input', () => { autoCode.value = 'false'; updateRows(); });
      codeInput.addEventListener('blur', () => { if (!Utils.normalizeText(codeInput.value)) { autoCode.value = 'true'; updateRows(); } });
      let categoryEdited = false, keywordsEdited = false;
      desc.addEventListener('input', () => {
        if (!categoryEdited) category.value = PartsCatalog.suggestCategory(desc.value);
        if (!keywordsEdited) keywords.value = PartsCatalog.keywords(desc.value);
        updateRows();
      });
      category.addEventListener('change', () => { categoryEdited = true; updateRows(); });
      keywords.addEventListener('input', () => { keywordsEdited = true; });
      manufacturer.addEventListener('input', updateRows);
      row.querySelector('[data-remove-part]').addEventListener('click', () => {
        if (pending || saving || rows().length <= 1) return;
        row.remove();
        updateRows();
      });
      updateRows();
    }

    add.addEventListener('click', () => { if (!pending && !saving) addRow(); });
    addRow();

    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (saving) return;
      if (!pending) {
        const result = Warehouse.createParts(ctx.state, rows().map(readRow));
        if (!result.ok) { UI.showErrors(errors, result.errors); return; }
        pending = result.value;
        form.querySelectorAll('input, select, textarea, button:not([type="submit"])').forEach(el => { el.disabled = true; });
      }
      errors.innerHTML = '';
      saving = true;
      submit.disabled = true;
      submit.textContent = 'Cadastrando…';
      let ok = false;
      try { ok = await ctx.save(); } catch (error) { /* O lote segue pendente para reenvio sem duplicação. */ }
      if (!ok) {
        saving = false;
        submit.disabled = false;
        // Uma rejeição explícita da API garante que o lote não foi gravado.
        // Libere os campos sem perder os dados digitados para ajustar o código em conflito.
        if (form.isConnected && ctx.lastSaveError?.code === 'CODIGO_PECA_DUPLICADO') {
          const ids = new Set(pending.map(p => p.id));
          ctx.state.pecas = ctx.state.pecas.filter(p => !ids.has(p.id));
          ctx.state.movimentacoes = ctx.state.movimentacoes.filter(m => !ids.has(m.pecaId));
          pending = null;
          form.querySelectorAll('input, select, textarea, button:not([type="submit"])').forEach(el => { el.disabled = false; });
          submit.textContent = 'Cadastrar peças';
          updateRows();
          UI.showErrors(errors, [ctx.lastSaveError.message + ' Altere o código e tente novamente.']);
          return;
        }
        submit.textContent = 'Tentar salvar novamente';
        UI.showErrors(errors, ['Não foi possível confirmar o cadastro. Tente salvar o mesmo lote novamente. Em caso de conflito, siga o aviso do sistema.']);
        return;
      }
      const confirmed = pending.map(p => Warehouse.findPart(ctx.state, p.id)?.codigo || p.codigo);
      ctx.toast(confirmed.length === 1 ? 'Peça cadastrada: ' + confirmed[0] : confirmed.length + ' peças cadastradas.');
      if (form.isConnected) ctx.go('#/almoxarifado/estoque');
    });
  }

  function adminPartCodes(main, params, ctx) {
    if (!ctx.user?.permissoes?.includes('admin')) {
      main.innerHTML = pageHeader('Acesso restrito','Somente administradores podem acessar a edição em lote.');
      return;
    }
    main.innerHTML = `
      ${pageHeader('Códigos das peças','Edite os códigos de peças cadastradas, individualmente ou em lote, inclusive códigos já em uso, sem alterar o estoque ou o histórico.')}
      <section class="card">
        <div class="filter-bar">
          <label class="field">Pesquisar peça ou código<input type="search" id="admin-code-search" autocomplete="off" placeholder="Código, descrição, referência ou palavras-chave"></label>
          <div class="field-action"><button type="button" class="btn btn-ghost" id="admin-code-clear" data-local-action>Limpar pesquisa</button></div>
        </div>
        <p class="hint" id="admin-code-count" role="status"></p>
        <div class="form-errors" id="admin-code-errors" role="alert"></div>
        <div id="admin-code-table"></div>
        <div class="form-actions">
          <button type="button" class="btn btn-ghost" id="admin-code-prev" data-local-action>Anterior</button>
          <span id="admin-code-page" class="hint"></span>
          <button type="button" class="btn btn-ghost" id="admin-code-next" data-local-action>Próxima</button>
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-ghost" id="admin-code-discard" data-local-action>Descartar alterações</button>
          <button type="button" class="btn btn-primary" id="admin-code-save" data-local-action>Salvar códigos</button>
        </div>
      </section>`;
    const get = selector => main.querySelector(selector);
    const search = get('#admin-code-search'), list = get('#admin-code-table');
    const errors = get('#admin-code-errors'), save = get('#admin-code-save');
    const discard = get('#admin-code-discard'), prev = get('#admin-code-prev'), next = get('#admin-code-next');
    const drafts = new Map();
    const pageSize = 50;
    let page = 0, pending = null, sending = false;
    const countDrafts = () => {
      get('#admin-code-count').textContent = drafts.size + (drafts.size === 1 ? ' alteração pendente.' : ' alterações pendentes.');
      save.disabled = sending || (!pending && !drafts.size);
      discard.disabled = sending || Boolean(pending) || !drafts.size;
    };
    const render = () => {
      const term = search.value;
      const parts = (ctx.state.pecas || []).filter(p=>!p.exclusao)
        .filter(p=>!term || Utils.matchesSearchWords([p.codigo,p.descricao,p.codigoFabricante,p.palavrasChave,p.observacao,drafts.get(p.id)],term) || PartsCatalog.matches(p,term))
        .sort((a,b)=>String(a.descricao || '').localeCompare(String(b.descricao || ''),'pt-BR',{sensitivity:'base',numeric:true}));
      const pages = Math.max(1,Math.ceil(parts.length/pageSize));
      page = Math.min(Math.max(0,page),pages-1);
      list.innerHTML = table([{label:'Peça'},{label:'Código atual'},{label:'Novo código'}],
        parts.slice(page*pageSize,(page+1)*pageSize).map(p=>[
          esc(p.descricao || '—'),esc(pending?.find(e=>e.id===p.id)?.anterior ?? p.codigo),
          '<input type="text" data-admin-part-code="'+esc(p.id)+'" aria-label="Novo código de '+esc(p.descricao || p.codigo)+'" maxlength="100" autocomplete="off" value="'+esc(drafts.has(p.id)?drafts.get(p.id):p.codigo)+'" '+(pending||sending?'disabled':'')+'>',
        ]),'Nenhuma peça ativa encontrada.');
      get('#admin-code-page').textContent = 'Página '+(page+1)+' de '+pages+' · '+parts.length+' peças';
      prev.disabled = page===0; next.disabled = page>=pages-1;
      countDrafts();
    };
    list.addEventListener('input',event=>{
      const field = event.target.closest('[data-admin-part-code]');
      if (!field || sending || pending) return;
      const id = field.dataset.adminPartCode;
      const part = Warehouse.activePart(ctx.state,id);
      if (!part) return;
      if (field.value === part.codigo) drafts.delete(id);
      else drafts.set(id,field.value);
      UI.showErrors(errors,[]); countDrafts();
    });
    search.addEventListener('input',()=>{page=0;render();});
    get('#admin-code-clear').addEventListener('click',()=>{search.value='';page=0;render();search.focus?.();});
    prev.addEventListener('click',()=>{page--;render();});
    next.addEventListener('click',()=>{page++;render();});
    discard.addEventListener('click',()=>{if(!pending&&!sending){drafts.clear();UI.showErrors(errors,[]);render();}});
    save.addEventListener('click',async()=>{
      if (sending) return;
      if (!pending) {
        const result = Warehouse.updatePartCodes(ctx.state,[...drafts].map(([id,codigo])=>({id,codigo})),true);
        if (!result.ok) { UI.showErrors(errors,result.errors); return; }
        if (!result.value.length) { drafts.clear();render();return; }
        pending = result.value;
      }
      sending=true; UI.showErrors(errors,[]);render();
      let ok=false;
      try { ok=await ctx.save(); } catch (error) { /* Reenvie a mesma alteração sem aplicar duas vezes. */ }
      sending=false;
      if (ok) {
        ctx.toast(pending.length+' código(s) atualizado(s).');
        drafts.clear();pending=null;render();return;
      }
      const error=ctx.lastSaveError;
      if (['CODIGO_PECA_DUPLICADO','CODIGO_PECA_INVALIDO','CATEGORIA_INVALIDA','ESTADO_INVALIDO','SEM_PERMISSAO','PECA_EXCLUIDA'].includes(error?.code)) {
        for (const edit of pending) {
          const p=Warehouse.activePart(ctx.state,edit.id);
          if (p && p.codigo===edit.codigo) p.codigo=edit.anterior;
        }
        pending=null;
        UI.showErrors(errors,[error.message || 'O servidor recusou os códigos.']);
      } else UI.showErrors(errors,['Não foi possível confirmar a gravação. Tente salvar novamente ou recarregue para conferir os códigos.']);
      render();
    });
    render();
  }

  function partCodeForm(main, params, ctx) {
    const part = Warehouse.activePart(ctx.state, params.id);
    if (!part) {
      main.innerHTML = `${pageHeader('Peça não encontrada ou excluída')}<p><a class="link" href="#/almoxarifado/estoque">Voltar ao estoque</a></p>`;
      return;
    }
    main.innerHTML = `
      ${pageHeader('Editar código da peça', part.descricao)}
      <form class="card form-grid" id="part-code-form" novalidate>
        <div class="form-errors full" id="part-code-errors" role="alert"></div>
        <div class="field"><span>Código atual</span><strong>${esc(part.codigo)}</strong></div>
        <label class="field">Novo código<input name="codigo" id="part-code" maxlength="100" required autocomplete="off" value="${esc(part.codigo)}"></label>
        <p class="hint full">Apenas o código será alterado. O saldo, o histórico de movimentações e os outros dados da peça permanecem os mesmos. ${ctx.user?.permissoes?.includes('admin') ? 'Como ADM, você pode usar um código que já está em uso.' : ''}</p>
        <div class="form-actions full">
          <a class="btn btn-ghost" href="#/almoxarifado/estoque">Cancelar</a>
          <button class="btn btn-primary" type="submit">Salvar código</button>
        </div>
      </form>`;
    const form = main.querySelector('#part-code-form');
    const input = form.querySelector('#part-code');
    const submit = form.querySelector('button[type="submit"]');
    const errors = main.querySelector('#part-code-errors');
    let pending = null, sending = false;
    input.addEventListener('input', () => {
      UI.showErrors(errors, Warehouse.validatePartCode(ctx.state,input.value,part.id,ctx.user?.permissoes?.includes('admin')).errors);
    });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (sending) return;
      if (!pending) {
        const current = Warehouse.activePart(ctx.state,part.id);
        if (!current) { UI.showErrors(errors,['Peça não encontrada ou excluída.']); return; }
        const previous = current.codigo;
        const result = Warehouse.updatePartCode(ctx.state,part.id,input.value,ctx.user?.permissoes?.includes('admin'));
        if (!result.ok) { UI.showErrors(errors,result.errors); return; }
        if (previous === result.value.codigo) { ctx.go('#/almoxarifado/estoque'); return; }
        pending = {previous,value:result.value,codigo:result.value.codigo};
      }
      sending = true; input.disabled = true; submit.disabled = true;
      UI.showErrors(errors,[]);
      let ok = false;
      try { ok = await ctx.save(); } catch (error) { /* Sem confirmação, preserve a operação para reenvio. */ }
      sending = false;
      if (ok) {
        ctx.toast('Código da peça atualizado.');
        if (form.isConnected !== false) ctx.go('#/almoxarifado/estoque');
        return;
      }
      const error = ctx.lastSaveError;
      const rejected = ['CODIGO_PECA_DUPLICADO','CODIGO_PECA_INVALIDO','CATEGORIA_INVALIDA','ESTADO_INVALIDO','SEM_PERMISSAO','PECA_EXCLUIDA'].includes(error?.code);
      if (rejected) {
        const current = Warehouse.findPart(ctx.state,part.id);
        if (current === pending.value && current.codigo === pending.codigo) current.codigo = pending.previous;
        pending = null; input.disabled = false;
        UI.showErrors(errors,[error.message || 'O servidor recusou o código informado.']);
      } else {
        UI.showErrors(errors,['Não foi possível confirmar a gravação. Tente salvar novamente ou recarregue para verificar o código.']);
      }
      submit.disabled = false;
    });
    input.focus?.();
    input.select?.();
  }

  function partForm(main, params, ctx) {
    if (!params.id) return newPartsForm(main, ctx);
    const editing = Warehouse.findPart(ctx.state, params.id);
    if (params.id && (!editing || editing.exclusao)) {
      main.innerHTML = `${pageHeader('Peça não encontrada')}<p><a class="link" href="#/almoxarifado/estoque">Voltar ao estoque</a></p>`;
      return;
    }
    const current = editing || { codigo: '', descricao: '', palavrasChave: '', valorUnitario: '', estoqueMinimo: 0, dataEntrada: Utils.todayIso() };
    const podeAjustar = Boolean(editing && ctx.user && ctx.user.permissoes.includes('admin'));
    const saldoAtual = editing ? Warehouse.balance(ctx.state, editing.id) : 0;
    const ajusteHtml = podeAjustar ? `
        <fieldset class="field full ajuste-estoque">
          <legend>Ajuste de quantidade (somente administrador)</legend>
          <p class="hint">Saldo atual: <strong>${Utils.formatQuantity(saldoAtual)}</strong>. O ajuste corrige o saldo sem registrar saída: fica no histórico com o motivo e não entra em custos. Deixe a nova quantidade em branco para não ajustar.</p>
          <label class="field">Nova quantidade em estoque<input name="novaQuantidade" inputmode="decimal" placeholder="Ex.: 3 ou 2 1/2"></label>
          <label class="field">Motivo do ajuste<input name="motivoAjuste" placeholder="Ex.: contagem de inventário"></label>
          <label class="field">Sua senha de administrador<input name="senhaAdmin" type="password" autocomplete="current-password"></label>
        </fieldset>` : '';
    main.innerHTML = `
      ${pageHeader(editing ? `Editar peça ${editing.codigo}` : 'Nova peça', editing
        ? 'Alterar o cadastro não altera o histórico de movimentações nem os valores já registrados.'
        : 'Cadastre a peça e, se houver, a quantidade já existente no estoque.')}
      <form class="card form-grid" id="part-form" novalidate>
        <div class="form-errors full" id="form-errors"></div>
        ${partFieldsHtml(current, editing)}
        ${ajusteHtml}
        ${podeAjustar ? '<label class="field full">Motivo da exclusão (preencha apenas para excluir)<textarea id="part-delete-reason" maxlength="500" rows="2" placeholder="Informe por que a peça será retirada do estoque ativo"></textarea></label>' : ''}
        <div class="form-actions full">
          ${podeAjustar ? '<button class="btn btn-danger" type="button" id="part-delete">Excluir peça</button>' : ''}
          <a class="btn btn-ghost" href="#/almoxarifado/estoque">Cancelar</a>
          <button class="btn btn-primary" type="submit">${editing ? 'Salvar alterações' : 'Cadastrar peça'}</button>
        </div>
      </form>`;

    const form = main.querySelector('#part-form');
    const desc = form.querySelector('[name="descricao"]');
    const category = form.querySelector('[name="categoria"]');
    const keywords = form.querySelector('[name="palavrasChave"]');
    const manufacturer = form.querySelector('[name="codigoFabricante"]');
    const warning = form.querySelector('[data-part-duplicate-warning]');
    const codeField = form.querySelector('[name="codigo"]');
    const preview = form.querySelector('[data-part-code-preview]');
    let categoryEdited = Boolean(editing), keywordsEdited = Boolean(editing);
    function updateSuggestion() {
      if (!categoryEdited) category.value = PartsCatalog.suggestCategory(desc.value);
      if (!keywordsEdited) keywords.value = PartsCatalog.keywords(desc.value);
      if (preview) preview.value = PartsCatalog.nextCode(category.value, ctx.state.pecas, ctx.state.sequenciasPecas) + ' (previsão)';
      const candidates = PartsCatalog.duplicates(ctx.state.pecas, { descricao: desc.value, codigoFabricante: manufacturer.value }, editing?.id);
      const duplicateCode = Utils.normalizeText(codeField.value) && ctx.state.pecas.some(p => p.id !== editing.id && Utils.sameText(p.codigo, codeField.value));
      const warningText = candidates.length ? 'Possível cadastro duplicado: ' + candidates.slice(0, 5).map(p => p.codigo + ' – ' + p.descricao).join('; ') + '. Confira antes de cadastrar.' : '';
      warning.textContent = [duplicateCode ? (ctx.user?.permissoes?.includes('admin') ? 'Este código já está em uso; a correção pelo ADM é permitida.' : 'Este código já está em uso.') : '', warningText].filter(Boolean).join(' ');
    }
    desc.addEventListener('input', updateSuggestion);
    category.addEventListener('change', () => { categoryEdited = true; updateSuggestion(); });
    keywords.addEventListener('input', () => { keywordsEdited = true; });
    manufacturer.addEventListener('input', updateSuggestion);
    codeField.addEventListener('input', updateSuggestion);
    updateSuggestion();

    form.addEventListener('submit', async event => {
      event.preventDefault();
      const data = readForm(event.currentTarget);
      const novaQuantidade = Utils.parseQuantidade(data.novaQuantidade);
      const ajustar = podeAjustar && Boolean(editing) && data.novaQuantidade !== '' && novaQuantidade !== Warehouse.balance(ctx.state, editing.id);
      // O formulário de edição não possui campo pecaId: o identificador correto é o da peça editada.
      const dadosAjuste = ajustar ? { ...data, pecaId: editing.id } : data;
      if (ajustar) {
        const erros = [
          ...Warehouse.validatePart(ctx.state, data, editing.id, ctx.user?.permissoes?.includes('admin')).errors,
          ...Warehouse.validateAdjustment(ctx.state, dadosAjuste).errors,
        ];
        if (!data.senhaAdmin) erros.push('Informe sua senha de administrador para registrar o ajuste.');
        if (erros.length) {
          UI.showErrors(main.querySelector('#form-errors'), erros);
          return;
        }
        const confirmacao = await Api.post('/auth/reautenticar', { senha: data.senhaAdmin });
        if (!confirmacao.ok) {
          UI.showErrors(main.querySelector('#form-errors'), [confirmacao.error.message]);
          return;
        }
      }
      const previousPart = { ...Warehouse.findPart(ctx.state, editing.id) };
      let adjustmentId = null;
      const result = Warehouse.updatePart(ctx.state, editing.id, data, ctx.user?.permissoes?.includes('admin'));
      if (!result.ok) {
        UI.showErrors(main.querySelector('#form-errors'), result.errors);
        return;
      }
      if (ajustar) {
        const ajuste = Warehouse.addAdjustment(ctx.state, dadosAjuste, ctx.user.nome);
        if (!ajuste.ok) {
          UI.showErrors(main.querySelector('#form-errors'), ajuste.errors || ['Não foi possível registrar o ajuste de quantidade.']);
          return;
        }
        adjustmentId = ajuste.value.id;
      }
      ctx.save().then(ok => {
        if (!ok) {
          if (form.isConnected && ctx.lastSaveError?.code === 'CODIGO_PECA_DUPLICADO') {
            // A API rejeitou a gravação integralmente: preserve o formulário e desfaça apenas esta edição.
            const currentPart = Warehouse.findPart(ctx.state, editing.id);
            if (currentPart === result.value) {
              for (const key of Object.keys(currentPart)) if (!(key in previousPart)) delete currentPart[key];
              Object.assign(currentPart, previousPart);
            }
            if (adjustmentId) ctx.state.movimentacoes = ctx.state.movimentacoes.filter(m => m.id !== adjustmentId);
            UI.showErrors(main.querySelector('#form-errors'), [ctx.lastSaveError.message + ' Altere o código e tente novamente.']);
          }
          return;
        }
        ctx.toast(ajustar ? 'Peça atualizada e ajuste de estoque registrado.' : (editing ? 'Peça atualizada.' : 'Peça cadastrada.'));
        ctx.go('#/almoxarifado/estoque');
      });
    });

    if (podeAjustar) {
      const deleteButton = main.querySelector('#part-delete');
      deleteButton.addEventListener('click', async () => {
        const reason = main.querySelector('#part-delete-reason').value.trim();
        if (!reason) { UI.showErrors(main.querySelector('#form-errors'), ['Informe o motivo da exclusão.']); return; }
        if (!UI.confirmAction(`Excluir a peça ${editing.codigo} – ${editing.descricao}? Saldo atual: ${saldoAtual}. Ela sairá do estoque ativo, mas o histórico ficará preservado no relatório de exclusões. Esta ação não pode ser desfeita.`)) return;
        const result = Warehouse.deletePart(ctx.state, editing.id, reason, ctx.user);
        if (!result.ok) { UI.showErrors(main.querySelector('#form-errors'), result.errors); return; }
        deleteButton.disabled = true;
        const ok = await ctx.save();
        if (!ok) {
          const current = Warehouse.findPart(ctx.state, editing.id);
          if (current && current.exclusao === result.value.exclusao) delete current.exclusao;
          deleteButton.disabled = false;
          UI.showErrors(main.querySelector('#form-errors'), ['Não foi possível confirmar a exclusão. Recarregue e confira o cadastro antes de tentar novamente.']);
          return;
        }
        ctx.toast('Peça excluída do estoque ativo. Histórico preservado.');
        ctx.go('#/almoxarifado/estoque');
      });
    }
  }

  function entryPartRowHtml(state, index) {
    return `
      <fieldset class="card form-grid full entry-item-row">
        <legend>Peça <span data-entry-number></span></legend>
        <label class="field full">Peça (digite código ou descrição)${UI.searchField('part', state, { id: `entry-peca-${index}`, name: `entryPeca_${index}`, placeholder: 'Ex.: FLT-1001 ou filtro', required: true })}</label>
        <label class="field">Quantidade recebida<input name="quantidade" type="number" min="1" step="1" inputmode="numeric" required></label>
        <label class="field">Valor unitário desta entrada (R$)<input name="valorUnitario" inputmode="decimal" required placeholder="0,00"></label>
        <div class="form-actions full"><button class="btn btn-ghost btn-small" type="button" data-remove-entry data-local-action>Remover peça</button></div>
      </fieldset>`;
  }

  function entryForm(main, params, ctx) {
    main.innerHTML = `
      ${pageHeader('Registrar entrada de peça', 'Registre uma ou mais peças no mesmo recebimento. Cada entrada aumenta o saldo e fica no histórico da peça.')}
      <form class="card form-grid" id="entry-form" novalidate>
        <div class="form-errors full" id="form-errors" role="alert"></div>
        <div class="full entry-add-action"><button class="btn btn-ghost" type="button" id="add-entry-item" aria-controls="entry-items" data-local-action>+ Adicionar outra peça</button></div>
        <div class="full form-grid" id="entry-items"></div>
        <label class="field">Data de entrada<input name="data" type="date" required value="${Utils.todayIso()}"></label>
        <label class="field">Responsável pelo recebimento<input name="responsavel" required></label>
        <label class="field full">Observação<input name="observacao" placeholder="Opcional: nota fiscal, fornecedor…"></label>
        <div class="form-actions full">
          <a class="btn btn-ghost" href="#/almoxarifado/estoque">Cancelar</a>
          <button class="btn btn-primary" type="submit">Registrar entrada</button>
        </div>
      </form>`;
    const form = main.querySelector('#entry-form');
    const items = form.querySelector('#entry-items');
    const add = form.querySelector('#add-entry-item');
    const submit = form.querySelector('button[type="submit"]');
    const errors = form.querySelector('#form-errors');
    let nextIndex = 0;
    let sending = false;
    let pending = null;

    function updateRows() {
      const rows = [...items.querySelectorAll('.entry-item-row')];
      rows.forEach((row, index) => {
        row.querySelector('[data-entry-number]').textContent = index + 1;
        row.querySelector('[data-remove-entry]').disabled = rows.length === 1;
      });
    }

    function addRow() {
      const wrapper = document.createElement('div');
      wrapper.innerHTML = entryPartRowHtml(ctx.state, nextIndex++);
      const row = wrapper.firstElementChild;
      items.appendChild(row);
      const select = row.querySelector('input[type="hidden"]');
      const price = row.querySelector('[name="valorUnitario"]');
      select.addEventListener('change', () => {
        const part = Warehouse.findPart(ctx.state, select.value);
        // Ao trocar a peça, não reutilize por engano o preço da peça anterior.
        price.value = part ? moneyInput(part.valorUnitario) : '';
      });
      row._syncSearch = UI.bindSearchFields(row, ctx.state);
      row.querySelector('[data-remove-entry]').addEventListener('click', () => {
        if (pending || sending || items.children.length <= 1) return;
        row.remove();
        updateRows();
      });
      updateRows();
    }

    // Não mova o foco nem role a página ao acrescentar uma peça.
    add.addEventListener('click', () => { if (!pending && !sending) addRow(); });
    addRow();

    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (sending) return;
      // Uma nova tentativa de salvar usa as mesmas movimentações, sem duplicá-las.
      if (!pending) {
        const data = readForm(form);
        const result = Warehouse.addEntries(ctx.state, {
          data: data.data,
          responsavel: data.responsavel,
          observacao: data.observacao,
          itens: [...items.querySelectorAll('.entry-item-row')].map(row => {
            row._syncSearch();
            return {
              pecaId: row.querySelector('input[type="hidden"]').value,
              quantidade: row.querySelector('[name="quantidade"]').value,
              valorUnitario: row.querySelector('[name="valorUnitario"]').value,
            };
          }),
        });
        if (!result.ok) {
          UI.showErrors(errors, result.errors);
          return;
        }
        pending = result.value;
        // O lote já foi preparado no estado local. Não permita editá-lo ou recriá-lo.
        form.querySelectorAll('input, button:not([type="submit"])').forEach(control => { control.disabled = true; });
      }
      errors.innerHTML = '';
      sending = true;
      submit.disabled = true;
      submit.textContent = 'Registrando…';
      let ok = false;
      try { ok = await ctx.save(); }
      catch (error) { /* O lote continua pendente; a tentativa seguinte não cria novos registros. */ }
      if (!ok) {
        sending = false;
        submit.disabled = false;
        submit.textContent = 'Tentar salvar novamente';
        UI.showErrors(errors, ['Não foi possível confirmar o recebimento. Tente salvar o mesmo lote novamente. Em caso de conflito, siga o aviso do sistema.']);
        return;
      }
      ctx.toast(pending.length === 1 ? 'Entrada registrada e saldo atualizado.' : `${pending.length} entradas registradas e saldos atualizados.`);
      if (form.isConnected) ctx.go('#/almoxarifado/estoque');
    });
  }

  function partHistory(main, params, ctx) {
    const part = Warehouse.findPart(ctx.state, params.id);
    if (!part) {
      main.innerHTML = `${pageHeader('Peça não encontrada')}<p><a class="link" href="#/almoxarifado/estoque">Voltar ao estoque</a></p>`;
      return;
    }
    const saldo = Warehouse.balance(ctx.state, part.id);
    const movements = Warehouse.movementsOf(ctx.state, part.id).reverse();
    main.innerHTML = `
      ${pageHeader(`${part.codigo} – ${part.descricao}`, `Valor unitário de referência: ${money(part.valorUnitario)} · Estoque mínimo: ${part.estoqueMinimo}`,
        part.exclusao ? '' : `<a class="btn btn-ghost" href="#/almoxarifado/estoque/${esc(part.id)}/codigo">Editar código</a> <a class="btn btn-ghost" href="#/almoxarifado/estoque/${esc(part.id)}/editar">Editar cadastro</a>`)}
      <section class="kpi-grid">
        ${kpi(part.exclusao ? 'Saldo na exclusão' : 'Saldo atual', saldo, part.exclusao ? 'Peça excluída do estoque ativo' : saldo <= part.estoqueMinimo ? 'Abaixo ou no mínimo' : 'Dentro do esperado')}
        ${kpi('Movimentações', movements.length)}
      </section>
      <section class="card">
        <h2>Histórico de movimentações</h2>
        ${table(
          [{ label: 'Data' }, { label: 'Tipo' }, { label: 'Quantidade', align: 'right' }, { label: 'Valor unitário', align: 'right' },
            { label: 'Destino / origem' }, { label: 'Responsável' }, { label: 'Saldo após', align: 'right' }, { label: 'Observação' }],
          movements.map(m => [
            Utils.formatDate(m.data),
            m.tipo === 'Entrada' ? UI.badge('Entrada', 'ok') : (m.tipo === 'Ajuste' ? UI.badge('Ajuste', 'info') : UI.badge('Saída', 'warn')),
            `${m.quantidade >= 0 && m.tipo !== 'Saida' ? '+' : '−'}${Utils.formatQuantity(Math.abs(m.quantidade))}`,
            money(m.valorUnitario),
            m.veiculoId ? `${esc((Vehicles.find(ctx.state, m.veiculoId) || {}).placa || m.veiculoId)}${m.manutencaoId ? ` · ${esc(m.manutencaoId)}` : ''}` : 'Entrada no estoque',
            esc(m.responsavel),
            `<strong>${m.saldoApos}</strong>`,
            esc(m.observacao || '—'),
          ]),
        )}
        <p class="muted small">Os valores das retiradas são os valores vigentes no dia da retirada. Alterar o cadastro da peça não modifica esse histórico.</p>
      </section>`;
  }

  function withdrawalActions(ctx, r) {
    const permissions = ctx.user?.permissoes || [];
    if (!permissions.includes('almoxarifado')) return '';
    const archived = Boolean(Warehouse.findPart(ctx.state,r.pecaId)?.exclusao);
    const linked = Vehicles.linkedWithdrawal(ctx.state,r.id);
    const editDisabled = archived ? ' disabled' : '';
    const deleteDisabled = archived || linked ? ' disabled' : '';
    return `<div class="row-actions"><button type="button" class="btn btn-ghost btn-small" data-edit-withdrawal="${esc(r.id)}" data-local-action${editDisabled}>Editar</button>${permissions.includes('admin') ? `<button type="button" class="btn btn-danger btn-small" data-delete-withdrawal="${esc(r.id)}" data-local-action${deleteDisabled}>Excluir retirada</button>` : ''}</div>${archived ? '<span class="hint">Histórico de peça excluída protegido.</span>' : linked ? '<span class="hint">Retirada vinculada: a edição atualiza os custos de origem.</span>' : ''}`;
  }

  function openWithdrawalEditor(editor, ctx, id, onDone) {
    const r = (ctx.state.movimentacoes || []).find(m => m.id === id && m.tipo === 'Saida');
    if (!r || !ctx.user?.permissoes?.includes('almoxarifado')) return;
    if (Warehouse.findPart(ctx.state,r.pecaId)?.exclusao) {
      ctx.toast('O histórico de peça excluída está protegido.','error'); return;
    }
    const part = Warehouse.findPart(ctx.state,r.pecaId);
    const vehicle = Vehicles.find(ctx.state,r.veiculoId);
    editor.hidden = false;
    editor.innerHTML = `<h2>Editar retirada</h2>
      <p class="hint">${esc(part?.codigo || '')} · ${esc(part?.descricao || r.pecaId)} | Veículo: ${esc(vehicle?.placa || r.veiculoId)} | ${esc(r.manutencaoId || 'Sem manutenção')}</p>
      <form class="form-grid" novalidate>
        <div class="form-errors full" role="alert"></div>
        <label class="field">Data da retirada<input name="data" type="date" required value="${esc(r.data)}"></label>
        <label class="field">Quantidade<input name="quantidade" inputmode="decimal" required value="${esc(String(r.quantidade).replace('.',','))}"></label>
        <label class="field">Valor unitário (R$)<input name="valorUnitario" inputmode="decimal" required value="${esc(moneyInput(r.valorUnitario))}"></label>
        <label class="field">Responsável<input name="responsavel" required value="${esc(r.responsavel)}"></label>
        <label class="field full">Observação<textarea name="observacao" rows="3">${esc(r.observacao || '')}</textarea></label>
        <p class="hint full">A correção atualiza o saldo e o custo da retirada e da operação vinculada, mantendo a peça, o veículo e o vínculo originais. A data da retirada é independente da data da troca de óleo.</p>
        <div class="form-actions full"><button type="button" class="btn btn-ghost" data-cancel-withdrawal-edit data-local-action>Cancelar</button><button type="submit" class="btn btn-primary">Salvar alterações</button></div>
      </form>`;
    const form = editor.querySelector('form'), errors = form.querySelector('.form-errors');
    const cancel = form.querySelector('[data-cancel-withdrawal-edit]'), submit = form.querySelector('[type="submit"]');
    let sending = false, pending = null;
    cancel.addEventListener('click', () => { if (!sending && !pending) {editor.hidden = true;editor.innerHTML = '';} });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (sending || !ctx.user?.permissoes?.includes('almoxarifado')) return;
      if (!pending) {
        const current = Vehicles.historyRecord(ctx.state,r.veiculoId,'retirada',id);
        if (!current) {UI.showErrors(errors,['Retirada não encontrada.']);return;}
        const before = {...current};
        const result = Vehicles.editHistoryRecord(ctx.state,r.veiculoId,'retirada',id,readForm(form));
        if (!result.ok) {UI.showErrors(errors,result.errors);return;}
        pending = {before, value:result.value};
      }
      sending = true; submit.disabled = true; cancel.disabled = true; UI.showErrors(errors,[]);
      form.querySelectorAll('input,textarea').forEach(field=>field.disabled=true);
      let saved = false;
      try {saved = await ctx.save();} catch (_) {}
      sending = false;
      if (saved) {editor.hidden=true;editor.innerHTML='';ctx.toast('Retirada atualizada e saldo recalculado.');onDone();return;}
      submit.disabled = false;
      const error = ctx.lastSaveError;
      if (['SEM_PERMISSAO','ESTADO_INVALIDO','RETIRADA_VINCULADA','PECA_EXCLUIDA'].includes(error?.code)) {
        const current = Vehicles.historyRecord(ctx.state,r.veiculoId,'retirada',id);
        if (current === pending.value) Object.assign(current,pending.before);
        pending = null;cancel.disabled=false;
        form.querySelectorAll('input,textarea').forEach(field=>field.disabled=false);
        UI.showErrors(errors,[error.message || 'A alteração foi recusada.']);
      } else UI.showErrors(errors,['Não foi possível confirmar a gravação. Tente salvar novamente ou recarregue o sistema para conferir.']);
    });
    editor.scrollIntoView?.({behavior:'smooth',block:'start'});
  }

  /* Filtros de período, veículo e peça aplicados sobre a lista de retiradas. */
  function withdrawals(main, params, ctx) {
    const today = Utils.todayIso();
    const monthStart = `${today.slice(0, 8)}01`;
    main.innerHTML = `
      ${pageHeader('Retiradas de peças', 'Saídas do almoxarifado para veículos, com ou sem manutenção vinculada.')}
      <section class="card">
        <h2>Registrar retirada</h2>
        <div id="withdrawal-form-slot"></div>
      </section>
      <section class="card" id="withdrawal-editor" hidden></section>
      <section class="card">
        <h2>Retiradas registradas</h2>
        <div class="filter-bar">
          <label class="field">De<input type="date" id="w-from" value="${monthStart}"></label>
          <label class="field">Até<input type="date" id="w-to" value="${today}"></label>
          <label class="field">Veículo (placa)${UI.searchInput('vehicle', ctx.state, { id: 'w-veiculo', placeholder: 'Todos' })}</label>
          <label class="field">Peça (código/descrição)${UI.searchInput('part', ctx.state, { id: 'w-peca', placeholder: 'Todas', incluirExcluidas:true })}</label>
        </div>
        <div id="withdrawal-list"></div>
      </section>`;

    main.querySelector('#withdrawal-form-slot').innerHTML = withdrawalFormHtml(ctx.state);
    bindWithdrawalForm(main.querySelector('[data-form="withdrawal"]'), ctx.state, ctx, {}, () => ctx.refresh());

    const renderList = () => {
      const report = Reports.withdrawalsReport(ctx.state, {
        from: main.querySelector('#w-from').value,
        to: main.querySelector('#w-to').value,
        veiculoId: Search.vehicleFilter(ctx.state, main.querySelector('#w-veiculo').value),
        pecaId: Search.partFilter(ctx.state, main.querySelector('#w-peca').value),
      });
      const podeExcluir = Boolean(ctx.user && Array.isArray(ctx.user.permissoes) && ctx.user.permissoes.includes('admin'));
      const rows = report.rows.map(r => {
        const vehicle = Vehicles.find(ctx.state, r.veiculoId);
        const cells = [
          Utils.formatDate(r.data),
          esc(r.pecaDescricao),
          Utils.formatQuantity(r.quantidade),
          esc(vehicle ? vehicle.placa : r.veiculoId),
          esc(r.responsavel),
          money(r.valorTotal),
          esc(r.origem),
        ];
        const actions = withdrawalActions(ctx,r);
        return actions ? { cells, footer: actions } : cells;
      });
      main.querySelector('#withdrawal-list').innerHTML = table(
        [{ label: 'Data' }, { label: 'Peça' }, { label: 'Qtd.', align: 'right' }, { label: 'Veículo' }, { label: 'Responsável' },
          { label: 'Valor', align: 'right' }, { label: 'Origem' }],
        rows,
        'Nenhuma retirada no período selecionado.',
      ) + `<p class="totals">Total de unidades: <strong>${report.totals.quantidade}</strong> · Valor total: <strong>${money(report.totals.valor)}</strong></p>`;
      main.querySelectorAll('[data-edit-withdrawal]').forEach(button => button.addEventListener('click', () => {
        const editor = main.querySelector('#withdrawal-editor');
        if (!editor.hidden) { ctx.toast('Conclua ou cancele a edição atual antes de abrir outra.','error'); return; }
        openWithdrawalEditor(editor,ctx,button.dataset.editWithdrawal,renderList);
      }));
      if (podeExcluir) main.querySelectorAll('[data-delete-withdrawal]').forEach(button => button.addEventListener('click', async () => {
        if (!main.querySelector('#withdrawal-editor').hidden) { ctx.toast('Conclua ou cancele a edição antes de excluir uma retirada.','error'); return; }
        if (!UI.confirmAction('Confirma a exclusão desta retirada? O saldo da peça será recomposto e o histórico/custos relacionados serão atualizados.')) return;
        const result = Warehouse.deleteWithdrawal(ctx.state, button.dataset.deleteWithdrawal);
        if (!result.ok) { ctx.toast(result.errors[0], 'error'); return; }
        button.disabled = true;
        const saved = await ctx.save();
        if (!saved) { ctx.refresh(); return; }
        ctx.toast('Retirada excluída e saldo recomposto.');
        ctx.refresh();
      }));
    };
    ['#w-from', '#w-to'].forEach(sel => main.querySelector(sel).addEventListener('change', renderList));
    ['#w-veiculo', '#w-peca'].forEach(sel => { main.querySelector(sel).addEventListener('input', renderList); main.querySelector(sel).addEventListener('change', renderList); });
    renderList();
  }

  function toolsScreen(main, params, ctx) {
    ctx.state.ferramentas = Array.isArray(ctx.state.ferramentas) ? ctx.state.ferramentas : [];
    ctx.state.retiradasFerramentas = Array.isArray(ctx.state.retiradasFerramentas) ? ctx.state.retiradasFerramentas : [];
    const render = () => {
      const rows = Warehouse.listTools(ctx.state);
      const available = rows.filter(tool => tool.situacao === 'Disponível');
      main.querySelector('#tools-list').innerHTML = table(
        [{ label: 'Código' }, { label: 'Ferramenta' }, { label: 'Patrimônio' }, { label: 'Situação' }, { label: 'Responsável atual' }, { label: 'Previsão de devolução' }],
        rows.map(tool => [esc(tool.codigo), esc(tool.descricao), esc(tool.patrimonio || '—'), tool.situacao === 'Disponível' ? UI.badge('Disponível', 'ok') : (tool.situacao === 'Emprestada' ? UI.badge('Emprestada', 'warn') : UI.badge('Inativa', 'muted')), esc(tool.activeLoan ? tool.activeLoan.responsavel : '—'), tool.activeLoan ? Utils.formatDate(tool.activeLoan.previsaoDevolucao) : '—']),
        'Nenhuma ferramenta cadastrada.'
      );
      main.querySelector('#tool-loan-select').innerHTML = '<option value="">Selecione uma ferramenta</option>' + available.map(tool => `<option value="${esc(tool.id)}">${esc(tool.codigo)} — ${esc(tool.descricao)}</option>`).join('');
      main.querySelector('#tool-loans').innerHTML = table(
        [{ label: 'Ferramenta' }, { label: 'Responsável' }, { label: 'Finalidade' }, { label: 'Retirada' }, { label: 'Previsão' }, { label: 'Devolução' }],
        ctx.state.retiradasFerramentas.slice().sort((a,b) => b.dataRetirada.localeCompare(a.dataRetirada)).map(loan => {
          const tool = ctx.state.ferramentas.find(item => item.id === loan.ferramentaId);
          const returned = Boolean(loan.devolvidaEm);
          const action = returned ? `${Utils.formatDate(loan.devolvidaEm)} — ${esc(loan.condicaoDevolucao)}` : `<form data-return-loan="${esc(loan.id)}" class="form-grid"><input name="devolvidaEm" type="date" required value="${Utils.todayIso()}"><select name="condicaoDevolucao" required><option value="">Condição na devolução</option><option>Boa</option><option>Com avaria</option><option>Inutilizada</option></select><input name="observacaoDevolucao" placeholder="Observação (opcional)"><button class="btn btn-small btn-primary" type="submit">Registrar devolução</button><div class="form-errors full"></div></form>`;
          return [esc(tool ? `${tool.codigo} — ${tool.descricao}` : loan.ferramentaId), esc(loan.responsavel), esc(loan.finalidade || '—'), Utils.formatDate(loan.dataRetirada), Utils.formatDate(loan.previsaoDevolucao), action];
        }), 'Nenhuma retirada de ferramenta registrada.'
      );
      main.querySelectorAll('[data-return-loan]').forEach(form => form.addEventListener('submit', event => {
        event.preventDefault();
        const result = Warehouse.returnTool(ctx.state, form.dataset.returnLoan, readForm(form));
        if (!result.ok) { UI.showErrors(form.querySelector('.form-errors'), result.errors); return; }
        ctx.save().then(ok => { if (ok) { ctx.toast('Devolução registrada.'); ctx.refresh(); } });
      }));
    };
    main.innerHTML = `${pageHeader('Ferramentas', 'Cadastro individual, empréstimos, devoluções e histórico de responsabilidade.')}
      <section class="card"><h2>Cadastrar ferramenta</h2><form id="tool-create-form" class="form-grid" novalidate><div class="form-errors full"></div><label class="field">Código<input name="codigo" required></label><label class="field">Descrição<input name="descricao" required></label><label class="field">Patrimônio<input name="patrimonio"></label><label class="field full">Observação<input name="observacao"></label><div class="form-actions full"><button class="btn btn-primary" type="submit">Cadastrar ferramenta</button></div></form></section>
      <section class="card"><h2>Ferramentas cadastradas</h2><div id="tools-list"></div></section>
      <section class="card"><h2>Retirar ferramenta</h2><form id="tool-loan-form" class="form-grid" novalidate><div class="form-errors full"></div><label class="field full">Ferramenta<select id="tool-loan-select" name="ferramentaId" required></select></label><label class="field">Responsável<input name="responsavel" required></label><label class="field">Finalidade<input name="finalidade" placeholder="Ex.: manutenção do veículo"></label><label class="field">Data da retirada<input name="dataRetirada" type="date" required value="${Utils.todayIso()}"></label><label class="field">Previsão de devolução<input name="previsaoDevolucao" type="date" required value="${Utils.todayIso()}"></label><label class="field full">Observação<input name="observacao"></label><div class="form-actions full"><button class="btn btn-primary" type="submit">Confirmar empréstimo</button></div></form></section>
      <section class="card"><h2>Histórico de retiradas e devoluções</h2><div id="tool-loans"></div></section>`;
    main.querySelector('#tool-create-form').addEventListener('submit', event => {
      event.preventDefault(); const form = event.currentTarget;
      const result = Warehouse.createTool(ctx.state, readForm(form));
      if (!result.ok) { UI.showErrors(form.querySelector('.form-errors'), result.errors); return; }
      ctx.save().then(ok => { if (ok) { ctx.toast('Ferramenta cadastrada.'); ctx.refresh(); } });
    });
    main.querySelector('#tool-loan-form').addEventListener('submit', event => {
      event.preventDefault(); const form = event.currentTarget;
      const result = Warehouse.loanTool(ctx.state, readForm(form));
      if (!result.ok) { UI.showErrors(form.querySelector('.form-errors'), result.errors); return; }
      ctx.save().then(ok => { if (ok) { ctx.toast('Empréstimo de ferramenta registrado.'); ctx.refresh(); } });
    });
    render();
  }

  function external(main, params, ctx) {
    main.innerHTML = `
      ${pageHeader('Peças externas', 'Cadastre peças que não estavam disponíveis no almoxarifado e pesquise os registros na mesma tela. Peças externas não alteram o saldo do estoque.')}
      <section class="card" aria-labelledby="external-register-title">
        <h2 id="external-register-title">Cadastrar peças</h2>
        <div id="external-form-slot"></div>
      </section>
      <section class="card" aria-labelledby="external-search-title">
        <h2 id="external-search-title">Pesquisar peças</h2>
        <div class="filter-bar">
          <label class="field">Pesquisar por peça, placa, manutenção ou responsável
            <input type="search" id="external-search" placeholder="Digite a descrição, placa, código da manutenção ou responsável" autocomplete="off">
          </label>
          <label class="field">Data inicial<input type="date" id="external-from"></label>
          <label class="field">Data final<input type="date" id="external-to"></label>
          <div class="field-action"><button type="button" class="btn btn-ghost" id="external-clear">Limpar filtros</button></div>
        </div>
        <div id="external-list"></div>
      </section>`;

    const slot = main.querySelector('#external-form-slot');
    const renderNewForm = () => {
      slot.innerHTML = externalFormHtml(ctx.state);
      bindExternalForm(slot.querySelector('[data-form="external"]'), ctx, {}, () => {
        renderNewForm();
        renderExternalList();
      });
    };

    const renderExternalList = () => {
      const podeExcluir = Boolean(ctx.user && ctx.user.permissoes.includes('admin'));
      const termo = Utils.searchKey(main.querySelector('#external-search').value);
      const from = main.querySelector('#external-from').value;
      const to = main.querySelector('#external-to').value;
      const rows = Warehouse.externalParts(ctx.state, { from, to })
        .filter(e => {
          if (!termo) return true;
          const vehicle = Vehicles.find(ctx.state, e.veiculoId);
          return Utils.matchesSearchWords([
            e.id, e.descricao, e.veiculoId, vehicle ? vehicle.placa : '',
            e.manutencaoId, e.responsavel, e.motivo, e.fornecedor,
          ], termo);
        })
        .map(e => {
          const vehicle = Vehicles.find(ctx.state, e.veiculoId);
          return {
            cells: [
              Utils.formatDate(e.data), esc(e.descricao), String(e.quantidade), money(e.valorUnitario), money(e.valorTotal),
              esc(vehicle ? vehicle.placa : e.veiculoId), e.manutencaoId ? esc(e.manutencaoId) : '—',
              esc(e.responsavel), esc(e.motivo || '—'),
            ],
            footer: `<button type="button" class="btn btn-ghost btn-sm" data-edit-external="${esc(e.id)}">Editar</button>
              ${podeExcluir ? `<button type="button" class="btn btn-danger btn-sm" data-delete-external="${esc(e.id)}">Excluir</button>` : ''}`,
          };
        });
      main.querySelector('#external-list').innerHTML = table(
        [{ label: 'Data' }, { label: 'Descrição' }, { label: 'Qtd.', align: 'right' }, { label: 'Valor unit.', align: 'right' },
          { label: 'Total', align: 'right' }, { label: 'Veículo' }, { label: 'Manutenção' }, { label: 'Responsável' }, { label: 'Motivo' }],
        rows, 'Nenhuma peça externa corresponde à pesquisa ou ao período selecionado.',
      );
    };

    renderNewForm();
    main.querySelector('#external-list').addEventListener('click', event => {
      const editButton = event.target.closest('[data-edit-external]');
      const deleteButton = event.target.closest('[data-delete-external]');
      if (editButton) {
        const record = ctx.state.pecasExternas.find(item => item.id === editButton.dataset.editExternal);
        if (record) {
          slot.innerHTML = externalFormHtml(ctx.state, { record });
          bindExternalForm(slot.querySelector('[data-form="external"]'), ctx, { record }, () => {
            renderNewForm();
            renderExternalList();
          });
          slot.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        return;
      }
      if (deleteButton) {
        if (!ctx.user || !ctx.user.permissoes.includes('admin')) {
          ctx.toast('Somente administradores podem excluir peças externas.', 'error');
          return;
        }
        const id = deleteButton.dataset.deleteExternal;
        if (!UI.confirmAction('Excluir este registro de peça externa? Esta ação não poderá ser desfeita.')) return;
        const result = Warehouse.deleteExternalPart(ctx.state, id);
        if (!result.ok) { ctx.toast(result.errors[0], 'error'); return; }
        deleteButton.disabled = true;
        ctx.save().then(ok => { if (ok) { ctx.toast('Registro de peça externa excluído.'); renderExternalList(); } });
      }
    });
    ['#external-search', '#external-from', '#external-to'].forEach(selector => {
      const input = main.querySelector(selector);
      input.addEventListener(selector === '#external-search' ? 'input' : 'change', renderExternalList);
    });
    main.querySelector('#external-clear').addEventListener('click', () => {
      main.querySelector('#external-search').value = '';
      main.querySelector('#external-from').value = '';
      main.querySelector('#external-to').value = '';
      renderExternalList();
    });
    renderExternalList();
  }

  function usedParts(main, params, ctx) {
    const today = Utils.todayIso();
    const monthStart = `${today.slice(0, 8)}01`;
    main.innerHTML = `
      ${pageHeader('Peças usadas', 'Peças consumidas em veículos: retiradas do almoxarifado e peças externas.')}
      <section class="card">
        <h2>Peças usadas registradas</h2>
        <div class="filter-bar">
          <label class="field">De<input type="date" id="u-from" value="${monthStart}"></label>
          <label class="field">Até<input type="date" id="u-to" value="${today}"></label>
          <label class="field">Veículo (placa)${UI.searchInput('vehicle', ctx.state, { id: 'u-veiculo', placeholder: 'Todos' })}</label>
          <label class="field">Tipo<select id="u-tipo"><option value="Todos">Todos</option><option value="Interno">Interno (almoxarifado)</option><option value="Externo">Externo</option></select></label>
        </div>
        <div id="used-parts-list"></div>
      </section>`;

    const renderList = () => {
      const from = main.querySelector('#u-from').value;
      const to = main.querySelector('#u-to').value;
      const veiculoId = Search.vehicleFilter(ctx.state, main.querySelector('#u-veiculo').value);
      const tipo = main.querySelector('#u-tipo').value;

      const retiradas = Warehouse.withdrawals(ctx.state, { from, to, veiculoId }).map(r => ({
        data: r.data,
        tipo: 'Interno',
        descricao: r.pecaDescricao,
        quantidade: r.quantidade,
        valorUnitario: r.valorUnitario,
        valorTotal: r.valorTotal,
        veiculoId: r.veiculoId,
        veiculoPlaca: (Vehicles.find(ctx.state, r.veiculoId) || {}).placa || r.veiculoId,
        manutencaoId: r.manutencaoId,
        responsavel: r.responsavel,
      }));

      const externas = Warehouse.externalParts(ctx.state, { from, to, veiculoId }).map(e => ({
        data: e.data,
        tipo: 'Externo',
        descricao: e.descricao,
        quantidade: e.quantidade,
        valorUnitario: e.valorUnitario,
        valorTotal: e.valorTotal,
        veiculoId: e.veiculoId,
        veiculoPlaca: (Vehicles.find(ctx.state, e.veiculoId) || {}).placa || e.veiculoId,
        manutencaoId: e.manutencaoId,
        responsavel: e.responsavel,
      }));

      let rows = [...retiradas, ...externas].sort((a, b) => b.data.localeCompare(a.data));
      if (tipo !== 'Todos') rows = rows.filter(r => r.tipo === tipo);

      const linhas = rows.map(r => [
        Utils.formatDate(r.data),
        esc(r.descricao),
        Utils.formatQuantity(r.quantidade),
        money(r.valorUnitario),
        money(r.valorTotal),
        esc(r.veiculoPlaca),
        r.tipo === 'Interno' ? UI.badge('Interno', 'info') : UI.badge('Externo', 'muted'),
        r.manutencaoId ? esc(r.manutencaoId) : '—',
        esc(r.responsavel),
      ]);

      main.querySelector('#used-parts-list').innerHTML = table(
        [{ label: 'Data' }, { label: 'Peça' }, { label: 'Qtd.', align: 'right' }, { label: 'Valor unit.', align: 'right' },
          { label: 'Total', align: 'right' }, { label: 'Veículo' }, { label: 'Origem' }, { label: 'Manutenção' }, { label: 'Responsável' }],
        linhas,
        'Nenhuma peça usada no período selecionado.',
      ) + `<p class="totals">Total de unidades: <strong>${rows.reduce((a, r) => a + r.quantidade, 0)}</strong>  ·  Valor total: <strong>${money(Utils.sum(rows, r => r.valorTotal))}</strong></p>`;
    };

    ['#u-from', '#u-to', '#u-tipo'].forEach(sel => main.querySelector(sel).addEventListener('change', renderList));
    ['#u-veiculo'].forEach(sel => { main.querySelector(sel).addEventListener('input', renderList); main.querySelector(sel).addEventListener('change', renderList); });
    renderList();
  }

  /* Gastos externos podem ser registrados como compra ou como baixa de item já estocado. */
  function spendingFields(state, current) {
    const v = current || { data: Utils.todayIso(), tipo: 'Insumo', descricao: '', quantidade: '', valorUnitario: '', fornecedor: '', responsavel: '', observacao: '' };
    const quantidade = v.quantidade === '' || v.quantidade === undefined ? '' : String(v.quantidade).replace('.', ',');
    const tipos = ExternalSpending.TIPOS.map(t => option(t, t, t === v.tipo)).join('');
    const retirada = Boolean(v.retiradaEstoque);
    const part = retirada ? Warehouse.findPart(state, v.pecaId) : null;
    return `
      <label class="field">Data da compra/retirada<input name="data" type="date" required value="${esc(v.data)}"></label>
      <label class="field">Tipo<select name="tipo" required>${tipos}</select></label>
      <label class="field full">Descrição do item<input name="descricao" required value="${esc(v.descricao)}" placeholder="Ex.: Lubrificante para correntes" ${retirada ? 'readonly' : ''}></label>
      <label class="field" data-purchase-quantity>Quantidade<input name="quantidade" inputmode="decimal" required value="${esc(quantidade)}" placeholder="Ex.: 2 ou 1/2"></label>
      <label class="field">Valor unitário (R$)<input name="valorUnitario" inputmode="decimal" required value="${esc(moneyInput(v.valorUnitario))}" placeholder="0,00" ${retirada ? 'readonly' : ''}></label>
      <label class="field">Fornecedor<input name="fornecedor" required value="${esc(retirada ? 'Estoque interno' : v.fornecedor)}" ${retirada ? 'readonly' : ''}></label>
      <label class="field">Responsável pelo registro<input name="responsavel" required value="${esc(v.responsavel)}"></label>
      <label class="field full">Observação<input name="observacao" value="${esc(v.observacao)}" placeholder="Opcional: nota fiscal, finalidade"></label>
      <label class="field full"><span><input type="checkbox" name="retiradaEstoque" value="true" ${retirada ? 'checked' : ''} ${current ? 'disabled' : ''}> Retirar do estoque</span></label>
      <div class="field full" data-stock-withdrawal ${retirada ? '' : 'hidden'}>
        <div class="form-grid" style="grid-template-columns:minmax(0, 2fr) minmax(120px, 1fr); gap:12px; align-items:end">
          <label class="field">Peça do estoque (digite código ou descrição)${UI.searchField('part', state, { id: 'spending-peca', name: 'pecaId', placeholder: 'Ex.: FLT-1001 ou filtro', required: !current })}</label>
          <label class="field">Quantidade retirada<input name="quantidadeRetirada" inputmode="decimal" value="${esc(quantidade)}" placeholder="Ex.: 2 ou 1/2" ${retirada ? 'required' : ''}></label>
        </div>
        <p class="hint">Ao selecionar a peça, descrição e valor unitário serão preenchidos pelo cadastro. O saldo será baixado ao registrar o gasto.</p>
      </div>
      <p class="hint full" data-total-hint></p>`;
  }

  function bindSpendingTotal(formEl, state) {
    const hint = formEl.querySelector('[data-total-hint]');
    const checkbox = formEl.querySelector('[name="retiradaEstoque"]');
    const stockArea = formEl.querySelector('[data-stock-withdrawal]');
    const partInput = formEl.querySelector('#spending-peca');
    const partHidden = formEl.querySelector('input[type="hidden"][name="pecaId"]');
    const descricao = formEl.querySelector('[name="descricao"]');
    const valorUnitario = formEl.querySelector('[name="valorUnitario"]');
    const fornecedor = formEl.querySelector('[name="fornecedor"]');
    const quantidadeInput = formEl.querySelector('[name="quantidade"]');
    const quantidadeRetirada = formEl.querySelector('[name="quantidadeRetirada"]');
    const quantidadeCompra = formEl.querySelector('[data-purchase-quantity]');
    const syncSearch = UI.bindSearchFields(formEl, state);
    const toggle = () => {
      const enabled = Boolean(checkbox && checkbox.checked);
      if (stockArea) stockArea.hidden = !enabled;
      if (partInput) partInput.required = enabled;
      if (quantidadeRetirada) quantidadeRetirada.required = enabled;
      if (quantidadeRetirada) quantidadeRetirada.disabled = !enabled;
      if (quantidadeInput) quantidadeInput.disabled = false;
      if (quantidadeCompra) quantidadeCompra.hidden = enabled;
      if (!enabled && partHidden) { partHidden.value = ''; if (partInput) partInput.value = ''; }
      if (descricao) descricao.readOnly = enabled;
      if (valorUnitario) valorUnitario.readOnly = enabled;
      if (fornecedor) {
        if (enabled) { fornecedor.value = 'Estoque interno'; fornecedor.readOnly = true; }
        else { if (fornecedor.value === 'Estoque interno') fornecedor.value = ''; fornecedor.readOnly = false; }
      }
      update();
    };
    const update = () => {
      const quantidade = Utils.parseQuantidade(checkbox && checkbox.checked && quantidadeRetirada ? quantidadeRetirada.value : quantidadeInput.value);
      const valor = Utils.parseMoney(valorUnitario.value);
      hint.textContent = quantidade > 0 && valor > 0
        ? `Total: ${money(Utils.round2(quantidade * valor))}`
        : 'Informe a quantidade e o valor unitário para ver o total.';
    };
    if (checkbox) checkbox.addEventListener('change', toggle);
    if (partHidden) partHidden.addEventListener('change', () => {
      const part = Warehouse.findPart(state, partHidden.value);
      if (part && checkbox && checkbox.checked) {
        descricao.value = part.descricao;
        valorUnitario.value = moneyInput(part.valorUnitario);
        update();
      }
    });
    formEl.addEventListener('input', update);
    if (quantidadeRetirada) quantidadeRetirada.addEventListener('input', update);
    toggle();
    return () => {
      syncSearch();
      if (checkbox && checkbox.checked && quantidadeRetirada && quantidadeInput) {
        quantidadeInput.value = quantidadeRetirada.value;
      }
    };
  }

  function externalSpending(main, params, ctx) {
    const today = Utils.todayIso();
    const monthStart = `${today.slice(0, 8)}01`;
    main.innerHTML = `
      ${pageHeader('Gastos externos', 'Registre compras externas ou marque “Retirar do estoque” para dar baixa em uma peça já cadastrada no almoxarifado.')}
      <section class="card">
        <h2>Registrar gasto</h2>
        <form class="form-grid" id="spending-form" novalidate>
          <div class="form-errors full" id="form-errors"></div>
          ${spendingFields(ctx.state)}
          <div class="form-actions full"><button class="btn btn-primary" type="submit">Registrar gasto</button></div>
        </form>
      </section>
      <section class="card">
        <h2>Gastos registrados</h2>
        <div class="filter-bar">
          <label class="field">De<input type="date" id="g-from" value="${monthStart}"></label>
          <label class="field">Até<input type="date" id="g-to" value="${today}"></label>
          <label class="field">Tipo<select id="g-tipo"><option value="Todos">Todos</option><option value="Peça">Peças</option><option value="Insumo">Insumos</option></select></label>
        </div>
        <div id="g-list"></div>
      </section>`;

    const formEl = main.querySelector('#spending-form');
    const syncSearch = bindSpendingTotal(formEl, ctx.state);
    formEl.addEventListener('submit', event => {
      event.preventDefault();
      syncSearch();
      const result = ExternalSpending.create(ctx.state, readForm(formEl));
      if (!result.ok) {
        UI.showErrors(main.querySelector('#form-errors'), result.errors);
        return;
      }
      ctx.save().then(ok => {
        if (!ok) return;
        ctx.toast(result.value.retiradaEstoque ? 'Gasto registrado e saldo do estoque atualizado.' : 'Gasto externo registrado.');
        ctx.refresh();
      });
    });

    const renderList = () => {
      const rows = ExternalSpending.list(ctx.state, {
        from: main.querySelector('#g-from').value,
        to: main.querySelector('#g-to').value,
        tipo: main.querySelector('#g-tipo').value,
      });
      const resumo = ExternalSpending.summary(rows);
      main.querySelector('#g-list').innerHTML = table(
        [{ label: 'Data' }, { label: 'Tipo' }, { label: 'Descrição' }, { label: 'Qtd.', align: 'right' }, { label: 'Valor unit.', align: 'right' },
          { label: 'Total', align: 'right' }, { label: 'Fornecedor' }, { label: 'Responsável' }, { label: 'Observação' }],
        rows.map(g => ({
          cells: [
            Utils.formatDate(g.data),
            g.tipo === 'Peça' ? UI.badge('Peça', 'info') : UI.badge('Insumo', 'muted'),
            esc(g.descricao),
            Utils.formatQuantity(g.quantidade),
            money(g.valorUnitario),
            money(g.valorTotal),
            esc(g.fornecedor),
            esc(g.responsavel),
            esc(g.observacao || '—'),
          ],
          footer: `<a class="link" href="#/almoxarifado/gastos/${esc(g.id)}/editar">Editar</a>`,
        })),
        'Nenhum gasto externo no período selecionado.',
      ) + `<p class="totals">Registros: <strong>${resumo.registros}</strong> · Peças: <strong>${money(resumo.porTipo['Peça'])}</strong> · Insumos: <strong>${money(resumo.porTipo.Insumo)}</strong> · Total: <strong>${money(resumo.valorTotal)}</strong></p>`;
    };
    ['#g-from', '#g-to', '#g-tipo'].forEach(sel => main.querySelector(sel).addEventListener('change', renderList));
    renderList();
  }

  function externalSpendingForm(main, params, ctx) {
    const editing = ExternalSpending.find(ctx.state, params.id);
    if (!editing) {
      main.innerHTML = `${pageHeader('Gasto não encontrado')}<p><a class="link" href="#/almoxarifado/gastos">Voltar aos gastos externos</a></p>`;
      return;
    }
    if (editing.retiradaEstoque) {
      main.innerHTML = `${pageHeader(`Gasto ${editing.id}`, 'Este gasto está vinculado a uma retirada do estoque. Para preservar o histórico e o saldo, ele não pode ser editado ou excluído.')}
        <section class="card"><p><strong>${esc(editing.descricao)}</strong></p><p>Quantidade: ${Utils.formatQuantity(editing.quantidade)} · Valor total: ${money(editing.valorTotal)}</p><p>Peça vinculada: ${esc(editing.pecaId)}</p><a class="btn btn-ghost" href="#/almoxarifado/gastos">Voltar aos gastos externos</a></section>`;
      return;
    }
    main.innerHTML = `
      ${pageHeader(`Editar gasto ${editing.id}`, 'A alteração não toca o estoque nem os custos dos veículos.')}
      <form class="card form-grid" id="spending-form" novalidate>
        <div class="form-errors full" id="form-errors"></div>
        ${spendingFields(ctx.state, editing)}
        <div class="form-actions full">
          <button class="btn btn-danger" type="button" id="spending-delete">Excluir gasto</button>
          <a class="btn btn-ghost" href="#/almoxarifado/gastos">Cancelar</a>
          <button class="btn btn-primary" type="submit">Salvar alterações</button>
        </div>
      </form>`;

    const formEl = main.querySelector('#spending-form');
    const syncSearch = bindSpendingTotal(formEl, ctx.state);
    formEl.addEventListener('submit', event => {
      event.preventDefault();
      syncSearch();
      const result = ExternalSpending.update(ctx.state, editing.id, readForm(formEl));
      if (!result.ok) {
        UI.showErrors(main.querySelector('#form-errors'), result.errors);
        return;
      }
      ctx.save().then(ok => {
        if (!ok) return;
        ctx.toast('Gasto atualizado.');
        ctx.go('#/almoxarifado/gastos');
      });
    });
    main.querySelector('#spending-delete').addEventListener('click', async event => {
      const button = event.currentTarget;
      if (!UI.confirmAction(`Excluir o gasto ${editing.id} (${editing.descricao})? Esta ação não pode ser desfeita.`)) return;
      button.disabled = true;
      const result = ExternalSpending.remove(ctx.state, editing.id);
      if (!result.ok) {
        UI.showErrors(main.querySelector('#form-errors'), result.errors || ['Não foi possível excluir o gasto.']);
        button.disabled = false;
        return;
      }
      const ok = await ctx.save();
      if (!ok) {
        button.disabled = false;
        return;
      }
      ctx.toast('Gasto excluído.');
      ctx.go('#/almoxarifado/gastos');
    });
  }

  return {
    externalSpending, externalSpendingForm,
    stock, adminPartCodes, partForm, partCodeForm, entryForm, partHistory, withdrawals, tools: toolsScreen, external, usedParts,
    withdrawalFormHtml, bindWithdrawalForm, externalFormHtml, bindExternalForm, openMaintenanceOptions, bindVehicleMaintenanceFilter, maintenanceField, withdrawalActions, openWithdrawalEditor,
  };
})();

