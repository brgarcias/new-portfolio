import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// The invoice generator (/admin/invoice), with made-up data: the real one is
// only on Netlify.
const data = {
  company: 'ACME LTDA',
  address: 'Rua de Teste, 1',
  phone: '+55 11 900000000',
  client: ['Client Inc', '1 Test St', 'Springfield', '+1 555 0100'],
  description: 'Fulano - Engineer',
  rate: '10.50',
};

async function openInvoice(page: Page, today = '2026-12-29T13:00:00') {
  await page.clock.setFixedTime(new Date(today));
  await page.addInitScript(() =>
    localStorage.setItem(
      'decap-cms-user',
      JSON.stringify({ backendName: 'github', token: 'token' }),
    ),
  );
  const asked: string[] = [];
  await page.route('**/admin/invoice/data', (route) => {
    asked.push(route.request().headers().authorization);
    return route.fulfill({ json: data });
  });
  await page.goto('/admin/invoice');
  return asked;
}

const total = (page: Page) => page.locator('#total');

test('não entrega os dados da invoice sem o login', async ({
  page,
  request,
}) => {
  const answer = await request.get('/admin/invoice/data');
  expect(answer.status()).toBe(401);
  expect(await answer.json()).toEqual({ error: 'login' });
  expect(answer.headers()['cache-control']).toContain('no-store');

  await page.goto('/admin/invoice');
  await expect(page.locator('#gate')).toContainText(
    'Entre no painel com o GitHub para usar o gerador.',
  );
  await expect(page.locator('#form')).toBeHidden();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
    'content',
    'noindex, nofollow',
  );
});

test('preenche o mês, as horas, o número e o total', async ({ page }) => {
  const asked = await openInvoice(page);
  const month = page.locator('#month');
  await expect(month).toHaveText('Dezembro de 2026');
  await expect(page.getByLabel('Horas trabalhadas')).toHaveValue('176');
  await expect(page.locator('#hint')).toHaveText(
    '22 dias de semana × 8 h, sem 25/12.',
  );
  await expect(total(page)).toHaveText('US$ 1,848.00');
  await expect(page.locator('#date')).toHaveText('1-Jan-27');
  await expect(
    page.getByRole('heading', { name: 'Invoice 2026-012' }),
  ).toBeVisible();
  await expect(page.locator('#file')).toHaveText('ACME LTDA_DEC2026.pdf');
  expect(asked).toEqual(['Bearer token']);

  // The numbers restart in January, and September has four letters.
  const next = page.getByRole('button', { name: 'Próximo mês' });
  await next.click();
  await expect(month).toHaveText('Janeiro de 2027');
  await expect(page.getByLabel('Horas trabalhadas')).toHaveValue('168');
  await expect(page.locator('#number')).toHaveText('2027-001');
  await page.getByRole('button', { name: 'Mês anterior' }).click();
  await expect(page.locator('#number')).toHaveText('2026-012');
  for (let step = 0; step < 9; step += 1) await next.click();
  await expect(page.locator('#file')).toHaveText('ACME LTDA_SEPT2027.pdf');
  await expect(page.locator('#date')).toHaveText('1-Oct-27');
});

test('tira e soma um dia e volta para a sugestão', async ({ page }) => {
  await openInvoice(page);
  const hours = page.getByLabel('Horas trabalhadas');
  const reset = page.getByRole('button', { name: 'Voltar para 176 h' });
  await expect(reset).toBeHidden();
  await page.getByRole('button', { name: 'Tirar um dia, 8 horas' }).click();
  await expect(hours).toHaveValue('168');
  await expect(total(page)).toHaveText('US$ 1,764.00');
  await reset.click();
  await expect(hours).toHaveValue('176');
  await expect(reset).toBeHidden();
  await page.getByRole('button', { name: 'Somar um dia, 8 horas' }).click();
  await expect(hours).toHaveValue('184');
});

test('sugere o mês anterior até o dia 10', async ({ page }) => {
  await openInvoice(page, '2027-01-10T13:00:00');
  await expect(page.locator('#number')).toHaveText('2026-012');
  await page.clock.setFixedTime(new Date('2027-01-11T13:00:00'));
  await page.reload();
  await expect(page.locator('#number')).toHaveText('2027-001');
});

test('confere as horas digitadas e gera o PDF', async ({ page }) => {
  const violations: string[] = [];
  page.on('console', (message) => {
    if (message.text().includes('Content Security Policy')) {
      violations.push(message.text());
    }
  });
  await openInvoice(page);
  const hours = page.getByLabel('Horas trabalhadas');
  const generate = page.getByRole('button', { name: 'Baixar PDF' });
  await hours.fill('abc');
  await expect(page.getByRole('alert')).toHaveText(
    'Digite as horas como 176 ou 176,5.',
  );
  await expect(generate).toBeDisabled();
  await hours.fill('800');
  await expect(page.getByRole('alert')).toHaveText(
    'Esse mês só tem 744 horas.',
  );
  await expect(total(page)).toHaveText('—');

  await hours.fill('160,5');
  await expect(total(page)).toHaveText('US$ 1,685.25');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    generate.click(),
  ]);
  expect(download.suggestedFilename()).toBe('ACME LTDA_DEC2026.pdf');
  const pdf = readFileSync(await download.path(), 'latin1');
  expect(pdf.startsWith('%PDF-')).toBe(true);
  for (const text of ['ACME LTDA', '160.50', '1,685.25', '2026-012']) {
    expect(pdf).toContain(`(${text})`);
  }
  expect(violations).toEqual([]);
});

test('guarda no navegador só o que mudou nas configurações', async ({
  page,
}) => {
  await openInvoice(page);
  await page.getByText('Valor por hora e descrição').click();
  await page.getByLabel('Valor por hora (US$)').fill('20');
  await expect(total(page)).toHaveText('US$ 3,520.00');
  await page.reload();
  await expect(total(page)).toHaveText('US$ 3,520.00');
  expect(
    await page.evaluate(() => localStorage.getItem('invoice-settings')),
  ).toBe('{"rate":"20"}');
});

for (const colorScheme of ['dark', 'light'] as const) {
  test(`não tem violações de acessibilidade nem rolagem horizontal (${colorScheme})`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
    await openInvoice(page);
    await expect(page.locator('html')).toHaveClass(colorScheme);
    await page.getByText('Valor por hora e descrição').click();
    await page.evaluate(
      readFileSync('node_modules/axe-core/axe.min.js', 'utf8') + ';0',
    );
    const found = await page.evaluate(async () => {
      const { axe } = window as unknown as {
        axe: { run: () => Promise<{ violations: { id: string }[] }> };
      };
      return (await axe.run()).violations.map(({ id }) => id);
    });
    expect(found).toEqual([]);
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
    ).toBe(0);
  });
}
