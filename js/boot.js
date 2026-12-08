(function () {
  'use strict';

  function showStartupError(title, detail) {
    const app = document.getElementById('app');
    if (!app) return;
    const message = String(detail || 'Erro não identificado').slice(0, 1200);
    app.innerHTML = '';
    const main = document.createElement('main');
    main.className = 'login-wrap';
    const card = document.createElement('section');
    card.className = 'card login-card';
    const heading = document.createElement('h1');
    heading.textContent = title;
    const description = document.createElement('p');
    description.textContent = 'O sistema não conseguiu iniciar. Recarregue a página. Se o problema continuar, envie esta mensagem ao suporte:';
    const pre = document.createElement('pre');
    pre.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px;background:#f1f3f5;padding:12px;border-radius:8px;color:#222';
    pre.textContent = message;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-primary btn-block';
    button.textContent = 'Recarregar sistema';
    button.addEventListener('click', function () { window.location.reload(); });
    card.append(heading, description, pre, button);
    main.appendChild(card);
    app.appendChild(main);
  }

  window.addEventListener('error', function (event) {
    const target = event.target;
    if (target && target !== window) {
      const source = target.src || target.href || target.tagName || 'recurso';
      showStartupError('Falha ao carregar um arquivo do sistema', source);
      return;
    }
    const where = event.filename ? event.filename + ':' + event.lineno + ':' + event.colno : '';
    showStartupError('Falha ao iniciar o sistema', [event.message || 'Erro JavaScript', where, event.error && event.error.stack].filter(Boolean).join('\n'));
  }, true);

  window.addEventListener('unhandledrejection', function (event) {
    const reason = event.reason;
    showStartupError('Falha ao iniciar o sistema', reason && (reason.stack || reason.message) || String(reason || 'Promessa rejeitada sem detalhes'));
  });

  document.addEventListener('DOMContentLoaded', function () {
    window.setTimeout(function () {
      const app = document.getElementById('app');
      if (app && (app.textContent || '').trim() === 'Carregando…') {
        showStartupError('O sistema demorou para iniciar', 'A inicialização não concluiu. Verifique a conexão e recarregue a página.');
      }
    }, 12000);
  });
})();