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
    <script src="/admin/theme.js"></script>
    <link rel="stylesheet" href="/admin/invoice.css" />
  </head>
  <body>
    <main id="main">
      <div id="gate" class="gate" role="status">Carregando…</div>
      <div id="tool" class="tool" hidden>
        <form id="form" class="controls" novalidate>
          <div class="controls__fields">
            <a class="back" href="/admin"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6-6 6 6 6" /></svg>Voltar ao painel</a>
            <h1>Invoice <span id="number"></span></h1>

            <div class="field">
              <span class="field__label" id="month-label">Mês trabalhado</span>
              <div class="stepper" role="group" aria-labelledby="month-label">
                <button type="button" id="previous" aria-label="Mês anterior"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6-6 6 6 6" /></svg></button>
                <output id="month" class="stepper__value"></output>
                <button type="button" id="next" aria-label="Próximo mês"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg></button>
              </div>
            </div>

            <div class="field">
              <label class="field__label" for="hours">Horas trabalhadas</label>
              <div class="stepper stepper--hours">
                <button type="button" id="less" aria-label="Tirar um dia, 8 horas"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12h12" /></svg></button>
                <input id="hours" class="stepper__value" inputmode="decimal" autocomplete="off" aria-describedby="hint error" />
                <button type="button" id="more" aria-label="Somar um dia, 8 horas"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12h12M12 6v12" /></svg></button>
              </div>
              <p id="error" class="error" role="alert"></p>
              <p class="hint"><span id="hint"></span> <button type="button" id="reset" class="link" hidden></button></p>
            </div>

            <details>
              <summary>Valor por hora e descrição<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg></summary>
              <div class="field">
                <label class="field__label" for="rate">Valor por hora (US$)</label>
                <input id="rate" class="input" inputmode="decimal" autocomplete="off" />
              </div>
              <div class="field">
                <label class="field__label" for="description">Descrição do serviço</label>
                <textarea id="description" class="input" rows="2"></textarea>
              </div>
              <p class="hint">O que você mudar aqui fica salvo só neste navegador.</p>
            </details>

            <dl>
              <div><dt>Data da invoice</dt><dd id="date"></dd></div>
              <div><dt>Arquivo</dt><dd id="file"></dd></div>
            </dl>
          </div>

          <div class="controls__end">
            <p class="sum"><span id="sum"></span><strong id="total"></strong></p>
            <button id="download" class="primary">Baixar PDF</button>
            <p id="done" class="done" role="status"></p>
          </div>
        </form>
        <div class="stage"><svg id="preview" viewBox="0 0 595.28 841.89" role="img" aria-label="Prévia da invoice"></svg></div>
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
