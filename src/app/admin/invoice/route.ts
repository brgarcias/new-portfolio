// The invoice generator, a page of the content panel. It is a route for the
// same reason as the panel's: the security headers of next.config.mjs. Anyone
// can open this page, so neither it nor invoice.js holds what goes in the
// invoice: that comes from ./data, only for Bruno's GitHub account.
export const dynamic = 'force-static';

const page = `<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex, nofollow" />
    <title>Gerador de invoice | Bruno Garcia</title>
    <link rel="icon" href="/favicon/favicon-32x32.png" type="image/png" />
    <link rel="stylesheet" href="/admin/invoice.css" />
  </head>
  <body>
    <header class="bar"><a href="/admin">Voltar ao painel</a></header>
    <main id="main">
      <p id="gate" role="status">Carregando…</p>
      <div id="tool" class="tool" hidden>
        <form id="form" novalidate>
          <h1>Gerador de invoice</h1>
          <div>
            <label for="hours">Horas trabalhadas</label>
            <input id="hours" inputmode="decimal" autocomplete="off" aria-describedby="hint error" />
            <p id="hint" class="hint"></p>
            <p id="error" class="error" role="alert"></p>
          </div>
          <div class="period">
            <div><label for="month">Mês trabalhado</label><select id="month"></select></div>
            <div><label for="year">Ano</label><input id="year" type="number" min="2020" max="2099" /></div>
          </div>
          <dl>
            <dt>Total</dt><dd id="total"></dd>
            <dt>Data</dt><dd id="date"></dd>
            <dt>Invoice nº</dt><dd id="number"></dd>
            <dt>Arquivo</dt><dd id="file"></dd>
          </dl>
          <button id="generate">Gerar PDF</button>
          <p id="done" class="done" role="status"></p>
          <details>
            <summary>Configurações</summary>
            <div><label for="rate">Valor por hora (US$)</label><input id="rate" inputmode="decimal" autocomplete="off" /></div>
            <div><label for="description">Descrição do serviço</label><input id="description" autocomplete="off" /></div>
            <p class="hint">O que você mudar aqui fica salvo só neste navegador.</p>
          </details>
        </form>
        <div class="sheet"><svg id="preview" viewBox="0 0 595.28 841.89" role="img" aria-label="Prévia da invoice"></svg></div>
      </div>
    </main>
    <script src="/admin/vendor/jspdf.umd.min.js"></script>
    <script src="/admin/invoice.js"></script>
  </body>
</html>
`;

export function GET() {
  return new Response(page, {
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}
