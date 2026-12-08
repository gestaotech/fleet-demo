/*
 * Telas de troca de óleo (dentro do módulo Manutenção).
 * A lista mostra próximos limites e situação; o formulário permite informar os intervalos
 * (sem intervalo universal) e, opcionalmente, usar óleo do almoxarifado.
 */
const OilScreens = (function () {
  const { esc, kpi, pageHeader, table, option, readForm } = UI;

  const TONE = {
    'Em dia': 'ok',
    'Próxima da troca': 'warn',
    'Vencida por quilometragem': 'danger',
    'Vencida por tempo': 'danger',
    'Vencida por ambos': 'danger',
    'Pendente de dados': 'muted',
  };

  function money(value) {
    return Utils.formatMoney(value);
  }

  function situacaoBadge(situacao) {
    return UI.badge(situacao, TONE[situacao] || 'muted');
  }

  function maintenanceOptions(state, selectedId) {
    return state.manutencoes
      .filter(m => Maintenance.isOpen(m) || m.id === selectedId)
      .map(m => {
        const vehicle = Vehicles.find(state, m.veiculoId);
        return `<option value="${esc(m.id)}" data-veiculo="${esc(m.veiculoId)}"${m.id === selectedId ? ' selected' : ''}>${esc(m.id)} – ${esc(vehicle ? vehicle.placa : m.veiculoId)} (${esc(m.status)})</option>`;
      })
      .join('');
  }

  function list(main, params, ctx) {
    main.innerHTML = `
      ${pageHeader('Trocas de óleo', 'Controle por quilometragem e por tempo. Os intervalos são informados em cada troca — não existe intervalo universal.',
        `<a class="btn btn-primary" href="#/manutencao/oleo/nova">Nova troca</a>`)}
      <section class="kpi-grid" id="oil-kpis"></section>
      <section class="card">
        <div class="filter-bar">
          <label class="field">Veículo (placa)${UI.searchInput('vehicle', ctx.state, { id: 'oil-veiculo', placeholder: 'Todos' })}</label>
          <label class="field">Situação<select id="oil-situacao"><option value="Todas">Todas</option>${Oil.SITUACOES.map(s => option(s, s)).join('')}</select></label>
        </div>
        <div id="oil-list"></div>
      </section>
      <section class="card">
        <h2>Situação por veículo (última troca)</h2>
        <div id="oil-status"></div>
      </section>`;

    const render = () => {
      const veiculoId = Search.vehicleFilter(ctx.state, main.querySelector('#oil-veiculo').value);
      const situacao = main.querySelector('#oil-situacao').value;
      const resumo = Oil.summary(ctx.state);
      main.querySelector('#oil-kpis').innerHTML = [
        kpi('Trocas registradas', resumo.total),
        kpi('Em dia', resumo.porSituacao['Em dia'] || 0),
        kpi('Próximas da troca', resumo.proximas, `Alerta com ${Oil.configuracoes(ctx.state).alertaTrocaOleoKm} km ou ${Oil.configuracoes(ctx.state).alertaTrocaOleoDias} dias de antecedência`),
        kpi('Vencidas', resumo.vencidas),
        kpi('Custo total', money(resumo.custoTotal)),
      ].join('');

      const rows = Oil.list(ctx.state, { veiculoId, situacao });
      main.querySelector('#oil-list').innerHTML = table(
        [{ label: 'Data' }, { label: 'Veículo' }, { label: 'Km da troca', align: 'right' }, { label: 'Óleo' }, { label: 'Origem' },
          { label: 'Litros', align: 'right' }, { label: 'Próxima (km)', align: 'right' }, { label: 'Próxima (data)' },
          { label: 'Situação' }, { label: 'Custo', align: 'right' }, { label: '' }],
        rows.map(r => [
          Utils.formatDate(r.data),
          esc(r.veiculoPlaca),
          Utils.formatKm(r.quilometragem),
          esc(r.especificacao),
          r.origem === 'Externo' ? UI.badge('Externo', 'muted') : UI.badge('Almoxarifado', 'info'),
          Utils.formatQuantity(r.quantidade),
          r.limiteKm === null ? '—' : Utils.formatKm(r.limiteKm),
          r.limiteData === null ? '—' : Utils.formatDate(r.limiteData),
          situacaoBadge(r.situacao),
          money(r.custoTotal),
          r.movimentacaoId ? UI.badge('Retirada do estoque', 'info') : (r.origem === 'Externo' ? `<a class="link" href="#/manutencao/oleo-externo/${esc(r.id)}/editar">Óleo externo</a>` : `<a class="link" href="#/manutencao/oleo/${esc(r.id)}/editar">Editar</a>`),
        ]),
        'Nenhuma troca de óleo para o filtro informado.',
      );

      main.querySelector('#oil-status').innerHTML = table(
        [{ label: 'Veículo' }, { label: 'Km atual', align: 'right' }, { label: 'Última troca' }, { label: 'Próxima (km)', align: 'right' },
          { label: 'Próxima (data)' }, { label: 'Km restante', align: 'right' }, { label: 'Dias restantes', align: 'right' }, { label: 'Situação' }],
        Oil.statusByVehicle(ctx.state)
          .filter(v => veiculoId === 'Todos' || v.veiculoId === veiculoId)
          .map(v => [
            esc(v.placa),
            Utils.formatKm(v.kmAtual),
            v.ultimaTroca ? `${Utils.formatDate(v.ultimaTroca.data)} · ${Utils.formatKm(v.ultimaTroca.quilometragem)}` : 'Sem troca registrada',
            v.limiteKm === null ? '—' : Utils.formatKm(v.limiteKm),
            v.limiteData === null ? '—' : Utils.formatDate(v.limiteData),
            v.kmRestante === null ? '—' : Utils.formatKm(v.kmRestante),
            v.diasRestantes === null ? '—' : `${v.diasRestantes} dia(s)`,
            situacaoBadge(v.situacao),
          ]),
        'Nenhum veículo para exibir.',
      );
    };

    main.querySelector('#oil-veiculo').addEventListener('input', render);
    main.querySelector('#oil-veiculo').addEventListener('change', render);
    main.querySelector('#oil-situacao').addEventListener('change', render);
    render();
  }

  function form(main, params, ctx) {
    const editing = params.id ? Oil.find(ctx.state, params.id) : null;
    if (params.id && !editing) {
      main.innerHTML = `${pageHeader('Troca de óleo não encontrada')}<p><a class="link" href="#/manutencao/oleo">Voltar às trocas de óleo</a></p>`;
      return;
    }
    if (editing && editing.movimentacaoId) {
      main.innerHTML = `${pageHeader('Troca registrada com óleo do estoque')}
        <section class="card">
          <p>Esta troca usou óleo do almoxarifado e está ligada à retirada <strong>${esc(editing.movimentacaoId)}</strong>.</p>
          <p class="muted">Para manter a consistência dos custos, o valor é o da retirada. Corrija a retirada de estoque em Almoxarifado → Retiradas.</p>
          <a class="btn btn-ghost" href="#/manutencao/oleo">Voltar</a>
        </section>`;
      return;
    }

    const current = editing || {
      veiculoId: '', data: Utils.todayIso(), quilometragem: '', especificacao: '', quantidade: '',
      valorUnitario: '', responsavel: '', observacao: '', intervaloKm: '', intervaloMeses: '',
      manutencaoId: '', pecaId: '',
    };
    const conf = Oil.configuracoes(ctx.state);

    main.innerHTML = `
      ${pageHeader(editing ? 'Editar troca de óleo' : 'Nova troca de óleo',
        `Alerta configurado: ${conf.alertaTrocaOleoKm} km ou ${conf.alertaTrocaOleoDias} dias de antecedência (Administrador → Parâmetros).`)}
      <form class="card form-grid" id="oil-form" novalidate>
        <div class="form-errors full" id="form-errors"></div>
        <label class="field">Veículo (placa)${UI.searchField('vehicle', ctx.state, { id: 'oil-veiculo-busca', name: 'veiculoId', required: true, apenasAtivos: true, selectedId: current.veiculoId })}
          <span class="hint" data-km-hint></span>
        </label>
        <label class="field">Data da troca<input name="data" type="date" required value="${esc(current.data)}"></label>
        <label class="field">Quilometragem da troca (km)<input name="quilometragem" type="number" min="0" step="1" inputmode="numeric" required value="${esc(current.quilometragem)}"></label>
        ${editing
          ? `<label class="field">Especificação do óleo<input name="especificacao" required value="${esc(current.especificacao)}" placeholder="Ex.: 15W40 mineral"></label>`
          : `<label class="field">Especificação do óleo${UI.searchField('part', ctx.state, { id: 'oil-peca-busca', name: 'pecaId', placeholder: 'Digite o código ou a descrição e selecione o óleo do estoque', required: true })}</label>`}
        <label class="field">Quantidade (litros)<input name="quantidade" inputmode="decimal" required value="${esc(current.quantidade)}" placeholder="Ex.: 28"></label>
        <label class="field">Valor unitário (R$/litro)<input name="valorUnitario" inputmode="decimal" value="${esc(current.valorUnitario)}" placeholder="0,00"></label>
        <label class="field">Intervalo em quilômetros<input name="intervaloKm" type="number" min="0" step="1" inputmode="numeric" value="${esc(current.intervaloKm)}" placeholder="Ex.: 10000"></label>
        <label class="field">Intervalo em meses<input name="intervaloMeses" type="number" min="0" step="1" inputmode="numeric" value="${esc(current.intervaloMeses)}" placeholder="Ex.: 6"></label>
        <label class="field">Manutenção vinculada (opcional)
          <select name="manutencaoId"><option value="">Sem vínculo</option>${maintenanceOptions(ctx.state, current.manutencaoId)}</select>
        </label>
        ${!editing ? '<p class="hint full" data-part-hint>Digite o código ou a descrição e selecione um óleo cadastrado no almoxarifado. A troca fará a baixa automática do estoque.</p>' : ''}
        ${!editing ? '<fieldset class="field full" id="oil-extra-parts"><legend>Peças extras (opcional)</legend><p class="hint">Pesquise pelo código ou descrição e selecione as peças usadas nesta troca. A quantidade será baixada do almoxarifado.</p><input type="search" id="oil-extra-search" placeholder="Pesquisar peça por código ou descrição..." autocomplete="off"><div class="oil-extra-parts-list" id="oil-extra-results"><p class="hint">Digite para pesquisar as peças disponíveis.</p></div></fieldset>' : ''}
        <label class="field">Responsável pela troca<input name="responsavel" required value="${esc(current.responsavel)}"></label>
        <label class="field full">Observação<input name="observacao" value="${esc(current.observacao)}" placeholder="Opcional"></label>
        <p class="hint full">Se o óleo vier do almoxarifado, o custo é o da retirada de estoque (não é somado duas vezes) e a quantidade deve ser um número inteiro de litros.</p>
        <div class="form-actions full">
          <a class="btn btn-ghost" href="#/manutencao/oleo">Cancelar</a>
          <button class="btn btn-primary" type="submit">${editing ? 'Salvar alterações' : 'Registrar troca'}</button>
        </div>
      </form>`;

    const formEl = main.querySelector('#oil-form');
    const veiculo = formEl.querySelector('[name="veiculoId"]');
    const manutencao = formEl.querySelector('[name="manutencaoId"]');
    const peca = formEl.querySelector('[name="pecaId"]');
    const valorUnitario = formEl.querySelector('[name="valorUnitario"]');
    const kmHint = formEl.querySelector('[data-km-hint]');
    const partHint = formEl.querySelector('[data-part-hint]');

    const updateKmHint = () => {
      const km = Vehicles.currentKm(ctx.state, veiculo.value);
      kmHint.textContent = km === null
        ? 'Sem quilometragem anterior registrada para este veículo.'
        : `Última quilometragem registrada: ${Utils.formatKm(km)}.`;
    };
    const updateMaintenanceFilter = () => {
      manutencao.querySelectorAll('option[data-veiculo]').forEach(opt => {
        opt.hidden = opt.dataset.veiculo !== veiculo.value;
      });
      if (manutencao.selectedOptions[0] && manutencao.selectedOptions[0].hidden) manutencao.value = '';
    };
    const updatePartHint = () => {
      if (!peca || !partHint) return;
      const part = Warehouse.findPart(ctx.state, peca.value);
      if (!part) {
        partHint.textContent = 'Digite o código ou a descrição e selecione um óleo cadastrado no estoque.';
        if (!editing) valorUnitario.readOnly = true;
        return;
      }
      const saldo = Warehouse.balance(ctx.state, part.id);
      partHint.textContent = `Selecionado: ${part.codigo} · ${part.descricao} · saldo disponível: ${Utils.formatQuantity(saldo)} L · preço unitário: ${money(part.valorUnitario)}.`;
      valorUnitario.value = String(part.valorUnitario).replace('.', ',');
      valorUnitario.readOnly = true;
    };

    const syncSearch = UI.bindSearchFields(formEl, ctx.state);
    const extraSearch = formEl.querySelector('#oil-extra-search');
    const extraResults = formEl.querySelector('#oil-extra-results');
    const extraSelected = new Map();
    const renderExtraParts = () => {
      if (!extraSearch || !extraResults) return;
      const query = Utils.searchKey(extraSearch.value.trim());
      if (!query) { extraResults.innerHTML = '<p class="hint">Digite para pesquisar as peças disponíveis.</p>'; return; }
      const matches = ctx.state.pecas.filter(part => part.ativa !== false && Utils.searchKey([part.codigo, part.descricao, ...(part.palavrasChave || [])].join(' ')).includes(query)).slice(0, 30);
      extraResults.innerHTML = matches.length ? matches.map(part => {
        const selected = extraSelected.has(part.id);
        const qty = selected ? extraSelected.get(part.id) : '1';
        return '<label class="check-row"><input type="checkbox" data-extra-part="' + esc(part.id) + '"' + (selected ? ' checked' : '') + '><span>' + esc(part.codigo) + ' — ' + esc(part.descricao) + ' <small>(saldo: ' + Utils.formatQuantity(Warehouse.balance(ctx.state, part.id)) + ')</small></span><input type="number" min="0.001" step="0.001" inputmode="decimal" data-extra-quantity="' + esc(part.id) + '" value="' + esc(qty) + '"' + (selected ? '' : ' disabled') + '></label>';
      }).join('') : '<p class="hint">Nenhuma peça encontrada. Tente outro código ou descrição.</p>';
    };
    if (extraSearch) extraSearch.addEventListener('input', renderExtraParts);
    if (extraResults) {
      extraResults.addEventListener('change', event => {
        const check = event.target.closest('[data-extra-part]');
        const quantity = event.target.closest('[data-extra-quantity]');
        if (check) {
          if (check.checked) extraSelected.set(check.dataset.extraPart, '1');
          else extraSelected.delete(check.dataset.extraPart);
          renderExtraParts();
        } else if (quantity) extraSelected.set(quantity.dataset.extraQuantity, quantity.value);
      });
      extraResults.addEventListener('input', event => {
        const quantity = event.target.closest('[data-extra-quantity]');
        if (quantity && extraSelected.has(quantity.dataset.extraQuantity)) extraSelected.set(quantity.dataset.extraQuantity, quantity.value);
      });
    }
    veiculo.addEventListener('change', () => { updateKmHint(); updateMaintenanceFilter(); });
    if (peca) peca.addEventListener('change', updatePartHint);
    updateKmHint();
    updateMaintenanceFilter();
    updatePartHint();

    formEl.addEventListener('submit', event => {
      event.preventDefault();
      syncSearch();
      const data = readForm(formEl);
      data.pecasExtras = Array.from(extraSelected.entries()).map(([pecaId, quantidade]) => ({ pecaId, quantidade }));
      const result = editing ? Oil.update(ctx.state, editing.id, data) : Oil.create(ctx.state, data);
      if (!result.ok) {
        UI.showErrors(main.querySelector('#form-errors'), result.errors);
        return;
      }
      ctx.save().then(ok => {
        if (!ok) return;
        ctx.toast(editing ? 'Troca de óleo atualizada.' : 'Troca de óleo registrada.');
        ctx.go('#/manutencao/oleo');
      });
    });
  }

  function externalFormHtml(state, record = null) {
    const current = record || {
      veiculoId: '', data: Utils.todayIso(), dataCompra: Utils.todayIso(), quilometragem: '', especificacao: '', quantidade: '',
      valorUnitario: '', valorTotalCompra: '', formaPagamento: '', documentoCompra: '',
      intervaloKm: '', intervaloMeses: '', manutencaoId: '',
      fornecedor: '', responsavel: '', observacao: '',
    };
    return `
      <form class="card form-grid" id="oil-external-form" novalidate>
        <div class="form-errors full" id="oil-external-errors"></div>
        <label class="field">Veículo (placa)${UI.searchField('vehicle', state, { id: 'oil-external-veiculo', name: 'veiculoId', required: true, apenasAtivos: true, selectedId: current.veiculoId })}</label>
        <div class="full"><h3>1. Dados da compra do óleo</h3><p class="hint">Registre o gasto realizado fora do almoxarifado.</p></div>
        <label class="field">Data da compra<input name="dataCompra" type="date" required value="${esc(current.dataCompra || current.data)}"></label>
        <label class="field">Fornecedor<input name="fornecedor" required value="${esc(current.fornecedor || '')}" placeholder="Nome do fornecedor"></label>
        <label class="field">Valor total pago (R$)<input name="valorTotalCompra" inputmode="decimal" required value="${esc(current.valorTotalCompra ?? (Number(current.quantidade) * Number(current.valorUnitario) || ''))}" placeholder="0,00"></label>
        <label class="field">Forma de pagamento<select name="formaPagamento"><option value="">Selecione (opcional)</option>${['Dinheiro','Pix','Cartão de débito','Cartão de crédito','Boleto','Transferência','Outro'].map(v => `<option value="${esc(v)}"${current.formaPagamento === v ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
        <label class="field">Nota fiscal / comprovante (nº)<input name="documentoCompra" value="${esc(current.documentoCompra || '')}" placeholder="Número ou referência (opcional)"></label>
        <div class="full"><h3>2. Dados da troca no veículo</h3></div>
        <label class="field">Veículo (placa)${UI.searchField('vehicle', state, { id: 'oil-external-veiculo', name: 'veiculoId', required: true, apenasAtivos: true, selectedId: current.veiculoId })}</label>
        <label class="field">Data da troca<input name="data" type="date" required value="${esc(current.data)}"></label>
        <label class="field">Quilometragem da troca (km)<input name="quilometragem" type="number" min="0" step="1" inputmode="numeric" required value="${esc(current.quilometragem)}"></label>
        <label class="field">Especificação do óleo<input name="especificacao" required value="${esc(current.especificacao)}" placeholder="Ex.: 15W40 mineral"></label>
        <label class="field">Quantidade aplicada (litros)<input name="quantidade" inputmode="decimal" required value="${esc(current.quantidade)}" placeholder="Ex.: 28"></label>
        <label class="field">Intervalo em quilômetros<input name="intervaloKm" type="number" min="0" step="1" inputmode="numeric" value="${esc(current.intervaloKm ?? '')}" placeholder="Ex.: 10000"></label>
        <label class="field">Intervalo em meses<input name="intervaloMeses" type="number" min="0" step="1" inputmode="numeric" value="${esc(current.intervaloMeses ?? '')}" placeholder="Ex.: 6"></label>
        <label class="field">Manutenção vinculada (opcional)<select name="manutencaoId"><option value="">Sem vínculo</option>${maintenanceOptions(state, current.manutencaoId || '')}</select></label>
        <label class="field">Responsável pela troca<input name="responsavel" required value="${esc(current.responsavel)}"></label>
        <label class="field full">Observação / motivo<input name="observacao" value="${esc(current.observacao || current.motivo || '')}" placeholder="Opcional"></label>
        <p class="hint full">O total pago será vinculado ao custo deste veículo e à troca registrada. Nenhuma peça será cadastrada nem haverá movimentação no almoxarifado.</p>
        <div class="form-actions full">
          <a class="btn btn-ghost" href="#/manutencao/oleo-externo">Cancelar</a>
          <button class="btn btn-primary" type="submit">${record ? 'Salvar alterações' : 'Registrar óleo externo'}</button>
        </div>
      </form>`;
  }

  function external(main, params, ctx) {
    const editing = params.id ? Oil.find(ctx.state, params.id) : null;
    if (params.id && (!editing || editing.origem !== 'Externo')) {
      main.innerHTML = `${pageHeader('Registro de óleo externo não encontrado')}<p><a class="link" href="#/manutencao/oleo-externo">Voltar para Óleo externo</a></p>`;
      return;
    }
    main.innerHTML = `
      ${pageHeader('Óleo externo', 'Registre trocas realizadas com óleo comprado fora da empresa. O lançamento não movimenta o estoque interno.')}
      <section class="card">
        <h2>${editing ? 'Editar óleo externo' : 'Registrar óleo externo'}</h2>
        <div id="oil-external-form-slot"></div>
      </section>
      <section class="card">
        <h2>Óleos externos registrados</h2>
        <div id="oil-external-list"></div>
      </section>`;
    const slot = main.querySelector('#oil-external-form-slot');
    const bindForm = record => {
      slot.innerHTML = externalFormHtml(ctx.state, record);
      const formEl = slot.querySelector('#oil-external-form');
      const syncSearch = UI.bindSearchFields(formEl, ctx.state);
      formEl.addEventListener('submit', event => {
        event.preventDefault();
        if (formEl.dataset.sending === 'true') return;
        formEl.dataset.sending = 'true';
        const button = formEl.querySelector('button[type="submit"]');
        button.disabled = true;
        syncSearch();
        const data = readForm(formEl);
        data.origemExterna = true;
        const result = record ? Oil.update(ctx.state, record.id, data) : Oil.createExternal(ctx.state, data);
        if (!result.ok) {
          UI.showErrors(formEl.querySelector('#oil-external-errors'), result.errors);
          formEl.dataset.sending = '';
          button.disabled = false;
          return;
        }
        ctx.save().then(ok => {
          if (!ok) { formEl.dataset.sending = ''; button.disabled = false; return; }
          ctx.toast(record ? 'Registro de óleo externo atualizado.' : 'Troca com óleo externo registrada.');
          ctx.go('#/manutencao/oleo-externo');
        });
      });
    };
    bindForm(editing);

    const renderList = () => {
      const podeExcluir = Boolean(ctx.user && ctx.user.permissoes.includes('admin'));
      const rows = Oil.externalList(ctx.state).map(item => [
        Utils.formatDate(item.dataCompra || item.data),
        Utils.formatDate(item.data),
        esc(item.veiculoPlaca),
        Utils.formatKm(item.quilometragem),
        esc(item.especificacao),
        Utils.formatQuantity(item.quantidade),
        money(item.valorUnitario),
        money(item.valorTotalCompra ?? item.custoTotal),
        esc(item.formaPagamento || '—'),
        esc(item.fornecedor || '—'),
        item.manutencaoId ? esc(item.manutencaoId) : '—',
        esc(item.responsavel),
        esc(item.observacao || item.motivo || '—'),
        `<div class="row-actions"><a class="link" href="#/manutencao/oleo-externo/${esc(item.id)}/editar">Editar</a>
          ${podeExcluir ? `<button type="button" class="btn btn-danger btn-small" data-delete-oil-external="${esc(item.id)}">Excluir</button>` : ''}</div>`,
      ]);
      main.querySelector('#oil-external-list').innerHTML = table(
        [{ label: 'Compra' }, { label: 'Troca' }, { label: 'Veículo' }, { label: 'Km', align: 'right' }, { label: 'Óleo' },
          { label: 'Litros', align: 'right' }, { label: 'Valor/litro', align: 'right' }, { label: 'Total pago', align: 'right' }, { label: 'Pagamento' },
          { label: 'Fornecedor' }, { label: 'Manutenção' }, { label: 'Responsável' }, { label: 'Observação' }, { label: '' }],
        rows, 'Nenhum registro de óleo externo.',
      );
    };
    main.querySelector('#oil-external-list').addEventListener('click', event => {
      const button = event.target.closest('[data-delete-oil-external]');
      if (!button) return;
      if (!ctx.user || !ctx.user.permissoes.includes('admin')) {
        ctx.toast('Somente administradores podem excluir registros de óleo externo.', 'error');
        return;
      }
      if (!UI.confirmAction('Excluir este registro de óleo externo? Esta ação não poderá ser desfeita.')) return;
      const result = Oil.deleteExternal(ctx.state, button.dataset.deleteOilExternal);
      if (!result.ok) { ctx.toast(result.errors[0], 'error'); return; }
      button.disabled = true;
      ctx.save().then(ok => { if (ok) { ctx.toast('Registro de óleo externo excluído.'); ctx.refresh(); } });
    });
    renderList();
  }

  return { list, form, external, situacaoBadge };
})();
