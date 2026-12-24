/* Telas do módulo Veículos: lista, cadastro/edição e histórico integrado de cada veículo. */
const VehicleScreens = (function () {
  const { esc, kpi, pageHeader, table, option, monthSelect, readForm, situacaoBadge, operacionalBadge, manutencaoBadge } = UI;

  /* Estado do filtro mensal entre navegações (lista -> detalhes -> voltar). */
  let mesSelecionado = '';

  function periodFrom(anoMes) {
    return Period.resolve(anoMes);
  }

  function monthFieldHtml(state, selected) {
    return `<label class="field">Mês e ano
      ${monthSelect('mes', Period.monthOptions(state, selected), 'data-month-filter')}
    </label>`;
  }

  function list(main, params, ctx) {
    const meses = Period.availableMonths(ctx.state);
    main.innerHTML = `
      ${pageHeader('Veículos', 'Cadastro da frota. Situação cadastral e situação operacional são mostradas separadamente.',
        '<a class="btn btn-primary" href="#/veiculos/novo">Novo veículo</a>')}
      <section class="card">
        <div class="filter-bar">
          <label class="field">Pesquisar por placa, marca ou identificação<input type="search" id="v-term" placeholder="Ex.: DEM1A01 ou Volvo"></label>
          <label class="field">Situação cadastral
            <select id="v-situacao"><option value="Todos">Todas</option><option value="Ativo">Ativos</option><option value="Inativo">Inativos</option></select>
          </label>
          <label class="field">Situação operacional
            <select id="v-operacional"><option value="Todos">Todas</option><option value="Disponível">Disponíveis</option><option value="Em manutenção">Em manutenção</option></select>
          </label>
          ${monthFieldHtml(ctx.state, mesSelecionado)}
          <div class="field-action"><button type="button" class="btn btn-ghost" id="v-limpar">Limpar filtro de mês</button></div>
        </div>
        <p class="muted small" id="v-periodo-info"></p>
        <div id="v-kpis"></div>
        <div id="v-table"></div>
      </section>`;

    const mesSelect = main.querySelector('#mes');
    /* Um mês salvo que não existe mais nos dados é descartado (evita filtro silenciosamente vazio). */
    if (mesSelecionado && !meses.includes(mesSelecionado)) mesSelecionado = '';
    if (mesSelecionado) mesSelect.value = mesSelecionado;

    const render = () => {
      const period = periodFrom(mesSelect.value);
      const filtered = Vehicles.filter(ctx.state, {
        termo: main.querySelector('#v-term').value,
        situacao: main.querySelector('#v-situacao').value,
        operacional: main.querySelector('#v-operacional').value,
      });
      const resumos = Reports.vehicleSummaries(ctx.state, period, filtered);

      main.querySelector('#v-periodo-info').textContent = period.anoMes
        ? `Período selecionado: ${Period.monthLabel(period.anoMes)}. Os totais consideram apenas as movimentações do mês.`
        : 'Sem filtro de mês: os totais consideram todas as movimentações registradas.';

      const totalManutencao = Utils.sum(resumos, r => r.custos.total);
      const totalCombustivel = Utils.sum(resumos, r => r.custos.combustivel.total);
      const totalLitros = Math.round(resumos.reduce((acc, r) => acc + r.custos.combustivel.litros, 0) * 1000) / 1000;
      const semRegistros = resumos.filter(r => !r.temRegistros).length;
      main.querySelector('#v-kpis').innerHTML = `<section class="kpi-grid">
        ${kpi('Veículos na lista', String(resumos.length))}
        ${kpi('Manutenção no período', Utils.formatMoney(totalManutencao))}
        ${kpi('Combustível no período', Utils.formatMoney(totalCombustivel), `${Utils.formatQuantity(totalLitros)} litros`)}
        ${kpi('Total no período', Utils.formatMoney(Utils.round2(totalManutencao + totalCombustivel)))}
        ${kpi('Sem movimentação no período', String(semRegistros))}
      </section>`;

      main.querySelector('#v-table').innerHTML = table(
        [{ label: 'Placa' }, { label: 'Marca / modelo' }, { label: 'Identificação' }, { label: 'Cadastro' },
          { label: 'Operacional' }, { label: 'Movimentações' }, { label: 'Custo no período', align: 'right' }, { label: '' }],
        resumos.map(r => {
          const v = r.veiculo;
          const mov = r.temRegistros
            ? `${r.eventos.length} registro(s) · ${r.contagens.manutencoes} manut., ${r.contagens.trocasOleo} óleo, ${r.contagens.abastecimentos} abastec.`
            : '<span class="badge badge-muted">Sem registros no período</span>';
          return [
            `<strong>${esc(v.placa)}</strong>`,
            esc(v.marca),
            esc(v.identificacao),
            situacaoBadge(v.situacao),
            operacionalBadge(Vehicles.operationalStatus(ctx.state, v.id)),
            mov,
            Utils.formatMoney(r.totalGeral),
            `<div class="row-actions"><a class="link" href="#/veiculos/${esc(v.id)}">Detalhes</a><a class="link" href="#/veiculos/${esc(v.id)}/editar">Editar</a></div>`,
          ];
        }),
        'Nenhum veículo corresponde ao filtro.',
      );
    };

    ['#v-term', '#v-situacao', '#v-operacional'].forEach(sel => {
      main.querySelector(sel).addEventListener(sel === '#v-term' ? 'input' : 'change', render);
    });
    mesSelect.addEventListener('change', () => { mesSelecionado = mesSelect.value; render(); });
    main.querySelector('#v-limpar').addEventListener('click', () => {
      mesSelecionado = '';
      mesSelect.value = '';
      render();
      ctx.toast('Filtro de mês removido.');
    });
    render();
  }

  const CRLV_LIMITE_BYTES = 3 * 1024 * 1024;

  function tamanhoEmMb(bytes) {
    return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
  }

  function dataHoraLocal(iso) {
    return new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  }

  function crlvResumo(documento) {
    return documento
      ? `${documento.nomeArquivo} · ${tamanhoEmMb(documento.tamanhoBytes)} · enviado em ${dataHoraLocal(documento.enviadoEm)}`
      : 'Nenhum CRLV anexado.';
  }

  function carregarCrlv(veiculoId) {
    return Api.get(`/veiculos/crlv/${encodeURIComponent(veiculoId)}`);
  }

  function lerComoBase64(arquivo) {
    return new Promise((resolve, reject) => {
      const leitor = new FileReader();
      leitor.onload = () => resolve(String(leitor.result).split(',')[1] || '');
      leitor.onerror = () => reject(leitor.error);
      leitor.readAsDataURL(arquivo);
    });
  }

  async function enviarCrlv(veiculoId, arquivo) {
    const conteudoBase64 = await lerComoBase64(arquivo);
    return Api.put(`/veiculos/crlv/${encodeURIComponent(veiculoId)}`, { nomeArquivo: arquivo.name, conteudoBase64 });
  }

  function form(main, params, ctx) {
    const editing = params.id ? Vehicles.find(ctx.state, params.id) : null;
    if (params.id && !editing) {
      main.innerHTML = `${pageHeader('Veículo não encontrado')}<p><a class="link" href="#/veiculos">Voltar à lista</a></p>`;
      return;
    }
    const current = editing || { marca: '', identificacao: '', placa: '', dataEntrada: Utils.todayIso(), situacao: 'Ativo' };
    main.innerHTML = `
      ${pageHeader(editing ? `Editar veículo ${editing.placa}` : 'Novo veículo', 'Veículos inativos não recebem novas retiradas nem manutenções.')}
      <form class="card form-grid" id="vehicle-form" novalidate>
        <div class="form-errors full" id="form-errors"></div>
        <label class="field">Marca e modelo<input name="marca" required value="${esc(current.marca)}"></label>
        <label class="field">Número ou identificação interna<input name="identificacao" required value="${esc(current.identificacao)}"></label>
        <label class="field">Placa<input name="placa" required value="${esc(current.placa)}" placeholder="ABC1D23"></label>
        <label class="field">Data de entrada na frota<input name="dataEntrada" type="date" required value="${esc(current.dataEntrada)}"></label>
        <label class="field">Situação cadastral
          <select name="situacao">${Vehicles.SITUACOES.map(s => option(s, s, s === current.situacao)).join('')}</select>
        </label>
        <label class="field">Quilometragem atual (km, opcional)
          <input name="quilometragemCadastro" type="number" min="0" step="1" inputmode="numeric" value="${esc(current.quilometragemCadastro ?? '')}" placeholder="Ex.: 125000">
          <span class="hint">Usada enquanto não houver abastecimento, troca de óleo ou manutenção com quilometragem.</span>
        </label>
        <label class="field">CRLV (PDF, até 3 MB)
          <input id="vehicle-crlv" type="file" accept="application/pdf,.pdf">
          <span class="hint" data-crlv-status>${editing ? 'Carregando…' : 'Opcional. Se anexado, fica disponível nos detalhes do veículo.'}</span>
        </label>
        <div class="form-actions full">
          ${editing ? '<button class="btn btn-danger" type="button" id="vehicle-delete">Excluir veículo</button>' : ''}
          <a class="btn btn-ghost" href="${editing ? `#/veiculos/${esc(editing.id)}` : '#/veiculos'}">Cancelar</a>
          <button class="btn btn-primary" type="submit">${editing ? 'Salvar alterações' : 'Cadastrar veículo'}</button>
        </div>
      </form>`;

    const formEl = main.querySelector('#vehicle-form');
    if (editing) {
      const status = formEl.querySelector('[data-crlv-status]');
      carregarCrlv(editing.id).then(res => {
        status.textContent = res.ok ? `Atual: ${crlvResumo(res.data.documento)} Enviar outro arquivo substitui o atual.` : 'Não foi possível consultar o CRLV.';
      });
    }

    formEl.addEventListener('submit', event => {
      event.preventDefault();
      const arquivo = formEl.querySelector('#vehicle-crlv').files[0] || null;
      if (arquivo && !(/\.pdf$/i.test(arquivo.name) && arquivo.size <= CRLV_LIMITE_BYTES)) {
        UI.showErrors(main.querySelector('#form-errors'), ['Anexe um arquivo PDF (.pdf) de no máximo 3 MB.']);
        return;
      }
      const data = readForm(formEl);
      const result = editing ? Vehicles.update(ctx.state, editing.id, data) : Vehicles.create(ctx.state, data);
      if (!result.ok) {
        UI.showErrors(main.querySelector('#form-errors'), result.errors);
        return;
      }
      const veiculoId = result.value.id;
      ctx.save().then(async ok => {
        if (!ok) return;
        if (arquivo) {
          const envio = await enviarCrlv(veiculoId, arquivo);
          if (!envio.ok) {
            ctx.toast(`Veículo salvo, mas o CRLV não foi enviado (${envio.error.code || envio.status}): ${envio.error.message}`, 'error');
            ctx.go(`#/veiculos/${veiculoId}`);
            return;
          }
        }
        ctx.toast(editing ? 'Veículo atualizado.' : 'Veículo cadastrado.');
        ctx.go(`#/veiculos/${veiculoId}`);
      });
    });

    if (editing) {
      formEl.querySelector('#vehicle-delete').addEventListener('click', async event => {
        const button = event.currentTarget;
        if (!UI.confirmAction(`Excluir o veículo ${editing.placa}? Esta ação não pode ser desfeita.`)) return;
        button.disabled = true;
        const result = Vehicles.remove(ctx.state, editing.id);
        if (!result.ok) {
          UI.showErrors(main.querySelector('#form-errors'), result.errors || ['Não foi possível excluir o veículo.']);
          button.disabled = false;
          return;
        }
        const ok = await ctx.save();
        if (!ok) {
          button.disabled = false;
          return;
        }
        const documento = await Api.request('DELETE', `/veiculos/crlv/${encodeURIComponent(editing.id)}`);
        if (!documento.ok) {
          ctx.toast(`Veículo excluído, mas não foi possível remover o CRLV: ${documento.error?.message || 'erro ao excluir o documento'}`, 'error');
          ctx.go('#/veiculos');
          return;
        }
        ctx.toast('Veículo excluído.');
        ctx.go('#/veiculos');
      });
    }
  }

  const recordModules = {manutencao:'manutencao', retirada:'almoxarifado', externa:'almoxarifado', despesa:'manutencao', abastecimento:'combustivel', oleo:'manutencao'};
  const recordTypes = {'Manutenção':'manutencao','Peça do almoxarifado':'retirada','Peça externa':'externa','Despesa de manutenção':'despesa','Abastecimento':'abastecimento','Troca de óleo':'oleo'};
  const recordNames = {manutencao:'manutenção', retirada:'retirada', externa:'peça externa', despesa:'despesa', abastecimento:'abastecimento', oleo:'troca de óleo'};
  function recordAllowed(ctx, type, r, deletion = false) {
    const permissions = ctx.user?.permissoes || [];
    if (!r || !permissions.includes(recordModules[type])) return false;
    if (type === 'retirada' && Vehicles.linkedWithdrawal(ctx.state,r.id)) return false;
    if (!deletion) return true;
    if (!permissions.includes('admin')) return false;
    if (type === 'oleo' && (r.movimentacaoId || (r.extraMovimentacaoIds || []).length) && !permissions.includes('almoxarifado')) return false;
    return true;
  }
  function recordActions(ctx, vehicleId, type, id) {
    const r = Vehicles.historyRecord(ctx.state,vehicleId,type,id);
    if (!recordAllowed(ctx,type,r)) return type === 'retirada' && r && Vehicles.linkedWithdrawal(ctx.state,id) ? '<span class="muted small">Corrija a operação de origem</span>' : '—';
    const attrs = `data-record-type="${esc(type)}" data-record-id="${esc(id)}" data-local-action`;
    let edit = `<button type="button" class="btn btn-ghost btn-small" data-record-action="edit" ${attrs}>Editar</button>`;
    if (type === 'abastecimento') edit = `<a class="link" href="#/combustivel/${encodeURIComponent(id)}/editar">Editar</a>`;
    if (type === 'oleo' && !r.movimentacaoId && !(r.extraMovimentacaoIds || []).length) {
      const path = r.origem === 'Externo' ? 'oleo-externo' : 'oleo';
      edit = `<a class="link" href="#/manutencao/${path}/${encodeURIComponent(id)}/editar">Editar</a>`;
    }
    const del = recordAllowed(ctx,type,r,true) ? `<button type="button" class="btn btn-danger btn-small" data-record-action="delete" ${attrs}>Excluir</button>` : '';
    return `<div class="row-actions">${edit}${del}</div>`;
  }

  function recordFields(type,r) {
    const input = (key,label,kind='text') => `<label class="field">${label}<input name="${key}" type="${kind}" value="${esc(r[key] ?? '')}"></label>`;
    const note = (key,label) => `<label class="field full">${label}<textarea name="${key}" rows="3">${esc(r[key] || '')}</textarea></label>`;
    if (type === 'manutencao') return input('dataEntrada','Entrada','datetime-local') + (r.dataConclusao ? input('dataConclusao','Conclusão','datetime-local') : '') + input('quilometragem','Quilometragem (km)','number') + input('responsavel','Responsável') + note('descricaoProblema','Problema') + note('observacoes','Observações');
    if (type === 'despesa') return input('data','Data','date') + input('valor','Valor (R$)') + note('descricao','Descrição');
    if (type === 'externa') return input('data','Data','date') + input('descricao','Descrição') + input('quantidade','Quantidade') + input('valorUnitario','Valor unitário (R$)') + input('responsavel','Responsável') + note('motivo','Motivo');
    if (type === 'retirada') return input('data','Data','date') + input('quantidade','Quantidade') + input('valorUnitario','Valor unitário (R$)') + input('responsavel','Responsável') + note('observacao','Observação');
    if (type === 'oleo') return '<p class="hint full">Esta troca tem retiradas vinculadas. Corrija a quilometragem, os intervalos e a observação sem alterar as baixas e os custos originais.</p>' + input('quilometragem','Quilometragem (km)','number') + input('intervaloKm','Intervalo (km)','number') + input('intervaloMeses','Intervalo (meses)','number') + note('observacao','Observação');
    return '';
  }

  function bindRecordActions(main,vehicle,ctx) {
    const container = main.querySelector('#v-records');
    const editor = main.querySelector('#v-record-editor');
    if (!container || !editor) return;
    let busy = false;
    const snapshot = () => ({state:ctx.state, collections:Object.fromEntries(['manutencoes','despesas','movimentacoes','pecasExternas','trocasOleo','abastecimentos'].map(key => [key,JSON.parse(JSON.stringify(ctx.state[key] || []))]))});
    async function saveResult(result,button,message,before) {
      if (!result.ok) {ctx.toast(result.errors.join(' '),'error'); return;}
      busy = true; button.disabled = true;
      try {
        const ok = await ctx.save();
        if (ok) {ctx.toast(message);ctx.refresh();}
        else if (ctx.state === before.state && ['SEM_PERMISSAO','EXCLUSAO_RESTRITA','ESTADO_INVALIDO','RETIRADA_VINCULADA','CODIGO_PECA_DUPLICADO'].includes(ctx.lastSaveError?.code)) {
          // A rejeição explícita não gravou alterações; restaure os registros da tela.
          Object.assign(ctx.state,before.collections);
          ctx.refresh();
        }
      } finally {busy = false;button.disabled = false;}
    }
    container.addEventListener('click',async event => {
      const button = event.target.closest('[data-record-action]');
      if (!button || busy) return;
      const {recordType:type,recordId:id,recordAction:action} = button.dataset;
      const r = Vehicles.historyRecord(ctx.state,vehicle.id,type,id);
      if (!recordAllowed(ctx,type,r,action === 'delete')) return;
      if (action === 'delete') {
        const stock = type === 'retirada' || (type === 'oleo' && (r.movimentacaoId || (r.extraMovimentacaoIds || []).length));
        if (!UI.confirmAction(`Excluir ${recordNames[type]} ${id}? ${stock ? 'O saldo das peças será recomposto. ' : ''}Esta ação não poderá ser desfeita.`)) return;
        const before = snapshot();
        await saveResult(Vehicles.deleteHistoryRecord(ctx.state,vehicle.id,type,id),button,'Registro excluído.',before);
      } else if (action === 'edit') {
        editor.hidden = false;
        editor.innerHTML = `<h2>Editar ${esc(recordNames[type])} – ${esc(id)}</h2><form class="form-grid" novalidate><div class="form-errors full" role="alert"></div>${recordFields(type,r)}<div class="form-actions full"><button type="button" class="btn btn-ghost" data-record-cancel>Cancelar</button><button type="submit" class="btn btn-primary">Salvar alterações</button></div></form>`;
        const form = editor.querySelector('form');
        form.querySelector('[data-record-cancel]').addEventListener('click',() => { if (!busy) {editor.hidden = true;editor.innerHTML = '';} });
        form.addEventListener('submit',async e => {
          e.preventDefault();
          if (busy || !recordAllowed(ctx,type,Vehicles.historyRecord(ctx.state,vehicle.id,type,id))) return;
          const before = snapshot();
          const result = Vehicles.editHistoryRecord(ctx.state,vehicle.id,type,id,readForm(form));
          if (!result.ok) {UI.showErrors(form.querySelector('.form-errors'),result.errors);return;}
          await saveResult(result,form.querySelector('[type="submit"]'),'Registro atualizado.',before);
        });
        editor.scrollIntoView?.({block:'start',behavior:'smooth'});
      }
    });
  }

  function detail(main, params, ctx) {
    const vehicle = Vehicles.find(ctx.state, params.id);
    if (!vehicle) {
      main.innerHTML = `${pageHeader('Veículo não encontrado')}<p><a class="link" href="#/veiculos">Voltar à lista</a></p>`;
      return;
    }
    if (mesSelecionado && !Period.availableMonths(ctx.state).includes(mesSelecionado)) mesSelecionado = '';

    const operacional = Vehicles.operationalStatus(ctx.state, vehicle.id);
    const costs = Costs.vehicleCosts(ctx.state, vehicle.id);
    const maintenances = ctx.state.manutencoes.filter(m => m.veiculoId === vehicle.id).sort((a, b) => b.dataEntrada.localeCompare(a.dataEntrada));
    const openMaintenances = maintenances.filter(Maintenance.isOpen);
    const kmAtual = Vehicles.currentKm(ctx.state, vehicle.id);
    const kmOrigem = Vehicles.currentKmSource(ctx.state, vehicle.id);
    const ultimaTroca = Oil.lastChange(ctx.state, vehicle.id);
    const oleoInfo = ultimaTroca ? Oil.status(ctx.state, ultimaTroca) : null;
    const consumo = Fuel.consumption(ctx.state, vehicle.id);

    main.innerHTML = `
      ${pageHeader(`${vehicle.placa} – ${vehicle.marca}`, `Identificação ${vehicle.identificacao}`,
        `<a class="btn btn-ghost" href="#/veiculos/${esc(vehicle.id)}/editar">Editar cadastro</a>
         <a class="btn btn-ghost" href="#/combustivel/novo">Novo abastecimento</a>
         <a class="btn btn-primary" href="#/manutencao/nova">Nova manutenção</a>`)}
      <section class="grid-2">
        <div class="card">
          <h2>Dados cadastrais</h2>
          <dl class="details">
            <dt>Marca e modelo</dt><dd>${esc(vehicle.marca)}</dd>
            <dt>Identificação</dt><dd>${esc(vehicle.identificacao)}</dd>
            <dt>Placa</dt><dd>${esc(vehicle.placa)}</dd>
            <dt>Entrada na frota</dt><dd>${Utils.formatDate(vehicle.dataEntrada)}</dd>
            <dt>Situação cadastral</dt><dd>${situacaoBadge(vehicle.situacao)}</dd>
            <dt>Quilometragem atual</dt><dd>${Utils.formatKm(kmAtual)}</dd>
            <dt>Origem da quilometragem</dt><dd>${kmOrigem ? `${esc(kmOrigem.origem)} em ${Utils.formatDateTime(kmOrigem.data)}` : 'Sem registros de quilometragem'}</dd>
          </dl>
        </div>
        <div class="card">
          <h2>Situação operacional</h2>
          <p>${operacionalBadge(operacional)}</p>
          ${openMaintenances.length
            ? `<p class="muted">Manutenções em aberto:</p><ul>${openMaintenances.map(m => `<li><a class="link" href="#/manutencao/${esc(m.id)}">${esc(m.id)}</a> – ${manutencaoBadge(m.status)}</li>`).join('')}</ul>`
            : '<p class="muted">Nenhuma manutenção aberta.</p>'}
          <h3>Troca de óleo</h3>
          ${oleoInfo
            ? `<p>${OilScreens.situacaoBadge(oleoInfo.situacao)}</p>
               <dl class="details">
                 <dt>Última troca</dt><dd>${Utils.formatDate(ultimaTroca.data)} · ${Utils.formatKm(ultimaTroca.quilometragem)}</dd>
                 <dt>Próxima por km</dt><dd>${oleoInfo.limiteKm === null ? 'Intervalo não configurado' : Utils.formatKm(oleoInfo.limiteKm)}</dd>
                 <dt>Próxima por data</dt><dd>${oleoInfo.limiteData === null ? 'Intervalo não configurado' : Utils.formatDate(oleoInfo.limiteData)}</dd>
               </dl>`
            : '<p class="muted">Nenhuma troca de óleo registrada. A situação desta informação está pendente de dados.</p>'}
        </div>
      </section>
      <section class="card">
        <h2>Documento do veículo (CRLV)</h2>
        <p class="muted" id="v-crlv">Carregando…</p>
      </section>
      <div id="v-records">
      <section class="card" id="v-record-editor" hidden></section>
      <section class="card">
        <div class="filter-bar">
          ${monthFieldHtml(ctx.state, mesSelecionado)}
          <div class="field-action"><button type="button" class="btn btn-ghost" id="v-limpar">Histórico completo (todas as datas)</button></div>
        </div>
        <p class="muted small" id="v-historico-info"></p>
        <div id="v-historico-resumo"></div>
        <div id="v-historico-tabela"></div>
      </section>
      <section class="card">
        <h2>Histórico de manutenções (todas as datas)</h2>
        ${table(
          [{ label: 'Código' }, { label: 'Entrada' }, { label: 'Conclusão' }, { label: 'Situação' }, { label: 'Problema' }, { label: 'Observações' }, { label: 'Custo total', align: 'right' }, { label: 'Ações' }],
          maintenances.map(m => [
            `<a class="link" href="#/manutencao/${esc(m.id)}">${esc(m.id)}</a>`,
            Utils.formatDateTime(m.dataEntrada),
            Utils.formatDateTime(m.dataConclusao),
            manutencaoBadge(m.status),
            esc(m.descricaoProblema),
            esc(m.observacoes || '—'),
            Utils.formatMoney(Costs.maintenanceCosts(ctx.state, m.id).total),
            recordActions(ctx, vehicle.id, 'manutencao', m.id),
          ]),
          'Nenhuma manutenção registrada para este veículo.',
        )}
      </section>
      <section class="card" aria-labelledby="v-parts-title">
        <h2 id="v-parts-title">Peças utilizadas no veículo</h2>
        <div class="filter-bar">
          <label class="field">Pesquisar por peça, código, manutenção ou responsável
            <input type="search" id="v-parts-search" placeholder="Ex.: filtro óleo, código ou manutenção" autocomplete="off">
          </label>
          <label class="field">Data inicial<input type="date" id="v-parts-from"></label>
          <label class="field">Data final<input type="date" id="v-parts-to"></label>
          <div class="field-action"><button type="button" class="btn btn-ghost" id="v-parts-clear" data-local-action>Limpar filtros</button></div>
        </div>
        <p id="v-parts-info" class="hint" role="status"></p>
        <div id="v-parts-table"></div>
      </section>
      <section class="card">
        <h2>Outras despesas de manutenção (todas as datas)</h2>
        ${table(
          [{ label: 'Data' }, { label: 'Descrição' }, { label: 'Manutenção' }, { label: 'Valor', align: 'right' }, { label: 'Ações' }],
          costs.despesas.map(d => [Utils.formatDate(d.data), esc(d.descricao), esc(d.manutencaoId), Utils.formatMoney(d.valor), recordActions(ctx, vehicle.id, 'despesa', d.id)]),
          'Nenhuma despesa registrada.',
        )}
        <p class="totals">Total de manutenção: <strong>${Utils.formatMoney(costs.total)}</strong> · Combustível: <strong>${Utils.formatMoney(costs.combustivel.total)}</strong> · Total geral: <strong>${Utils.formatMoney(costs.totalGeral)}</strong>. Cada item é contado uma única vez.</p>
      </section>
      <section class="card">
        <h2>Abastecimentos (todas as datas)</h2>
        ${table(
          [{ label: 'Data e hora' }, { label: 'Km', align: 'right' }, { label: 'Litros', align: 'right' }, { label: 'Preço/litro', align: 'right' },
            { label: 'Valor total', align: 'right' }, { label: 'Posto' }, { label: 'Responsável' }, { label: 'Tanque' }, { label: 'Ações' }],
          Fuel.list(ctx.state, { veiculoId: vehicle.id }).map(a => [
            Utils.formatDateTime(a.dataHora),
            Utils.formatKm(a.quilometragem),
            Utils.formatQuantity(a.litros),
            Utils.formatMoney(a.precoLitro),
            Utils.formatMoney(a.valorTotal),
            esc(a.posto),
            esc(a.responsavel),
            a.tanqueCheio ? UI.badge('Cheio', 'ok') : UI.badge('Parcial', 'muted'),
            recordActions(ctx, vehicle.id, 'abastecimento', a.id),
          ]),
          'Nenhum abastecimento registrado para este veículo.',
        )}
        <p class="muted small">Consumo médio (método de tanque cheio): ${consumo.suficiente
          ? `<strong>${String(consumo.media).replace('.', ',')} km/l</strong> em ${consumo.segmentos.length} intervalo(s) válido(s).`
          : 'dados insuficientes para calcular o consumo.'}</p>
      </section>
      <section class="card">
        <h2>Trocas de óleo (todas as datas)</h2>
        ${table(
          [{ label: 'Data' }, { label: 'Km', align: 'right' }, { label: 'Óleo' }, { label: 'Origem' }, { label: 'Litros', align: 'right' },
            { label: 'Intervalo km', align: 'right' }, { label: 'Intervalo meses', align: 'right' }, { label: 'Próxima (km)', align: 'right' },
            { label: 'Próxima (data)' }, { label: 'Situação' }, { label: 'Observação' }, { label: 'Custo', align: 'right' }, { label: 'Ações' }],
          Oil.list(ctx.state, { veiculoId: vehicle.id }).map(t => [
            Utils.formatDate(t.data),
            Utils.formatKm(t.quilometragem),
            esc(t.especificacao),
            t.origem === 'Externo' ? UI.badge('Óleo externo', 'muted') : UI.badge('Almoxarifado', 'info'),
            Utils.formatQuantity(t.quantidade),
            t.intervaloKm === null ? 'Não configurado' : Utils.formatKm(t.intervaloKm),
            t.intervaloMeses === null ? 'Não configurado' : `${t.intervaloMeses} mês(es)`,
            t.limiteKm === null ? '—' : Utils.formatKm(t.limiteKm),
            t.limiteData === null ? '—' : Utils.formatDate(t.limiteData),
            OilScreens.situacaoBadge(t.situacao),
            esc(t.observacao || '—'),
            Utils.formatMoney(t.custoTotal),
            recordActions(ctx, vehicle.id, 'oleo', t.id),
          ]),
          'Nenhuma troca de óleo registrada para este veículo.',
        )}
        <p class="muted small">Custos com origem "Retirada do estoque" já estão contados nas peças do almoxarifado e não são somados novamente.</p>
      </section></div>`;

    const mesSelect = main.querySelector('#mes');
    const resumo = main.querySelector('#v-historico-resumo');
    const tabela = main.querySelector('#v-historico-tabela');
    const info = main.querySelector('#v-historico-info');

    const renderHistorico = () => {
      const period = periodFrom(mesSelect.value);
      const r = Reports.vehiclePeriodSummary(ctx.state, vehicle.id, period);
      const c = r.contagens;
      info.textContent = period.anoMes
        ? `Histórico de ${Period.monthLabel(period.anoMes)}: movimentações cujas datas de evento caem no mês. Os totais consideram apenas esse período.`
        : 'Histórico completo, sem filtro de período.';

      resumo.innerHTML = r.temRegistros
        ? `<section class="kpi-grid">
             ${kpi('Registros no período', String(r.eventos.length))}
             ${kpi('Manutenções', String(c.manutencoes))}
             ${kpi('Trocas de óleo', String(c.trocasOleo))}
             ${kpi('Abastecimentos', String(c.abastecimentos))}
             ${kpi('Peças do almoxarifado', String(c.retiradas))}
             ${kpi('Manutenção (R$)', Utils.formatMoney(r.custos.total))}
             ${kpi('Combustível (R$)', Utils.formatMoney(r.custos.combustivel.total), `${Utils.formatQuantity(r.custos.combustivel.litros)} litros`)}
             ${kpi('Total no período', Utils.formatMoney(r.totalGeral))}
           </section>`
        : '<p class="muted">Nenhuma movimentação registrada para este veículo no período selecionado. O cadastro permanece ativo.</p>';

      tabela.innerHTML = r.temRegistros
        ? table(
          [{ label: 'Data' }, { label: 'Tipo' }, { label: 'Descrição' }, { label: 'Situação' }, { label: 'Km', align: 'right' }, { label: 'Custo', align: 'right' }, { label: 'Ações' }],
          r.eventos.map(e => [
            Utils.formatDateTime(e.data),
            esc(e.tipo),
            esc(e.descricao),
            esc(e.situacao),
            e.quilometragem === null ? '—' : Utils.formatKm(e.quilometragem),
            e.custoJaContado ? `${Utils.formatMoney(e.custo)} <span class="muted small">(já contado)</span>` : Utils.formatMoney(e.custo),
            `${e.rota && (ctx.user?.permissoes || []).includes(e.rota.split('/')[1]) ? `<a class="link" href="${esc(e.rota)}">Abrir</a> ` : ''}${recordActions(ctx, vehicle.id, recordTypes[e.tipo], e.referencia)}`,
          ]),
        )
        : '';
    };

    mesSelect.addEventListener('change', () => { mesSelecionado = mesSelect.value; renderHistorico(); });
    main.querySelector('#v-limpar').addEventListener('click', () => {
      mesSelecionado = '';
      mesSelect.value = '';
      renderHistorico();
      ctx.toast('Histórico completo exibido.');
    });
    renderHistorico();
    // O filtro de peças não altera o histórico mensal nem os totais do veículo.
    const partSearch = main.querySelector('#v-parts-search');
    const partFrom = main.querySelector('#v-parts-from');
    const partTo = main.querySelector('#v-parts-to');
    const renderParts = () => {
      const rows = Reports.vehiclePartsHistory(ctx.state, vehicle.id, {termo:partSearch.value,from:partFrom.value,to:partTo.value});
      const permissions = ctx.user?.permissoes || [];
      main.querySelector('#v-parts-info').textContent = rows.length + (rows.length === 1 ? ' registro encontrado.' : ' registros encontrados.');
      main.querySelector('#v-parts-table').innerHTML = table(
        [{label:'Data'},{label:'Peça / código'},{label:'Origem'},{label:'Qtd.',align:'right'},{label:'Valor unit.',align:'right'},
          {label:'Total',align:'right'},{label:'Manutenção'},{label:'Responsável'},{label:'Observação'},{label:'Ações'}],
        rows.map(r => {
          let maintenance = r.manutencaoId ? esc(r.manutencaoId) : 'Sem vínculo';
          if (r.manutencaoId && permissions.includes('manutencao')) maintenance = '<a class="link" href="#/manutencao/' + encodeURIComponent(r.manutencaoId) + '">' + esc(r.manutencaoId) + '</a>';
          let actions = ['retirada','externa'].includes(r.tipo) ? recordActions(ctx,vehicle.id,r.tipo,r.id) : '—';
          if (r.tipo === 'retirada' && r.part?.exclusao) actions = '<span class="muted small">Histórico preservado</span>';
          if (r.trocaId && permissions.includes('manutencao')) {
            const route = r.trocaOrigem === 'Externo' ? 'oleo-externo' : 'oleo';
            const link = '<a class="link" href="#/manutencao/' + route + '/' + encodeURIComponent(r.trocaId) + '/editar">Ver troca de óleo</a>';
            actions = actions === '—' ? link : actions + ' ' + link;
          }
          return [
            Utils.formatDate(r.data),esc(r.descricao) + (r.codigo ? '<div class="muted small">' + esc(r.codigo) + '</div>' : ''),
            esc(r.origem),Utils.formatQuantity(r.quantidade) + ' ' + esc(r.unidade),Utils.formatMoney(r.valorUnitario),
            Utils.formatMoney(r.valorTotal),maintenance,esc(r.responsavel || '—'),esc(r.observacao || '—'),actions,
          ];
        }),
        'Nenhuma peça corresponde à pesquisa e ao período neste veículo.',
      );
    };
    partSearch.addEventListener('input',renderParts);
    partFrom.addEventListener('change',renderParts);
    partTo.addEventListener('change',renderParts);
    main.querySelector('#v-parts-clear').addEventListener('click',() => {
      partSearch.value = ''; partFrom.value = ''; partTo.value = '';
      renderParts(); partSearch.focus?.();
    });
    renderParts();

    bindRecordActions(main,vehicle,ctx);

    const crlvSlot = main.querySelector('#v-crlv');
    carregarCrlv(vehicle.id).then(res => {
      if (!res.ok) {
        crlvSlot.textContent = 'Não foi possível carregar o CRLV.';
        return;
      }
      const doc = res.data.documento;
      crlvSlot.innerHTML = doc
        ? `${esc(crlvResumo(doc))} <a class="link" href="/api/v1/veiculos/crlv/${encodeURIComponent(vehicle.id)}?arquivo=1" target="_blank" rel="noopener">Abrir PDF</a> <a class="link" href="/api/v1/veiculos/crlv/${encodeURIComponent(vehicle.id)}?arquivo=1&amp;download=1">Baixar cópia</a>`
        : `Nenhum CRLV anexado. <a class="link" href="#/veiculos/${esc(vehicle.id)}/editar">Anexar em Editar veículo</a>`;
    });
  }

  return { list, form, detail };
})();
