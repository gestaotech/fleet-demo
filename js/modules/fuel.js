/*
 * Telas do módulo Combustível: lista de abastecimentos com filtros, resumo e consumo, e formulário.
 * Regras ficam em core/fuel.js; aqui só há apresentação e ligação com a persistência.
 */
const FuelScreens = (function () {
  const { esc, kpi, pageHeader, table, option, readForm } = UI;

  const ORIGEM_CONSUMO = 'Dados insuficientes para calcular o consumo';

  function money(value) {
    return Utils.formatMoney(value);
  }

  function decimalInput(value) {
    return value === undefined || value === null || value === '' ? '' : String(value).replace('.', ',');
  }

  function consumptionBadge(media) {
    return media === null
      ? UI.badge(ORIGEM_CONSUMO, 'muted')
      : UI.badge(`${String(media).replace('.', ',')} km/l`, 'ok');
  }

  function list(main, params, ctx) {
    const today = Utils.todayIso();
    const monthStart = `${today.slice(0, 8)}01`;
    main.innerHTML = `
      ${pageHeader('Abastecimentos', 'Registros de combustível, gastos e consumo médio por veículo.',
        `<a class="btn btn-primary" href="#/combustivel/novo">Novo abastecimento</a>`)}
      <section class="kpi-grid" id="fuel-kpis"></section>
      <section class="card">
        <h2>Filtros</h2>
        <div class="filter-bar">
          <label class="field">De<input type="date" id="fuel-from" value="${monthStart}"></label>
          <label class="field">Até<input type="date" id="fuel-to" value="${today}"></label>
          <label class="field">Veículo (placa)${UI.searchInput('vehicle', ctx.state, { id: 'fuel-veiculo', placeholder: 'Todas' })}</label>
          <label class="field">Pesquisar<input type="search" id="fuel-search" placeholder="Código, posto ou responsável"></label>
          <label class="field">Tanque
            <select id="fuel-tanque"><option value="">Todos</option><option value="cheio">Cheio</option><option value="parcial">Parcial</option></select>
          </label>
          <div class="field field-action">
            <button type="button" class="btn btn-ghost" id="fuel-clear">Limpar filtros</button>
          </div>
        </div>
      </section>
      <section class="card">
        <h2>Abastecimentos registrados</h2>
        <div id="fuel-list"></div>
      </section>
      <section class="card">
        <h2>Consumo médio por veículo</h2>
        <p class="muted small">Método de tanque cheio: entre dois abastecimentos marcados como tanque cheio, a distância percorrida é dividida pelos litros abastecidos no intervalo. Sem dois tanques cheios válidos, não há média.</p>
        <div id="fuel-consumption"></div>
      </section>`;

    const filters = () => ({
      from: main.querySelector('#fuel-from').value,
      to: main.querySelector('#fuel-to').value,
      veiculoId: Search.vehicleFilter(ctx.state, main.querySelector('#fuel-veiculo').value),
      q: main.querySelector('#fuel-search').value,
      tanque: main.querySelector('#fuel-tanque').value,
    });

    const render = () => {
      const f = filters();
      const resumo = Fuel.summary(ctx.state, f);
      const rows = Fuel.list(ctx.state, f);
      main.querySelector('#fuel-kpis').innerHTML = [
        kpi('Abastecimentos', resumo.registros),
        kpi('Litros', Utils.formatQuantity(resumo.litros)),
        kpi('Gasto total', money(resumo.valor)),
        kpi('Preço médio por litro', resumo.precoMedio === null ? '—' : money(resumo.precoMedio)),
      ].join('');

      const isAdmin = Boolean(ctx.user && Array.isArray(ctx.user.permissoes) && ctx.user.permissoes.includes('admin'));
      main.querySelector('#fuel-list').innerHTML = table(
        [{ label: 'Data e hora' }, { label: 'Veículo' }, { label: 'Km', align: 'right' }, { label: 'Litros', align: 'right' },
          { label: 'Preço/litro', align: 'right' }, { label: 'Valor total', align: 'right' }, { label: 'Posto' },
          { label: 'Responsável' }, { label: 'Tanque' }, { label: 'Editar' }, ...(isAdmin ? [{ label: 'Ações' }] : [])],
        rows.map(r => [
          Utils.formatDateTime(r.dataHora),
          esc(r.veiculoPlaca),
          Utils.formatKm(r.quilometragem),
          Utils.formatQuantity(r.litros),
          money(r.precoLitro),
          money(r.valorTotal),
          esc(r.posto),
          esc(r.responsavel),
          r.tanqueCheio ? UI.badge('Cheio', 'ok') : UI.badge('Parcial', 'muted'),
          `<a class="link" href="#/combustivel/${esc(r.id)}/editar">Editar</a>`,
          ...(isAdmin ? [`<button type="button" class="btn btn-small btn-danger" data-delete-fuel="${esc(r.id)}">Excluir</button>`] : []),
        ]),
        'Nenhum abastecimento no período selecionado.',
      );

      const veiculos = f.veiculoId === 'Todos' ? ctx.state.veiculos : ctx.state.veiculos.filter(v => v.id === f.veiculoId);
      main.querySelector('#fuel-consumption').innerHTML = table(
        [{ label: 'Veículo' }, { label: 'Km atual', align: 'right' }, { label: 'Abastecimentos', align: 'right' },
          { label: 'Litros', align: 'right' }, { label: 'Gasto', align: 'right' }, { label: 'Consumo médio' }],
        veiculos.map(v => {
          const consumo = Fuel.consumption(ctx.state, v.id);
          const total = Fuel.summary(ctx.state, { veiculoId: v.id, from: f.from, to: f.to });
          return [
            `${esc(v.placa)} – ${esc(v.marca)}`,
            Utils.formatKm(Vehicles.currentKm(ctx.state, v.id)),
            String(total.registros),
            Utils.formatQuantity(total.litros),
            money(total.valor),
            consumptionBadge(consumo.media),
          ];
        }),
        'Nenhum veículo para exibir.',
      );
    };

    main.querySelector('#fuel-from').addEventListener('change', render);
    main.querySelector('#fuel-to').addEventListener('change', render);
    main.querySelector('#fuel-veiculo').addEventListener('input', render);
    main.querySelector('#fuel-veiculo').addEventListener('change', render);
    main.querySelector('#fuel-search').addEventListener('input', render);
    main.querySelector('#fuel-tanque').addEventListener('change', render);
    main.querySelector('#fuel-list').addEventListener('click', async event => {
      const button = event.target.closest('[data-delete-fuel]');
      if (!button) return;
      if (!ctx.user || !Array.isArray(ctx.user.permissoes) || !ctx.user.permissoes.includes('admin')) {
        ctx.toast('Somente administradores podem excluir abastecimentos.', 'error');
        return;
      }
      const id = button.dataset.deleteFuel;
      const registro = Fuel.find(ctx.state, id);
      if (!registro) return;
      if (!UI.confirmAction(`Excluir o abastecimento de ${Utils.formatQuantity(registro.litros)} litros do veículo ${registro.veiculoId} em ${Utils.formatDateTime(registro.dataHora)}? Esta ação não pode ser desfeita.`)) return;
      button.disabled = true;
      const result = Fuel.remove(ctx.state, id);
      if (!result.ok) {
        ctx.toast(result.errors.join(' '), 'error');
        button.disabled = false;
        return;
      }
      const ok = await ctx.save();
      if (!ok) {
        ctx.refresh();
        return;
      }
      ctx.toast('Abastecimento excluído.');
      ctx.refresh();
    });
    main.querySelector('#fuel-clear').addEventListener('click', () => {
      main.querySelector('#fuel-from').value = monthStart;
      main.querySelector('#fuel-to').value = today;
      main.querySelector('#fuel-veiculo').value = '';
      main.querySelector('#fuel-search').value = '';
      main.querySelector('#fuel-tanque').value = '';
      render();
    });
    render();
  }

  function form(main, params, ctx) {
    const editing = params.id ? Fuel.find(ctx.state, params.id) : null;
    if (params.id && !editing) {
      main.innerHTML = `${pageHeader('Abastecimento não encontrado')}<p><a class="link" href="#/combustivel">Voltar aos abastecimentos</a></p>`;
      return;
    }
    const current = editing || {
      veiculoId: '', dataHora: Utils.nowIso(), quilometragem: '', litros: '',
      valorTotal: '', precoLitro: '', posto: '', responsavel: '', observacao: '', tanqueCheio: true,
    };
    const kmAtual = current.veiculoId ? Vehicles.currentKm(ctx.state, current.veiculoId) : null;

    main.innerHTML = `
      ${pageHeader(editing ? 'Editar abastecimento' : 'Novo abastecimento',
        'Informe o valor total pago ou o preço por litro. Se informar os dois, o sistema confere a consistência.')}
      <form class="card form-grid" id="fuel-form" novalidate>
        <div class="form-errors full" id="form-errors"></div>
        <label class="field">Veículo (placa)${UI.searchField('vehicle', ctx.state, { id: 'fuel-veiculo-busca', name: 'veiculoId', required: true, apenasAtivos: true, selectedId: current.veiculoId })}</label>
        <label class="field">Data e hora<input name="dataHora" type="datetime-local" required value="${esc(current.dataHora)}"></label>
        <label class="field">Quilometragem (km)
          <input name="quilometragem" type="number" min="0" step="1" inputmode="numeric" required value="${esc(current.quilometragem)}">
          <span class="hint" data-km-hint></span>
        </label>
        <label class="field">Litros abastecidos<input name="litros" inputmode="decimal" required value="${esc(decimalInput(current.litros))}" placeholder="Ex.: 180,5"></label>
        <label class="field">Valor total pago (R$)<input name="valorTotal" inputmode="decimal" value="${esc(current.valorTotal === '' ? '' : String(current.valorTotal).replace('.', ','))}" placeholder="0,00"></label>
        <label class="field">Preço por litro (R$)<input name="precoLitro" inputmode="decimal" value="${esc(current.precoLitro === '' ? '' : String(current.precoLitro).replace('.', ','))}" placeholder="0,000"></label>
        <label class="field">Posto ou fornecedor<input name="posto" required value="${esc(current.posto)}"></label>
        <label class="field">Responsável pelo registro<input name="responsavel" required value="${esc(current.responsavel)}"></label>
        <label class="field full">Observação<input name="observacao" value="${esc(current.observacao)}" placeholder="Opcional"></label>
        <label class="field checkbox full"><input type="checkbox" name="tanqueCheio" ${current.tanqueCheio ? 'checked' : ''}> Tanque cheio (necessário para o cálculo do consumo)</label>
        <p class="hint full" data-price-hint></p>
        <div class="form-actions full">
          <a class="btn btn-ghost" href="#/combustivel">Cancelar</a>
          <button class="btn btn-primary" type="submit">${editing ? 'Salvar correção' : 'Registrar abastecimento'}</button>
        </div>
      </form>`;

    const formEl = main.querySelector('#fuel-form');
    const kmHint = formEl.querySelector('[data-km-hint]');
    const priceHint = formEl.querySelector('[data-price-hint]');
    const litros = formEl.querySelector('[name="litros"]');
    const valorTotal = formEl.querySelector('[name="valorTotal"]');
    const precoLitro = formEl.querySelector('[name="precoLitro"]');
    const veiculo = formEl.querySelector('[name="veiculoId"]');

    const updateKmHint = () => {
      const km = Vehicles.currentKm(ctx.state, veiculo.value);
      kmHint.textContent = km === null
        ? 'Sem quilometragem anterior registrada para este veículo.'
        : `Última quilometragem registrada: ${Utils.formatKm(km)}.`;
    };
    const updatePriceHint = () => {
      const l = Utils.parseDecimal(litros.value);
      const v = Utils.parseMoney(valorTotal.value);
      const p = Utils.parseDecimal(precoLitro.value);
      if (l > 0 && v > 0 && p > 0) {
        const esperado = l * p;
        priceHint.textContent = Math.abs(esperado - v) <= Fuel.TOLERANCIA_VALOR
          ? `Valores coerentes: ${Utils.formatQuantity(l)} L × ${money(p)} = ${money(esperado)}.`
          : `Atenção: ${Utils.formatQuantity(l)} L × ${money(p)} = ${money(esperado)}, diferente do valor total informado (${money(v)}).`;
        return;
      }
      if (l > 0 && v > 0) priceHint.textContent = `Preço por litro calculado: ${money(v / l)}.`;
      else if (l > 0 && p > 0) priceHint.textContent = `Valor total calculado: ${money(l * p)}.`;
      else priceHint.textContent = 'Informe os litros e pelo menos um dos valores (total ou preço por litro).';
    };
    veiculo.addEventListener('change', updateKmHint);
    litros.addEventListener('input', updatePriceHint);
    valorTotal.addEventListener('input', updatePriceHint);
    precoLitro.addEventListener('input', updatePriceHint);
    const syncSearch = UI.bindSearchFields(formEl, ctx.state);
    updateKmHint();
    updatePriceHint();

    formEl.addEventListener('submit', event => {
      event.preventDefault();
      syncSearch();
      const data = readForm(formEl);
      const result = editing ? Fuel.update(ctx.state, editing.id, data) : Fuel.create(ctx.state, data);
      if (!result.ok) {
        UI.showErrors(main.querySelector('#form-errors'), result.errors);
        return;
      }
      ctx.save().then(ok => {
        if (!ok) return;
        ctx.toast(editing ? 'Abastecimento corrigido.' : 'Abastecimento registrado.');
        ctx.go('#/combustivel');
      });
    });
  }

  function stockEntry(main, params, ctx) {
    const today = Utils.todayIso();
    const isAdmin = Boolean(ctx.user && Array.isArray(ctx.user.permissoes) && ctx.user.permissoes.includes('admin'));
    main.innerHTML = `
      ${pageHeader('Entrada de combustível no estoque', 'Registra combustível adquirido para o estoque da empresa.')}
      <form class="card form-grid" id="fuel-entry-form" novalidate>
        <div class="form-errors full" id="form-errors"></div>
        <label class="field">Data<input name="data" type="date" required value="${esc(today)}"></label>
        <label class="field">Quantidade (litros)<input name="quantidade" inputmode="decimal" required placeholder="Ex.: 500,0"></label>
        <label class="field">Valor por litro (R$)<input name="valorUnitario" inputmode="decimal" placeholder="Ex.: 5,89"></label>
        <label class="field">Valor total (R$)<input name="valorTotal" inputmode="decimal" placeholder="0,00"></label>
        <label class="field">Fornecedor<input name="fornecedor" required placeholder="Ex.: Posto Rodovia"></label>
        <p class="hint full">Informe o preço por litro, o valor total ou ambos. Se informar apenas um, o outro será calculado automaticamente.</p>
        <label class="field">Responsável<input name="responsavel" required></label>
        <label class="field full">Observação<input name="observacao" placeholder="Opcional"></label>
        <div class="form-actions full">
          <a class="btn btn-ghost" href="#/combustivel">Cancelar</a>
          <button class="btn btn-primary" type="submit">Registrar entrada</button>
        </div>
      </form>
      <section class="card">
        <h2>Entradas registradas</h2>
        <div id="fuel-entry-list"></div>
      </section>`;

    const renderList = () => {
      const entradas = (ctx.state.entradasCombustivel || []).slice().sort((a, b) => b.data.localeCompare(a.data));
      const rows = entradas.map(e => [
        Utils.formatDate(e.data),
        Utils.formatQuantity(e.quantidade),
        money(Number.isFinite(e.valorUnitario) ? e.valorUnitario : (e.valorTotal / e.quantidade)),
        money(e.valorTotal),
        esc(e.fornecedor),
        esc(e.responsavel),
        esc(e.observacao || '—'),
        ...(isAdmin ? [`<button type="button" class="btn btn-small btn-danger" data-delete-fuel-entry="${esc(e.id)}">Excluir</button>`] : []),
      ]);
      main.querySelector('#fuel-entry-list').innerHTML = table(
        [{ label: 'Data' }, { label: 'Litros', align: 'right' }, { label: 'Preço/litro', align: 'right' },
          { label: 'Valor total', align: 'right' }, { label: 'Fornecedor' }, { label: 'Responsável' }, { label: 'Observação' },
          ...(isAdmin ? [{ label: 'Ações' }] : [])],
        rows,
        'Nenhuma entrada de combustível registrada.',
      );
    };

    main.querySelector('#fuel-entry-form').addEventListener('submit', event => {
      event.preventDefault();
      const data = readForm(event.currentTarget);
      const quantidade = Utils.parseDecimal(data.quantidade);
      const valorTotalInformado = data.valorTotal === '' ? null : Utils.parseMoney(data.valorTotal);
      const valorUnitarioInformado = data.valorUnitario === '' ? null : Utils.parseDecimal(data.valorUnitario);
      const errors = [];
      if (!Utils.isValidDate(data.data)) errors.push('Informe a data da entrada.');
      if (!(quantidade > 0)) errors.push('Informe a quantidade de litros maior que zero.');
      if (valorTotalInformado === null && valorUnitarioInformado === null) errors.push('Informe o valor por litro ou o valor total.');
      if (valorTotalInformado !== null && (!Number.isFinite(valorTotalInformado) || valorTotalInformado <= 0)) errors.push('Informe um valor total maior que zero.');
      if (valorUnitarioInformado !== null && (!Number.isFinite(valorUnitarioInformado) || valorUnitarioInformado <= 0)) errors.push('Informe um valor por litro maior que zero.');
      if (!Utils.normalizeText(data.fornecedor)) errors.push('Informe o fornecedor.');
      if (!Utils.normalizeText(data.responsavel)) errors.push('Informe o responsável.');
      if (quantidade > 0 && valorTotalInformado > 0 && valorUnitarioInformado > 0 &&
          Math.abs(quantidade * valorUnitarioInformado - valorTotalInformado) > 0.10) {
        errors.push('O valor total não corresponde à quantidade multiplicada pelo preço por litro.');
      }
      if (errors.length) {
        UI.showErrors(main.querySelector('#form-errors'), errors);
        return;
      }
      const valorUnitario = valorUnitarioInformado !== null
        ? Utils.round3(valorUnitarioInformado)
        : Utils.round3(valorTotalInformado / quantidade);
      const valorTotal = valorTotalInformado !== null
        ? Utils.round2(valorTotalInformado)
        : Utils.round2(quantidade * valorUnitario);
      const entrada = {
        id: Utils.nextId('ENT', ctx.state.entradasCombustivel || [], 4),
        data: data.data,
        quantidade,
        valorUnitario,
        valorTotal,
        fornecedor: Utils.normalizeText(data.fornecedor),
        responsavel: Utils.normalizeText(data.responsavel),
        observacao: Utils.normalizeText(data.observacao),
      };
      if (!ctx.state.entradasCombustivel) ctx.state.entradasCombustivel = [];
      ctx.state.entradasCombustivel.push(entrada);
      ctx.save().then(ok => {
        if (!ok) return;
        ctx.toast('Entrada de combustível registrada.');
        ctx.refresh();
      });
    });

    main.querySelector('#fuel-entry-list').addEventListener('click', event => {
      const button = event.target.closest('[data-delete-fuel-entry]');
      if (!button) return;
      if (!isAdmin) {
        ctx.toast('Somente administradores podem excluir entradas de combustível.', 'error');
        return;
      }
      const id = button.dataset.deleteFuelEntry;
      const entrada = (ctx.state.entradasCombustivel || []).find(item => item.id === id);
      if (!entrada) return;
      if (!UI.confirmAction(`Deseja excluir a entrada de ${Utils.formatQuantity(entrada.quantidade)} litros registrada em ${Utils.formatDate(entrada.data)}?`)) return;
      ctx.state.entradasCombustivel = ctx.state.entradasCombustivel.filter(item => item.id !== id);
      button.disabled = true;
      ctx.save().then(ok => {
        if (!ok) {
          ctx.refresh();
          return;
        }
        ctx.toast('Entrada de combustível excluída.');
        ctx.refresh();
      });
    });

    renderList();
  }

  function fuelFromStock(main, params, ctx) {
    const today = Utils.todayIso();
    const monthStart = `${today.slice(0, 8)}01`;
    // Saldo atual do estoque de combustível
    const saldoLitros = (ctx.state.entradasCombustivel || []).reduce((a, e) => a + e.quantidade, 0)
      - (ctx.state.abastecimentos || []).reduce((a, a_) => a + a_.litros, 0);

    main.innerHTML = `
      ${pageHeader('Abastecimento do estoque', 'Abastece veículos utilizando o combustível do estoque da empresa.')}
      <section class="kpi-grid" id="fuel-stock-kpi">
        ${kpi('Saldo em estoque', Utils.formatQuantity(saldoLitros) + ' L', 'Combustível disponível')}
      </section>
      <form class="card form-grid" id="fuel-stock-form" novalidate>
        <div class="form-errors full" id="form-errors"></div>
        <label class="field">Veículo (placa)${UI.searchField('vehicle', ctx.state, { id: 'fuel-stock-veiculo', name: 'veiculoId', required: true, apenasAtivos: true })}</label>
        <label class="field">Data e hora<input name="dataHora" type="datetime-local" required value="${esc(Utils.nowIso())}"></label>
        <label class="field">Quilometragem (km)
          <input name="quilometragem" type="number" min="0" step="1" inputmode="numeric" required placeholder="0">
        </label>
        <label class="field">Litros abastecidos<input name="litros" inputmode="decimal" required placeholder="Ex.: 180,5"></label>
        <label class="field">Posto ou fornecedor<input name="posto" required value="Estoque da empresa"></label>
        <label class="field">Responsável pelo registro<input name="responsavel" required></label>
        <label class="field full">Observação<input name="observacao" placeholder="Opcional"></label>
        <label class="field checkbox full"><input type="checkbox" name="tanqueCheio" checked> Tanque cheio (necessário para o cálculo do consumo)</label>
        <div class="form-actions full">
          <a class="btn btn-ghost" href="#/combustivel">Cancelar</a>
          <button class="btn btn-primary" type="submit">Registrar abastecimento</button>
        </div>
      </form>
      <section class="card">
        <h2>Abastecimentos do estoque</h2>
        <div class="filter-bar">
          <label class="field">De<input type="date" id="fuel-stock-from" value="${monthStart}"></label>
          <label class="field">Até<input type="date" id="fuel-stock-to" value="${today}"></label>
          <label class="field">Veículo (placa)${UI.searchInput('vehicle', ctx.state, { id: 'fuel-stock-filter-veiculo', placeholder: 'Todos' })}</label>
          <label class="field">Pesquisar<input type="search" id="fuel-stock-search" placeholder="Código ou responsável"></label>
          <label class="field">Tanque<select id="fuel-stock-tanque"><option value="">Todos</option><option value="cheio">Cheio</option><option value="parcial">Parcial</option></select></label>
          <div class="field field-action"><button type="button" class="btn btn-ghost" id="fuel-stock-clear">Limpar filtros</button></div>
        </div>
        <div id="fuel-stock-list"></div>
      </section>`;

    const formEl = main.querySelector('#fuel-stock-form');
    const isAdmin = Boolean(ctx.user && Array.isArray(ctx.user.permissoes) && ctx.user.permissoes.includes('admin'));
    const renderList = () => {
      const from = main.querySelector('#fuel-stock-from').value;
      const to = main.querySelector('#fuel-stock-to').value;
      const vehicleId = Search.vehicleFilter(ctx.state, main.querySelector('#fuel-stock-filter-veiculo').value);
      const q = Utils.normalizeText(main.querySelector('#fuel-stock-search').value).toLocaleLowerCase('pt-BR');
      const tanque = main.querySelector('#fuel-stock-tanque').value;
      const rows = (ctx.state.abastecimentos || []).filter(r => {
        const data = String(r.dataHora || '').slice(0, 10);
        if (from && data < from) return false;
        if (to && data > to) return false;
        if (vehicleId && vehicleId !== 'Todos' && r.veiculoId !== vehicleId) return false;
        if (tanque === 'cheio' && r.tanqueCheio !== true) return false;
        if (tanque === 'parcial' && r.tanqueCheio === true) return false;
        const v = Vehicles.find(ctx.state, r.veiculoId);
        const placa = v ? v.placa : r.veiculoId;
        if (q && ![r.id, r.responsavel, placa].some(value => String(value || '').toLocaleLowerCase('pt-BR').includes(q))) return false;
        return true;
      }).slice().sort((a, b) => b.dataHora.localeCompare(a.dataHora));
      main.querySelector('#fuel-stock-list').innerHTML = table(
        [{ label: 'Data e hora' }, { label: 'Veículo' }, { label: 'Km', align: 'right' }, { label: 'Litros', align: 'right' },
          { label: 'Valor total', align: 'right' }, { label: 'Responsável' }, { label: 'Tanque' }, ...(isAdmin ? [{ label: 'Ações' }] : [])],
        rows.map(r => {
          const v = Vehicles.find(ctx.state, r.veiculoId);
          return [
            Utils.formatDateTime(r.dataHora),
            esc(v ? v.placa : r.veiculoId),
            Utils.formatKm(r.quilometragem),
            Utils.formatQuantity(r.litros),
            money(r.valorTotal),
            esc(r.responsavel),
            r.tanqueCheio ? UI.badge('Cheio', 'ok') : UI.badge('Parcial', 'muted'),
            ...(isAdmin ? [`<button type="button" class="btn btn-small btn-danger" data-delete-fuel-stock="${esc(r.id)}">Excluir</button>`] : []),
          ];
        }),
        'Nenhum abastecimento do estoque corresponde aos filtros.',
      );
    };

    const syncSearch = UI.bindSearchFields(formEl, ctx.state);
    formEl.addEventListener('submit', event => {
      event.preventDefault();
      syncSearch();
      const data = readForm(formEl);
      const litros = Utils.parseDecimal(data.litros);
      const errors = [];
      const veiculo = Vehicles.find(ctx.state, data.veiculoId);
      if (!veiculo) errors.push('Selecione o veículo.');
      else if (!Vehicles.isActive(veiculo)) errors.push('Veículo inativo não pode receber abastecimentos.');
      if (!Utils.isValidDateTime(data.dataHora)) errors.push('Informe a data e a hora do abastecimento.');
      const quilometragem = Utils.parseInteger(data.quilometragem);
      if (!Number.isInteger(quilometragem) || quilometragem < 0) errors.push('Informe a quilometragem como número inteiro.');
      if (!(litros > 0)) errors.push('Informe a quantidade de litros maior que zero.');
      if (litros > saldoLitros) errors.push(`Saldo insuficiente: disponível ${Utils.formatQuantity(saldoLitros)} L, solicitado ${Utils.formatQuantity(litros)} L.`);
      if (!Utils.normalizeText(data.responsavel)) errors.push('Informe o responsável.');
      if (errors.length) {
        UI.showErrors(main.querySelector('#form-errors'), errors);
        return;
      }
      // Calcula valor unitário a partir do último preço de entrada (ou 0 se não houver)
      const entradas = (ctx.state.entradasCombustivel || []).slice().sort((a, b) => b.data.localeCompare(a.data));
      const ultimoPreco = entradas.length ? entradas[0].valorUnitario : 0;
      const valorTotal = Utils.round2(litros * ultimoPreco);
      const abastecimento = {
        id: Utils.nextId('ABS', ctx.state.abastecimentos, 4),
        veiculoId: data.veiculoId,
        dataHora: data.dataHora,
        quilometragem,
        litros,
        valorTotal,
        precoLitro: ultimoPreco,
        posto: Utils.normalizeText(data.posto) || 'Estoque da empresa',
        responsavel: Utils.normalizeText(data.responsavel),
        observacao: Utils.normalizeText(data.observacao),
        tanqueCheio: Boolean(data.tanqueCheio),
      };
      ctx.state.abastecimentos.push(abastecimento);
      ctx.save().then(ok => {
        if (!ok) return;
        ctx.toast('Abastecimento do estoque registrado.');
        ctx.refresh();
      });
    });

    ['#fuel-stock-from', '#fuel-stock-to', '#fuel-stock-tanque'].forEach(selector => {
      main.querySelector(selector).addEventListener('change', renderList);
    });
    main.querySelector('#fuel-stock-filter-veiculo').addEventListener('input', renderList);
    main.querySelector('#fuel-stock-filter-veiculo').addEventListener('change', renderList);
    main.querySelector('#fuel-stock-search').addEventListener('input', renderList);
    main.querySelector('#fuel-stock-clear').addEventListener('click', () => {
      main.querySelector('#fuel-stock-from').value = monthStart;
      main.querySelector('#fuel-stock-to').value = today;
      main.querySelector('#fuel-stock-filter-veiculo').value = '';
      main.querySelector('#fuel-stock-search').value = '';
      main.querySelector('#fuel-stock-tanque').value = '';
      renderList();
    });
    main.querySelector('#fuel-stock-list').addEventListener('click', async event => {
      const button = event.target.closest('[data-delete-fuel-stock]');
      if (!button) return;
      if (!isAdmin) {
        ctx.toast('Somente administradores podem excluir abastecimentos do estoque.', 'error');
        return;
      }
      const id = button.dataset.deleteFuelStock;
      const registro = Fuel.find(ctx.state, id);
      if (!registro || !String(registro.posto || '').toLocaleLowerCase('pt-BR').includes('estoque')) return;
      if (!UI.confirmAction(`Excluir o abastecimento de ${Utils.formatQuantity(registro.litros)} litros deste veículo? O saldo do estoque será recomposto.`)) return;
      button.disabled = true;
      const result = Fuel.remove(ctx.state, id);
      if (!result.ok) {
        ctx.toast(result.errors.join(' '), 'error');
        button.disabled = false;
        return;
      }
      const ok = await ctx.save();
      if (!ok) {
        ctx.refresh();
        return;
      }
      ctx.toast('Abastecimento do estoque excluído; saldo recalculado.');
      ctx.refresh();
    });

    renderList();
  }

  return { list, form, stockEntry, fuelFromStock };
})();
